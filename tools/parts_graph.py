# parts_graph.py: the splitting model's graph again, its largest attentions worked in blocks of rows (the same sums in
# the same order, a quarter of the memory at once), with the weights left where they are: in the published file, by
# offset. Gives a small file that needs the published one beside it.
import onnx,sys,os
from onnx import helper as h, TensorProto as T, numpy_helper as nh
src,dst=sys.argv[1:3]; NAME='htdemucs_6s_fp16.onnx'
raw=open(src,'rb').read(); m=onnx.load(src); g=m.graph
prod={o:n for n in g.node for o in n.output}; cons={}
for n in g.node:
    for i in n.input: cons.setdefault(i,[]).append(n)
ROWS={'self_attn':{'layers.':4},'cross_attn':{'layers.':2,'layers_t.':2}}
new={}; gone=set(); count=0
for n in g.node:
    if n.op_type!='Softmax': continue
    kind='self_attn' if 'self_attn' in n.name else 'cross_attn'; side='layers_t.' if 'layers_t.' in n.name else 'layers.'
    blocks=ROWS[kind].get(side,1)
    if blocks==1: continue
    score=prod[n.input[0]]; after=cons[n.output[0]][0]
    assert score.op_type=='MatMul' and after.op_type=='MatMul' and after.input[0]==n.output[0]
    p=f'blk{count}_'; count+=1; q=[p+f'q{b}' for b in range(blocks)]; outs=[]
    nodes=[h.make_node('Split',[score.input[0]],q,axis=2)]
    for b in range(blocks):
        nodes+=[h.make_node('MatMul',[q[b],score.input[1]],[p+f's{b}']),h.make_node('Softmax',[p+f's{b}'],[p+f'w{b}'],axis=-1),h.make_node('MatMul',[p+f'w{b}',after.input[1]],[p+f'o{b}'])]; outs.append(p+f'o{b}')
    nodes.append(h.make_node('Concat',outs,list(after.output),axis=2))
    gone|={id(score),id(n)}; new[id(after)]=nodes
out=[]
for n in g.node:
    if id(n) in gone: continue
    if id(n) in new: out+=new[id(n)]
    else: out.append(n)
at=0; big=0; keep=[]
for i in g.initializer:
    if len(i.raw_data)>=1024:
        o=raw.find(i.raw_data,at)
        if o<0: o=raw.find(i.raw_data)
        assert o>=0,i.name
        at=o+len(i.raw_data); big+=len(i.raw_data)
        t=T(); t.name=i.name; t.data_type=i.data_type; t.dims.extend(i.dims); t.data_location=T.EXTERNAL
        for k,v in(('location',NAME),('offset',str(o)),('length',str(len(i.raw_data)))): e=t.external_data.add(); e.key=k; e.value=v
        keep.append(t)
    else: keep.append(i)
del g.initializer[:]; g.initializer.extend(keep); del g.node[:]; g.node.extend(out); del g.value_info[:]
for n in g.node: n.name=''; n.doc_string=''
open(dst,'wb').write(m.SerializeToString()); print(count,'attentions in blocks;',round(big/1e6,1),'MB of weights left in the published file; graph',round(os.path.getsize(dst)/1e3),'KB')
