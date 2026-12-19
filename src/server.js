// Uganda Arena core API. Node 24+, no dependencies.
// Demo: ADMIN_KEY=long-random-secret node server.js   (REAL_MONEY=1 only once licensed)
const http = require('node:http');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const payoutMath = require('./payout');

const ADMIN_KEY = process.env.ADMIN_KEY;
if (!ADMIN_KEY || ADMIN_KEY.length < 16) throw new Error('Set ADMIN_KEY (16+ characters)');
if (/^['"]|['"]$/.test(ADMIN_KEY)) throw new Error('ADMIN_KEY is wrapped in quotes — remove them in your environment settings (Render/Dashboards add the quotes literally)');
const LIVE = process.env.REAL_MONEY !== '0';
const SIGNUP_BONUS = Math.max(0, Number(process.env.GR_SIGNUP_BONUS ?? 2000));
const DATA = process.env.DATA_DIR || 'data';
// Operator env — the same keys already configured on the AgroTrade deployment.
// Render's proxy always sets X-Forwarded-For, so trust it automatically there
// (RENDER_EXTERNAL_URL is injected into every Render service); otherwise an
// AGRO_ADMIN_IPS allowlist can never match behind the proxy.
const TRUST_PROXY = /^(1|true|yes)$/i.test(process.env.TRUST_PROXY || '') || !!process.env.RENDER_EXTERNAL_URL;
// cf-connecting-ip is only trusted behind Cloudflare itself, and only when the
// operator says so: on a direct Render URL any client can forge that header to
// dodge per-IP throttling and the admin IP allowlist.
const BEHIND_CLOUDFLARE = /^(1|true|yes)$/i.test(process.env.BEHIND_CLOUDFLARE || '');
const ADMIN_IPS = String(process.env.AGRO_ADMIN_IPS || '').split(',').map(s => s.trim()).filter(Boolean);
const ADMIN_PHRASE = String(process.env.AGRO_ADMIN_PHRASE || '');
if (ADMIN_IPS.length && !TRUST_PROXY && !process.env.RENDER_EXTERNAL_URL) console.warn('[admin] AGRO_ADMIN_IPS is set but TRUST_PROXY is off — behind a proxy every request shares the proxy IP and will be rejected. Set TRUST_PROXY=1.');
const AUDIT_WEBHOOK = String(process.env.AGRO_AUDIT_WEBHOOK || '');
const BACKUP_KEY = String(process.env.AGRO_BACKUP_KEY || '');
require('node:fs').mkdirSync(DATA, { recursive: true });
// Separate files so demo credits can never turn into real money.
const db = new DatabaseSync(`${DATA}/${LIVE ? 'arena-live.db' : 'arena-demo.db'}`);
db.exec('PRAGMA journal_mode=WAL;');
db.exec('PRAGMA busy_timeout=5000;');
if (LIVE && !BACKUP_KEY) console.warn('[backup] AGRO_BACKUP_KEY is not set — database backups (password hashes, sessions, payments) are written UNENCRYPTED. Set AGRO_BACKUP_KEY before going live.');
const fs = require('node:fs');
const pages = { '/': 'index.html', '/practice.html': 'practice.html', '/showcase.html': 'showcase.html', '/admin.html': 'admin.html', '/admin': 'admin.html' };
const JS = { '/app.js': 'app.js', '/game-bindings.js': 'game-bindings.js', '/qr.js': 'qr.js',
  '/theme.js': 'theme.js', '/theme-admin.js': 'theme-admin.js', '/act.js': 'act.js', '/admin-app.js': 'admin-app.js',
  '/vendor/tailwind-3.4.16.js': 'vendor/tailwind-3.4.16.js', '/vendor/three-r128.min.js': 'vendor/three-r128.min.js',
  '/vendor/confetti-1.9.3.min.js': 'vendor/confetti-1.9.3.min.js' };
const PWA = {
  '/manifest.json': ['manifest.json', 'application/manifest+json; charset=utf-8'],
  '/sw.js': ['sw.js', 'text/javascript; charset=utf-8'],
  '/icon.svg': ['icon.svg', 'image/svg+xml'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
};
const tries = new Map();
const LICENCE = process.env.LICENCE_NUMBER;
if (LIVE && !LICENCE) throw new Error('Real-money mode (the default) needs LICENCE_NUMBER. Set it, or set REAL_MONEY=0 for demo credits');
function throttle(key, max) {
  const now = Date.now();
  let t = tries.get(key);
  if (!t || now - t.at > 900000) tries.set(key, (t = { n: 0, at: now }));
  ++t.n;
  need(t.n <= max, 'Too many attempts. Wait 15 minutes.', 429);
  return t.n;
}
// Accounts are name-based now: stored (trimmed, lowercased) in the legacy
// users.phone column so old SQLite databases keep working without a migration.
const cleanName = v => String(v || '').replace(/[^\w .\-]/g, '').trim().replace(/\s+/g, ' ');
const normName = v => cleanName(v).toLowerCase();
const validName = n => n.length >= 2 && n.length <= 40;
// Names players must not be able to claim: they read as official accounts.
const RESERVED_NAMES = new Set(['admin', 'administrator', 'moderator', 'support', 'help', 'staff',
  'system', 'security', 'greenroom', 'casino', 'bank', 'banker', 'treasury', 'owner', 'official', 'house']);
const reservedName = n => RESERVED_NAMES.has(n) || RESERVED_NAMES.has(n.replace(/\s+/g, ''));
setInterval(() => { // evict expired throttle entries so the map cannot grow forever
  const now = Date.now();
  for (const [k, t] of tries) if (now - t.at > 900000) tries.delete(k);
}, 3600000).unref();
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const scryptP = promisify(crypto.scrypt); // async so a burst of logins never blocks the event loop
const hashPw = (pw, salt) => scryptP(String(pw).slice(0, 128), salt, 32).then(b => b.toString('hex'));
const pwOk = async (pw, salt, hash) => { // timing-safe hash comparison for stored passwords
  try { return crypto.timingSafeEqual(Buffer.from(await hashPw(pw, salt)), Buffer.from(hash)); } catch { return false; }
};
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, phone TEXT UNIQUE, salt TEXT, hash TEXT, dob TEXT, verified INT DEFAULT 0, token TEXT);
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, user INT, amount INT, type TEXT, ref TEXT UNIQUE, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY, user INT, kind TEXT, amount INT, detail TEXT, status TEXT DEFAULT 'pending', UNIQUE(kind, detail));
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user INT, expires INT);
CREATE TABLE IF NOT EXISTS limits(user INT PRIMARY KEY, excluded_until INT DEFAULT 0, daily INT DEFAULT 500000);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, action TEXT, detail TEXT, ip TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY, game TEXT, stake INT, p1 INT, p2 INT, r1 INT, r2 INT, status TEXT DEFAULT 'open');
CREATE TABLE IF NOT EXISTS leagues(id INTEGER PRIMARY KEY, tier INT, entry INT, size INT, status TEXT DEFAULT 'open', starts_at INT, ends_at INT, expires INT, creator INT);
CREATE TABLE IF NOT EXISTS league_members(league_id INT, user INT, score INT DEFAULT 0, wins INT DEFAULT 0, losses INT DEFAULT 0, games INT DEFAULT 0, streak INT DEFAULT 0, fastest_ms INT, activity INT DEFAULT 0, PRIMARY KEY(league_id, user));
`);

try { db.exec('ALTER TABLE users ADD COLUMN tier INT DEFAULT 1'); } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN avatar TEXT DEFAULT ''"); } catch {}
const AVATAR_IDS = ['lion', 'crown', 'crane', 'gorilla', 'rocket', 'diamond', 'tiger', 'dice', 'trophy', 'flame', 'star', 'chip'];
try { db.exec('ALTER TABLE matches ADD COLUMN created INT DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE leagues ADD COLUMN expires INT'); } catch {}
try { db.exec("ALTER TABLE matches ADD COLUMN state TEXT DEFAULT '{}'"); } catch {}
try { db.exec('ALTER TABLE matches ADD COLUMN turn INT'); } catch {}
try { db.exec('ALTER TABLE matches ADD COLUMN winner INT'); } catch {}
try { db.exec('ALTER TABLE matches ADD COLUMN turn_deadline INT DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE matches ADD COLUMN touched INT DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE users ADD COLUMN created INT DEFAULT 0'); } catch {}
try { db.exec("ALTER TABLE users ADD COLUMN reg_ip TEXT DEFAULT ''"); } catch {}
// Per-game Open/Close switch controlled live from /admin.html
db.exec("CREATE TABLE IF NOT EXISTS game_flags(game TEXT PRIMARY KEY, enabled INT DEFAULT 1, note TEXT DEFAULT '', updated_at INT DEFAULT 0)");
const ALL_GAMES = [
  ['crash', 'Casino'], ['dice', 'Casino'], ['slots', 'Casino'], ['roulette', 'Casino'], ['blackjack', 'Casino'], ['poker', 'Casino'],
  ['lotto', 'Ugandan'], ['keno', 'Ugandan'], ['numbers', 'Ugandan'], ['omweso', 'Ugandan (3D Skill)'],
  ['matatu', '3D Skill'], ['drafts', '3D Skill'], ['chess', '3D Skill'], ['ludo', '3D Skill'], ['pool', '3D Skill'],
];
for (const [g] of ALL_GAMES) {
  db.prepare("INSERT OR IGNORE INTO game_flags(game,enabled,note,updated_at) VALUES(?,1,'',?)").run(g, Date.now());
}
const isGameOpen = g => {
  const row = db.prepare('SELECT enabled FROM game_flags WHERE game=?').get(String(g || '').toLowerCase());
  return !row || row.enabled !== 0;
};
const needGameOpen = g => {
  if (!isGameOpen(g)) {
    const row = db.prepare('SELECT note FROM game_flags WHERE game=?').get(String(g || '').toLowerCase());
    fail((row && row.note) ? `${g} is closed: ${row.note}` : `${g} is temporarily closed`, 403);
  }
};
// Backfill the 2,000 UGX signup bonus for existing accounts that never received it.
// Idempotent via ledger.ref UNIQUE constraint; bonus plays games/matches but cannot
// be withdrawn until the player makes a real deposit (enforced in greenroom.js).
if (SIGNUP_BONUS) {
  for (const u of db.prepare('SELECT id FROM users').all()) {
    db.prepare("INSERT OR IGNORE INTO ledger(user,amount,type,ref) VALUES(?,?,'bonus',?)")
      .run(u.id, SIGNUP_BONUS, `signup:${u.id}`);
  }
}

const get = (q, ...a) => db.prepare(q).get(...a);
const all = (q, ...a) => db.prepare(q).all(...a);
const run = (q, ...a) => db.prepare(q).run(...a);
const fail = (msg, code = 400) => { throw Object.assign(new Error(msg), { code }); };
const need = (ok, msg, code) => ok || fail(msg, code);
const balance = u => get('SELECT COALESCE(SUM(amount),0) b FROM ledger WHERE user=?', u).b;
const post = (u, amount, type, ref) => run('INSERT INTO ledger(user,amount,type,ref) VALUES(?,?,?,?)', u, amount, type, ref);
const money = n => (Number.isSafeInteger(n) && n >= 1000 && n <= 5_000_000 ? n : fail('Amount must be UGX 1,000 to 5,000,000'));
const GAMES = ['omweso', 'drafts', 'chess', 'ludo', 'matatu', 'pool'];
// Server-authoritative rules engines. A staked game is only open in live mode
// when its engine is here: the server owns the board, validates every move
// and decides the result — the client can no longer report its own win.
const ENGINES = { drafts: require('./engines/drafts'), matatu: require('./engines/matatu'), omweso: require('./engines/omweso') };
const TURN_MS = Number(process.env.TURN_MS) || 2 * 60e3; // server-side per-turn clock for engine matches
// Engines may set their own pace (omweso relays fast at 30s); the default clock
// covers the rest.
const turnMs = game => (ENGINES[game] && ENGINES[game].TURN_MS) || TURN_MS;
// Weekly competitive leagues: entry fee is preset per tier; players only enter
// leagues at their current tier and climb (or drop) by finishing top or bottom.
const TIERS = { 1: { name: 'Bronze', entry: 2000 }, 2: { name: 'Silver', entry: 5000 }, 3: { name: 'Gold', entry: 20000 }, 4: { name: 'Diamond', entry: 50000 } };
const LEAGUE_SIZES = [2, 4, 8, 16];
const _ld = Number(process.env.LEAGUE_DAYS);
const LEAGUE_DAYS = Number.isFinite(_ld) && _ld >= 0 ? _ld : 7;

function login(u) {
  const token = crypto.randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE user=? OR expires<?', u, Date.now()); // one session per account
  run('INSERT INTO sessions VALUES(?,?,?)', sha(token), u, Date.now() + 43200000);
  return { token };
}

const limits = u => get('SELECT * FROM limits WHERE user=?', u) || { excluded_until: 0, daily: 500000 };
const canPlay = u => {
  need(limits(u).excluded_until < Date.now(), 'You are self-excluded or suspended', 403);
  // Daily LOSS limit (the same limit.daily that caps deposits): rolling 24h net
  // over stakes, wins, prizes and stake refunds. Losing more than the limit
  // pauses wagered play until the window rolls off. Withdrawals are unaffected.
  const net = get(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user=? AND at>datetime('now','-1 day')
    AND (type IN ('stake','casino_stake','dice_stake','league_entry','refund')
      OR type='win' OR type LIKE '%\\_win' ESCAPE '\\' OR type='league_prize')`, u).s;
  need(net > -limits(u).daily, 'Daily loss limit reached — take a break, your limit resets in 24 hours', 403);
};
const exclude = (u, days) => {
  need(Number.isInteger(days) && days >= 1 && days <= 3650, 'Days must be 1 to 3650');
  run('INSERT INTO limits(user,excluded_until) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET excluded_until=MAX(excluded_until,excluded.excluded_until)', u, Date.now() + days * 86400000);
};

