// Uganda Arena core API. Node 24+, no dependencies.
// Demo: ADMIN_KEY=long-random-secret node server.js   (REAL_MONEY=1 only once licensed)
const http = require('node:http');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const ADMIN_KEY = process.env.ADMIN_KEY;
if (!ADMIN_KEY || ADMIN_KEY.length < 16) throw new Error('Set ADMIN_KEY (16+ characters)');
const LIVE = process.env.REAL_MONEY !== '0';
const DATA = process.env.DATA_DIR || 'data';
require('node:fs').mkdirSync(DATA, { recursive: true });
// Separate files so demo credits can never turn into real money.
const db = new DatabaseSync(`${DATA}/${LIVE ? 'arena-live.db' : 'arena-demo.db'}`);
const fs = require('node:fs');
const pages = { '/': 'index.html', '/practice.html': 'practice.html', '/showcase.html': 'showcase.html' };
const JS = { '/app.js': 'app.js', '/game-bindings.js': 'game-bindings.js', '/qr.js': 'qr.js' };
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
setInterval(() => { // evict expired throttle entries so the map cannot grow forever
  const now = Date.now();
  for (const [k, t] of tries) if (now - t.at > 900000) tries.delete(k);
}, 3600000).unref();
const sha = v => crypto.createHash('sha256').update(String(v)).digest('hex');
const same = (a, b) => crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const hashPw = (pw, salt) => crypto.scryptSync(pw, salt, 32).toString('hex');
const pwOk = (pw, salt, hash) => { // timing-safe hash comparison for stored passwords
  try { return crypto.timingSafeEqual(Buffer.from(hashPw(pw, salt)), Buffer.from(hash)); } catch { return false; }
};
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, phone TEXT UNIQUE, salt TEXT, hash TEXT, dob TEXT, verified INT DEFAULT 0, token TEXT);
CREATE TABLE IF NOT EXISTS ledger(id INTEGER PRIMARY KEY, user INT, amount INT, type TEXT, ref TEXT UNIQUE, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS requests(id INTEGER PRIMARY KEY, user INT, kind TEXT, amount INT, detail TEXT, status TEXT DEFAULT 'pending', UNIQUE(kind, detail));
CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY, user INT, expires INT);
CREATE TABLE IF NOT EXISTS limits(user INT PRIMARY KEY, excluded_until INT DEFAULT 0, daily INT DEFAULT 500000);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, action TEXT, detail TEXT, ip TEXT, at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS matches(id INTEGER PRIMARY KEY, game TEXT, stake INT, p1 INT, p2 INT, r1 INT, r2 INT, status TEXT DEFAULT 'open');
`);

const get = (q, ...a) => db.prepare(q).get(...a);
const all = (q, ...a) => db.prepare(q).all(...a);
const run = (q, ...a) => db.prepare(q).run(...a);
const fail = (msg, code = 400) => { throw Object.assign(new Error(msg), { code }); };
const need = (ok, msg, code) => ok || fail(msg, code);
const balance = u => get('SELECT COALESCE(SUM(amount),0) b FROM ledger WHERE user=?', u).b;
const post = (u, amount, type, ref) => run('INSERT INTO ledger(user,amount,type,ref) VALUES(?,?,?,?)', u, amount, type, ref);
const money = n => (Number.isSafeInteger(n) && n >= 1000 && n <= 5_000_000 ? n : fail('Amount must be UGX 1,000 to 5,000,000'));
const GAMES = ['omweso', 'drafts', 'chess', 'ludo', 'matatu', 'pool'];

function login(u) {
  const token = crypto.randomBytes(32).toString('hex');
  run('DELETE FROM sessions WHERE user=? OR expires<?', u, Date.now()); // one session per account
  run('INSERT INTO sessions VALUES(?,?,?)', sha(token), u, Date.now() + 43200000);
  return { token };
}

const limits = u => get('SELECT * FROM limits WHERE user=?', u) || { excluded_until: 0, daily: 500000 };
const canPlay = u => need(limits(u).excluded_until < Date.now(), 'You are self-excluded or suspended', 403);
// One shared daily deposit allowance across manual and crypto deposits.
const manualDepositsToday = u => get("SELECT COALESCE(SUM(r.amount),0) s FROM requests r JOIN audit a ON a.action='deposit' AND a.detail=r.detail WHERE r.user=? AND r.status!='rejected' AND a.at>=datetime('now','-1 day')", u).s;
const exclude = (u, days) => {
  need(Number.isInteger(days) && days >= 1 && days <= 3650, 'Days must be 1 to 3650');
  run('INSERT INTO limits(user,excluded_until) VALUES(?,?) ON CONFLICT(user) DO UPDATE SET excluded_until=MAX(excluded_until,excluded.excluded_until)', u, Date.now() + days * 86400000);
};

function settle(m, winner) { // winner: user id, or 0 to refund both
  if (winner) post(winner, Math.floor(m.stake * 2 * 0.9), 'win', `win:${m.id}`);
  else for (const p of [m.p1, m.p2]) post(p, m.stake, 'refund', `refund:${m.id}:${p}`);
  run("UPDATE matches SET status='settled' WHERE id=?", m.id);
}

// GREENROOM's own crypto cashier: deposits, withdrawals, compliance and tax.
const gr = require('./payments/greenroom')({ db, post, need, money, balance, canPlay, live: LIVE });
const open = {
  'POST /register': b => {
    const name = normName(b.name || b.phone);
    need(validName(name), 'Name must be 2 to 40 characters (letters, numbers, spaces, _ . -)');
    need(typeof b.password === 'string' && b.password.length >= 8 && b.password.length <= 128, 'Password needs 8 to 128 characters');
    need(!get('SELECT 1 FROM users WHERE LOWER(phone)=?', name), 'Name already registered');
    const salt = crypto.randomBytes(16).toString('hex');
    const id = run('INSERT INTO users(phone,salt,hash,dob) VALUES(?,?,?,?)', name, salt, hashPw(b.password, salt), null).lastInsertRowid;
    if (!LIVE) { post(id, 50000, 'demo_credit', `welcome:${id}`); run('UPDATE users SET verified=1 WHERE id=?', id); }
    return login(id);
  },
  'GET /config': () => ({ assets: LIVE && gr.enabled ? gr.assets : [], live: LIVE, licence: LIVE ? LICENCE : null, rate: LIVE && gr.enabled ? gr.rate : null }),
  'POST /login': (b, _u, ip) => {
    const name = normName(b.name || b.phone);
    // 10 bad attempts per account per visitor IP (one attacker cannot lock a victim
    // out from their own device), plus a 30-per-account hard cap against brute force.
    throttle(`login:${name}:${ip}`, 10);
    throttle(`login:${name}`, 30);
    const u = get('SELECT * FROM users WHERE LOWER(phone)=?', name);
    need(u && pwOk(String(b.password), u.salt, u.hash), 'Wrong name or password', 401);
    return login(u.id);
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
  'GET /me': (b, u) => ({ id: u.id, name: u.phone, phone: u.phone, verified: !!u.verified, balance: balance(u.id),
    ledger: all('SELECT amount,type,at FROM ledger WHERE user=? ORDER BY id DESC LIMIT 50', u.id) }),
  // Deposit: the player submits a transaction reference; money is credited only after verification.
  'POST /dice': (b, u) => { // demo only: real wagering needs a certified RNG
    need(!LIVE, 'Dice is demo only', 403);
    canPlay(u.id);
    const stake = money(b.stake);
    need(['low', 'high'].includes(b.pick), 'Pick low or high');
    need(balance(u.id) >= stake, 'Insufficient balance');
    const roll = crypto.randomInt(1, 101), won = (roll > 50) === (b.pick === 'high');
    post(u.id, -stake, 'dice_stake', crypto.randomUUID());
    if (won) post(u.id, Math.floor(stake * 1.9), 'dice_win', crypto.randomUUID());
    return { roll, won };
  },
  'POST /deposit': (b, u) => {
    need(LIVE, 'Deposits are off in demo mode', 403);
    canPlay(u.id);
    need(u.verified, 'ID verification required', 403);
    need(manualDepositsToday(u.id) + money(b.amount) <= limits(u.id).daily, 'Daily deposit limit reached');
    need(typeof b.reference === 'string' && b.reference.trim().length >= 6, 'Transaction reference required');
    const ref = b.reference.trim().toLowerCase();
    need(!get("SELECT 1 FROM requests WHERE kind='deposit' AND detail=?", ref), 'Reference already used');
    run("INSERT INTO requests(user,kind,amount,detail) VALUES(?,'deposit',?,?)", u.id, money(b.amount), ref);
    run("INSERT INTO audit(action,detail) VALUES('deposit',?)", ref);
    return { status: 'pending' };
  },
  'POST /withdraw': (b, u) => {
    need(LIVE, 'Withdrawals are off in demo mode', 403);
    need(u.verified, 'ID verification required', 403);
    need(pwOk(String(b.password), u.salt, u.hash), 'Password is wrong', 403);
    const amount = money(b.amount);
    need(typeof b.destination === 'string' && b.destination.length >= 10, 'Destination required');
    need(balance(u.id) >= amount, 'Insufficient balance');
    const id = run("INSERT INTO requests(user,kind,amount,detail) VALUES(?,'withdraw',?,?)", u.id, amount, `${b.destination} #${crypto.randomUUID()}`).lastInsertRowid;
    post(u.id, -amount, 'withdraw', `withdraw:${id}`);
    return { status: 'pending' };
  },
  'GET /matches': () => all("SELECT id,game,stake FROM matches WHERE status='open'"),
  'GET /my-matches': (b, u) => all('SELECT id,game,stake,p1,p2,r1,r2,status FROM matches WHERE p1=? OR p2=? ORDER BY id DESC LIMIT 20', u.id, u.id),
  'POST /match/create': (b, u) => {
    canPlay(u.id);
    need(u.verified, 'ID verification required', 403);
    need(GAMES.includes(b.game), 'Unknown game');
    const stake = money(b.stake);
    need(balance(u.id) >= stake, 'Insufficient balance');
    const id = run('INSERT INTO matches(game,stake,p1) VALUES(?,?,?)', b.game, stake, u.id).lastInsertRowid;
    post(u.id, -stake, 'stake', `stake:${id}:${u.id}`);
    return { id };
  },
  'POST /match/join': (b, u) => {
    canPlay(u.id);
    need(u.verified, 'ID verification required', 403);
    const m = get("SELECT * FROM matches WHERE id=? AND status='open'", b.id);
    need(m && m.p1 !== u.id, 'Match not available');
    need(balance(u.id) >= m.stake, 'Insufficient balance');
    post(u.id, -m.stake, 'stake', `stake:${m.id}:${u.id}`);
    run("UPDATE matches SET p2=?, status='playing' WHERE id=?", u.id, m.id);
    return { id: m.id };
  },
  'POST /match/cancel': (b, u) => {
    const m = get("SELECT * FROM matches WHERE id=? AND p1=? AND status='open'", b.id, u.id);
    need(m, 'Cannot cancel');
    post(u.id, m.stake, 'refund', `refund:${m.id}:${u.id}`);
    run("UPDATE matches SET status='cancelled' WHERE id=?", m.id);
    return { ok: true };
  },
  // Interim: both report the winner. Agreement pays out; disagreement goes to admin.
  'POST /match/result': (b, u) => {
    const m = get("SELECT * FROM matches WHERE id=? AND status='playing'", b.id);
    need(m && [m.p1, m.p2].includes(u.id), 'Not your match');
    need([0, m.p1, m.p2].includes(b.winner), 'Invalid winner');
    const col = u.id === m.p1 ? 'r1' : 'r2';
    need(m[col] === null, 'Already reported');
    run(`UPDATE matches SET ${col}=? WHERE id=?`, b.winner, m.id);
    const n = get('SELECT * FROM matches WHERE id=?', m.id);
    if (n.r1 === null || n.r2 === null) return { status: 'waiting' };
    if (n.r1 === n.r2) { settle(n, n.r1); return { status: 'settled' }; }
    run("UPDATE matches SET status='disputed' WHERE id=?", m.id);
    return { status: 'disputed' };
  },
};

