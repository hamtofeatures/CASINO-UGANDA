/* GREENROOM app — dashboard, wallet, full-screen casino games */
const sget = k => { try { return sessionStorage.getItem(k); } catch { return null; } };
const lget = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lset = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let token = sget('gr_token') || '', me = null, cfg = null;
let filterCat = 'all', bannerIdx = 0, bannerTimer = null;
let soundOn = lget('gr_sound') !== '0', hapticOn = lget('gr_haptic') !== '0';
let lang = lget('gr_lang') || 'en';
let favs = JSON.parse(lget('gr_favs') || '[]');
let recents = JSON.parse(lget('gr_recents') || '[]');
let sessionStart = Number(sget('gr_session') || 0) || Date.now();
let lastBreakHour = 0;
function resetSessionTimer() {
  sessionStart = Date.now(); lastBreakHour = 0;
  try { sessionStorage.setItem('gr_session', String(sessionStart)); } catch {}
}
const $ = id => document.getElementById(id);
const fmt = n => Math.round(n).toLocaleString('en-US');
const buzz = (ms = 12) => { if (hapticOn && navigator.vibrate) navigator.vibrate(ms); };

let audioCtx = null;
function tone(freq, dur = 0.08, type = 'triangle', gain = 0.06) {
  if (!soundOn) return;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  audioCtx = audioCtx || new AC();
  if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
  const o = audioCtx.createOscillator(), g = audioCtx.createGain(), t = audioCtx.currentTime;
  o.type = type; o.frequency.setValueAtTime(freq, t);
  g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(audioCtx.destination); o.start(t); o.stop(t + dur);
}
const sfx = { tap: () => tone(520, 0.05, 'sine'), win: () => { tone(523, 0.1); setTimeout(() => tone(659, 0.1), 100); setTimeout(() => tone(784, 0.2), 200); }, lose: () => tone(200, 0.2, 'sawtooth', 0.05), cash: () => { tone(880, 0.06); setTimeout(() => tone(1320, 0.09), 70); } };

let toastTimer = null;
function showToast(msg) { const el = $('toast'); el.textContent = msg; el.classList.remove('hidden'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.add('hidden'), 2600); }
window.addEventListener('unhandledrejection', ev => { const m = ev.reason && (ev.reason.message || ev.reason.error); if (m) showToast(typeof m === 'string' ? m : 'Something went wrong'); });

/* ============================ I18N ============================ */
const I18N = {
  en: { nav_home: 'Home', nav_games: 'Games', nav_wallet: 'Wallet', nav_history: 'History', nav_chat: 'Live Chat',
    my_wallet: 'My Wallet', ugandan_games: 'UGANDAN GAMES', casino_games: 'CASINO GAMES', see_all: 'See All →',
    recent_games: '🕐 RECENT GAMES', daily_challenges: 'Daily Challenges', your_rewards: 'Your Rewards',
    join_now: 'Join Now →', top_up: 'Top up →', play: 'Play', deposit: '⬆️ Deposit (Mobile Money)',
    withdraw: '⬇️ Withdraw', balance: 'Balance', favourites: 'Favourites', support: 'Support', settings: 'Settings',
    bonuses: 'Bonuses', rewards: 'Rewards', send: 'Send', exit: 'Exit', logout: 'Log out', save: 'Save', exclude: 'Exclude',
    notifications: '🔔 Notifications', my_matches: 'My tables & matches', transactions: 'Recent transactions',
    admin_panel: 'Open admin panel', session_time: 'Session time', sound: 'Sound', haptics: 'Haptics', language: 'Language',
    rg_tools: 'Responsible-play tools', break_title: 'Time for a break?', break_body: 'You have been playing for an hour. A short break keeps the game fun.',
    continue: 'Continue', take_break: 'Take a break', promo1: 'PLAY & WIN BIG TODAY!', promo1sub: 'Lotto, Keno, Slots, Crash & more — all in one room.',
    promo3sub: 'Set limits, take breaks, self-exclude anytime.', chat_with_us: 'Chat with us', limits: '🛡️ Limits & self-exclusion',
    get_address: 'Get payment address', claim_deposit: 'Claim deposit', submit_deposit: 'Submit deposit', request_withdrawal: 'Request withdrawal' },
  lg: { nav_home: 'Maka', nav_games: 'Emizannyo', nav_wallet: 'Akabaati', nav_history: 'Ebyakolebwa', nav_chat: 'Okuwulizagana',
    my_wallet: 'Akabaati kyange', ugandan_games: 'EMIZANNYO GY\'UGANDA', casino_games: 'EMIZANNYO EYA CASINO', see_all: 'Laba byonna →',
    recent_games: '🕐 EBIZANNYE KATI', daily_challenges: 'Emipinga y\'olunaku', your_rewards: 'Engule zo',
    join_now: 'Nyiga wano →', top_up: 'Ssaamu ensimbi →', play: 'Ozannya', deposit: '⬆️ Ssaamu ensimbi',
    withdraw: '⬇️ Kkebula ensimbi', balance: 'Ensimbi', favourites: 'By\'okwagala', support: 'Obuyambi', settings: 'Enteekateeka',
    bonuses: 'Bonasi', rewards: 'Engule', send: 'Wooma', exit: 'SOOKA', logout: 'SOOKA mu', save: 'Teeka', exclude: 'Eewaale',
    notifications: '🔔 Empapyo', my_matches: 'Emizannyo gyange', transactions: 'By\'osoosemu okola',
    admin_panel: 'Ggulawo admin', session_time: 'Akaseera', sound: 'Edoboozi', haptics: 'Okunyumizibwa', language: 'Olulimi',
    rg_tools: 'By\'okwerinda', break_title: 'Weesunga akaseera?', break_body: 'Ozannye sawa emu. Weesungamu kaseera.',
    continue: 'Komezza wo', take_break: 'Weesunge', promo1: 'OZANNYA & PETTA ENSIMBI!', promo1sub: 'Lotto, Keno, Slots, Crash n\'ebirala — mu kisenge kimu.',
    promo3sub: 'Teeka emidaala, weesunge, osobola okwewaala wonna wona.', chat_with_us: 'Wulirizana naffe', limits: '🛡️ Emidaala & okwewaala',
    get_address: 'Funa endagiriro', claim_deposit: 'Kiriza ekyosiisidwa', submit_deposit: 'Wooma eky\'okusiisa', request_withdrawal: 'Saba okukkebula' }
};
const t = k => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
function applyLang() {
  document.documentElement.lang = lang === 'lg' ? 'lg' : 'en';
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  $('setLang').value = lang;
}

