// Watch-only BIP32 address derivation for per-user crypto deposits.
// Given the operator's account-level xpub (GR_EVM_XPUB / AGRO_EVM_XPUB), the
// app derives a unique EVM deposit address per player (m/0/{playerId}) without
// ever holding a private key: only public keys and HMAC-SHA512 are used.
// Dependency-free: keccak-256, secp256k1 public-key math and base58check are
// implemented here on BigInt and node:crypto.
'use strict';

const crypto = require('node:crypto');

/* ---------------- keccak-256 (pre-NIST SHA3 padding) ---------------- */

const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const ROT = [
  [0n, 36n, 3n, 41n, 18n],
  [1n, 44n, 10n, 45n, 2n],
  [62n, 6n, 43n, 15n, 61n],
  [28n, 55n, 25n, 21n, 56n],
  [27n, 20n, 39n, 8n, 14n],
];
const MASK = (1n << 64n) - 1n;
const rotl = (x, n) => ((x << n) | (x >> (64n - n))) & MASK;

function keccak256(buf) {
  const rate = 136;
  const a = [];
  for (let i = 0; i < 25; i++) a[i] = 0n;
  const pad = Buffer.from(buf);
  const q = rate - (pad.length % rate);
  const block = Buffer.concat([pad, Buffer.alloc(q)]);
  block[pad.length] = 0x01;
  block[block.length - 1] |= 0x80;
  for (let off = 0; off < block.length; off += rate) {
    for (let i = 0; i < rate / 8; i++) a[i] ^= block.readBigUInt64LE(off + i * 8);
    for (let round = 0; round < 24; round++) {
      const c = [], d = [];
      for (let x = 0; x < 5; x++) c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
      for (let x = 0; x < 5; x++) d[x] = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1n);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++) a[x + 5 * y] ^= d[x];
      const b = [];
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++)
        b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], ROT[x][y]);
      for (let x = 0; x < 5; x++) for (let y = 0; y < 5; y++)
        a[x + 5 * y] = b[x + 5 * y] ^ ((~b[(x + 1) % 5 + 5 * y]) & MASK) & b[(x + 2) % 5 + 5 * y];
      a[0] ^= RC[round];
    }
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) out.writeBigUInt64LE(a[i], i * 8);
  return out;
}

/* ---------------- secp256k1 public-key math ---------------- */

const P = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFC2Fn;
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n;
const G = {
  x: 0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n,
  y: 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n,
};

