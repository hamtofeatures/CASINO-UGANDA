#!/usr/bin/env node
// Decrypt a GREENROOM backup created while AGRO_BACKUP_KEY was set:
//   node scripts/decrypt-backup.js data/backups/live-1730000000000.db.enc <AGRO_BACKUP_KEY> [out.db]
// Backups made without AGRO_BACKUP_KEY are plain .db files and need no tool.
// GRENC2 (current) keys AES-256-GCM with scrypt(passphrase, per-file salt).
// GRENC1 (legacy, pre-scrypt) keyed it with sha256(passphrase) — still readable.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const [file, keyPhrase, outArg] = process.argv.slice(2);
if (!file || !keyPhrase) {
  console.error('Usage: node scripts/decrypt-backup.js <backup.db.enc> <AGRO_BACKUP_KEY> [output.db]');
  process.exit(1);
}
const raw = fs.readFileSync(file);
const magic = raw.subarray(0, 6).toString();
let iv, tag, data, key;
if (magic === 'GRENC2') {
  const salt = raw.subarray(6, 22);
  iv = raw.subarray(22, 34);
  tag = raw.subarray(raw.length - 16);
  data = raw.subarray(34, raw.length - 16);
  key = crypto.scryptSync(keyPhrase, salt, 32, { N: 1 << 14, r: 8, p: 1 });
} else if (magic === 'GRENC1') {
  iv = raw.subarray(6, 18);
  tag = raw.subarray(raw.length - 16);
  data = raw.subarray(18, raw.length - 16);
  key = crypto.createHash('sha256').update(keyPhrase).digest();
} else {
  console.error('Not an encrypted GREENROOM backup (missing GRENC header).');
  process.exit(1);
}
let plain;
try {
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv).setAuthTag(tag);
  plain = Buffer.concat([d.update(data), d.final()]);
} catch {
  console.error('Decryption failed — wrong key or corrupted file.');
  process.exit(1);
}
const out = outArg || file.replace(/\.enc$/, '');
fs.writeFileSync(out, plain);
console.log(`Decrypted to ${out} (${plain.length} bytes, format ${magic}). Open it with any SQLite browser.`);