/* ============================ API & SESSION ============================ */
async function api(path, body, method) {
  const h = { Authorization: 'Bearer ' + token };
  if (path.includes('/admin')) h['x-admin-key'] = $('admKey').value; // the key only rides on admin routes
  const r = await fetch(path, { method: method || (body ? 'POST' : 'GET'), headers: h, body: body && JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) { if (r.status === 401 && path !== '/login' && path !== '/register') signOut(); throw Object.assign(new Error(d.error || 'Request failed'), { status: r.status }); }
  return d;
}
function signOut() {
  token = ''; me = null;
  try { sessionStorage.removeItem('gr_token'); } catch {}
  resetSessionTimer();
  if (typeof breakBox !== 'undefined') breakBox.hidden = true;
  $('app').hidden = true; $('auth').hidden = false;
}
async function loadMe() { me = await api('/me'); paintBalances(); }
function paintBalances() {
  const b = `${fmt(me.balance)} UGX`;
  $('walletBalance').textContent = b; $('walletBig').textContent = b; $('gsBalance').textContent = b;
  $('playerTag').textContent = `${me.name || me.phone}${me.verified ? ' · ID ✓' : ' · ID pending'}`;
  $('verifiedTick').classList.toggle('hidden', !me.verified);
  const init = String(me.id).slice(-2);
  $('drawerAvatar').textContent = init; $('btnProfile').textContent = init;
  $('drawerName').textContent = me.name || me.phone; $('drawerPhone').textContent = `ID #${me.id}`;
}

/* ============================ CATALOG & TILES ============================ */
const CATALOG = [
  { id: 'lotto', name: 'Uganda Lotto', icon: '🎱', cat: 'ugandan', blurb: 'Pick 5 of 36 · match to win' },
  { id: 'keno', name: 'Keno', icon: '🔴', cat: 'ugandan', blurb: 'Pick up to 10 of 40' },
  { id: 'numbers', name: 'Local Numbers', icon: '🔢', cat: 'ugandan', blurb: 'Lucky digit & odd/even' },
  { id: 'omweso', name: 'Omweso', icon: '🪵', cat: 'ugandan', blurb: '3D board · sow & capture', lobby: true },
  { id: 'slots', name: 'Slots', icon: '🎰', cat: 'casino', blurb: '3 reels · triple pays big' },
  { id: 'roulette', name: 'Roulette', icon: '🎡', cat: 'casino', blurb: 'Single-zero wheel' },
  { id: 'blackjack', name: 'Blackjack', icon: '🂡', cat: 'casino', blurb: 'Beat the dealer to 21' },
  { id: 'poker', name: 'Poker', icon: '🃏', cat: 'casino', blurb: 'Jacks or Better draw' },
  { id: 'crash', name: 'Crash', icon: '🚀', cat: 'casino', blurb: 'Cash out before the bust' },
  { id: 'dice', name: 'Dice', icon: '🎲', cat: 'casino', blurb: 'Set your own odds' },
  { id: 'matatu', name: 'Matatu', icon: '🂱', cat: 'skill', blurb: '3D cards vs CPU', lobby: true },
  { id: 'drafts', name: 'Drafts', icon: '👑', cat: 'skill', blurb: '3D board vs CPU', lobby: true },
  { id: 'chess', name: 'Mini Chess', icon: '♟️', cat: 'skill', blurb: '5×5 legal chess', lobby: true },
  { id: 'ludo', name: 'Quick Ludo', icon: '🎯', cat: 'skill', blurb: '3D die race', lobby: true },
  { id: 'pool', name: '8-Ball Pool', icon: '🎱', cat: 'skill', blurb: '3D cue physics', lobby: true },
];
const tile = g => `
  <div class="gr-tile rounded-2xl p-3 flex flex-col gap-2 relative" data-tile="${g.id}">
    <button class="absolute top-2 right-2 text-sm ${favs.includes(g.id) ? 'text-grgold' : 'text-emerald-200/30'}" onclick="toggleFav('${g.id}')">★</button>
    <div class="text-3xl">${g.icon}</div>
    <div class="text-sm font-black leading-tight">${g.name}</div>
    <div class="text-[10px] text-emerald-200/60 leading-snug">${g.blurb}</div>
    <button class="mt-auto py-2 rounded-xl gr-play text-[11px] font-black" onclick="openGame('${g.id}')">${t('play')} ▸</button>
  </div>`;
function renderTiles() {
  const q = ($('gameSearch').value || '').toLowerCase();
  const list = CATALOG.filter(g =>
    (filterCat === 'all' || (filterCat === 'fav' ? favs.includes(g.id) : g.cat === filterCat)) &&
    (!q || g.name.toLowerCase().includes(q) || g.blurb.toLowerCase().includes(q)));
  $('gamesGrid').innerHTML = list.map(tile).join('') || '<p class="text-xs text-emerald-200/50 col-span-2">No games match.</p>';
  $('rowUgandan').innerHTML = CATALOG.filter(g => g.cat === 'ugandan').map(tile).join('');
  $('rowCasino').innerHTML = CATALOG.filter(g => g.cat === 'casino').map(tile).join('');
  $('rowRecent').innerHTML = recents.map(id => CATALOG.find(g => g.id === id)).filter(Boolean).map(tile).join('');
  $('recentWrap').hidden = !recents.length;
}
function toggleFav(id) {
  buzz(); sfx.tap();
  favs = favs.includes(id) ? favs.filter(x => x !== id) : [...favs, id];
  lset('gr_favs', JSON.stringify(favs));
  renderTiles();
}
$('gameSearch').addEventListener('input', renderTiles);
document.querySelectorAll('.cat-chip').forEach(ch => ch.addEventListener('click', () => {
  filterCat = ch.dataset.cat; buzz();
  document.querySelectorAll('.cat-chip').forEach(c => {
    const on = c.dataset.cat === filterCat;
    c.className = `cat-chip px-3.5 py-1.5 rounded-full text-[11px] font-extrabold ${on ? 'bg-grgold text-[#1a1203]' : 'bg-[#0a1f14] border border-emerald-800 text-emerald-100'}`;
  });
  renderTiles();
}));

/* ============================ NAV ============================ */
function go(v) {
  buzz(8); sfx.tap();
  ['home', 'games', 'wallet', 'history', 'chat'].forEach(x => $('view-' + x).hidden = x !== v);
  document.querySelectorAll('.nav').forEach(b => {
    const on = b.dataset.v === v;
    b.classList.toggle('text-grgold', on); b.classList.toggle('bg-[#0a1f14]', on);
  });
  window.scrollTo({ top: 0 });
  if (v === 'home') startBanner(); else stopBanner();
  if (v === 'history') refreshHistory();
  if (v === 'chat' && !$('faq').children.length) renderFaq();
}
function startBanner() {
  stopBanner();
  bannerTimer = setInterval(() => {
    bannerIdx = (bannerIdx + 1) % 3;
    $('bannerTrack').style.transform = `translateX(-${bannerIdx * 100}%)`;
    document.querySelectorAll('#bannerDots span').forEach((d, i) => d.className = `w-1.5 h-1.5 rounded-full ${i === bannerIdx ? 'bg-grgold' : 'bg-white/30'}`);
  }, 5000);
  $('bannerDots').innerHTML = [0, 1, 2].map(i => `<span class="w-1.5 h-1.5 rounded-full ${i === 0 ? 'bg-grgold' : 'bg-white/30'}"></span>`).join('');
}
function stopBanner() { clearInterval(bannerTimer); bannerTimer = null; }

/* ============================ SETTINGS / SHEETS ============================ */
$('setSound').checked = soundOn; $('setHaptic').checked = hapticOn;
$('setSound').onchange = e => { soundOn = e.target.checked; lset('gr_sound', soundOn ? '1' : '0'); if (soundOn) sfx.tap(); };
$('setHaptic').onchange = e => { hapticOn = e.target.checked; lset('gr_haptic', hapticOn ? '1' : '0'); buzz(20); };
$('setLang').onchange = e => { lang = e.target.value; lset('gr_lang', lang); applyLang(); renderTiles(); };
$('btnMenu').onclick = () => { buzz(); $('drawer').hidden = false; tickSession(); };
$('btnBell').onclick = async () => { buzz(); $('bellPanel').hidden = false; await refreshBell(); };
$('btnProfile').onclick = () => { buzz(); $('drawer').hidden = false; };
$('btnWalletGo').onclick = $('btnWalletPlus').onclick = () => go('wallet');

function sheet(kind) {
  buzz(); const S = $('sheetBox'), B = $('sheetBody');
  const rows = h => { B.innerHTML = h; S.hidden = false; };
  if (kind === 'bonuses') return rows(`
    <p class="text-emerald-200/80">Earn points every time you play:</p>
    <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 space-y-1.5" id="bonusList"></div>
    <p class="text-emerald-200/50">Every 1,000 UGX staked = 1 point. Points unlock bonuses at the VIP desk.</p>`);
  if (kind === 'rewards') return rows(`
    <p class="text-emerald-200/80">Daily challenges:</p>
    <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 space-y-1.5" id="challengeList"></div>
    <p class="text-emerald-200/50">Challenges reset every day at midnight EAT.</p>`);
  if (kind === 'vip') return rows(`
    <p class="text-emerald-200/80">VIP Club — three tiers by recent staked volume:</p>
    <div class="space-y-2">
      ${[['🥉 Bronze', 'under 50,000 UGX'], ['🥈 Silver', '50,000 – 499,999 UGX'], ['🥇 Gold', '500,000+ UGX']].map(([n, d]) => `<div class="flex justify-between rounded-xl bg-[#08150d] border border-emerald-900 p-3"><b>${n}</b><span class="text-emerald-200/60">${d}</span></div>`).join('')}
      <div class="rounded-xl bg-[#08150d] border border-grgold/40 p-3" id="vipNow"></div>
    </div>`);
  if (kind === 'settings') { $('drawer').hidden = false; return; }
  if (kind === 'responsible') return rows(`
    <p class="text-emerald-200/80">GREENROOM supports responsible play. 18+ only.</p>
    <div class="space-y-1.5">
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Daily deposit limit: lower it anytime in <button class="text-grgold font-bold" onclick="sheetBox.hidden=true;go('wallet')">Wallet</button>.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Cool-off & self-exclusion: from 1 day to a full year, instantly applied.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Session reminders: we nudge you after every hour of play.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Need help? TheHopeLine Uganda: +256 800 100 066 · <button class="text-grgold font-bold" onclick="sheetBox.hidden=true;go('chat')">Live chat</button></div>
    </div>`);
}

/* ============================ WALLET — GREENROOM CRYPTO ============================ */
const ASSET_NAMES = { 'USDT-BEP20': 'USDT · BNB Chain (BEP20)', 'USDT-XLAYER': 'USDT · X Layer (OKX)', 'USDT-SOL': 'USDT · Solana', 'USDT-ERC20': 'USDT · Ethereum (ERC20)' };
const ASSET_TICKERS = { 'USDT-BEP20': 'USDT', 'USDT-XLAYER': 'USDT', 'USDT-SOL': 'USDT', 'USDT-ERC20': 'USDT' };
const GR_CONFIRMATIONS = { 'USDT-BEP20': 15, 'USDT-XLAYER': 20, 'USDT-SOL': 1, 'USDT-ERC20': 12 };
function copyText(id) { navigator.clipboard?.writeText($(id).textContent); showToast('Copied'); buzz(); }
let grCfg = null, grPick = null;
async function loadGr() {
  try { grCfg = await api('/gr/config'); } catch { return; }
  if (!grCfg.enabled) return;
  const chips = grCfg.assets.map((a, i) => `<button data-ga="${a}" onclick="pickAsset('${a}')" class="gra px-2 py-2.5 rounded-xl border text-[11px] font-black ${i === 0 ? 'border-grgold bg-amber-500/15 text-grgold' : 'border-emerald-900 bg-[#08150d] text-emerald-200/80'}">${ASSET_TICKERS[a] || a}</button>`).join('')
    + ['BTC', 'ETH', 'BNB'].map(t => `<div class="px-2 py-2.5 rounded-xl border border-emerald-900/60 bg-[#08150d]/60 text-[11px] font-black text-emerald-200/30 text-center">${t} · soon</div>`).join('');
  $('grAssets').innerHTML = chips;
  $('grNet').innerHTML = grCfg.assets.map(a => `<option value="${a}">${ASSET_NAMES[a] || a}</option>`).join('');
  $('wdAsset').innerHTML = grCfg.assets.map(a => `<option value="${a}">${ASSET_TICKERS[a] || a}</option>`).join('');
  $('grMin').textContent = `${grCfg.minDepositUsd} USDT`;
  $('grConf').textContent = `${GR_CONFIRMATIONS[grCfg.assets[0]] || 15} blocks`;
  grPick = grCfg.assets[0];
  paintGr();
}
function pickAsset(a) {
  grPick = a;
  document.querySelectorAll('#grAssets .gra').forEach(b => {
    const on = b.dataset.ga === a;
    b.className = `gra px-2 py-2.5 rounded-xl border text-[11px] font-black ${on ? 'border-grgold bg-amber-500/15 text-grgold' : 'border-emerald-900 bg-[#08150d] text-emerald-200/80'}`;
  });
  $('grConf').textContent = `${GR_CONFIRMATIONS[a] || 15} blocks`;
}
async function grDeposit() {
  const d = await api('/gr/deposit', { amount: +$('grAmt').value, asset: $('grNet').value });
  window._grIntent = d.id;
  $('grSend').textContent = `${d.send} ${(ASSET_TICKERS[d.asset] || 'USDT')}`;
  $('grNetName').textContent = ASSET_NAMES[d.asset] || d.asset;
  $('grAddr').textContent = d.address;
  $('grQr').src = qrUri(d.address);
  $('grPay').hidden = false;
  showToast('Send the exact amount, then paste the TxID');
}
function qrUri(text) {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text); qr.make();
    return qr.createDataURL(4, 4);
  } catch { return 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA=='; }
}
async function grClaim() {
  const d = await api('/gr/deposit/claim', { id: window._grIntent, txHash: $('grTx').value });
  showToast('Deposit: ' + d.status + (d.status === 'credited' ? ' — wallet updated' : d.note ? ` — ${d.note}` : ''));
  if (d.status === 'credited') { $('grPay').hidden = true; $('grTx').value = ''; refresh(); }
  paintGr();
}
async function grWithdraw() {
  const box = $('wdStatus');
  box.hidden = false;
  box.className = 'text-[11px] font-bold text-amber-300';
  box.textContent = 'Submitting…';
  try {
    const d = await api('/gr/withdraw', { amount: +$('wdAmt').value, asset: $('wdAsset').value, dest: $('wdDest').value, password: $('wdPass').value });
    if (d.status === 'verification_required') {
      box.className = 'text-[11px] font-bold text-red-300';
      box.textContent = d.note;
    } else {
      box.className = 'text-[11px] font-bold text-emerald-300';
      box.textContent = `Queued — payout ${fmt(d.payout)} UGX after ${d.tax ? fmt(d.tax) + ' UGX winnings tax' : 'no tax'} · admin approval then broadcast`;
      $('wdAmt').value = ''; $('wdPass').value = '';
    }
    paintGr();
  } catch (e) { box.className = 'text-[11px] font-bold text-red-300'; box.textContent = e.message; }
}
const GR_STATUS_PILL = s => ({ waiting: 'bg-amber-500/15 text-amber-300', credited: 'bg-emerald-500/15 text-emerald-300', paid: 'bg-emerald-500/15 text-emerald-300', review: 'bg-sky-500/15 text-sky-300', verification_required: 'bg-red-500/15 text-red-300', rejected: 'bg-red-500/15 text-red-300' }[s] || 'bg-slate-700/40 text-slate-300');
async function paintGr() {
  try {
    const m = await api('/gr/mine');
    $('grDeps').innerHTML = m.deposits.map(d => `<div class="flex justify-between items-center rounded-lg bg-[#08150d] px-3 py-2">
      <span class="font-bold text-emerald-200">+${fmt(d.ugx)} UGX <span class="text-[10px] text-emerald-200/50">${d.asset}</span></span>
      <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${GR_STATUS_PILL(d.status)}">${d.status}</span></div>`).join('')
      || '<p class="text-emerald-200/50">No deposits yet</p>';
    $('grWds').innerHTML = m.withdrawals.map(w => `<div class="flex justify-between items-center rounded-lg bg-[#08150d] px-3 py-2">
      <span class="font-bold text-emerald-200">−${fmt(w.ugx)} UGX <span class="text-[10px] text-emerald-200/50">${w.tx ? 'tx ' + w.tx.slice(0, 10) + '…' : (w.tax ? 'tax ' + fmt(w.tax) : '')}</span></span>
      <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${GR_STATUS_PILL(w.status)}">${w.status}</span></div>`).join('')
      || '<p class="text-emerald-200/50">No withdrawals yet</p>';
  } catch {}
}
let myMatches = [], histFilter = 'all';
function setHistFilter(f) {
  histFilter = f;
  document.querySelectorAll('#histFilters .hfb').forEach(b => {
    const on = b.dataset.f === f;
    b.className = `hfb px-3 py-1 rounded-full text-[10px] font-black ${on ? 'gr-play' : 'text-emerald-200/70'}`;
  });
  refreshHistory();
}
const HIST_KIND = t => t === 'deposit' ? 'deposit' : (t === 'withdraw' || t.startsWith('gr_w') || t === 'gr_tax') ? 'withdraw' : (t === 'refund' || t === 'demo_credit') ? 'other' : 'game';
async function refreshHistory() {
  await loadMe();
  const rows = me.ledger.filter(l => histFilter === 'all' || HIST_KIND(l.type) === histFilter);
  $('hist').innerHTML = rows.map(l => `<div class="flex justify-between rounded-lg bg-[#08150d] px-3 py-2">
    <span class="${l.amount < 0 ? 'text-red-300' : 'text-emerald-300'} font-bold">${l.type}</span>
    <span class="tabular-nums font-black">${l.amount < 0 ? '' : '+'}${fmt(l.amount)}</span></div>`).join('')
    || '<p class="text-emerald-200/50">No transactions yet</p>';
  myMatches = await api('/my-matches');
  $('mine').innerHTML = myMatches.map((m, i) => {
    const label = `#${m.id} ${m.game} · ${fmt(m.stake)} UGX · ${m.status}`;
    const btn = (txt, kind) => `<button data-mi="${i}" data-act="${txt}" class="px-3 py-1.5 rounded-lg ${kind === 'gold' ? 'gr-play' : 'bg-[#0a1f14] border border-emerald-800'} text-[10px] font-black">${txt}</button>`;
    if (m.status === 'open' && m.p1 === me.id) return `<div class="rounded-lg bg-[#08150d] px-3 py-2 flex items-center gap-2 flex-wrap"><span class="flex-1">${label}</span>${btn('Cancel', 'gold')}</div>`;
    if (m.status === 'playing') return `<div class="rounded-lg bg-[#08150d] px-3 py-2 flex items-center gap-2 flex-wrap"><span class="flex-1">${label}</span>${btn('I won', 'gold')}${btn('I lost')}${btn('Draw')}</div>`;
    if (m.status === 'disputed') return `<div class="rounded-lg bg-[#08150d] px-3 py-2">${label} — admin reviewing</div>`;
    return `<div class="rounded-lg bg-[#08150d] px-3 py-2">${label}</div>`;
  }).join('') || '<p class="text-emerald-200/50">No matches yet</p>';
}
$('mine').addEventListener('click', e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const m = myMatches[Number(b.dataset.mi)]; if (!m) return;
  const winner = { 'Cancel': null, 'I won': me.id, 'I lost': m.p1 === me.id ? m.p2 : m.p1, 'Draw': 0 }[b.dataset.act];
  act(b.dataset.act === 'Cancel' ? '/match/cancel' : '/match/result', b.dataset.act === 'Cancel' ? { id: m.id } : { id: m.id, winner });
});