// GREENROOM's own crypto cashier: deposits, withdrawals, compliance and tax.
const gr = require('./payments/greenroom')({ db, post, need, money, balance, canPlay, limits, live: LIVE });

// League standings: score, then wins, then fastest win, then activity.
const leagueRanks = id => all(
  `SELECT m.*, u.phone AS name FROM league_members m JOIN users u ON u.id=m.user
   WHERE m.league_id=? ORDER BY m.score DESC, m.wins DESC, COALESCE(m.fastest_ms, 9e15) ASC, m.games DESC, m.activity DESC`, id);
// Entry/refund ledger refs carry a nonce: ledger.ref is UNIQUE, and players may
// leave an open league and rejoin it (or be refunded by more than one path).
const leagueRef = (kind, lid, uid) => `${kind}:${lid}:${uid}:${crypto.randomBytes(3).toString('hex')}`;
function settleLeagues() { // pot = size * entry; 10% rake; the rest goes 50/30/20 to the top 3
  for (const l of all("SELECT * FROM leagues WHERE status='running' AND ends_at<=?", Date.now())) {
    const ranks = leagueRanks(l.id);
    // A week where nobody played a single game is void: every entry is refunded
    // and tiers stay untouched — an idle player never wins by default.
    if (ranks.length && ranks.every(r => r.games === 0)) {
      for (const r of ranks) post(r.user, l.entry, 'refund', leagueRef('league_refund', l.id, r.user));
      run("UPDATE leagues SET status='voided' WHERE id=?", l.id);
      continue;
    }
    const netPot = Math.floor(l.size * l.entry * 0.9);
    const splits = l.size >= 3 ? [0.5, 0.3, 0.2] : l.size === 2 ? [0.7, 0.3] : [1];
    const prizes = splits.map(p => Math.floor(netPot * p));
    // Tied standings (same score, wins, games and activity) pool their prize
    // positions and split them equally — SQLite row order must never decide it.
    const key = r => `${r.score}|${r.wins}|${r.games}|${r.activity}`;
    let i = 0;
    while (i < Math.min(ranks.length, prizes.length)) {
      let j = i;
      while (j + 1 < ranks.length && j + 1 < prizes.length && key(ranks[j + 1]) === key(ranks[i])) j++;
      const pool = prizes.slice(i, j + 1).reduce((a, b) => a + b, 0);
      const share = Math.floor(pool / (j - i + 1));
      let rem = pool - share * (j - i + 1);
      for (let k = i; k <= j; k++) {
        const pay = share + (rem > 0 ? 1 : 0);
        if (rem > 0) rem--;
        if (pay > 0) post(ranks[k].user, pay, 'league_prize', `league_prize:${l.id}:${k + 1}`);
      }
      i = j + 1;
    }
    const moves = l.size >= 6 ? 2 : 1;
    // Promotion only for players who actually scored — a 0-score co-leader at
    // the top of an unplayed tier never climbs on a tie.
    ranks.slice(0, moves).forEach(r => { if (r.score > 0) run('UPDATE users SET tier=MIN(tier+1,4) WHERE id=?', r.user); });
    ranks.slice(-moves).forEach(r => run('UPDATE users SET tier=MAX(tier-1,1) WHERE id=?', r.user));
    run("UPDATE leagues SET status='settled' WHERE id=?", l.id);
  }
  for (const l of all("SELECT * FROM leagues WHERE status='open' AND expires<=?", Date.now())) {
    for (const m of all('SELECT user FROM league_members WHERE league_id=?', l.id)) // never lock entries in a league that never filled
      post(m.user, l.entry, 'refund', leagueRef('league_refund', l.id, m.user));
    run("UPDATE leagues SET status='expired' WHERE id=?", l.id);
  }
}
// The request handler already runs inside BEGIN IMMEDIATE; the timer sweeps on its own.
let inRequestTx = false;
function sweepLeagues() {
  if (inRequestTx) return settleLeagues();
  db.exec('BEGIN IMMEDIATE');
  try { settleLeagues(); db.exec('COMMIT'); } catch (e) { db.exec('ROLLBACK'); throw e; }
}

