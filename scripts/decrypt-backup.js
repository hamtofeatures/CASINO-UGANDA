#!/usr/bin/env node
// Decrypt a GREENROOM backup created while AGRO_BACKUP_KEY was set:
//   node scripts/decrypt-backup.js data/backups/live-1730000000000.db.enc <AGRO_BACKUP_KEY> [out.db]
// Backups made without AGRO_BACKUP_KEY are plain .db files and need no tool.
'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');

const [file, keyPhrase, outArg] = process.argv.slice(2);
if (!file || !keyPhrase) {
  console.error('Usage: node scripts/decrypt-backup.js <backup.db.enc> <AGRO_BACKUP_KEY> [output.db]');
  process.exit(1);
}
const raw = fs.readFileSync(file);
if (raw.subarray(0, 6).toString() !== 'GRENC1') {
  console.error('Not an encrypted GREENROOM backup (missing GRENC1 header).');
  process.exit(1);
}
const iv = raw.subarray(6, 18);
const tag = raw.subarray(raw.length - 16);
const data = raw.subarray(18, raw.length - 16);
const key = crypto.createHash('sha256').update(keyPhrase).digest();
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
console.log(`Decrypted to ${out} (${plain.length} bytes). Open it with any SQLite browser.`);