/* ============================ CHAT ============================ */
const FAQ = [
  ['How do I deposit?', 'Wallet → Mobile Money: send to the merchant number, then submit the transaction reference. Crypto (AGROtrade): get an address, send USDT, claim with the TxID.'],
  ['How long do withdrawals take?', 'Approved withdrawals are paid to your mobile money number, usually within minutes during business hours.'],
  ['Is my money safe?', 'Balances are held in the licensed operator account; every transaction is recorded in an auditable ledger.'],
  ['How do I set limits?', 'Wallet → Limits. You can lower your daily limit anytime and self-exclude from 1 day to a year.'],
  ['I forgot my password', 'Contact support via live chat with your registered number — ID verification is required before reset.'],
];
function renderFaq() {
  $('faq').innerHTML = FAQ.map(([q, a]) => `
    <div class="rounded-xl bg-[#08150d] border border-emerald-900 overflow-hidden">
      <button class="w-full text-left px-3 py-2.5 font-bold" onclick="this.nextElementSibling.hidden=!this.nextElementSibling.hidden">▸ ${q}</button>
      <div hidden class="px-3 pb-3 text-emerald-200/70">${a}</div>
    </div>`).join('');
}
function sendChat() {
  const v = $('chatMsg').value.trim(); if (!v) return;
  const mine = document.createElement('div'); mine.className = 'flex justify-end';
  const ms = document.createElement('span'); ms.className = 'max-w-[80%] rounded-xl gr-play px-3 py-2 font-semibold'; ms.textContent = v;
  mine.append(ms); $('chatLog').append(mine);
  $('chatMsg').value = '';
  setTimeout(() => {
    const rep = document.createElement('div'); rep.className = 'flex';
    const rs = document.createElement('span'); rs.className = 'max-w-[80%] rounded-xl bg-[#08150d] border border-emerald-800 px-3 py-2 text-emerald-200';
    rs.textContent = 'Thanks for reaching out! An advisor will reply here shortly. For deposits & limits, the FAQ above covers the common cases.';
    rep.append(rs); $('chatLog').append(rep); $('chatLog').scrollTop = 1e6;
  }, 700);
  $('chatLog').scrollTop = 1e6;
}

