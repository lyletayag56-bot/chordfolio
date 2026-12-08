// Schnorr signatures on the secp256k1 curve, as BIP-340 sets them out. The public stores that hold a shared
// library accept a change only when it carries one of these, made with a key that comes from the library's
// password, so nobody without the password can write to it. Numbers are BigInts; hashing is the browser's.

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn;
export const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const GX = 0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n;
const GY = 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n;

const mod = (a, m = P) => { const r = a % m; return r >= 0n ? r : r + m; };

function pow(base, exp, m = P) {
  let r = 1n;
  let b = mod(base, m);
  let e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}
const inv = (a, m = P) => pow(a, m - 2n, m);

// Points are kept as [X, Y, Z] with x = X/Z², y = Y/Z³, which avoids a division at every step.
const ZERO = [0n, 1n, 0n];
const G = [GX, GY, 1n];

function double([X, Y, Z]) {
  if (!Y || !Z) return ZERO;
  const YY = (Y * Y) % P;
  const S = (4n * X * YY) % P;
  const M = (3n * X * X) % P;
  const X3 = mod(M * M - 2n * S);
  return [X3, mod(M * (S - X3) - 8n * YY * YY), (2n * Y * Z) % P];
}

function add(a, b) {
  if (!a[2]) return b;
  if (!b[2]) return a;
  const [X1, Y1, Z1] = a;
  const [X2, Y2, Z2] = b;
  const Z1Z1 = (Z1 * Z1) % P;
  const Z2Z2 = (Z2 * Z2) % P;
  const U1 = (X1 * Z2Z2) % P;
  const U2 = (X2 * Z1Z1) % P;
  const S1 = (Y1 * Z2 * Z2Z2) % P;
  const S2 = (Y2 * Z1 * Z1Z1) % P;
  if (U1 === U2) return S1 === S2 ? double(a) : ZERO;
  const H = mod(U2 - U1);
  const R = mod(S2 - S1);
  const HH = (H * H) % P;
  const HHH = (H * HH) % P;
  const V = (U1 * HH) % P;
  const X3 = mod(R * R - HHH - 2n * V);
  return [X3, mod(R * (V - X3) - S1 * HHH), (H * Z1 * Z2) % P];
}

function mul(point, k) {
  let r = ZERO;
  let p = point;
  let e = mod(k, N);
  while (e > 0n) {
    if (e & 1n) r = add(r, p);
    p = double(p);
    e >>= 1n;
  }
  return r;
}

function affine([X, Y, Z]) {
  if (!Z) return null;
  const zi = inv(Z);
  const zi2 = (zi * zi) % P;
  return [(X * zi2) % P, (Y * zi2 * zi) % P];
}

// The point with this x and an even y, or null when x is not on the curve.
function liftX(x) {
  if (x <= 0n || x >= P) return null;
  const c = mod(x * x * x + 7n);
  const y = pow(c, (P + 1n) / 4n);
  if ((y * y) % P !== c) return null;
  return [x, y & 1n ? P - y : y, 1n];
}

export const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
export function unhex(text) {
  const s = String(text);
  const out = new Uint8Array(s.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}
const toBig = bytes => BigInt('0x' + (hex(bytes) || '0'));
const to32 = n => unhex(n.toString(16).padStart(64, '0'));

export function concat(...parts) {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

export async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

const tags = new Map();
async function tagged(tag, ...parts) {
  if (!tags.has(tag)) tags.set(tag, await sha256(new TextEncoder().encode(tag)));
  const t = tags.get(tag);
  return sha256(concat(t, t, ...parts));
}

// A secret key from 32 bytes of key material: any value from 1 to N-1.
export const secretFrom = bytes => to32(mod(toBig(bytes), N - 1n) + 1n);

// The 32-byte public key (the x of the key's point) for a 32-byte secret key.
export function publicKey(secret) {
  const d = toBig(secret);
  if (d <= 0n || d >= N) throw new Error('bad secret key');
  return to32(affine(mul(G, d))[0]);
}

// A 64-byte signature of a 32-byte message. aux is 32 bytes of fresh randomness.
export async function sign(message, secret, aux = crypto.getRandomValues(new Uint8Array(32))) {
  const d0 = toBig(secret);
  if (d0 <= 0n || d0 >= N) throw new Error('bad secret key');
  const [px, py] = affine(mul(G, d0));
  const d = py & 1n ? N - d0 : d0;
  const mask = await tagged('BIP0340/aux', aux);
  const t = to32(d).map((b, i) => b ^ mask[i]);
  const k0 = mod(toBig(await tagged('BIP0340/nonce', t, to32(px), message)), N);
  if (k0 === 0n) throw new Error('unusable nonce');
  const [rx, ry] = affine(mul(G, k0));
  const k = ry & 1n ? N - k0 : k0;
  const e = mod(toBig(await tagged('BIP0340/challenge', to32(rx), to32(px), message)), N);
  return concat(to32(rx), to32(mod(k + e * d, N)));
}

export async function verify(message, pub, signature) {
  if (pub.length !== 32 || signature.length !== 64) return false;
  const point = liftX(toBig(pub));
  const r = toBig(signature.subarray(0, 32));
  const s = toBig(signature.subarray(32));
  if (!point || r >= P || s >= N) return false;
  const e = mod(toBig(await tagged('BIP0340/challenge', signature.subarray(0, 32), pub, message)), N);
  const R = affine(add(mul(G, s), mul(point, N - e)));
  return !!R && !(R[1] & 1n) && R[0] === r;
}