// Instant & round-based casino games, settled by server-side crypto RNG.
Object.assign(player, require('./casino')({ db, post, need, money, balance, canPlay }).routes);
// GREENROOM cashier read routes.
Object.assign(player, {
  'GET /gr/config': () => ({ live: LIVE, enabled: LIVE && gr.enabled, assets: LIVE ? gr.assets : [], rate: gr.rate, ...gr.config }),
  'GET /gr/mine': (b, u) => gr.mine(u.id),
});

const admin = {
  'POST /admin/suspend': b => { exclude(b.user, b.days); run('DELETE FROM sessions WHERE user=?', b.user); return { ok: true }; },
  'GET /admin/audit': () => all('SELECT * FROM audit ORDER BY id DESC LIMIT 200'),
  'GET /admin/queue': () => ({
    users: all('SELECT id,phone,dob FROM users WHERE verified=0'),
    requests: all("SELECT * FROM requests WHERE status='pending'"),
    disputes: all("SELECT * FROM matches WHERE status IN ('disputed','playing')"),
  }),
  'GET /admin/gr': () => gr.adminQueue(),
  'POST /admin/gr/deposit': b => gr.resolveDeposit(b.id, b.approve === true),
  'POST /admin/gr/withdraw': b => gr.resolveWithdrawal(b.id, b.approve === true, b.tx),
  'POST /admin/verify': b => { run('UPDATE users SET verified=1 WHERE id=?', b.user); return { ok: true }; },
  'POST /admin/request': b => {
    const r = get("SELECT * FROM requests WHERE id=? AND status='pending'", b.id);
    need(r && typeof b.approve === 'boolean', 'Invalid request');
    if (r.kind === 'deposit' && b.approve) post(r.user, r.amount, 'deposit', `deposit:${r.id}`);
    if (r.kind === 'withdraw' && !b.approve) post(r.user, r.amount, 'refund', `withdraw-refund:${r.id}`);
    run('UPDATE requests SET status=? WHERE id=?', b.approve ? 'approved' : 'rejected', r.id);
    return { ok: true };
  },
  'POST /admin/resolve': b => {
    const m = get("SELECT * FROM matches WHERE id=? AND status IN ('disputed','playing')", b.id);
    need(m && [0, m.p1, m.p2].includes(b.winner), 'Invalid');
    settle(m, b.winner);
    return { ok: true };
  },
};