/* ============================ NOTIFICATIONS / REWARDS / VIP ============================ */
async function refreshBell() {
  const my = await api('/my-matches');
  const actionable = my.filter(m => m.status === 'playing' || m.status === 'disputed' || (m.status === 'open' && m.p1 === me.id));
  $('bellBadge').textContent = actionable.length;
  $('bellBadge').classList.toggle('hidden', !actionable.length);
  $('bellList').innerHTML = actionable.map(m => `<div class="rounded-lg bg-[#08150d] px-3 py-2">#${m.id} ${m.game} · ${fmt(m.stake)} UGX · <b class="text-grgold">${m.status}</b>${m.status === 'playing' ? ` — report in <button class="text-grgold font-bold" onclick="bellPanel.hidden=true;go('history')">History</button>` : ''}</div>`).join('')
    || '<p class="text-emerald-200/50">Nothing new — check the promo banner for the latest events.</p>';
}
function computeStats() {
  const ledger = me.ledger || [];
  const staked = ledger.filter(l => l.type === 'casino_stake' || l.type === 'stake').reduce((a, l) => a + Math.abs(l.amount), 0);
  const wins = ledger.filter(l => l.type.endsWith('_win') || l.type === 'win');
  return { staked, wins: wins.length, bigWin: wins.some(l => l.amount >= 10000) };
}
function paintRewardsAndVip() {
  const s = computeStats();
  const tier = s.staked >= 500000 ? '🥇 Gold' : s.staked >= 50000 ? '🥈 Silver' : '🥉 Bronze';
  const bl = $('bonusList');
  if (bl) bl.innerHTML = `<div class="flex justify-between"><span>Points earned (recent)</span><b class="text-grgold">${Math.floor(s.staked / 1000)}</b></div>
    <div class="flex justify-between"><span>Recent wins</span><b>${s.wins}</b></div>
    <div class="flex justify-between"><span>Big win bonus</span><b>${s.bigWin ? '✅ earned' : 'win 10,000+ UGX in one round'}</b></div>`;
  const cl = $('challengeList');
  if (cl) cl.innerHTML = `
    <div class="flex justify-between"><span>Stake 3,000 UGX today</span><b>${s.staked >= 3000 ? '✅' : `${fmt(s.staked)}/3,000`}</b></div>
    <div class="flex justify-between"><span>Win any round</span><b>${s.wins ? '✅' : '—'}</b></div>
    <div class="flex justify-between"><span>Earn 5 VIP points</span><b>${s.staked >= 5000 ? '✅' : `${fmt(s.staked)}/5,000`}</b></div>`;
  const vn = $('vipNow');
  if (vn) vn.innerHTML = `You are <b class="text-grgold">${tier}</b> · recent volume ${fmt(s.staked)} UGX`;
}

