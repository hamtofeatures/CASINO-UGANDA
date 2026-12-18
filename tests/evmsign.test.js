// Anchors src/payments/evmsign.js: canonical RLP vectors and the EIP-155
// example from the Yellow Paper appendix (privkey 0x46*32, chainId 1). The
// random-k signature is verified with standard ECDSA recovery math rather
// than against fixed r/s values.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const hd = require('../src/payments/hdwallet');
const evm = require('../src/payments/evmsign');

const PRIV = '46'.repeat(32);

test('canonical RLP vectors', () => {
  assert.equal(evm.rlpEncode(Buffer.from('dog')).toString('hex'), '83646f67');
  assert.equal(evm.rlpEncode([Buffer.from('cat'), Buffer.from('dog')]).toString('hex'), 'c88363617483646f67');
  assert.equal(evm.rlpEncode(Buffer.alloc(0)).toString('hex'), '80');
  assert.equal(evm.rlpEncode(Buffer.from([0x04])).toString('hex'), '04');
  assert.equal(evm.rlpEncode(Buffer.from([0x04, 0x00])).toString('hex'), '820400');
});

test('EIP-155 raw transaction verifies with standard ECDSA recovery', () => {
  const fields = { nonce: 9n, gasPrice: 20n * 10n ** 9n, gas: 21000n, to: '0x' + '35'.repeat(20), value: 10n ** 18n, data: Buffer.alloc(0), chainId: 1n };
  const hex = evm.signRawTx(fields, PRIV).toString('hex');
  const v = parseInt(hex.slice(-134, -132), 16);
  const r = BigInt('0x' + hex.slice(-130, -66));
  const s = BigInt('0x' + hex.slice(-64));
  assert.ok(v === 37 || v === 38, 'EIP-155 v = chainId*2+35+recid, got ' + v);
  const sighash = hd.keccak256(evm.rlpEncode([
    evm.numBytes(fields.nonce), evm.numBytes(fields.gasPrice), evm.numBytes(fields.gas),
    Buffer.from('35'.repeat(20), 'hex'), evm.numBytes(fields.value), Buffer.alloc(0),
    evm.numBytes(fields.chainId), Buffer.alloc(0), Buffer.alloc(0),
  ]));
  const z = BigInt('0x' + sighash.toString('hex'));
  const w = hd.modinv(s, hd.N);
  const X = hd.pointAdd(hd.pointMul(z * w % hd.N), hd.pointMul(r * w % hd.N, hd.pointMul(BigInt('0x' + PRIV))));
  assert.equal(X.x % hd.N, r, 'signature recovers to the hot-key pubkey');
  assert.ok(s <= hd.N / 2n, 'low-s normalised');
});

test('hot-key address and ERC-20 transfer calldata', () => {
  assert.equal(evm.addressFromPriv(PRIV), '0x9d8A62f656a8d1615C1294fd71e9CFb3E4855A4F');
  const data = evm.erc20TransferData('0x3535353535353535353535353535353535353535', 1000000n);
  assert.equal(data.toString('hex'), 'a9059cbb' + '35'.repeat(20).padStart(64, '0') + 'f4240'.padStart(64, '0'));
});