// Register/login run their password-hashing awaits BEFORE any write
// transaction opens: an await inside the shared connection's BEGIN IMMEDIATE
// would let a concurrent request hit SQLite while a transaction is still open.
async function registerAccount(b, ip) {
  const name = normName(b.name || b.phone);
  need(validName(name), 'Name must be 2 to 40 characters (letters, numbers, spaces, _ . -)');
  need(!reservedName(name), 'That name is reserved — choose another');
  const pw = String(b.password || '');
  need(pw.length >= 8 && pw.length <= 128, 'Password needs 8 to 128 characters');
  // Required in real-money mode (the 18+ check and the admin verification
  // queue both need real age data); validated-but-optional in demo mode.
  need(!LIVE || (typeof b.dob === 'string' && b.dob), 'Date of birth is required (YYYY-MM-DD)');
  let dob = null;
  if (b.dob) {
    need(typeof b.dob === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.dob), 'Date of birth must be YYYY-MM-DD');
    const d = new Date(b.dob + 'T00:00:00Z');
    const age = (Date.now() - d.getTime()) / (365.25 * 24 * 3600e3);
    need(!isNaN(d.getTime()) && age >= 18 && age < 120, 'You must be 18 or older to register');
    dob = b.dob;
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPw(pw, salt);
  db.exec('BEGIN IMMEDIATE');
  try {
    need(!get('SELECT 1 FROM users WHERE LOWER(phone)=?', name), 'Name already registered');
    // Bonus farming guard (real-money only): at most GR_SIGNUP_BONUS_PER_IP
    // bonuses per IP per 24h. Demo mode stays unrestricted for testing.
    let bonus = SIGNUP_BONUS;
    if (SIGNUP_BONUS && LIVE) {
      const recent = get('SELECT COUNT(*) n FROM users WHERE reg_ip=? AND created>?', ip, Date.now() - 86400000).n;
      const cap = Math.max(1, Number(process.env.GR_SIGNUP_BONUS_PER_IP) || 3);
      if (recent >= cap) bonus = 0;
    }
    const id = run('INSERT INTO users(phone,salt,hash,dob,created,reg_ip) VALUES(?,?,?,?,?,?)', name, salt, hash, dob, Date.now(), ip || '').lastInsertRowid;
    if (bonus) post(id, bonus, 'bonus', `signup:${id}`);
    if (!LIVE) { post(id, 50000, 'demo_credit', `welcome:${id}`); run('UPDATE users SET verified=1 WHERE id=?', id); }
    const out = login(id);
    db.exec('COMMIT');
    return out;
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
async function loginAccount(b, ip) {
  const name = normName(b.name || b.phone);
  // Guess slots are consumed BEFORE the (async) hash and refunded on success.
  // Counting only failures would let a burst of parallel requests all pass the
  // gate before any of them records a failure; consuming up front means only
  // the first `max` concurrent attempts ever reach verification, and once the
  // caps are hit every attempt — correct password included — gets 429.
  const kIp = `loginfail:${name}:${ip}`, kName = `loginfail:${name}`;
  throttle(kIp, 10); // one attacker cannot lock a victim out from their own device
  // Per-account cap: the anti-DoS / anti-brute-force trade-off. 100 per 15 min
  // still limits distributed guessing to ~9,600/day per account (impractical
  // against 8+ char passwords) while needing 100 wrong guesses — not 30 — to
  // lock a victim's name for 15 minutes.
  throttle(kName, 100);
  const u = get('SELECT * FROM users WHERE LOWER(phone)=?', name);
  // A dummy hash on unknown names keeps the response time level.
  const ok = u ? await pwOk(String(b.password || ''), u.salt, u.hash)
    : await hashPw(String(b.password || ''), '00').then(() => false);
  need(ok, 'Wrong name or password', 401);
  tries.delete(kIp); // a correct login refunds the slots it consumed
  tries.delete(kName);
  db.exec('BEGIN IMMEDIATE');
  try { const out = login(u.id); db.exec('COMMIT'); return out; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

async function changePassword(u, b) { // hashing awaits before the tx, like register/login
  const pw = String(b.newPassword || '');
  need(pw.length >= 8 && pw.length <= 128, 'New password needs 8 to 128 characters');
  need(await pwOk(String(b.currentPassword || ''), u.salt, u.hash), 'Current password is wrong', 403);
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = await hashPw(pw, salt);
  db.exec('BEGIN IMMEDIATE');
  try {
    // Revoking every session in the same transaction kicks out any stolen token.
    // The requester is logged back in below with a fresh session token.
    run('DELETE FROM sessions WHERE user=?', u.id);
    const out = login(u.id);
    run('UPDATE users SET salt=?, hash=? WHERE id=?', salt, hash, u.id);
    db.exec('COMMIT');
    return out;
  }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}

const open = {
  'GET /config': () => ({ assets: LIVE && gr.enabled ? gr.assets : [], live: LIVE, licence: LIVE ? LICENCE : null, rate: LIVE && gr.enabled ? gr.rate : null, chargePct: Math.round(payoutMath.RAKE * 100) }),
  'GET /games/status': () => {
    const flags = {};
    for (const r of all('SELECT game, enabled, note FROM game_flags')) flags[r.game] = { enabled: !!r.enabled, note: r.note || '' };
    return { flags };
  },
};

const player = {
  'POST /logout': (b, u) => { run('DELETE FROM sessions WHERE user=?', u.id); return { ok: true }; },
  'POST /exclude': (b, u) => { exclude(u.id, b.days); return { status: 'excluded' }; },
  'POST /limit': (b, u) => { // players can only lower their own limit
    need(Number.isSafeInteger(b.daily) && b.daily >= 0 && b.daily <= limits(u.id).daily, 'You can only lower your limit');
    run('INSERT INTO limits(user,daily) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET daily=excluded.daily', u.id, b.daily);
    return { status: 'limit saved' };
  },
  'GET /me': (b, u) => {
    // Session net counts only game ledger rows since `since` (UTC, SQL format),
    // so deposits and withdrawals never show up as winnings or losses.
    const gameTypes = `type IN ('stake','casino_stake','dice_stake','league_entry','refund') OR type='win' OR type LIKE '%\\_win' ESCAPE '\\' OR type='league_prize'`;
    const since = typeof b.since === 'string' && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(b.since) ? b.since : null;
    return { id: u.id, name: u.phone, phone: u.phone, avatar: u.avatar || '', tier: u.tier || 1, verified: !!u.verified, balance: balance(u.id),
      sessionNet: since ? get(`SELECT COALESCE(SUM(amount),0) s FROM ledger WHERE user=? AND at>=? AND (${gameTypes})`, u.id, since).s : null,
      ledger: all('SELECT amount,type,at FROM ledger WHERE user=? ORDER BY id DESC LIMIT 50', u.id) };
  },
  'GET /profile': (b, u) => { // everything the Profile screen shows, from data already tracked
    const winTypes = `type='win' OR type LIKE '%\\_win' ESCAPE '\\' OR type='league_prize'`;
    const stakeTypes = `type IN ('stake','casino_stake','dice_stake','league_entry')`;
    const lim = limits(u.id);
    return {
      id: u.id, name: u.phone, avatar: u.avatar || '', tier: u.tier || 1, verified: !!u.verified,
      joined: get('SELECT MIN(at) j FROM ledger WHERE user=?', u.id).j || null,
      rounds: get(`SELECT COUNT(*) n FROM ledger WHERE user=? AND (${stakeTypes})`, u.id).n,
      wins: get(`SELECT COUNT(*) n FROM ledger WHERE user=? AND amount>0 AND (${winTypes})`, u.id).n,
      biggest: get(`SELECT COALESCE(MAX(amount),0) m FROM ledger WHERE user=? AND (${winTypes})`, u.id).m,
      dailyLimit: lim.daily,
      excludedUntil: lim.excluded_until || 0,
      sessions: get('SELECT COUNT(*) n FROM sessions WHERE user=? AND expires>?', u.id, Date.now()).n,
    };
  },
  'POST /profile/avatar': (b, u) => {
    const id = String(b.avatar || '').trim().toLowerCase();
    need(AVATAR_IDS.includes(id), 'Choose a valid avatar');
    run('UPDATE users SET avatar=? WHERE id=?', id, u.id);
    return { ok: true, avatar: id };
  },
  'POST /profile/name': (b, u) => {
    const name = normName(b.name);
    need(validName(name), 'Name must be 2 to 40 characters (letters, numbers, spaces, _ . -)');
    need(!get('SELECT 1 FROM users WHERE LOWER(phone)=? AND id!=?', name, u.id), 'Name already registered');
    run('UPDATE users SET phone=? WHERE id=?', name, u.id);
    return { ok: true, name };
  },
  'POST /logout/all': (b, u) => { run('DELETE FROM sessions WHERE user=?', u.id); return { ok: true }; },
  // The old demo POST /dice (1-100, flat 1.9x) was removed — POST /play/dice
  // is the only dice route, using src/payout.js and the crypto RNG.
  // Wagered games are solo rounds against the built-in CPU. The stake is taken
  // up front; a win pays 90% of the pot, a draw refunds, a loss keeps the stake.
  // Offline in real-money mode until round outcomes are verified server-side.
  'POST /solo/create': (b, u) => {
    need(!LIVE, 'Wagered rounds are paused while outcomes are verified — free practice stays open', 403);
    canPlay(u.id);
    need(u.verified, 'ID verification required', 403);
    need(GAMES.includes(b.game), 'Unknown game');
    const stake = money(b.stake);
    need(balance(u.id) >= stake, 'Insufficient balance');
    const id = run("INSERT INTO matches(game,stake,p1,p2,status,created) VALUES(?,?,?,0,'playing',?)", b.game, stake, u.id, Date.now()).lastInsertRowid;
    post(u.id, -stake, 'stake', `stake:${id}:${u.id}`);
    return { id };
  },
  'POST /solo/result': (b, u) => {
    need(!LIVE, 'Wagered rounds are paused while outcomes are verified — free practice stays open', 403);
    canPlay(u.id);
    const m = get("SELECT * FROM matches WHERE id=? AND p1=? AND p2=0 AND status='playing'", b.id, u.id);
    need(m, 'Round not found');
    need(['win', 'loss', 'draw'].includes(b.outcome), 'Invalid outcome');
    const payout = b.outcome === 'win' ? Math.floor(m.stake * 2 * 0.9) : b.outcome === 'draw' ? m.stake : 0;
    if (payout) post(u.id, payout, b.outcome === 'win' ? 'win' : 'refund', `${b.outcome}:${m.id}`);
    run("UPDATE matches SET status='settled' WHERE id=?", m.id);
    // Feed the round into the player's running league: wins, losses, speed,
    // streaks and activity all shape the weekly standings.
    const lm = get(`SELECT m.* FROM league_members m JOIN leagues l ON l.id=m.league_id WHERE m.user=? AND l.status='running'`, u.id);
    if (lm) {
      const dur = m.created ? Date.now() - m.created : 0;
      const games = lm.games + 1;
      const streak = b.outcome === 'win' ? lm.streak + 1 : 0;
      const speed = b.outcome === 'win' && dur > 0 ? (dur <= 60000 ? 2 : dur <= 180000 ? 1 : 0) : 0;
      const fastest = b.outcome === 'win' && dur > 0 ? (lm.fastest_ms == null ? dur : Math.min(lm.fastest_ms, dur)) : lm.fastest_ms;
      const activity = Math.min(lm.activity + (games % 5 === 0 ? 1 : 0), 5);
      const actBonus = activity > lm.activity ? 1 : 0; // engagement points stop at the cap too
      const score = Math.max(0, lm.score
        + (b.outcome === 'win' ? 3 + speed + Math.min(streak, 3) : b.outcome === 'loss' ? -1 : 0)
        + actBonus);
      run('UPDATE league_members SET score=?, wins=wins+?, losses=losses+?, games=?, streak=?, fastest_ms=?, activity=? WHERE league_id=? AND user=?',
        score, b.outcome === 'win' ? 1 : 0, b.outcome === 'loss' ? 1 : 0, games, streak, fastest, activity, lm.league_id, u.id);
    }
    return { status: 'settled', payout };
  },
  'POST /solo/cancel': (b, u) => {
    need(!LIVE, 'Wagered rounds are paused while outcomes are verified — free practice stays open', 403);
    const m = get("SELECT * FROM matches WHERE id=? AND p1=? AND p2=0 AND status='playing'", b.id, u.id);
    need(m, 'Cannot cancel');
    post(u.id, m.stake, 'refund', `refund:${m.id}:${u.id}`);
    run("UPDATE matches SET status='cancelled' WHERE id=?", m.id);
    return { ok: true };
  },
  'GET /match/mine': (b, u) => {
    const active = get(
      `SELECT m.id, m.game, m.stake, m.p1, m.p2, m.status, m.created,
              u1.phone AS p1_name, u2.phone AS p2_name
       FROM matches m
       LEFT JOIN users u1 ON u1.id=m.p1
       LEFT JOIN users u2 ON u2.id=m.p2
       WHERE m.status IN ('open','playing') AND (m.p1=? OR m.p2=?)
       ORDER BY m.id DESC LIMIT 1`, u.id, u.id);
    const openList = all(
      `SELECT m.id, m.game, m.stake, m.created, u1.phone AS host
       FROM matches m JOIN users u1 ON u1.id=m.p1
       WHERE m.status='open' AND m.p2 IS NULL AND m.p1!=?
       ORDER BY m.id DESC LIMIT 20`, u.id);
    return { active: active || null, open: openList, games: GAMES };
  },
  'POST /match/find': (b, u) => {
    canPlay(u.id);
    const game = String(b.game || '').toLowerCase();
    need(GAMES.includes(game), 'Unknown game');
    // Staked PvP needs a server-side rules engine: without one the client
    // could report its own win. Engine games (drafts) are open; the rest stay
    // paused until their engines ship (docs/MATATU-1v1-DESIGN.md).
    need(!LIVE || ENGINES[game], `${game} matches are paused until their server-side rules engine is live`, 503);
    // Signup-bonus laundering guard: in real-money mode a paid PvP match can
    // only be entered by an account that has funded itself at least once.
    // Otherwise colluding fresh accounts could shuttle bonus credits into one
    // balance and unlock withdrawal with a single minimum deposit.
    if (LIVE) need(get("SELECT 1 FROM ledger WHERE user=? AND type='deposit' AND amount>0 LIMIT 1", u.id), 'Make your first deposit before entering paid matches');
    needGameOpen(game);
    const stake = money(Math.floor(Number(b.stake) || 1000));
    // Matatu comes in three rule sets (see docs/MATATU-1v1-DESIGN.md). Players
    // only ever meet inside the same variant; anything else keeps draft44.
    const M = ENGINES[game];
    const variant = game === 'matatu' && M.VARIANT_IDS.includes(b.variant) ? b.variant : (game === 'matatu' ? 'draft44' : undefined);
    // Omweso opens either classic (4 seeds per back-row pit) or balanced
    // (2 everywhere); players only ever meet inside the same opening.
    const setup = game === 'omweso' ? (b.setup === 'balanced' ? 'balanced' : 'classic') : undefined;
    const existing = get("SELECT id, status, game, stake FROM matches WHERE status IN ('open','playing') AND (p1=? OR p2=?) LIMIT 1", u.id, u.id);
    need(!existing, 'You already have an active or waiting match');
    need(balance(u.id) >= stake, 'Insufficient balance — deposit or use your bonus');
    const engArg = game === 'matatu' ? variant : setup;
    const waiting = game === 'matatu'
      ? get("SELECT * FROM matches WHERE status='open' AND p2 IS NULL AND game=? AND stake=? AND COALESCE(json_extract(state,'$.variant'),'draft44')=? AND p1!=? ORDER BY id ASC LIMIT 1", game, stake, variant, u.id)
      : game === 'omweso'
        ? get("SELECT * FROM matches WHERE status='open' AND p2 IS NULL AND game=? AND stake=? AND COALESCE(json_extract(state,'$.setup'),'classic')=? AND p1!=? ORDER BY id ASC LIMIT 1", game, stake, setup, u.id)
        : get("SELECT * FROM matches WHERE status='open' AND p2 IS NULL AND game=? AND stake=? AND p1!=? ORDER BY id ASC LIMIT 1", game, stake, u.id);
    if (waiting) {
      const joined = run("UPDATE matches SET p2=?, status='playing', touched=? WHERE id=? AND status='open' AND p2 IS NULL", u.id, Date.now(), waiting.id);
      need(joined.changes, 'Someone else just took that match');
      if (M) {
        let st0 = {};
        try { st0 = JSON.parse(waiting.state || '{}'); } catch {}
        if (!st0.engine) st0 = { ...M.create(engArg), engine: game, ...(game === 'matatu' ? { variant } : {}), moves: [] };
        run('UPDATE matches SET state=?, turn=?, turn_deadline=? WHERE id=?', JSON.stringify(st0), waiting.p1, Date.now() + turnMs(waiting.game), waiting.id);
      }
      post(u.id, -stake, 'stake', `match_stake:${waiting.id}:${u.id}`);
      const opp = get('SELECT phone FROM users WHERE id=?', waiting.p1);
      return { id: waiting.id, status: 'playing', game, stake, ...(game === 'matatu' ? { variant } : {}), ...(game === 'omweso' ? { setup } : {}), opponent: opp ? opp.phone : 'Player' };
    }
    const state0 = M ? JSON.stringify({ ...M.create(engArg), engine: game, ...(game === 'matatu' ? { variant } : {}), moves: [] }) : '{}';
    const id = Number(run("INSERT INTO matches(game,stake,p1,p2,status,created,touched,state,turn) VALUES(?,?,?,NULL,'open',?,?,?,?)", game, stake, u.id, Date.now(), Date.now(), state0, u.id).lastInsertRowid);
    post(u.id, -stake, 'stake', `match_stake:${id}:${u.id}`);
    return { id, status: 'open', game, stake, ...(game === 'matatu' ? { variant } : {}), ...(game === 'omweso' ? { setup } : {}) };
  },
  'GET /match/state': (b, u) => {
    const m = get('SELECT * FROM matches WHERE id=? AND (p1=? OR p2=?)', Number(b.id), u.id, u.id);
    need(m, 'Match not found', 404);
    let state = {};
    try { state = JSON.parse(m.state || '{}'); } catch {}
    const out = { id: m.id, game: m.game, stake: m.stake, p1: m.p1, p2: m.p2, status: m.status, turn: m.turn || m.p1, winner: m.winner || null, state };
    const eng = ENGINES[m.game];
    out.youAre = u.id === m.p1 ? 1 : 2;
    if (eng && eng.view) {
      // Hidden-information engine (matatu): a player only ever receives their
      // own hand plus public counts — never the deck or the opponent's cards.
      out.state = eng.view(state, out.youAre);
      out.turnDeadline = m.turn_deadline || 0;
      out.legal = m.status === 'playing' && state.t === out.youAre ? eng.legalMoves(state) : [];
      return out;
    }
    if (eng && Array.isArray(state.b)) {
      out.youAre = u.id === m.p1 ? 1 : 2;
      out.turnDeadline = m.turn_deadline || 0;
      out.legal = m.status === 'playing' ? eng.legalMoves(state) : [];
      const mv = state.moves || [];
      state.moves = mv.slice(-12);
    }
    return out;
  },
  'POST /match/move': (b, u) => {
    const m = get("SELECT * FROM matches WHERE id=? AND status='playing' AND (p1=? OR p2=?)", Number(b.id), u.id, u.id);
    need(m, 'Match not active');
    const curTurn = m.turn || m.p1;
    need(curTurn === u.id, 'Not your turn');
    let state = {};
    try { state = JSON.parse(m.state || '{}'); } catch {}
    const eng = ENGINES[m.game];
    if (eng && eng.view) {
      // Hidden-information engine (matatu): intents only, server decides.
      const player = u.id === m.p1 ? 1 : 2;
      const r = eng.applyMove(state, b.move || {}, player);
      need(!r.error, r.error || 'Illegal move');
      state = { ...r.state, engine: m.game };
      const log = Array.isArray(state.moves) ? state.moves : [];
      log.push({ by: u.id, move: b.move, at: Date.now() });
      state.moves = log.slice(-200);
      const done = r.result || null;
      const nextTurn = state.t === 1 ? m.p1 : m.p2;
      run('UPDATE matches SET state=?, turn=?, touched=?, turn_deadline=? WHERE id=?', JSON.stringify(state), nextTurn, Date.now(), done ? 0 : Date.now() + turnMs(m.game), m.id);
      // A winner of 0 (or none) is a draw — omweso's annulled never-ending
      // relay — and settles through the refund path like any timeout draw.
      const settled = done ? settleMatch(m, done.winner === 1 ? m.p1 : done.winner === 2 ? m.p2 : null) : null;
      return { ok: true, turn: nextTurn, result: done, settled, moveCount: state.moves.length };
    }
    if (eng && Array.isArray(state.b)) {
      // Server-authoritative path: the engine owns the board and the result.
      const player = u.id === m.p1 ? 1 : 2;
      const from = Number(b.move && b.move.from), to = Number(b.move && b.move.to);
      need(Number.isInteger(from) && Number.isInteger(to), 'Send a {from,to} move');
      const r = eng.applyMove(state, { from, to }, player);
      need(!r.error, r.error || 'Illegal move');
      state = { ...r.state, engine: m.game };
      const log = Array.isArray(state.moves) ? state.moves : [];
      log.push({ by: u.id, move: { from, to }, at: Date.now() });
      state.moves = log.slice(-200);
      const done = r.result || null;
      const nextTurn = state.mid != null ? u.id : (state.t === 1 ? m.p1 : m.p2);
      run('UPDATE matches SET state=?, turn=?, touched=?, turn_deadline=? WHERE id=?', JSON.stringify(state), nextTurn, Date.now(), done ? 0 : Date.now() + turnMs(m.game), m.id);
      const settled = done ? settleMatch(m, done.winner === 0 ? null : done.winner === 1 ? m.p1 : m.p2) : null;
      return { ok: true, turn: nextTurn, result: done, settled, moveCount: state.moves.length };
    }
    const moves = Array.isArray(state.moves) ? state.moves : [];
    moves.push({ by: u.id, move: b.move, at: Date.now() });
    state.moves = moves.slice(-200);
    if (b.board !== undefined) state.board = b.board;
    const nextTurn = u.id === m.p1 ? m.p2 : m.p1;
    run('UPDATE matches SET state=?, turn=?, touched=? WHERE id=?', JSON.stringify(state), nextTurn, Date.now(), m.id);
    return { ok: true, turn: nextTurn, moveCount: state.moves.length };
  },
  'POST /match/forfeit': (b, u) => {
    const m = get("SELECT * FROM matches WHERE id=? AND status='playing' AND (p1=? OR p2=?)", Number(b.id), u.id, u.id);
    need(m, 'Match not active');
    const winner = u.id === m.p1 ? m.p2 : m.p1;
    const s = settleMatch(m, winner);
    return { status: 'settled', winner, payout: s ? s.payout : null };
  },
  'POST /match/cancel': (b, u) => {
    const m = get("SELECT * FROM matches WHERE id=? AND p1=? AND p2 IS NULL AND status='open'", b.id, u.id);
    need(m, 'No waiting match to cancel');
    run("UPDATE matches SET status='cancelled' WHERE id=? AND status='open' AND p2 IS NULL", m.id);
    post(u.id, m.stake, 'refund', `match_refund:${m.id}:${u.id}`);
    return { ok: true };
  },
  'GET /leagues': (b, u) => {
    settleLeagues();
    const tier = get('SELECT tier FROM users WHERE id=?', u.id).tier || 1;
    const mine = get(
      `SELECT l.*, m.score, m.wins, m.losses, m.games, m.streak, m.fastest_ms, m.activity FROM leagues l
       JOIN league_members m ON m.league_id=l.id AND m.user=? WHERE l.status IN ('open','running') ORDER BY l.id DESC LIMIT 1`, u.id);
    return {
      tier,
      tiers: TIERS,
      sizes: LEAGUE_SIZES,
      mine,
      standings: mine ? leagueRanks(mine.id) : [],
      open: all(`SELECT l.*, COUNT(m.user) AS filled FROM leagues l LEFT JOIN league_members m ON m.league_id=l.id
        WHERE l.status='open' AND l.tier=? GROUP BY l.id ORDER BY l.id DESC LIMIT 20`, tier),
    };
  },
  'POST /league/create': (b, u) => {
    canPlay(u.id);
    const tier = get('SELECT tier FROM users WHERE id=?', u.id).tier || 1;
    need(LEAGUE_SIZES.includes(b.size), 'League size must be 2, 4, 8 or 16');
    need(!get(`SELECT 1 FROM league_members m JOIN leagues l ON l.id=m.league_id
      WHERE m.user=? AND l.status IN ('open','running')`, u.id), 'You are already in an active league');
    need(balance(u.id) >= TIERS[tier].entry, 'Insufficient balance');
    const id = run('INSERT INTO leagues(tier,entry,size,expires,creator) VALUES(?,?,?,?,?)',
      tier, TIERS[tier].entry, b.size, Date.now() + 48 * 3600000, u.id).lastInsertRowid;
    run('INSERT INTO league_members(league_id,user) VALUES(?,?)', id, u.id);
    post(u.id, -TIERS[tier].entry, 'league_entry', leagueRef('league_entry', id, u.id));
    return { id, entry: TIERS[tier].entry };
  },
  'POST /league/join': (b, u) => {
    canPlay(u.id);
    const tier = get('SELECT tier FROM users WHERE id=?', u.id).tier || 1;
    const l = get("SELECT * FROM leagues WHERE id=? AND status='open'", b.id);
    need(l, 'League not available');
    need(l.tier === tier, 'This league is for another tier');
    need(!get('SELECT 1 FROM league_members WHERE league_id=? AND user=?', l.id, u.id), 'Already in this league');
    need(!get(`SELECT 1 FROM league_members m JOIN leagues l2 ON l2.id=m.league_id
      WHERE m.user=? AND l2.status IN ('open','running')`, u.id), 'You are already in an active league');
    need(get('SELECT COUNT(*) c FROM league_members WHERE league_id=?', l.id).c < l.size, 'League is full');
    need(balance(u.id) >= l.entry, 'Insufficient balance');
    run('INSERT INTO league_members(league_id,user) VALUES(?,?)', l.id, u.id);
    post(u.id, -l.entry, 'league_entry', leagueRef('league_entry', l.id, u.id));
    const filled = get('SELECT COUNT(*) c FROM league_members WHERE league_id=?', l.id).c;
    if (filled >= l.size) { // the season starts the moment the league fills
      const now = Date.now();
      run("UPDATE leagues SET status='running', starts_at=?, ends_at=? WHERE id=?", now, now + LEAGUE_DAYS * 86400000, l.id);
      return { status: 'running' };
    }
    return { status: 'waiting', filled };
  },
  'POST /league/leave': (b, u) => { // any member of an unfilled league may walk away; their entry is refunded
    const l = get(`SELECT l.* FROM leagues l JOIN league_members m ON m.league_id=l.id AND m.user=?
      WHERE l.id=? AND l.status='open'`, u.id, b.id);
    need(l, 'You are not in an open league');
    run('DELETE FROM league_members WHERE league_id=? AND user=?', l.id, u.id);
    post(u.id, l.entry, 'refund', leagueRef('league_refund', l.id, u.id));
    return { ok: true };
  },
  'POST /league/cancel': (b, u) => { // the creator can call off an unfilled league; everyone gets their entry back
    const l = get("SELECT * FROM leagues WHERE id=? AND creator=? AND status='open'", b.id, u.id);
    need(l, 'Only the creator can cancel an unfilled league');
    for (const m of all('SELECT user FROM league_members WHERE league_id=?', l.id))
      post(m.user, l.entry, 'refund', leagueRef('league_refund', l.id, m.user));
    run("UPDATE leagues SET status='cancelled' WHERE id=?", l.id);
    return { ok: true };
  },
};

// Instant & round-based casino games, settled by server-side crypto RNG.
// GREENROOM Daily Jackpot: every house-game stake feeds one pot; one draw per
// player per day (0.01%), winner takes pot ÷ 3 behind the operator's ×3 lock.
const jackpot = require('./jackpot')({ db, post, money });
const casino = require('./casino')({ db, post, need, money, balance, canPlay, jackpot });
Object.assign(player, casino.routes);
Object.assign(player, {
  'GET /jackpot': (b, u) => jackpot.status(u.id),
});
// GREENROOM cashier read routes.
Object.assign(player, {
  'GET /gr/config': () => ({ live: LIVE, enabled: LIVE && gr.enabled, assets: LIVE ? gr.assets : [], rate: gr.rate, ...gr.config }),
  'GET /gr/mine': (b, u) => gr.mine(u.id),
});

const admin = {
  'GET /admin/games': () => ({
    games: ALL_GAMES.map(([game, group]) => {
      const r = get('SELECT enabled, note, updated_at FROM game_flags WHERE game=?', game) || { enabled: 1, note: '', updated_at: 0 };
      return { game, group, enabled: !!r.enabled, note: r.note || '', updated_at: r.updated_at || 0 };
    }),
    jackpot: jackpot.status(null),
  }),
  'POST /admin/games/toggle': b => {
    const game = String(b.game || '').toLowerCase();
    need(ALL_GAMES.some(([g]) => g === game), 'Unknown game');
    const enabled = b.enabled ? 1 : 0;
    const note = String(b.note || '').trim().slice(0, 140);
    run('INSERT INTO game_flags(game,enabled,note,updated_at) VALUES(?,?,?,?) ON CONFLICT(game) DO UPDATE SET enabled=excluded.enabled, note=excluded.note, updated_at=excluded.updated_at', game, enabled, note, Date.now());
    return { game, enabled: !!enabled, note };
  },
  'POST /admin/suspend': b => { exclude(b.user, b.days); run('DELETE FROM sessions WHERE user=?', b.user); return { ok: true }; },
  'GET /admin/audit': () => all('SELECT * FROM audit ORDER BY id DESC LIMIT 200'),
  'GET /admin/queue': () => ({
    users: all('SELECT id,phone,dob FROM users WHERE verified=0'),
    requests: all("SELECT * FROM requests WHERE status='pending'"),
  }),
  'GET /admin/gr': () => gr.adminQueue(),
  'POST /admin/gr/deposit': b => gr.resolveDeposit(b.id, b.approve === true),
  'POST /admin/gr/withdraw': b => gr.resolveWithdrawal(b.id, b.approve === true, b.tx, b.force === true),
  'POST /admin/gr/network': b => gr.setNetwork(b.asset, b.enabled === true, b.note),
  'POST /admin/verify': b => { run('UPDATE users SET verified=1 WHERE id=?', b.user); return { ok: true }; },
  'POST /admin/sweep': () => ({ leagues: (() => { sweepLeagues(); return 'ok'; })(), matches: sweepMatches(), rounds: casino.sweepRounds() }),
  'POST /admin/request': b => {
    const r = get("SELECT * FROM requests WHERE id=? AND status='pending'", b.id);
    need(r && typeof b.approve === 'boolean', 'Invalid request');
    if (r.kind === 'deposit' && b.approve) post(r.user, r.amount, 'deposit', `deposit:${r.id}`);
    if (r.kind === 'withdraw' && !b.approve) post(r.user, r.amount, 'refund', `withdraw-refund:${r.id}`);
    run('UPDATE requests SET status=? WHERE id=?', b.approve ? 'approved' : 'rejected', r.id);
    return { ok: true };
  },
};

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  const path = new URL(req.url, 'http://localhost').pathname;
  // All third-party scripts (Tailwind, three.js, confetti) are vendored under
  // /vendor and served same-origin, so script-src needs no remote origins.
  // 'unsafe-inline' stays only because the pages still use inline onclick
  // attributes; with no remote script origins the CDN-compromise vector is gone.
  const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; base-uri 'self'; form-action 'self'; object-src 'none'; frame-ancestors 'none'";
  res.setHeader('Content-Security-Policy', CSP);
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  // Live mode listens behind an HTTPS proxy that sets these headers.
  if (LIVE && req.headers['x-forwarded-proto'] !== 'https') { res.writeHead(403); return res.end('HTTPS required'); }
  if (LIVE) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  // Visitor IP: proxy headers are only trusted when TRUST_PROXY is set —
  // otherwise a client could spoof cf-connecting-ip / x-forwarded-for and
  // dodge per-IP throttling. Set TRUST_PROXY=1 behind Caddy/Render.
  const fwd = String(req.headers['x-forwarded-for'] || '');
  const ip = LIVE && TRUST_PROXY
    ? (BEHIND_CLOUDFLARE ? (req.headers['cf-connecting-ip'] || (fwd ? fwd.split(',').pop().trim() : '') || req.socket.remoteAddress)
      : (fwd ? fwd.split(',').pop().trim() : '') || req.socket.remoteAddress) // RIGHTMOST hop: a client can prepend fake XFF entries, only the last one was set by our proxy
    : (req.socket.remoteAddress || 'unknown');
  if (req.method === 'GET' && (pages[path] || JS[path] || PWA[path])) {
    const [file, type] = PWA[path] || [pages[path] || JS[path], pages[path] ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8'];
    res.writeHead(200, { 'Content-Type': type });
    return res.end(fs.readFileSync(`${__dirname}/../public/${file}`));
  }
  const chunks = [];
  let size = 0;
  req.on('data', c => {
    size += c.length;
    if (size > 1e4) { res.writeHead(413, { 'Content-Type': 'text/plain' }); res.end('Payload too large'); req.destroy(); return; }
    chunks.push(c);
  });
  req.on('end', async () => {
    let status = 200, out;
    try {
      const raw = Buffer.concat(chunks).toString('utf8');
      const body = raw ? JSON.parse(raw) : {};
      // GET handlers read their arguments from the query string.
      if (req.method === 'GET') for (const [k, v] of new URL(req.url, 'http://localhost').searchParams) body[k] = v;
      // Per-IP budget for everything EXCEPT in-game polling: the crash client
      // polls status every ~450ms, so counting it here would lock a player out
      // (and cost them their stake) after ~8 minutes of play.
      const route = `${req.method} ${path}`;
      // In-game polling is exempt from the per-IP budget ONLY once the session
      // check passes: unauthenticated spam against the route still counts.
      const crashSession = route === 'POST /play/crash/status'
        ? get('SELECT u.id FROM users u JOIN sessions s ON s.user=u.id WHERE s.hash=? AND s.expires>?', sha((req.headers.authorization || '').replace('Bearer ', '')), Date.now())
        : null;
      if (route !== 'POST /play/crash/status' || !crashSession) throttle(`all:${ip}`, 1000);
      if (route === 'POST /register' || route === 'POST /login') throttle(`auth:${ip}`, 100);
      if (route === 'POST /register' || route === 'POST /login') { // hashing awaits run before any transaction opens
        out = route === 'POST /register' ? await registerAccount(body, ip) : await loginAccount(body, ip);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(out));
      }
      if (route === 'POST /profile/password') {
        const u = get('SELECT u.* FROM users u JOIN sessions s ON s.user=u.id WHERE s.hash=? AND s.expires>?', sha((req.headers.authorization || '').replace('Bearer ', '')), Date.now());
        need(u, 'Log in first', 401);
        throttle(`auth:${ip}`, 30);
        out = await changePassword(u, body);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(out));
      }
      if (LIVE && (route === 'POST /gr/deposit' || route === 'POST /gr/deposit/claim' || route === 'POST /gr/withdraw')) {
        const u = get('SELECT u.* FROM users u JOIN sessions s ON s.user=u.id WHERE s.hash=? AND s.expires>?', sha((req.headers.authorization || '').replace('Bearer ', '')), Date.now());
        need(u, 'Log in first', 401);
        throttle(`pay:${u.id}`, 20);
        if (route === 'POST /gr/deposit') {
          db.exec('BEGIN IMMEDIATE');
          try { out = gr.createDeposit(u.id, body.asset, money(body.amount)); db.exec('COMMIT'); }
          catch (e) { db.exec('ROLLBACK'); throw e; }
        } else if (route === 'POST /gr/deposit/claim') {
          out = await gr.claimDeposit(u.id, body.id, body.txHash);
        } else {
          need(await pwOk(String(body.password), u.salt, u.hash), 'Password is wrong', 403);
          db.exec('BEGIN IMMEDIATE');
          try { out = gr.requestWithdrawal(u.id, !!u.verified, body); db.exec('COMMIT'); }
          catch (e) { db.exec('ROLLBACK'); throw e; }
          // Automatic payouts settle outside the transaction: compliance
          // checks already passed, so the hot wallet broadcasts instantly.
          if (out.status === 'review') out = { ...out, ...(await gr.settleWithdrawal(out.id)) };
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(out));
      }
      let handler = open[route], user;
      if (!handler && admin[route]) {
        throttle(`admin:${ip}`, 100);
        // Failed attempts get their own tight budget: 8 guesses per IP per 15
        // minutes, so key brute-force is impractical without locking out the
        // operator's normal (successful) admin traffic.
        const deny = why => { throttle(`adminfail:${ip}`, 8); console.warn('[admin] rejected', route, '—', why, 'ip', ip); };
        if (ADMIN_IPS.length && !ADMIN_IPS.includes(ip)) deny('IP is not in AGRO_ADMIN_IPS');
        need(!ADMIN_IPS.length || ADMIN_IPS.includes(ip), 'Forbidden', 403);
        if (!same(req.headers['x-admin-key'] || '', ADMIN_KEY)) deny('x-admin-key did not match ADMIN_KEY');
        need(same(req.headers['x-admin-key'] || '', ADMIN_KEY), 'Forbidden', 403);
        if (ADMIN_PHRASE && !same(req.headers['x-admin-phrase'] || '', ADMIN_PHRASE)) deny('x-admin-phrase did not match AGRO_ADMIN_PHRASE');
        need(!ADMIN_PHRASE || same(req.headers['x-admin-phrase'] || '', ADMIN_PHRASE), 'Forbidden', 403);
        handler = admin[route];
      } else if (!handler) {
        handler = player[route];
        need(handler, 'Not found', 404);
        user = get('SELECT u.* FROM users u JOIN sessions s ON s.user=u.id WHERE s.hash=? AND s.expires>?', sha((req.headers.authorization || '').replace('Bearer ', '')), Date.now());
        need(user, 'Log in first', 401);
      }
      db.exec('BEGIN IMMEDIATE');
      inRequestTx = true;
      try {
        // Closing a game must only block NEW rounds — not strand a player who
        // is mid-round (crash cashout, poker draw, blackjack action).
        if (req.method === 'POST' && /^\/play\/[a-z0-9]+$/.test(path)) {
          needGameOpen(path.split('/')[2]);
        }
        out = await handler(body, user, ip);
        if (admin[route] && req.method === 'POST') {
          run('INSERT INTO audit(action,detail,ip) VALUES(?,?,?)', route, raw, ip);
          if (AUDIT_WEBHOOK) fetch(AUDIT_WEBHOOK, { // fire-and-forget mirror of the admin audit trail
            method: 'POST', headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action: route, detail: raw.slice(0, 2000), ip, at: new Date().toISOString() }),
            signal: AbortSignal.timeout(5000),
          }).catch(() => {});
        }
        db.exec('COMMIT');
      }
      catch (e) { db.exec('ROLLBACK'); throw e; }
      finally { inRequestTx = false; }
    } catch (e) {
      status = Number.isInteger(e.code) ? e.code : 400;
      out = { error: Number.isInteger(e.code) ? e.message : 'Bad request' };
    }
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(out));
  });
});
server.requestTimeout = 10000;
server.listen(process.env.PORT || 3000, process.env.HOST || '0.0.0.0');