/* ============================ ADMIN ============================ */
async function queue() {
  try {
    const q = await api('/admin/queue');
    const call = (p, b) => () => api(p, b).then(queue).catch(e => showToast(e.message));
    const mk = (label, btns) => `<div class="rounded-lg bg-[#08150d] px-2 py-1.5 flex items-center gap-2 flex-wrap"><span class="flex-1">${label}</span>${btns}</div>`;
    const ab = (txt, p, b, cls) => `<button class="${cls} px-2.5 py-1 rounded-lg text-[10px] font-black" data-admin="1">${txt}</button>`;
    window._grActs = [];
    const gab = (txt, fn, cls) => { window._grActs.push(fn); return `<button class="${cls} px-2.5 py-1 rounded-lg text-[10px] font-black" data-gr="${window._grActs.length - 1}">${txt}</button>`; };
    let grRows = '';
    try {
      const g = await api('/admin/gr');
      grRows = `<div class="text-[10px] font-black uppercase tracking-widest text-grgold pt-1">GREENROOM payments</div>`
        + g.deposits.map(d => mk(`GR deposit #${d.id} · player ${d.user} · ${fmt(d.ugx)} UGX (${d.status}${d.tx ? ' · tx' : ''})`,
          d.status === 'review'
            ? gab('Credit', () => call('/admin/gr/deposit', { id: d.id, approve: true })(), 'gr-green-btn') + gab('Reject', () => call('/admin/gr/deposit', { id: d.id, approve: false })(), 'bg-red-600/80')
            : '')).join('')
        + g.withdrawals.map(w => mk(`GR withdraw #${w.id} · player ${w.user} · ${fmt(w.ugx)} UGX → <code class="text-[9px]">${String(w.dest).slice(0, 14)}…</code>${w.tax ? ` · tax ${fmt(w.tax)}` : ''}${w.note ? ` · <span class="text-amber-300">${w.note}</span>` : ''}`,
          `<input id="grTx${w.id}" placeholder="broadcast tx hash" class="w-32 px-2 py-1 rounded-lg bg-black/40 border border-emerald-900 text-[9px]" />`
          + gab('Paid', () => call('/admin/gr/withdraw', { id: w.id, approve: true, tx: document.getElementById('grTx' + w.id).value })(), 'gr-green-btn')
          + gab('Reject', () => call('/admin/gr/withdraw', { id: w.id, approve: false })(), 'bg-red-600/80'))).join('');
    } catch {}
    const rows = [
      ...q.users.map(u => mk(`${u.phone} · ID #${u.id}`, ab('Verify', '/admin/verify', { user: u.id }, 'gr-play'))),
      ...q.requests.map(r => mk(`${r.kind} · ${fmt(r.amount)} UGX`, ab('✓', '/admin/request', { id: r.id, approve: true }, 'gr-green-btn') + ab('✕', '/admin/request', { id: r.id, approve: false }, 'bg-red-600/80'))),
      ...q.disputes.map(m => mk(`#${m.id} ${m.game} (${m.status})`, ab('P1', '/admin/resolve', { id: m.id, winner: m.p1 }, 'gr-play') + ab('P2', '/admin/resolve', { id: m.id, winner: m.p2 }, 'gr-play') + ab('Refund', '/admin/resolve', { id: m.id, winner: 0 }, 'bg-[#0a1f14] border border-emerald-800'))),
      grRows,
    ];
    $('admOut').innerHTML = rows.join('') || '<p class="text-emerald-200/50">Queue is empty</p>';
    $('admOut').querySelectorAll('[data-gr]').forEach(b => { b.onclick = window._grActs[Number(b.dataset.gr)]; });
    const flat = [
      ...q.users.map(u => ['/admin/verify', { user: u.id }]),
      ...q.requests.flatMap(r => [['/admin/request', { id: r.id, approve: true }], ['/admin/request', { id: r.id, approve: false }]]),
      ...q.disputes.flatMap(m => [['/admin/resolve', { id: m.id, winner: m.p1 }], ['/admin/resolve', { id: m.id, winner: m.p2 }], ['/admin/resolve', { id: m.id, winner: 0 }]]),
    ];
    $('admOut').querySelectorAll('[data-admin]').forEach((b, i) => { const [p, body] = flat[i]; b.onclick = call(p, body); });
    showToast('Queue updated');
  } catch (e) { showToast(e.message); }
}

