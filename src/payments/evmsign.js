// EVM transaction signing for automatic withdrawals. Signs legacy EIP-155
// transactions (raw RLP + secp256k1 ECDSA via the same dependency-free math as
// hdwallet) and encodes ERC-20 transfer calldata. The operator's hot key
// (GR_HOT_EVM_KEY / AGRO_HOT_EVM_KEY) never leaves the server process; every
// withdrawal still passes the compliance gate before this module is used.
'use strict';

const crypto = require('node:crypto');
const hd = require('./hdwallet');

const N = hd.N;

/* ---------------- RLP ---------------- */

const numBytes = n => {
  if (typeof n === 'number') n = BigInt(n);
  if (n === 0n) return Buffer.alloc(0);
  let h = n.toString(16);
  if (h.length % 2) h = '0' + h;
  return Buffer.from(h, 'hex');
};
function rlpLen(len, offset) {
  if (len < 56) return Buffer.from([offset + len]);
  const b = numBytes(len);
  return Buffer.concat([Buffer.from([offset + 55 + b.length]), b]);
}
function rlpEncode(input) {
  if (Buffer.isBuffer(input)) {
    if (input.length === 1 && input[0] < 0x80) return input;
    return Buffer.concat([rlpLen(input.length, 0x80), input]);
  }
  const payload = Buffer.concat(input.map(rlpEncode));
  return Buffer.concat([rlpLen(payload.length, 0xc0), payload]);
}

/* ---------------- ECDSA (secp256k1) ---------------- */

function addressFromPriv(privHex) {
  const d = BigInt('0x' + String(privHex).trim().replace(/^0x/, ''));
  if (!(d > 0n && d < N)) throw new Error('Invalid private key');
  return hd.addressFromPoint(hd.pointMul(d));
}

function signHash(privHex, hash) {
  const d = BigInt('0x' + String(privHex).trim().replace(/^0x/, ''));
  const z = BigInt('0x' + hash.toString('hex'));
  for (;;) {
    const k = BigInt('0x' + crypto.randomBytes(32).toString('hex')) % N;
    const R = k ? hd.pointMul(k) : null;
    if (!R) continue;
    const r = R.x % N;
    if (!r) continue;
    let s = hd.modinv(k, N) * (z + r * d) % N;
    if (!s) continue;
    let rec = R.y & 1n;
    if (s > N / 2n) { s = N - s; rec ^= 1n; } // low-s normalisation
    return { r, s, v: rec };
  }
}

/* ---------------- legacy EIP-155 raw transaction ---------------- */

// fields: { nonce, gasPrice, gas, to, value, data, chainId } — all BigInt-able.
function signRawTx({ nonce, gasPrice, gas, to, value, data, chainId }, privHex) {
  const fields = [
    numBytes(nonce), numBytes(gasPrice), numBytes(gas),
    Buffer.from(String(to).toLowerCase().replace(/^0x/, ''), 'hex'),
    numBytes(value), data instanceof Buffer ? data : Buffer.alloc(0),
  ];
  const sighash = hd.keccak256(rlpEncode([...fields, numBytes(chainId), Buffer.alloc(0), Buffer.alloc(0)]));
  const { r, s, v } = signHash(privHex, sighash);
  const pad32 = n => Buffer.from(n.toString(16).padStart(64, '0'), 'hex');
  return rlpEncode([...fields, numBytes(BigInt(chainId) * 2n + 35n + v), pad32(r), pad32(s)]);
}

/* ---------------- ERC-20 ---------------- */

const pad32Bytes = hex => Buffer.from(String(hex).toLowerCase().replace(/^0x/, '').padStart(64, '0'), 'hex');
const TRANSFER_SELECTOR = 'a9059cbb';
function erc20TransferData(to, rawAmount) {
  return Buffer.concat([Buffer.from(TRANSFER_SELECTOR, 'hex'), pad32Bytes(to), pad32Bytes(BigInt(rawAmount).toString(16))]);
}

module.exports = { rlpEncode, numBytes, signHash, signRawTx, erc20TransferData, addressFromPriv, TRANSFER_SELECTOR };