function sealBackup(buf) { // AES-256-GCM, key = scrypt(AGRO_BACKUP_KEY, per-file salt) — GRENC2
  // scrypt (N=2^15) makes offline brute-force of a weak passphrase expensive;
  // the salt is unique per backup so precomputed tables are useless.
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(BACKUP_KEY, salt, 32, { N: 1 << 14, r: 8, p: 1 });
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  return Buffer.concat([Buffer.from('GRENC2'), salt, iv, c.update(buf), c.final(), c.getAuthTag()]);
}
async function r2Put(key, body) { // S3 SigV4 PUT — Cloudflare R2 is S3-compatible
  const ep = new URL(process.env.R2_ENDPOINT);
  const region = process.env.R2_REGION || 'auto';
  const host = ep.host;
  const objectPath = `${ep.pathname.replace(/\/+$/, '')}/${process.env.R2_BUCKET_NAME}/${key}`.replace(/\/+/g, '/');
  const amzDate = new Date().toISOString().replace(/[:-]|\.\d{3}/g, '');
  const headers = { host, 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD', 'x-amz-date': amzDate };
  const signedHeaders = Object.keys(headers).sort().join(';');
  const canonHeaders = Object.entries(headers).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}:${String(v).trim()}\n`).join('');
  const canonical = ['PUT', objectPath, '', canonHeaders, signedHeaders, 'UNSIGNED-PAYLOAD'].join('\n');
  const scope = `${amzDate.slice(0, 8)}/${region}/s3/aws4_request`;
  const kDate = crypto.createHmac('sha256', `AWS4${process.env.R2_SECRET_ACCESS_KEY}`).update(amzDate.slice(0, 8)).digest();
  const kSigning = crypto.createHmac('sha256', crypto.createHmac('sha256', crypto.createHmac('sha256', kDate).update(region).digest()).update('s3').digest()).update('aws4_request').digest();
  const sig = crypto.createHmac('sha256', kSigning).update(crypto.createHash('sha256').update(canonical).digest('hex')).digest('hex');
  const res = await fetch(`${ep.origin}${objectPath}`, {
    method: 'PUT', signal: AbortSignal.timeout(30000),
    headers: { ...headers, authorization: `AWS4-HMAC-SHA256 Credential=${process.env.R2_ACCESS_KEY_ID}/${scope}, SignedHeaders=${signedHeaders}, Signature=${sig}` },
    body,
  });
  if (!res.ok) throw new Error(`R2 upload HTTP ${res.status}`);
}
function backup() {
  const dir = `${DATA}/backups`;
  fs.mkdirSync(dir, { recursive: true });
  const name = `${LIVE ? 'live' : 'demo'}-${Date.now()}`;
  const tmp = `${dir}/${name}.db`;
  db.exec(`VACUUM INTO '${tmp.replace(/'/g, "''")}'`);
  let out = fs.readFileSync(tmp), fname = `${name}.db`;
  if (BACKUP_KEY) { // encrypted at rest: the plaintext copy never stays on disk
    out = sealBackup(out);
    fs.unlinkSync(tmp);
    fname = `${name}.db.enc`;
  }
  fs.writeFileSync(`${dir}/${fname}`, out);
  if (process.env.R2_ENDPOINT && process.env.R2_BUCKET_NAME) { // off-site copy, best-effort
    if (!BACKUP_KEY) {
      // Never ship an unencrypted database (password hashes, sessions,
      // payments) off-site — skip and tell the operator why.
      console.error('[backup] R2 upload SKIPPED — set AGRO_BACKUP_KEY so backups are encrypted before upload');
    } else {
      r2Put(`${LIVE ? 'live' : 'demo'}/${fname}`, out)
        .then(() => console.log(`[backup] uploaded ${fname} to R2`))
        .catch(e => console.warn('[backup] R2 upload failed:', e.message));
    }
  }
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.db') || f.endsWith('.db.enc')).sort().reverse();
  for (const f of files.slice(28)) fs.unlinkSync(`${dir}/${f}`); // keep the newest 28
}
backup();
setInterval(backup, 6 * 3600000).unref();
setInterval(() => { try { sweepLeagues(); } catch {} }, 60000).unref(); // settle expired weeks, refund dead leagues
// Match sweeper: stakes must never lock forever. Waiting matches expire and
// refund after 48h. A playing match with 30 minutes of NO MOVES is a timeout:
// the player whose turn it is stalled, so the opponent wins (like a forfeit),
// not a draw — stopping playing must never become a way to escape a loss.
function sweepMatches() {
  if (inRequestTx) return sweepMatchesBody();
  db.exec('BEGIN IMMEDIATE');
  try { const r = sweepMatchesBody(); db.exec('COMMIT'); return r; }
  catch (e) { db.exec('ROLLBACK'); throw e; }
}
// Verified PvP results feed the weekly leagues. Every point comes from a
// server-settled engine match (result, forfeit or turn timeout) — the client
// can never report a score, and /solo/result (which is paused in live mode
// anyway) no longer writes standings in live play. Each player scores in
// their own running league; a draw refunds and scores nothing.
function creditLeagueMatch(winner, loser, m) {
  for (const [uid, won] of [[winner, true], [loser, false]]) {
    const lm = get(`SELECT m.* FROM league_members m JOIN leagues l ON l.id=m.league_id WHERE m.user=? AND l.status='running'`, uid);
    if (!lm) continue;
    const dur = m.created ? Date.now() - m.created : 0;
    const games = lm.games + 1;
    const streak = won ? lm.streak + 1 : 0;
    const speed = won && dur > 0 ? (dur <= 60000 ? 2 : dur <= 180000 ? 1 : 0) : 0;
    const fastest = won && dur > 0 ? (lm.fastest_ms == null ? dur : Math.min(lm.fastest_ms, dur)) : lm.fastest_ms;
    const activity = Math.min(lm.activity + (games % 5 === 0 ? 1 : 0), 5);
    const actBonus = activity > lm.activity ? 1 : 0; // engagement points stop at the cap too
    const score = Math.max(0, lm.score
      + (won ? 3 + speed + Math.min(streak, 3) : -1)
      + actBonus);
    run('UPDATE league_members SET score=?, wins=wins+?, losses=losses+?, games=?, streak=?, fastest_ms=?, activity=? WHERE league_id=? AND user=?',
      score, won ? 1 : 0, won ? 0 : 1, games, streak, fastest, activity, lm.league_id, uid);
  }
}
// Single settlement path for every PvP outcome (engine result, forfeit,
// timeout): guarded by the status flip, so it can never pay twice. A null
// winner refunds both stakes; otherwise the winner takes the pot minus the
// platform charge on the profit, exactly like every other payout.
function settleMatch(m, winner) {
  if (winner == null) {
    if (!run("UPDATE matches SET status='settled', winner=NULL WHERE id=? AND status='playing'", m.id).changes) return null;
    post(m.p1, m.stake, 'refund', `match_draw:${m.id}:${m.p1}`);
    if (m.p2) post(m.p2, m.stake, 'refund', `match_draw:${m.id}:${m.p2}`);
    return { winner: null };
  }
  const payout = payoutMath.net(m.stake, 2);
  if (!run("UPDATE matches SET status='settled', winner=? WHERE id=? AND status='playing'", winner, m.id).changes) return null;
  post(winner, payout, 'win', `match_win:${m.id}:${winner}`);
  creditLeagueMatch(winner, winner === m.p1 ? m.p2 : m.p1, m);
  return { winner, payout };
}
function sweepMatchesBody() {
  let expired = 0, timedOut = 0;
  for (const m of all("SELECT * FROM matches WHERE status='open' AND created>0 AND created<?", Date.now() - 48 * 3600e3)) {
    if (run("UPDATE matches SET status='cancelled' WHERE id=? AND status='open'", m.id).changes) {
      post(m.p1, m.stake, 'refund', `match_refund:${m.id}:${m.p1}`);
      expired++;
    }
  }
  // Engine matches have a server-side per-turn clock: when it lapses, the
  // side that had to move loses — unless neither player has moved yet, in
  // which case both stakes are refunded (an AFK host is not a win for the
  // joiner).
  for (const m of all("SELECT * FROM matches WHERE status='playing' AND turn_deadline>0 AND turn_deadline<?", Date.now())) {
    if (!ENGINES[m.game]) continue;
    let st = {};
    try { st = JSON.parse(m.state || '{}'); } catch {}
    const moved = (st.moves || []).length > 0;
    const stalled = st.t === 1 ? m.p1 : m.p2;
    settleMatch(m, moved ? (stalled === m.p1 ? m.p2 : m.p1) : null);
    timedOut++;
  }
  for (const m of all("SELECT * FROM matches WHERE status='playing' AND COALESCE(NULLIF(touched,0), created) BETWEEN 1 AND ?", Date.now() - 30 * 60e3)) {
    // A match with no recorded moves has no stallor: the 3D clients never call
    // /match/move, so awarding to "the waiting player" would pay the joiner a
    // free win. Refund both stakes instead.
    let moves = 0;
    try { moves = ((JSON.parse(m.state || '{}') || {}).moves || []).length; } catch {}
    if (!moves && run("UPDATE matches SET status='settled', winner=NULL WHERE id=? AND status='playing'", m.id).changes) {
      post(m.p1, m.stake, 'refund', `match_draw:${m.id}:${m.p1}`);
      if (m.p2) post(m.p2, m.stake, 'refund', `match_draw:${m.id}:${m.p2}`);
      timedOut++;
      continue;
    }
    const stalled = m.turn || m.p1;
    const winner = stalled === m.p1 ? m.p2 : m.p1;
    // Same single settlement path as every other win — payout, idempotence
    // guard and league scoring included. A solo round (p2=0) has no winner:
    // null settles it as the draw/refund it always was.
    if (!winner) { if (settleMatch(m, null)) timedOut++; }
    else if (settleMatch(m, winner)) timedOut++;
  }
  return { expired, timedOut };
}
setInterval(() => { try { sweepMatches(); } catch (e) { console.warn('[matches] sweep failed:', e.message); } }, 60000).unref();
setInterval(() => { try { casino.sweepRounds(); } catch (e) { console.warn('[rounds] sweep failed:', e.message); } }, 600000).unref(); // refund abandoned poker/blackjack hands