/* ============================ FULL-SCREEN GAMES ============================ */
let gsStop = null;
const stakeRow = (def = 1000) => `<div class="flex items-center gap-2 w-full max-w-xs">
  <input id="gStake" type="number" inputmode="numeric" value="${def}" class="flex-1 px-4 py-3 rounded-xl bg-[#08150d] border border-emerald-900 text-sm font-black tabular-nums" />
  <div class="flex gap-1">${[1000, 2000, 5000].map(v => `<button class="px-2.5 py-2 rounded-lg bg-[#0a1f14] border border-emerald-800 text-[10px] font-black" onclick="$('gStake').value=${v};buzz()">${fmt(v)}</button>`).join('')}</div></div>`;
const gsMsg = (ok, msg) => { const el = $('gsMsg'); el.textContent = msg; el.className = 'text-sm font-black ' + (ok === true ? 'text-emerald-300' : ok === false ? 'text-red-300' : 'text-emerald-200/70'); if (ok === true) sfx.win(); else if (ok === false) sfx.lose(); };
const wrap = inner => `<div class="w-full max-w-sm flex flex-col items-center gap-4">${inner}</div>`;
const GAMES_UI = {
  dice: () => wrap(`
    <div class="text-6xl" id="dFace">🎲</div>
    ${stakeRow()}
    <div class="w-full max-w-xs space-y-2">
      <div class="flex justify-between text-xs font-bold"><span>Target</span><b id="dTargetV">50</b></div>
      <input id="dTarget" type="range" min="2" max="98" value="50" class="w-full accent-lime-500">
      <div class="grid grid-cols-2 gap-2">
        <button id="dUnder" class="py-3 rounded-xl gr-green-btn text-xs font-black">Roll Under (<b id="dCU">50%</b>)</button>
        <button id="dOver" class="py-3 rounded-xl gr-play text-xs font-black">Roll Over (<b id="dCO">49%</b>)</button>
      </div>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  slots: () => wrap(`
    <div class="flex gap-2 bg-[#08150d] border-2 border-grgold/50 rounded-2xl p-4">
      ${[0, 1, 2].map(i => `<div class="w-20 h-24 rounded-xl bg-[#041009] border border-emerald-800 flex items-center justify-center overflow-hidden"><div id="reel${i}" class="text-4xl">🍒</div></div>`).join('')}
    </div>
    ${stakeRow()}
    <button id="spinBtn" class="px-8 py-3.5 rounded-xl gr-play text-sm font-black">SPIN</button>
    <div class="text-[10px] text-emerald-200/50 text-center">⭐×80 · 7️⃣×40 · 💎×20 · 🔔×10 · 🍋/🍒×6 · pairs 🍒🔔×2</div>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  roulette: () => wrap(`
    <div class="relative w-56 h-56">
      <div id="wheel" class="wheel absolute inset-0 rounded-full border-8 border-grgold transition-transform duration-[3s]" style="transform: rotate(0deg)"></div>
      <div class="absolute inset-0 flex items-center justify-center"><div id="pocket" class="w-16 h-16 rounded-full bg-[#041009] border-4 border-grgold flex items-center justify-center text-2xl font-black">0</div></div>
    </div>
    ${stakeRow()}
    <div class="grid grid-cols-3 gap-1.5 w-full max-w-xs text-[11px] font-black">
      <button data-rb="red" class="py-2.5 rounded-lg bg-red-600 ring-2 ring-grgold">Red ×2</button>
      <button data-rb="black" class="py-2.5 rounded-lg bg-black border border-white/30">Black ×2</button>
      <button data-rb="odd" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">Odd ×2</button>
      <button data-rb="even" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">Even ×2</button>
      <button data-rb="low" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">1-18 ×2</button>
      <button data-rb="high" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">19-36 ×2</button>
      <button data-rb="dozen:1" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">1st12 ×3</button>
      <button data-rb="dozen:2" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">2nd12 ×3</button>
      <button data-rb="dozen:3" class="py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800">3rd12 ×3</button>
    </div>
    <div class="flex items-center gap-2 w-full max-w-xs">
      <input id="straightN" type="number" min="0" max="36" placeholder="Straight number (×36)" class="flex-1 px-3 py-2.5 rounded-xl bg-[#08150d] border border-emerald-900 text-xs font-semibold">
      <button id="straightGo" class="px-4 py-2.5 rounded-xl gr-play text-xs font-black">Bet</button>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  lotto: () => wrap(`
    <div class="text-[11px] text-emerald-200/70 text-center">Pick exactly 5 numbers (1-36) · 2×2 · 3×10 · 4×500 · 5×100,000</div>
    <div class="grid grid-cols-9 gap-1.5 w-full max-w-xs">${Array.from({ length: 36 }, (_, i) => `<button data-ln="${i + 1}" class="lnb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-[11px] font-black">${i + 1}</button>`).join('')}</div>
    ${stakeRow()}
    <button id="lottoGo" class="px-8 py-3 rounded-xl gr-play text-sm font-black">DRAW</button>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  keno: () => wrap(`
    <div class="text-[11px] text-emerald-200/70 text-center">Pick 1-10 numbers (1-40) · 10 drawn</div>
    <div class="grid grid-cols-8 gap-1.5 w-full max-w-xs">${Array.from({ length: 40 }, (_, i) => `<button data-kn="${i + 1}" class="knb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-[10px] font-black">${i + 1}</button>`).join('')}</div>
    ${stakeRow()}
    <button id="kenoGo" class="px-8 py-3 rounded-xl gr-play text-sm font-black">DRAW</button>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  numbers: () => wrap(`
    <div class="text-[11px] text-emerald-200/70 text-center">Lucky digit: match 0-9 for ×8.5 · or coin flip for ×1.95</div>
    <div class="grid grid-cols-5 gap-2 w-full max-w-xs">${Array.from({ length: 10 }, (_, i) => `<button data-nd="${i}" class="py-3 rounded-xl bg-[#0a1f14] border border-emerald-800 text-lg font-black">${i}</button>`).join('')}</div>
    <div class="grid grid-cols-2 gap-2 w-full max-w-xs">
      <button data-nm="odd" class="py-3 rounded-xl gr-green-btn text-xs font-black">ODD ×1.95</button>
      <button data-nm="even" class="py-3 rounded-xl gr-play text-xs font-black">EVEN ×1.95</button>
    </div>
    ${stakeRow()}
    <div class="text-6xl" id="nFace">❓</div>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  poker: () => wrap(`
    <div class="text-[11px] text-emerald-200/70 text-center">Jacks or Better: tap cards to HOLD, then draw · pair J+ ×1 · two pair ×2 · trips ×3 · straight ×4 · flush ×6 · full house ×9 · quads ×25 · straight flush ×50 · royal ×250</div>
    <div class="flex gap-1.5" id="pCards"></div>
    ${stakeRow()}
    <div class="flex gap-2">
      <button id="pDeal" class="px-6 py-3 rounded-xl gr-play text-xs font-black">DEAL</button>
      <button id="pDraw" class="px-6 py-3 rounded-xl gr-green-btn text-xs font-black" hidden>DRAW</button>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  blackjack: () => wrap(`
    <div class="text-[11px] text-emerald-200/70 text-center">Dealer stands on 17 · blackjack pays 3:2</div>
    <div class="w-full max-w-xs space-y-3">
      <div><div class="text-[10px] font-bold uppercase text-emerald-300/70 mb-1">Dealer</div><div class="flex gap-1.5 min-h-[68px]" id="bjDealer"></div></div>
      <div><div class="text-[10px] font-bold uppercase text-grgold mb-1">You</div><div class="flex gap-1.5 min-h-[68px]" id="bjPlayer"></div></div>
    </div>
    ${stakeRow()}
    <div class="flex gap-2 flex-wrap justify-center">
      <button id="bjDeal" class="px-6 py-3 rounded-xl gr-play text-xs font-black">DEAL</button>
      <button id="bjHit" class="px-5 py-3 rounded-xl gr-green-btn text-xs font-black" hidden>HIT</button>
      <button id="bjStand" class="px-5 py-3 rounded-xl bg-[#0a1f14] border border-emerald-700 text-xs font-black" hidden>STAND</button>
      <button id="bjDouble" class="px-5 py-3 rounded-xl bg-[#0a1f14] border border-grgold/60 text-xs font-black text-grgold" hidden>×2</button>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
  crash: () => wrap(`
    <div class="text-7xl" id="cRocket">🚀</div>
    <div class="text-6xl font-black rocket-glow tabular-nums" id="cMult">1.00×</div>
    ${stakeRow()}
    <button id="cGo" class="px-10 py-3.5 rounded-xl gr-play text-sm font-black">LAUNCH</button>
    <button id="cCash" class="px-10 py-3.5 rounded-xl gr-green-btn text-sm font-black" hidden>CASH OUT</button>
    <div id="gsMsg" class="text-sm font-black h-5"></div>`),
};

let currentGame = null;
function openGame(id) {
  buzz(); sfx.tap();
  const g = CATALOG.find(x => x.id === id);
  if (!g) return;
  recentsPush(id);
  if (g.lobby) { location.href = `/practice.html?game=${id}`; return; }
  currentGame = id;
  $('gsTitle').textContent = g.name;
  $('gsBody').innerHTML = GAMES_UI[id]();
  $('gameScreen').hidden = false;
  paintBalances();
  bindGame(id);
}
function closeGame() {
  if (gsStop) { gsStop(); gsStop = null; }
  $('gameScreen').hidden = true;
  currentGame = null;
  refresh().catch(() => {});
}
function recentsPush(id) {
  recents = [id, ...recents.filter(x => x !== id)].slice(0, 8);
  lset('gr_recents', JSON.stringify(recents));
  renderTiles();
}
const stakeVal = () => { const v = Math.floor(+$('gStake').value); if (!(v >= 1000)) { showToast('Minimum stake is 1,000 UGX'); return 0; } return v; };
async function gsPlay(path, body) {
  try {
    const d = await api(path, body);
    if (typeof d.balance === 'number') { me.balance = d.balance; paintBalances(); }
    return d;
  } catch (e) { gsMsg(false, e.message); return null; }
}