const server = http.createServer((req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store');
  const path = new URL(req.url, 'http://localhost').pathname;
  // index loads Google Fonts; the 3D lobby also loads Tailwind and three.js CDNs.
  const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.tailwindcss.com https://cdnjs.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'";
  res.setHeader('Content-Security-Policy', CSP);
  // Live mode listens behind an HTTPS proxy that sets these headers.
  if (LIVE && req.headers['x-forwarded-proto'] !== 'https') { res.writeHead(403); return res.end('HTTPS required'); }
  if (LIVE) res.setHeader('Strict-Transport-Security', 'max-age=31536000');
  // Real visitor IP: Cloudflare's trusted header first, then the leftmost XFF hop
  // (the original client) — the rightmost hop is our own proxy chain and is shared
  // by every visitor, which used to merge all users into one throttle bucket.
  const fwd = String(req.headers['x-forwarded-for'] || '');
  const ip = LIVE
    ? (req.headers['cf-connecting-ip'] || (fwd ? fwd.split(',')[0].trim() : '') || req.socket.remoteAddress)
    : req.socket.remoteAddress;
  if (req.method === 'GET' && (pages[path] || JS[path])) {
    const file = pages[path] || JS[path];
    res.writeHead(200, { 'Content-Type': pages[path] ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8' });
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
      const route = `${req.method} ${path}`;
      const body = raw ? JSON.parse(raw) : {};
      throttle(`all:${ip}`, 1000);
      if (route === 'POST /register' || route === 'POST /login') throttle(`auth:${ip}`, 30);
      if (LIVE && (route === 'POST /gr/deposit' || route === 'POST /gr/deposit/claim' || route === 'POST /gr/withdraw')) {
        const u = get('SELECT u.* FROM users u JOIN sessions s ON s.user=u.id WHERE s.hash=? AND s.expires>?', sha((req.headers.authorization || '').replace('Bearer ', '')), Date.now());
        need(u, 'Log in first', 401);
        throttle(`pay:${u.id}`, 20);
        if (route === 'POST /gr/deposit') out = gr.createDeposit(u.id, body.asset, money(body.amount));
        else if (route === 'POST /gr/deposit/claim') out = await gr.claimDeposit(u.id, body.id, body.txHash);
        else { need(pwOk(String(body.password), u.salt, u.hash), 'Password is wrong', 403); out = gr.requestWithdrawal(u.id, !!u.verified, body); }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify(out));
      }
      let handler = open[route], user;
      if (!handler && admin[route]) {
        throttle(`admin:${ip}`, 100);
        need(same(req.headers['x-admin-key'] || '', ADMIN_KEY), 'Forbidden', 403);
        handler = admin[route];
      } else if (!handler) {
        handler = player[route];
        need(handler, 'Not found', 404);
        user = get('SELECT u.* FROM users u JOIN sessions s ON s.user=u.id WHERE s.hash=? AND s.expires>?', sha((req.headers.authorization || '').replace('Bearer ', '')), Date.now());
        need(user, 'Log in first', 401);
      }
      db.exec('BEGIN IMMEDIATE');
      try {
        out = await handler(body, user, ip);
        if (admin[route] && req.method === 'POST') run('INSERT INTO audit(action,detail,ip) VALUES(?,?,?)', route, raw, ip);
        db.exec('COMMIT');
      }
      catch (e) { db.exec('ROLLBACK'); throw e; }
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

function backup() {
  const dir = `${DATA}/backups`;
  fs.mkdirSync(dir, { recursive: true });
  db.exec(`VACUUM INTO '${`${dir}/${LIVE ? 'live' : 'demo'}-${Date.now()}.db`.replace(/'/g, "''")}'`);
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.db')).sort().reverse();
  for (const f of files.slice(28)) fs.unlinkSync(`${dir}/${f}`); // keep the newest 28
}
backup();
setInterval(backup, 6 * 3600000).unref();
