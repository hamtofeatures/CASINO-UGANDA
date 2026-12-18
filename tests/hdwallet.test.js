// Anchors src/payments/hdwallet.js against published BIP32 test vector 1
// (seed 000102...0f), canonical secp256k1 points and known keccak/EIP-55
// digests, plus a CKDpub-vs-CKDprv cross-check over 300 child indices.
'use strict';

const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const hd = require('../src/payments/hdwallet');

test('keccak-256 known digests', () => {
  assert.equal(hd.keccak256(Buffer.alloc(0)).toString('hex'), 'c5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(hd.keccak256(Buffer.from('abc')).toString('hex'), '4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
});

test('secp256k1 canonical points and EVM address of private key 1', () => {
  assert.equal(hd.toCompressed(hd.pointMul(1n)).toString('hex'), '0279be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798');
  assert.equal(hd.toCompressed(hd.pointMul(2n)).toString('hex'), '02c6047f9441ed7d6d3045406e95c07cd85c778e4b8cef3ca7abac09b95c709ee5');
  assert.equal(hd.toCompressed(hd.pointMul(3n)).toString('hex'), '02f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9');
  assert.equal(hd.pointAdd(hd.pointMul(1n), hd.pointMul(2n)).x, hd.pointMul(3n).x);
  assert.equal(hd.addressFromPoint(hd.pointMul(1n)).toLowerCase(), '0x7e5f4552091a69125d5dfcb7b8c2659029395bdf');
});

test('EIP-55 checksum casing (spec vectors)', () => {
  assert.equal(hd.toChecksumAddress('0x5aaeb6053f3e94c9b9a09f33669435e7ef1beaed'), '0x5aAeb6053F3E94C9b9A09f33669435E7Ef1BeAed');
  assert.equal(hd.toChecksumAddress('0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359'), '0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359');
  assert.equal(hd.toChecksumAddress('0xdbf03b407c01e7cd3cbea99509d93f8dddc8c6fb'), '0xdbF03B407c01E7cD3CBea99509d93f8DDDC8C6FB');
  assert.equal(hd.toChecksumAddress('0xd1220a0cf47c7b9be7a2e6ba89f429762e7b9adb'), '0xD1220A0cf47c7B9Be7A2E6BA89F429762e7b9aDb');
});

test('BIP32 vector 1: xpub roundtrip and per-user address derivation', () => {
  const seed = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
  const I = crypto.createHmac('sha512', 'Bitcoin seed').update(seed).digest();
  const k = BigInt('0x' + I.subarray(0, 32).toString('hex'));
  assert.equal(k.toString(16), 'e8f32e723decf4051aefac8e2c93c9c5b214313817cdb01a1494b917c8436b35');
  assert.equal(I.subarray(32).toString('hex'), '873dff81c02f525623fd1fe5167eac3a55a049de3d314bb42ee227ffed37d508');
  const root = { point: hd.pointMul(k), chainCode: I.subarray(32) };
  assert.equal(hd.toCompressed(root.point).toString('hex'), '0339a36013301597daef41fbe593a02cc513d0b55527ec2df1050e2e8ff49c85c2');

  const xpub = hd.serializeXpub(root.point, I.subarray(32));
  assert.equal(xpub, 'xpub661MyMwAqRbcFtXgS5sYJABqqG9YLmC4Q1Rdap9gSE8NqtwybGhePY2gZ29ESFjqJoCu1Rupje8YtGqsefD265TMg7usUDFdp6W1EGMcet8');
  assert.ok(hd.isValidXpub(xpub));
  assert.ok(!hd.isValidXpub('xpub661Nope'));
  assert.ok(!hd.isValidXpub('not-an-xpub'));

  const a1 = hd.deriveAddress(xpub, 1);
  assert.ok(/^0x[0-9a-fA-F]{40}$/.test(a1));
  assert.equal(hd.deriveAddress(xpub, 1), a1, 'derivation is deterministic');
});

test('CKDpub matches CKDprv for 300 non-hardened indices', () => {
  const seed = Buffer.from('000102030405060708090a0b0c0d0e0f', 'hex');
  const I = crypto.createHmac('sha512', 'Bitcoin seed').update(seed).digest();
  const k = BigInt('0x' + I.subarray(0, 32).toString('hex'));
  const cc = I.subarray(32);
  const parent = hd.parseXpub(hd.serializeXpub(hd.pointMul(k), cc));
  for (let i = 0; i < 300; i++) {
    const data = Buffer.concat([hd.toCompressed(parent.point), Buffer.from(i.toString(16).padStart(8, '0'), 'hex')]);
    const J = crypto.createHmac('sha512', cc).update(data).digest();
    const il = BigInt('0x' + J.subarray(0, 32).toString('hex'));
    assert.ok(il < hd.N);
    const childPriv = (il + k) % hd.N;
    assert.equal(
      hd.toCompressed(hd.ckdPub(parent, i).point).toString('hex'),
      hd.toCompressed(hd.pointMul(childPriv)).toString('hex'),
      'index ' + i,
    );
  }
});