const mod = (a, m) => ((a % m) + m) % m;
function powMod(base, exp, m) {
  let r = 1n, b = mod(base, m), e = exp;
  while (e > 0n) {
    if (e & 1n) r = (r * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return r;
}
function modinv(a, m) {
  let old = mod(a, m), inv = 1n, b = m, inv2 = 0n;
  while (b) {
    const q = old / b;
    [old, b] = [b, old - q * b];
    [inv, inv2] = [inv2, inv - q * inv2];
  }
  return mod(inv, m);
}
const isInf = p => !p;
function pointAdd(p, q) {
  if (isInf(p)) return q;
  if (isInf(q)) return p;
  if (p.x === q.x) {
    if (mod(p.y + q.y, P) === 0n) return null;
    const s = mod(3n * p.x * p.x * modinv(2n * p.y, P), P);
    const x = mod(s * s - 2n * p.x, P);
    return { x, y: mod(s * (p.x - x) - p.y, P) };
  }
  const s = mod((q.y - p.y) * modinv(q.x - p.x, P), P);
  const x = mod(s * s - p.x - q.x, P);
  return { x, y: mod(s * (p.x - x) - p.y, P) };
}
function pointMul(k, p = G) {
  let r = null, acc = p, n = mod(k, N);
  while (n > 0n) {
    if (n & 1n) r = pointAdd(r, acc);
    acc = pointAdd(acc, acc);
    n >>= 1n;
  }
  return r;
}
function toCompressed(p) {
  return Buffer.concat([Buffer.from([p.y & 1n ? 0x03 : 0x02]), Buffer.from(p.x.toString(16).padStart(64, '0'), 'hex')]);
}
function addressFromPoint(p) {
  const raw = Buffer.concat([p.x.toString(16).padStart(64, '0'), p.y.toString(16).padStart(64, '0')].map(h => Buffer.from(h, 'hex')));
  return toChecksumAddress(keccak256(raw).subarray(12).toString('hex'));
}
function toChecksumAddress(hex) {
  const a = String(hex).toLowerCase().replace(/^0x/, '');
  const h = keccak256(Buffer.from(a, 'utf8')).toString('hex');
  let out = '0x';
  for (let i = 0; i < 40; i++) out += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
  return out;
}

/* ---------------- base58check + BIP32 xpub ---------------- */

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function b58decode(s) {
  let n = 0n;
  for (const c of String(s)) {
    const i = B58.indexOf(c);
    if (i < 0) return null;
    n = n * 58n + BigInt(i);
  }
  const raw = n.toString(16).length % 2 ? '0' + n.toString(16) : n.toString(16);
  let bytes = Buffer.from(raw, 'hex');
  for (const c of String(s)) { if (c === '1') bytes = Buffer.concat([Buffer.from([0]), bytes]); else break; }
  return bytes;
}
function b58encode(buf) {
  let n = BigInt('0x' + buf.toString('hex') || '0');
  let s = '';
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of buf) { if (b === 0) s = '1' + s; else break; }
  return s || '1';
}
const sha256d = b => crypto.createHash('sha256').update(crypto.createHash('sha256').update(b).digest()).digest();
function b58cdecode(s) {
  const raw = b58decode(s);
  if (!raw || raw.length < 5) return null;
  const body = raw.subarray(0, -4), sum = raw.subarray(-4);
  return sha256d(body).subarray(0, 4).equals(sum) ? body : null;
}
function b58cencode(buf) { return b58encode(Buffer.concat([buf, sha256d(buf).subarray(0, 4)])); }

const XPUB_VERSION = 0x0488b21e;
function parseXpub(s) {
  const body = b58cdecode(String(s || '').trim());
  if (!body || body.length !== 78) return null;
  if (body.readUInt32BE(0) !== XPUB_VERSION) return null;
  const key = body.subarray(45);
  if (key.length !== 33 || (key[0] !== 0x02 && key[0] !== 0x03)) return null;
  const x = BigInt('0x' + key.subarray(1).toString('hex'));
  const ySq = mod(x * x * x + 7n, P);
  let y = powMod(ySq, (P + 1n) / 4n, P);
  if (mod(y * y, P) !== ySq) return null;
  if ((y & 1n) !== BigInt(key[0] & 1)) y = P - y;
  return { point: { x, y }, chainCode: body.subarray(13, 45) };
}
function serializeXpub(point, chainCode) {
  const head = Buffer.alloc(13);
  head.writeUInt32BE(XPUB_VERSION, 0);
  return b58cencode(Buffer.concat([head, chainCode, toCompressed(point)]));
}

// Public (non-hardened) child derivation: child = parent + G * IL,
// IL = left half of HMAC-SHA512(chainCode, serP(parent) || index).
function ckdPub(parent, index) {
  if (!Number.isInteger(index) || index < 0 || index >= 0x80000000) return null;
  const data = Buffer.concat([toCompressed(parent.point), Buffer.from(index.toString(16).padStart(8, '0'), 'hex')]);
  const I = crypto.createHmac('sha512', parent.chainCode).update(data).digest();
  const il = BigInt('0x' + I.subarray(0, 32).toString('hex'));
  if (il >= N) return null;
  const child = pointAdd(parent.point, pointMul(il));
  if (isInf(child)) return null;
  return { point: child, chainCode: I.subarray(32) };
}

const parseCache = new Map();
function isValidXpub(s) { return parseXpub(s) !== null; }

// Derive the player's deposit address: m/0/{index} under the operator's
// account-level xpub. Deterministic — the same player always gets the same
// address, recoverable from the xpub alone.
function deriveAddress(xpub, index) {
  let root = parseCache.get(xpub);
  if (root === undefined) {
    root = parseXpub(xpub);
    if (!root) throw new Error('Invalid xpub');
    parseCache.set(xpub, root);
  }
  const child = ckdPub(root, index);
  if (!child) throw new Error('Derivation failed for index ' + index);
  return addressFromPoint(child.point);
}

module.exports = {
  keccak256, pointAdd, pointMul, toCompressed, addressFromPoint, toChecksumAddress,
  b58cdecode, b58cencode, parseXpub, serializeXpub, ckdPub, isValidXpub, deriveAddress, modinv, powMod, N, G, P,
};
