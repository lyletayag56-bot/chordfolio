# shrink.py <in.onnx> <out.onnx>: the same network in a smaller file. Index tables that only turn a table on its
# side become plain Transposes again, and the weights are kept in half precision, widened again as it is loaded.
import sys,onnx,numpy as np
from onnx import numpy_helper as nh, helper as h, TensorProto as T
src,dst=sys.argv[1:3]
m=onnx.load(src); g=m.graph
init={i.name:i for i in g.initializer}
nodes=[]; turned=0; drop=set()
def factor(idx):
    # idx that reads a table with its axes in another order: the lengths and strides of the axes, innermost first
    n=len(idx); axes=[]; seen=1
    if idx[0]!=0: return None
    while seen<n:
        step=int(idx[seen]); L=1
        while seen*(L+1)<=n and idx[seen*L]==step*L: L+=1
        # the axis ends where the next value is no longer one more step along
        while seen*L<n and n%(seen*L): L-=1
        if L<2 or step<1: return None
        axes.append((L,step)); seen*=L
    order=sorted(range(len(axes)),key=lambda i:-axes[i][1])      # input axes, outermost first
    shape=[axes[i][0] for i in order]
    if int(np.prod(shape))!=n: return None
    perm=[order.index(i) for i in range(len(axes)-1,-1,-1)]      # output axes, outermost first
    ok=np.array_equal(np.arange(n).reshape(shape).transpose(perm).ravel(),idx)
    return (shape,perm) if ok else None
for n in g.node:
    if n.op_type=='Gather' and n.input[1] in init and init[n.input[1]].data_type==T.INT32 and all(at.i==0 for at in n.attribute if at.name=='axis'):
        idx=nh.to_array(init[n.input[1]])
        ab=factor(idx) if idx.ndim==1 else None
        if ab:
            shape,perm=ab; p=f'turn{turned}_'; turned+=1
            g.initializer.append(nh.from_array(np.array(shape,np.int64),p+'in')); g.initializer.append(nh.from_array(np.array([-1],np.int64),p+'flat'))
            nodes+=[h.make_node('Reshape',[n.input[0],p+'in'],[p+'a'],p+'r'),
                    h.make_node('Transpose',[p+'a'],[p+'b'],p+'t',perm=perm),
                    h.make_node('Reshape',[p+'b',p+'flat'],n.output,p+'o')]
            drop.add(n.input[1]); continue
    nodes.append(n)
used={i for n in nodes for i in n.input}
del g.node[:]
casts=[]; keep=[]; saved=0
for i in g.initializer:
    if i.name in drop and i.name not in used: continue
    if i.name not in used: continue
    a=nh.to_array(i)
    if a.dtype==np.float32 and a.size>64 and np.abs(a).max()<60000:
        keep.append(nh.from_array(a.astype(np.float16),i.name+'__half')); casts.append(h.make_node('Cast',[i.name+'__half'],[i.name],i.name+'__widen',to=T.FLOAT)); saved+=a.nbytes//2
    else: keep.append(nh.from_array(a,i.name))
del g.initializer[:]; g.initializer.extend(keep)
out=[]
for n in nodes:
    if n.op_type=='Constant':
        at=[x for x in n.attribute if x.name=='value']
        if at:
            a=nh.to_array(at[0].t)
            if a.dtype==np.float32 and a.size>64 and np.abs(a).max()<60000:
                q=n.output[0]; g.initializer.append(nh.from_array(a.astype(np.float16),q+'__half')); casts.append(h.make_node('Cast',[q+'__half'],[q],q+'__widen',to=T.FLOAT)); continue
    out.append(n)
g.node.extend(casts+out)
for n in g.node: n.name=''; n.doc_string=''
del g.value_info[:]
onnx.checker.check_model(m)
onnx.save(m,dst)
import os; print(src.split('/')[-1],round(os.path.getsize(src)/1e6,2),'->',round(os.path.getsize(dst)/1e6,2),'MB;',turned,'tables turned back')
