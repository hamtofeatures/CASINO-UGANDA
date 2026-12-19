/* GREENROOM app — dashboard, wallet, full-screen casino games */
const sget = k => { try { return sessionStorage.getItem(k); } catch { return null; } };
const lget = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lset = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
// Escape every server- or admin-controlled string before it goes through innerHTML.
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = sget('gr_token') || '', me = null, cfg = null;
let filterCat = 'house';
const VS_PILL = g => {
  const cls = g.vs === 'house' ? 'bg-amber-400/15 text-amber-300 border-amber-400/30' : g.vs === 'cpu' ? 'bg-white/5 text-emerald-200/80 border-white/10' : 'bg-emerald-400/15 text-emerald-300 border-emerald-400/30';
  const label = g.vs === 'house' ? 'VS HOUSE' : g.vs === 'cpu' ? 'VS CPU · FREE' : 'VS PLAYER';
  return `<span class="px-2 py-0.5 rounded-full border ${cls} text-[9px] font-black uppercase tracking-wide">${label}</span>`;
};
// Legacy deep links (#/games/ugandan, #/games/all, …) map onto the three counterparty tabs.
const TAB_MAP = { people: 'people', house: 'house', practice: 'practice', casino: 'house', ugandan: 'house', skill: 'practice', all: 'house' };
let soundOn = lget('gr_sound') !== '0', hapticOn = lget('gr_haptic') !== '0';
let lang = lget('gr_lang') || 'en';
let sessionStart = Number(sget('gr_session') || 0) || Date.now();
let sessionStartBal = null;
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
  en: { nav_home: 'Home', nav_games: 'Games', nav_wallet: 'Wallet', nav_leagues: 'Leagues', nav_history: 'History', nav_chat: 'Live Chat',
    my_wallet: 'My Wallet', ugandan_games: 'Ugandan Games', casino_games: 'Casino Games', skill_tables: '3D Skill Tables', rewards_vip: 'Rewards & VIP', see_all: 'See All →',
    recent_games: '🕐 RECENT GAMES', daily_challenges: 'Daily Challenges', your_rewards: 'Your Rewards',
    join_now: 'Join Now →', top_up: 'Top up →', play: 'Play', deposit: '⬆️ Deposit',
    withdraw: '⬇️ Withdraw', balance: 'Total available balance', favourites: 'Favourites', support: 'Support', settings: 'Settings',
    bonuses: 'Bonuses', rewards: 'Rewards', send: 'Send', exit: 'Back', logout: 'Log out', save: 'Save', exclude: 'Exclude',
    notifications: '🔔 Notifications', transactions: 'Recent transactions',
    session_time: 'Session time', sound: 'Sound', haptics: 'Haptics', language: 'Language',
    rg_tools: 'Responsible-play tools', break_title: 'Time for a break?', break_body: 'You have been playing for an hour. A short break keeps the game fun.',
    continue: 'Continue', take_break: 'Take a break', promo1: 'PLAY & WIN BIG TODAY!', promo1sub: 'Lotto, Keno, Slots, Crash & more — all in one room.',
    promo3sub: 'Set limits, take breaks, self-exclude anytime.', chat_with_us: 'Chat with us', limits: '🛡️ Limits & self-exclusion',
    get_address: 'Get payment address', claim_deposit: 'Claim deposit', request_withdrawal: 'Request withdrawal' },
  lg: { nav_home: 'Maka', nav_games: 'Emizannyo', nav_wallet: 'Akabaati', nav_leagues: 'Liigi', nav_history: 'Ebyakolebwa', nav_chat: 'Okuwulizagana',
    my_wallet: 'Akabaati kyange', ugandan_games: 'Emizannyo gy\'Uganda', casino_games: 'Emizannyo gya Casino', skill_tables: 'Emizannyo gy\'Emmeeza 3D', rewards_vip: 'Engule & VIP', see_all: 'Laba byonna →',
    recent_games: '🕐 EBIZANNYE KATI', daily_challenges: 'Emipinga y\'olunaku', your_rewards: 'Engule zo',
    join_now: 'Nyiga wano →', top_up: 'Ssaamu ensimbi →', play: 'Ozannya', deposit: '⬆️ Ssaamu ensimbi',
    withdraw: '⬇️ Kkebula ensimbi', balance: 'Ensimbi', favourites: 'By\'okwagala', support: 'Obuyambi', settings: 'Enteekateeka',
    bonuses: 'Bonasi', rewards: 'Engule', send: 'Wooma', exit: 'Emabeko', logout: 'SOOKA mu', save: 'Teeka', exclude: 'Eewaale',
    notifications: '🔔 Empapyo', transactions: 'By\'osoosemu okola',
    session_time: 'Akaseera', sound: 'Edoboozi', haptics: 'Okunyumizibwa', language: 'Olulimi',
    rg_tools: 'By\'okwerinda', break_title: 'Weesunga akaseera?', break_body: 'Ozannye sawa emu. Weesungamu kaseera.',
    continue: 'Komezza wo', take_break: 'Weesunge', promo1: 'OZANNYA & PETTA ENSIMBI!', promo1sub: 'Lotto, Keno, Slots, Crash n\'ebirala — mu kisenge kimu.',
    promo3sub: 'Teeka emidaala, weesunge, osobola okwewaala wonna wona.', chat_with_us: 'Wulirizana naffe', limits: '🛡️ Emidaala & okwewaala',
    get_address: 'Funa endagiriro', claim_deposit: 'Kiriza ekyosiisidwa', request_withdrawal: 'Saba okukkebula' }
};
const t = k => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;
function applyLang() {
  document.documentElement.lang = lang === 'lg' ? 'lg' : 'en';
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  if ($('acLang')) $('acLang').value = lang;
}

/* ============================ API & SESSION ============================ */
async function api(path, body, method) {
  const h = { Authorization: 'Bearer ' + token };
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
async function loadMe() {
  const since = new Date(sessionStart).toISOString().slice(0, 19).replace('T', ' ');
  me = await api('/me?since=' + encodeURIComponent(since));
  paintBalances(); paintHeroStats();
}
async function refreshSessionNet() {
  try {
    const since = new Date(sessionStart).toISOString().slice(0, 19).replace('T', ' ');
    const d = await api('/me?since=' + encodeURIComponent(since));
    if (d && typeof d.sessionNet === 'number') { me.sessionNet = d.sessionNet; paintBalances(); }
  } catch {}
}
function paintBalances() {
  const b = `${fmt(me.balance)} UGX`;
  $('walletBalance').textContent = b; $('walletBig').textContent = b; $('gsBalance').textContent = b;
  if (sessionStartBal == null) sessionStartBal = me.balance;
  if (typeof me.balance === 'number' && $('gsSession')) {
    const net = typeof me.sessionNet === 'number' ? me.sessionNet : (me.balance - sessionStartBal);
    $('gsSession').textContent = `Session: ${net >= 0 ? '+' : '−'}${fmt(Math.abs(net))} UGX`;
    $('gsSession').className = `text-xs font-black tabular-nums ${net >= 0 ? 'text-emerald-300' : 'text-red-300'}`;
  }
  $('playerTag').textContent = `${me.name || me.phone}${me.verified ? ' · ID ✓' : ' · ID pending'}`;
  $('verifiedTick').classList.toggle('hidden', !me.verified);
  const init = avatarGlyph(me.avatar, String(me.id).slice(-2));
  $('drawerAvatar').textContent = init; $('profileInitial').textContent = init;
  $('drawerName').textContent = me.name || me.phone; $('drawerPhone').textContent = `ID #${me.id}`;
  paintAvatarDiscs();
}

/* ============================ CATALOG & TILES ============================ */
const CATALOG = [
  { id: 'lotto', name: 'Uganda Lotto', icon: '🎱', cat: 'ugandan', vs: 'house', blurb: 'Pick 5 of 36 · match to win' },
  { id: 'keno', name: 'Keno', icon: '🔴', cat: 'ugandan', vs: 'house', blurb: 'Pick up to 10 of 40' },
  { id: 'numbers', name: 'Local Numbers', icon: '🔢', cat: 'ugandan', vs: 'house', blurb: 'Lucky digit & odd/even' },
  { id: 'omweso', pvp: true, name: 'Omweso', icon: '🪵', cat: 'ugandan', vs: 'player', blurb: 'Staked 1v1 · server referee' },
  { id: 'slots', name: 'Slots', icon: '🎰', cat: 'casino', vs: 'house', blurb: '3 reels · triple pays big' },
  { id: 'roulette', name: 'Roulette', icon: '🎡', cat: 'casino', vs: 'house', blurb: 'Single-zero wheel' },
  { id: 'blackjack', name: 'Blackjack', icon: '🂡', cat: 'casino', vs: 'house', blurb: 'Beat the dealer to 21' },
  { id: 'poker', name: 'Poker', icon: '🃏', cat: 'casino', vs: 'house', blurb: 'Jacks or Better draw' },
  { id: 'crash', name: 'Crash', icon: '🚀', cat: 'casino', vs: 'house', blurb: 'Cash out before the bust' },
  { id: 'dice', name: 'Dice', icon: '🎲', cat: 'casino', vs: 'house', blurb: 'Set your own odds' },
  { id: 'matatu', pvp: true, name: 'Matatu', icon: '🂱', cat: 'skill', vs: 'player', blurb: 'Staked 1v1 · server referee' },
  { id: 'drafts', pvp: true, name: 'Drafts', icon: '👑', cat: 'skill', vs: 'player', blurb: 'Staked 1v1 · server referee' },
  { id: 'chess', pvp: true, name: 'Mini Chess', icon: '♟️', cat: 'skill', vs: 'cpu', blurb: '5×5 legal chess', lobby: true },
  { id: 'ludo', pvp: true, name: 'Quick Ludo', icon: '🎯', cat: 'skill', vs: 'cpu', blurb: '3D die race', lobby: true },
  { id: 'pool', pvp: true, name: '8-Ball Pool', icon: '🎱', cat: 'skill', vs: 'cpu', blurb: '3D cue physics', lobby: true },
];
let GAME_FLAGS = {};
// Games with a live server-side rules engine: open for staked play even in
// real-money mode (mirrors ENGINES in src/server.js).
const PVP_OPEN = ['drafts', 'matatu', 'omweso'];
// Platform charge (%) and live mode come from GET /config so the UI never
// hard-codes them; defaults only cover the moment before the fetch lands.
let PLATFORM_CHARGE = 0.10, IS_LIVE = false;
(async () => {
  try {
    const d = await (await fetch('/config')).json();
    if (d && typeof d.chargePct === 'number') PLATFORM_CHARGE = d.chargePct / 100;
    IS_LIVE = !!(d && d.live);
    if (typeof updGsPay === 'function') updGsPay();
    if (typeof renderTiles === 'function') renderTiles();
    if (typeof refreshQuickMatch === 'function' && !$('view-leagues')?.hidden) refreshQuickMatch();
  } catch {}
})();
async function loadGameFlags() {
  try {
    const r = await fetch('/games/status');
    const d = await r.json();
    if (d && d.flags) { GAME_FLAGS = d.flags; renderTiles(); if ($('deckViewport') && $('deckViewport').dataset.ready) { buildDeckCards(); deckRelayout(); } }
  } catch {}
}
const isGameClosed = id => GAME_FLAGS[id] && GAME_FLAGS[id].enabled === false;
loadGameFlags();
const duelCard = g => {
  const closed = isGameClosed(g.id);
  const badge = closed
    ? '<span class="px-2 py-0.5 rounded-full bg-red-950/90 border border-red-700/70 text-[9px] font-black text-red-300 uppercase tracking-wide">Closed</span>'
    : VS_PILL(g);
  return `
  <div class="duel-card${closed ? ' is-closed' : ''}" data-tile="${g.id}">
    <div class="absolute top-3 right-3">${badge}</div>
    <div class="deck-icon-stage">${g.icon}</div>
    <div class="text-center px-2">
      <div class="text-lg font-black text-white leading-tight">${esc(g.name)}</div>
      <div class="text-xs text-emerald-100/70 leading-snug mt-1">${esc(closed && GAME_FLAGS[g.id].note ? GAME_FLAGS[g.id].note : g.blurb)}</div>
    </div>
    <button class="w-4/5 py-2.5 rounded-xl ${closed || (g.pvp && IS_LIVE && !PVP_OPEN.includes(g.id)) ? 'bg-slate-800 text-slate-400' : 'gr-play'} text-xs font-black" onclick="${closed ? '' : g.pvp ? (PVP_OPEN.includes(g.id) ? `openGame('${g.id}')` : `openPvp('${g.id}')`) : `openGame('${g.id}')`}">${closed ? 'Closed' : g.pvp && IS_LIVE && !PVP_OPEN.includes(g.id) ? 'Paused' : g.pvp && !PVP_OPEN.includes(g.id) ? 'Find opponent ▸' : t('play') + ' ▸'}</button>
  </div>`;
};
let shelfList = [], shelfIdx = 0;
function renderTiles() {
  const shelf = $('gamesShelf');
  if (!shelf) return;
  const q = ($('gameSearch').value || '').toLowerCase();
  const list = CATALOG.filter(g =>
    (filterCat === 'people' ? g.pvp : filterCat === 'practice' ? g.lobby : g.vs === 'house' && !g.pvp) &&
    (!q || g.name.toLowerCase().includes(q) || g.blurb.toLowerCase().includes(q)));
  shelfList = list;
  shelfIdx = 0;
  shelf.innerHTML = list.map(duelCard).join('') || '<div class="duel-card"><p class="text-sm text-emerald-200/60">No games match.</p></div>';
  $('gamesDots').innerHTML = list.map((_, i) =>
    `<button type="button" aria-label="Show game ${i + 1}" data-dot="${i}" class="h-1.5 rounded-full transition-all ${i === 0 ? 'w-5 bg-grgold' : 'w-1.5 bg-emerald-500/35'}"></button>`).join('');
  shelf.scrollLeft = 0;
  syncDots();
}
function shelfStep() {
  const shelf = $('gamesShelf');
  return shelf.children.length ? shelf.children[0].offsetWidth + 12 : 0;
}
function syncDots() {
  const shelf = $('gamesShelf');
  if (!shelf || !shelf.children.length) return;
  const idx = Math.min(shelf.children.length - 1, Math.max(0, Math.round(shelf.scrollLeft / shelfStep())));
  shelfIdx = idx;
  $('gamesDots').querySelectorAll('[data-dot]').forEach((b, i) => {
    b.className = 'h-1.5 rounded-full transition-all ' + (i === idx ? 'w-5 bg-grgold' : 'w-1.5 bg-emerald-500/35');
  });
  const g = shelfList[idx];
  if (g && $('gamesDockHint')) $('gamesDockHint').textContent = `Tap to launch ${g.name}<span class="ml-1 px-1.5 py-0.5 rounded-full align-middle ${g.vs === 'house' ? 'bg-amber-400/15 text-amber-300 border border-amber-400/30' : g.vs === 'cpu' ? 'bg-white/5 text-emerald-200/80 border border-white/10' : 'bg-emerald-400/15 text-emerald-300 border border-emerald-400/30'} text-[10px] font-black tracking-wide">${g.vs === 'house' ? 'VS HOUSE' : g.vs === 'cpu' ? 'VS CPU' : 'VS PLAYER'}</span>`;
}
$('gamesDock').addEventListener('click', () => {
  const g = shelfList[shelfIdx];
  if (!g) return;
  buzz(14); sfx.tap();
  openGame(g.id);
});
$('gamesShelf').addEventListener('scroll', () => requestAnimationFrame(syncDots), { passive: true });
$('gamesDots').addEventListener('click', e => {
  const b = e.target.closest('[data-dot]');
  if (!b) return;
  buzz(6); sfx.tap();
  $('gamesShelf').scrollTo({ left: +b.dataset.dot * shelfStep(), behavior: 'smooth' });
});
$('gameSearch').addEventListener('input', renderTiles);
document.querySelectorAll('.cat-chip').forEach(ch => ch.addEventListener('click', () => pickCat(ch.dataset.tab)));

/* ============================ NAV — hash router (Hub → Full-Screen) ============================ */
const SCREENS = ['home', 'games', 'wallet', 'deposit', 'withdraw', 'leagues', 'rewards', 'account'];
const ROUTE_ALIAS = { settings: 'account', profile: 'account' };
const SUB_TITLES = {
  games: { people: 'Play People', house: 'Casino — vs the house', practice: 'Practice — vs CPU, free' },
  wallet: 'Wallet', deposit: 'Deposit Crypto', withdraw: 'Withdraw Funds', leagues: 'Weekly Leagues', rewards: 'Rewards & VIP', settings: 'Settings & Support', profile: 'Profile',
};
function openView(route, push = true) {
  const [name, param] = String(route).split('/');
  const view = SCREENS.includes(name) ? name : (ROUTE_ALIAS[name] || 'home');
  SCREENS.forEach(s => { const el = $('view-' + s); if (el) el.hidden = s !== view; });
  if ($('subHeader')) $('subHeader').hidden = view === 'home';
  if ($('subTitle')) $('subTitle').textContent = view === 'games' ? (SUB_TITLES.games[param] || SUB_TITLES.games.all) : (SUB_TITLES[view] || '');
  document.querySelectorAll('.nav').forEach(b => {
    const on = b.dataset.v === view;
    b.classList.toggle('text-grgold', on); b.classList.toggle('bg-[#0a1f14]', on);
  });
  if (view === 'games') {
    if ($('gameSearch')) $('gameSearch').value = '';
    filterCat = TAB_MAP[param] || 'house'; syncCatChips(); renderTiles(); loadGameFlags();
    if ($('gamesPrompt')) $('gamesPrompt').textContent = SUB_TITLES.games[filterCat] || SUB_TITLES.games.house;
  }
  if (view === 'wallet' || view === 'deposit' || view === 'withdraw') { paintCashierState(); paintGr(); if (!grCfg) loadGr(); if (view === 'wallet') refreshHistory(); }
  if (view === 'leagues') { refreshLeagues(); refreshQuickMatch(); }
  if (view === 'rewards') paintRewardsAndVip();
  if (view === 'account') paintAccount();
  if (view === 'home') { initHero3D(); initDeck(); initPromo(); } else stopHero3D();
  window.scrollTo({ top: 0 });
  if (push) {
    history.pushState({ gr: route, prev: (history.state && history.state.gr) || null }, '', '#/' + route);
  } else {
    history.replaceState({ gr: route, prev: history.state ? history.state.prev : null }, '');
  }
}
function goBack() { // phone Back-safe: deep links fall back to Home instead of leaving the app
  if (history.state && history.state.prev) history.back();
  else location.hash = '#/home';
}
const go = v => openView(v, true);
window.addEventListener('hashchange', () => {
  const route = location.hash.replace(/^#\/?/, '') || 'home';
  if (route.startsWith('game/')) return showGame(route.split('/')[1]);
  if (!$('gameScreen').hidden) closeGame(true);
  openView(route, false);
});
function syncCatChips() {
  document.querySelectorAll('.cat-chip').forEach(c => {
    const on = c.dataset.tab === filterCat;
    c.className = `cat-chip px-3.5 py-1.5 rounded-full text-[11px] font-extrabold ${on ? 'bg-grgold text-[#1a1203]' : 'bg-[#0a1f14] border border-emerald-800 text-emerald-100'}`;
  });
}
function pickCat(cat) { filterCat = cat; buzz(); sfx.tap(); syncCatChips(); renderTiles(); }
/* Gold Lounge hero: 3D coin emblem, paused whenever Home is hidden or the tab is not visible. */
let heroRaf = null, heroResize = null, heroRenderer = null, heroScene = null;
function initHero3D() {
  const canvas = $('hero3d');
  if (!canvas || typeof THREE === 'undefined') return;
  stopHero3D();
  const parent = canvas.parentElement;
  let renderer;
  try { renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true }); } catch { return; }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  camera.position.set(0, 0.4, 5.2);
  const amb = new THREE.AmbientLight(0xffffff, 0.75);
  const key = new THREE.DirectionalLight(0xffe7a3, 1.4); key.position.set(3, 4, 5);
  const rim = new THREE.PointLight(0x22c55e, 1.5, 16); rim.position.set(-3, -1, 3);
  scene.add(amb, key, rim);
  const group = new THREE.Group(); scene.add(group);
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xf5b727, metalness: 0.85, roughness: 0.22 });
  const emeraldMat = new THREE.MeshStandardMaterial({ color: 0x22c55e, metalness: 0.55, roughness: 0.28 });
  const coin = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.22, 48), goldMat);
  coin.rotation.x = Math.PI / 2; group.add(coin);
  const innerDisc = new THREE.Mesh(new THREE.CylinderGeometry(0.86, 0.86, 0.25, 36), emeraldMat);
  innerDisc.rotation.x = Math.PI / 2; group.add(innerDisc);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.58, 0.045, 16, 64), goldMat);
  ring.rotation.x = 0.55; ring.rotation.y = 0.35; group.add(ring);
  const gemGeo = new THREE.OctahedronGeometry(0.18, 0);
  const gems = Array.from({ length: 4 }, (_, i) => {
    const g = new THREE.Mesh(gemGeo, i % 2 === 0 ? goldMat : emeraldMat);
    scene.add(g); return { mesh: g, angle: (i * Math.PI) / 2 };
  });
  heroScene = scene;
  const resize = () => {
    const w = parent.clientWidth || 300, h = parent.clientHeight || 200;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  resize();
  heroResize = resize;
  window.addEventListener('resize', heroResize);
  const animate = t => {
    if (document.hidden) { heroRaf = requestAnimationFrame(animate); return; }
    const s = t * 0.001;
    group.rotation.y = s * 0.65;
    group.rotation.x = Math.sin(s * 0.8) * 0.14;
    group.position.y = Math.sin(s * 1.4) * 0.12;
    ring.rotation.z = -s * 0.45;
    gems.forEach((g, idx) => {
      const a = g.angle + s * 0.9;
      g.mesh.position.set(Math.cos(a) * 1.85, Math.sin(a * 1.5 + idx) * 0.45, Math.sin(a) * 1.1);
      g.mesh.rotation.y = s * 2;
    });
    renderer.render(scene, camera);
    heroRaf = requestAnimationFrame(animate);
  };
  heroRaf = requestAnimationFrame(animate);
}
function stopHero3D() {
  if (heroRaf) { cancelAnimationFrame(heroRaf); heroRaf = null; }
  if (heroResize) { window.removeEventListener('resize', heroResize); heroResize = null; }
  if (heroScene) {
    heroScene.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) { (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose()); }
    });
    heroScene = null;
  }
  if (heroRenderer) { heroRenderer.dispose(); heroRenderer = null; }
}
function celebrate(big) {
  if (typeof confetti !== 'function' || document.hidden) return;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  confetti({ particleCount: big ? 130 : 60, spread: big ? 80 : 55, origin: { y: 0.65 },
    colors: ['#fde047', '#f5b727', '#22c55e', '#ffffff'] });
}
function paintHeroStats() {
  const ledger = (me && me.ledger) || [];
  const wins = ledger.filter(l => (l.type.endsWith('_win') || l.type === 'win' || l.type === 'league_prize') && l.amount > 0);
  const played = ledger.filter(l => l.type === 'casino_stake' || l.type === 'stake' || l.type === 'league_entry').length;
  const best = wins.reduce((a, l) => Math.max(a, l.amount), 0);
  if ($('statRounds')) $('statRounds').textContent = fmt(played);
  if ($('statWins')) $('statWins').textContent = fmt(wins.length);
  if ($('statBest')) $('statBest').textContent = fmt(best);
}

/* ============================ SHEETS ============================ */
$('btnMenu').onclick = () => { buzz(); $('drawer').hidden = false; tickSession(); };
$('btnBell').onclick = async () => { buzz(); $('bellPanel').hidden = false; await refreshBell(); };
$('btnProfile').onclick = () => { buzz(); go('account'); };
$('btnWalletGo').onclick = $('btnWalletPlus').onclick = () => go('wallet');

/* ============================ ACCOUNT (merged Profile + Settings) ============================ */
let breakOn = lget('gr_break') !== '0';
const PF_TIERS = { 1: 'Bronze', 2: 'Silver', 3: 'Gold', 4: 'Diamond' };
async function paintAccount() {
  if (!$('faq').children.length) renderFaq();
  if (!token) return;
  try {
    const p = await api('/profile');
    if (me) me.avatar = p.avatar || me.avatar || '';
    $('acName').textContent = p.name;
    const vb = $('acVerified');
    vb.textContent = p.verified ? 'Verified ✓' : 'Unverified';
    vb.className = `px-2 py-0.5 rounded-full text-[9px] font-black shrink-0 ${p.verified ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}`;
    $('acMeta').textContent = `#${p.id} · Joined ${p.joined ? new Date(p.joined.replace(' ', 'T')).toLocaleDateString() : '—'}`;
    $('acTier').textContent = `${PF_TIERS[p.tier] || 'Bronze'} tier`;
    $('acRounds').textContent = fmt(p.rounds);
    $('acWinRate').textContent = p.rounds ? Math.round(p.wins / p.rounds * 100) + '%' : '—';
    $('acBiggest').textContent = fmt(p.biggest);
    $('acKycCard').hidden = !!p.verified;
    if (!p.verified) {
      $('acKyc').textContent = 'Unverified';
      $('acKyc').className = 'px-2 py-0.5 rounded-full text-[9px] font-black bg-amber-500/20 text-amber-300';
      $('acKycNote').textContent = 'Verification unlocks withdrawals of UGX 100,000 or more. Leagues are scored from verified 1v1 matches. Demo play stays open meanwhile.';
    }
    $('acLimit').textContent = `${fmt(p.dailyLimit)} / day`;
    $('acExcl').textContent = p.excludedUntil > Date.now() ? `Until ${new Date(p.excludedUntil).toLocaleDateString()} ›` : 'Not active ›';
    $('acSess').textContent = `${p.sessions} active session${p.sessions === 1 ? '' : 's'}`;
    $('acBreak').checked = breakOn;
    $('acSound').checked = soundOn; $('acHaptic').checked = hapticOn;
    $('acLang').value = lang;
    paintAvatarDiscs();
    paintProfileSession();
    api('/leagues').then(d => {
      const m = d.mine;
      if (!m) { $('acLeague').textContent = '🏆 No active league — tap to view leagues'; return; }
      const rank = d.standings.findIndex(r => r.user === me?.id) + 1;
      $('acLeague').textContent = `🏆 ${PF_TIERS[m.tier] || ''} league — rank ${rank || '—'} of ${d.standings.length} · ${m.score} pts`;
    }).catch(() => {});
  } catch (e) { showToast(e.message); }
}
function paintProfileSession() {
  const el = $('sessionLen'); if (!el) return;
  const mins = Math.floor((Date.now() - sessionStart) / 60000);
  el.textContent = mins >= 60 ? `${Math.floor(mins / 60)}h ${mins % 60}m` : `${mins}m`;
}
$('acLeague').onclick = () => go('leagues');
$('acLimit').onclick = () => go('wallet');
$('acExcl').onclick = () => { buzz(); coolSheet.hidden = false; };
async function setCool(days) {
  try {
    await api('/exclude', { days });
    coolSheet.hidden = true;
    showToast(`Cool-off active for ${days === 1 ? '24 hours' : days === 365 ? '1 year' : days + ' days'}`);
    paintAccount();
  } catch (e) { showToast(e.message); }
}
$('acEditName').onclick = () => { $('acNameInput').value = me?.name || ''; $('acNameEdit').hidden = false; };
$('acNameCancel').onclick = () => { $('acNameEdit').hidden = true; };
$('acNameSave').onclick = async () => {
  try {
    await api('/profile/name', { name: $('acNameInput').value });
    showToast('Name updated');
    $('acNameEdit').hidden = true;
    await loadMe(); paintAccount();
  } catch (e) { showToast(e.message); }
};
$('acKycBtn').onclick = () => showToast('ID upload is coming soon — verification will unlock 100k+ withdrawals');
$('acPwToggle').onclick = () => { $('acPwForm').hidden = !$('acPwForm').hidden; };
$('acPwSave').onclick = async () => {
  try {
    const d = await api('/profile/password', { currentPassword: $('acPwCur').value, newPassword: $('acPwNew').value });
    // The server revokes every session on password change; it hands back a
    // fresh token for this device, so the current session stays alive.
    if (d && d.token) { token = d.token; try { sessionStorage.setItem('gr_token', token); } catch {} }
    showToast('Password changed — other devices were logged out');
    $('acPwCur').value = $('acPwNew').value = '';
    $('acPwForm').hidden = true;
  } catch (e) { showToast(e.message); }
};
$('acLogoutAll').onclick = async () => {
  try { await api('/logout/all'); } catch {}
  signOut(); showToast('Logged out of all devices');
};
$('acLogout').onclick = () => { buzz(); act('/logout'); };
$('acBreak').onchange = e => { breakOn = e.target.checked; lset('gr_break', breakOn ? '1' : '0'); };
$('acSound').onchange = e => { soundOn = e.target.checked; lset('gr_sound', soundOn ? '1' : '0'); if (soundOn) sfx.tap(); };
$('acHaptic').onchange = e => { hapticOn = e.target.checked; lset('gr_haptic', hapticOn ? '1' : '0'); buzz(20); };
$('acLang').onchange = e => { lang = e.target.value; lset('gr_lang', lang); applyLang(); renderTiles(); };

function sheet(kind) {
  buzz();
  if (kind === 'bonuses' || kind === 'rewards' || kind === 'vip') return go('rewards');
  if (kind === 'settings') { $('drawer').hidden = false; return; }
  const S = $('sheetBox'), B = $('sheetBody');
  const rows = h => { B.innerHTML = h; S.hidden = false; };
  if (kind === 'slotsinfo') return rows(`
    <h3 class="text-sm font-black">🎰 Lucky Slots — paytable</h3>
    <p class="text-emerald-200/80">Three weighted reels drawn with server-side crypto RNG. RTP ≈ 92% before the platform charge.</p>
    <div class="space-y-1.5">
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 flex justify-between"><span>⭐ ⭐ ⭐</span><b class="gold-text">×80</b></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 flex justify-between"><span>7️⃣ 7️⃣ 7️⃣</span><b class="gold-text">×40</b></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 flex justify-between"><span>💎 💎 💎</span><b class="gold-text">×20</b></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 flex justify-between"><span>🔔 🔔 🔔</span><b class="gold-text">×10</b></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 flex justify-between"><span>🍋 🍋 🍋 or 🍒 🍒 🍒</span><b class="gold-text">×6</b></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3 flex justify-between"><span>Any two 🍒 or two 🔔</span><b class="gold-text">×2</b></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">A ${Math.round(PLATFORM_CHARGE * 100)}% platform charge applies to the profit of a winning spin — never to the returned stake.</div>
    </div>`);
  if (kind === 'diceinfo') return rows(`
    <h3 class="text-sm font-black">🎲 Gold Dice — how it works</h3>
    <p class="text-emerald-200/80">A number from 0 to 99 is drawn with server-side crypto RNG. Roll UNDER your target or OVER it to win.</p>
    <div class="space-y-1.5">
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Win chance: equal to the target (under) or 99 − target (over).</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Multiplier: 99 ÷ win chance — a 1% house edge. RTP ≈ 99% before the platform charge.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Max win: ×49.50 gross at target 2 (under) or 98 (over).</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">A ${Math.round(PLATFORM_CHARGE * 100)}% platform charge applies to the profit of a winning round — never to the returned stake.</div>
    </div>`);
  if (kind === 'responsible') return rows(`
    <p class="text-emerald-200/80">GREENROOM supports responsible play. 18+ only.</p>
    <div class="space-y-1.5">
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Daily deposit limit: lower it anytime in <button class="text-grgold font-bold" onclick="sheetBox.hidden=true;go('wallet')">Wallet</button>.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Cool-off & self-exclusion: from 1 day to a full year, instantly applied.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Session reminders: we nudge you after every hour of play.</div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 p-3">Need help? TheHopeLine Uganda: +256 800 100 066 · <button class="text-grgold font-bold" onclick="sheetBox.hidden=true;go('account')">Live chat</button></div>
    </div>`);
}

/* ============================ WALLET — GREENROOM CRYPTO ============================ */
const ASSET_NAMES = { 'USDT-BEP20': 'USDT · BNB Chain (BEP20)', 'USDT-XLAYER': 'USDT · X Layer (OKX)', 'USDT-SOL': 'USDT · Solana', 'USDT-ERC20': 'USDT · Ethereum (ERC20)' };
const ASSET_TICKERS = { 'USDT-BEP20': 'USDT', 'USDT-XLAYER': 'USDT', 'USDT-SOL': 'USDT', 'USDT-ERC20': 'USDT' };
const GR_CONFIRMATIONS = { 'USDT-BEP20': 15, 'USDT-XLAYER': 20, 'USDT-SOL': 1, 'USDT-ERC20': 12 };
function copyText(id) { navigator.clipboard?.writeText($(id).textContent); showToast('Copied'); buzz(); }
let grCfg = null, grPick = null;
function paintCashierState() {
  const on = grCfg ? !!grCfg.enabled : !!(cfg && cfg.live && (cfg.assets || []).length);
  const box = $('cashier');
  if (box) box.hidden = !on;
  const note = $('grCashierNote');
  if (note) {
    note.hidden = on;
    if (!on) {
      const demo = cfg ? !cfg.live : !(grCfg && grCfg.live);
      const body = $('grCashierNoteBody');
      if (body) body.textContent = demo
        ? 'Demo mode: the platform runs on free demo credits, so crypto deposits are switched off. Your demo balance works for every game — the cashier opens once the platform goes live.'
        : 'The cashier is not accepting deposits right now — no deposit network is configured. Please try again shortly or reach us from Settings & Support.';
    }
  }
}
const grClosed = a => !!(grCfg && grCfg.flags && grCfg.flags[a] && grCfg.flags[a].enabled === false);
async function loadGr() {
  try { grCfg = await api('/gr/config'); } catch { return; }
  paintCashierState();
  if (!grCfg.enabled) return;
  const open = grCfg.assets.filter(a => !grClosed(a));
  const chips = grCfg.assets.map(a => {
    const closed = grClosed(a);
    const note = closed && grCfg.flags[a].note ? ` title="${grCfg.flags[a].note.replace(/"/g, '&quot;')}"` : '';
    return `<button data-ga="${a}"${closed ? '' : ` onclick="pickAsset('${a}')"`}${note} class="gra px-2 py-2.5 rounded-xl border text-[11px] font-black ${closed ? 'border-red-900/60 bg-red-950/30 text-red-300/50' : 'border-emerald-900 bg-[#08150d] text-emerald-200/80'}">${ASSET_TICKERS[a] || a}</button>`;
  }).join('')
    + ['BTC', 'ETH', 'BNB'].map(t => `<div class="px-2 py-2.5 rounded-xl border border-emerald-900/60 bg-[#08150d]/60 text-[11px] font-black text-emerald-200/30 text-center">${t} · soon</div>`).join('');
  $('grAssets').innerHTML = chips;
  $('grNet').innerHTML = open.map(a => `<option value="${a}">${ASSET_NAMES[a] || a}</option>`).join('');
  $('wdAsset').innerHTML = open.map(a => `<option value="${a}">${ASSET_TICKERS[a] || a}</option>`).join('');
  $('grMin').textContent = `${grCfg.minDepositUsd} USDT`;
  $('grConf').textContent = `${GR_CONFIRMATIONS[open[0] || grCfg.assets[0]] || 15} blocks`;
  grPick = open[0] || null;
  paintGr();
}
function pickAsset(a) {
  grPick = a;
  document.querySelectorAll('#grAssets .gra').forEach(b => {
    const on = b.dataset.ga === a;
    b.className = `gra px-2 py-2.5 rounded-xl border text-[11px] font-black ${on ? 'border-grgold bg-amber-500/15 text-grgold' : 'border-emerald-900 bg-[#08150d] text-emerald-200/80'}`;
  });
  if ($('grNet').value !== a) { $('grNet').value = a; $('grPay').hidden = true; }
  $('grConf').textContent = `${GR_CONFIRMATIONS[a] || 15} blocks`;
}
let _grDepBusy = false, _grClaimBusy = false, _grWdBusy = false;
try { window._grIntent = Number(lget('gr_intent')) || null; } catch { window._grIntent = null; }
async function grDeposit() {
  if (_grDepBusy) return;
  _grDepBusy = true;
  try {
    const d = await api('/gr/deposit', { amount: +$('grAmt').value, asset: $('grNet').value });
    window._grIntent = d.id;
    lset('gr_intent', String(d.id));
    $('grSend').textContent = `${d.send} ${(ASSET_TICKERS[d.asset] || 'USDT')}`;
    $('grNetName').textContent = ASSET_NAMES[d.asset] || d.asset;
    $('grAddr').textContent = d.address;
    $('grQr').src = qrUri(d.address);
    $('grPay').hidden = false;
    showToast('Send the exact amount, then paste the TxID');
  } catch (e) {
    showToast(e.message || 'Could not create deposit');
  } finally { _grDepBusy = false; }
}
function qrUri(text) {
  try {
    const qr = qrcode(0, 'M');
    qr.addData(text); qr.make();
    return qr.createDataURL(4, 4);
  } catch { return 'data:image/gif;base64,R0lGODlhAQABAAAAACw=AAAAAA=='; }
}
async function grClaim() {
  if (_grClaimBusy) return;
  const intentId = window._grIntent || Number(lget('gr_intent')) || null;
  if (!intentId) return showToast('Create a deposit address first');
  _grClaimBusy = true;
  try {
    const d = await api('/gr/deposit/claim', { id: intentId, txHash: $('grTx').value });
    showToast('Deposit: ' + d.status + (d.status === 'credited' ? ' — wallet updated' : d.note ? ` — ${d.note}` : ''));
    if (d.status === 'credited') {
      $('grPay').hidden = true; $('grTx').value = '';
      window._grIntent = null; lset('gr_intent', '');
      refresh();
    }
    paintGr();
  } catch (e) {
    showToast(e.message || 'Could not claim deposit');
  } finally { _grClaimBusy = false; }
}
async function grWithdraw() {
  if (_grWdBusy) return;
  _grWdBusy = true;
  const box = $('wdStatus');
  box.hidden = false;
  box.className = 'text-[11px] font-bold text-amber-300';
  box.textContent = 'Submitting…';
  try {
    const d = await api('/gr/withdraw', { amount: +$('wdAmt').value, asset: $('wdAsset').value, dest: $('wdDest').value, password: $('wdPass').value });
    if (d.status === 'verification_required') {
      box.className = 'text-[11px] font-bold text-red-300';
      box.textContent = d.note;
    } else if (d.status === 'paid') {
      box.className = 'text-[11px] font-bold text-emerald-300';
      box.textContent = `Paid — ${fmt(d.payout)} UGX sent to your wallet${d.tax ? ` (${fmt(d.tax)} UGX winnings tax withheld)` : ''}`;
      $('wdAmt').value = ''; $('wdPass').value = '';
      refresh();
    } else {
      box.className = 'text-[11px] font-bold text-amber-300';
      box.textContent = `Queued — payout ${fmt(d.payout)} UGX after ${d.tax ? fmt(d.tax) + ' UGX winnings tax' : 'no tax'} · ${d.note && d.note.toLowerCase().includes('failed') ? 'queued for operator review' : 'operator broadcast'}`;
      $('wdAmt').value = ''; $('wdPass').value = '';
      refresh();
    }
    paintGr();
  } catch (e) { box.className = 'text-[11px] font-bold text-red-300'; box.textContent = e.message; }
  finally { _grWdBusy = false; }
}
const GR_STATUS_PILL = s => ({ waiting: 'bg-amber-500/15 text-amber-300', credited: 'bg-emerald-500/15 text-emerald-300', paid: 'bg-emerald-500/15 text-emerald-300', review: 'bg-sky-500/15 text-sky-300', verification_required: 'bg-red-500/15 text-red-300', rejected: 'bg-red-500/15 text-red-300' }[s] || 'bg-slate-700/40 text-slate-300');
async function paintGr() {
  try {
    const m = await api('/gr/mine');
    $('grDeps').innerHTML = m.deposits.map(d => `<div class="flex justify-between items-center rounded-lg bg-[#08150d] px-3 py-2">
      <span class="font-bold text-emerald-200">+${fmt(d.ugx)} UGX <span class="text-[10px] text-emerald-200/50">${esc(d.asset)}</span></span>
      <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${GR_STATUS_PILL(d.status)}">${esc(d.status)}</span></div>`).join('')
      || '<p class="text-emerald-200/50">No deposits yet</p>';
    $('grWds').innerHTML = m.withdrawals.map(w => `<div class="flex justify-between items-center rounded-lg bg-[#08150d] px-3 py-2">
      <span class="font-bold text-emerald-200">−${fmt(w.ugx)} UGX <span class="text-[10px] text-emerald-200/50">${w.tx ? 'tx ' + esc(String(w.tx).slice(0, 10)) + '…' : (w.tax ? 'tax ' + fmt(w.tax) : '')}</span></span>
      <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${GR_STATUS_PILL(w.status)}">${esc(w.status)}</span></div>`).join('')
      || '<p class="text-emerald-200/50">No withdrawals yet</p>';
  } catch {}
}
let histFilter = 'all';
function setHistFilter(f) {
  histFilter = f;
  document.querySelectorAll('#histFilters .hfb').forEach(b => {
    const on = b.dataset.f === f;
    b.className = `hfb px-3 py-1 rounded-full text-[10px] font-black ${on ? 'gr-play' : 'text-emerald-200/70'}`;
  });
  refreshHistory();
}
const HIST_KIND = t => t === 'deposit' || t === 'bonus' ? 'deposit' : (t === 'withdraw' || t.startsWith('gr_w') || t === 'gr_tax') ? 'withdraw' : (t === 'refund' || t === 'demo_credit' || t === 'league_entry') ? 'other' : 'game';
async function refreshHistory() {
  await loadMe();
  const rows = me.ledger.filter(l => histFilter === 'all' || HIST_KIND(l.type) === histFilter);
  $('hist').innerHTML = rows.map(l => `<div class="flex justify-between rounded-lg bg-[#08150d] px-3 py-2">
    <span class="${l.amount < 0 ? 'text-red-300' : 'text-emerald-300'} font-bold">${esc(l.type)}</span>
    <span class="tabular-nums font-black">${l.amount < 0 ? '' : '+'}${fmt(l.amount)}</span></div>`).join('')
    || '<p class="text-emerald-200/50">No transactions yet</p>';
}

/* ============================ LEAGUES ============================ */
let leagueSize = 4;
const leagueTable = rows => `<div class="space-y-1">${rows.map((r, i) => `
  <div class="flex justify-between items-center rounded-lg bg-[#08150d] px-3 py-1.5 text-xs">
    <span class="font-black ${me && r.user === me.id ? 'text-grgold' : ''}">${['🥇', '🥈', '🥉'][i] || (i + 1) + '.'} ${r.name}</span>
    <span class="tabular-nums text-emerald-200/70">${r.wins}W-${r.losses}L · ${r.score} pts${r.streak > 1 ? ` · 🔥${r.streak}` : ''}</span>
  </div>`).join('')}</div>`;
async function refreshLeagues() {
  try {
    const d = await api('/leagues');
    const tier = d.tiers[d.tier] || { name: 'Bronze', entry: 2000 };
    $('leagueSizes').innerHTML = d.sizes.map(s => `<button class="px-1 py-2.5 rounded-xl border text-[11px] font-black ${s === leagueSize ? 'gr-play border-transparent' : 'bg-[#0a1f14] border-emerald-800 text-emerald-200'}" onclick="leagueSize=${s};refreshLeagues()">${s}p</button>`).join('');
    const m = d.mine;
    if (m) {
      const live = m.status === 'running';
      const ends = live ? new Date(m.ends_at).toLocaleDateString() + ' ' + new Date(m.ends_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : null;
      $('leagueMine').innerHTML = `
        <div class="flex justify-between items-center"><h3 class="text-sm font-black">🏆 Your league</h3>
          <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${live ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'}">${live ? 'LIVE' : 'FILLING'}</span></div>
        <div class="text-[11px] text-emerald-200/60">${(d.tiers[m.tier] || tier).name} tier · ${m.size} players · entry ${fmt(m.entry)} UGX${ends ? ` · ends ${ends}` : ' · starts when full'}</div>
        ${!live && m.creator === me.id ? `<button class="px-3 py-1.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-[10px] font-black text-emerald-200" onclick="leagueCancel(${m.id})">Cancel & refund everyone</button>` : ''}
        ${!live && m.creator !== me.id ? `<button class="px-3 py-1.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-[10px] font-black text-emerald-200" onclick="leagueLeave(${m.id})">Leave & refund</button>` : ''}
        ${leagueTable(d.standings)}`;
    } else {
      $('leagueMine').innerHTML = `<h3 class="text-sm font-black">🏆 No league yet</h3>
        <p class="text-[11px] text-emerald-200/60">You are in the <b class="text-grgold">${tier.name}</b> tier — entry ${fmt(tier.entry)} UGX per league. Win your league to move up a tier; finish at the bottom and you move down. The top 3 split the pot 50% / 30% / 20%.</p>`;
    }
    $('leagueOpen').innerHTML = d.open.map(l => `<div class="flex justify-between items-center rounded-lg bg-[#08150d] px-3 py-2">
      <span class="text-xs font-bold">#${l.id} · ${l.size} players · ${l.filled}/${l.size} joined · ${fmt(l.entry)} UGX</span>
      <button class="px-3 py-1.5 rounded-lg gr-play text-[10px] font-black" onclick="leagueJoin(${l.id})">Join</button></div>`).join('')
      || '<p class="text-xs text-emerald-200/60">No open leagues at your tier right now — create one and wait for players.</p>';
  } catch (e) { showToast(e.message); }
}
async function leagueCreate() {
  try {
    const d = await api('/league/create', { size: leagueSize });
    showToast(`League #${d.id} created — entry ${fmt(d.entry)} UGX paid. It starts when it fills.`);
    await refresh(); refreshLeagues();
  } catch (e) { showToast(e.message); }
}
async function leagueJoin(id) {
  try {
    const d = await api('/league/join', { id });
    showToast(d.status === 'running' ? 'League is full — the 7-day season has started!' : `Joined — ${d.filled} player(s) in so far`);
    await refresh(); refreshLeagues();
  } catch (e) { showToast(e.message); }
}
async function leagueCancel(id) {
  try {
    await api('/league/cancel', { id });
    showToast('League cancelled — every entry has been refunded');
    await refresh(); refreshLeagues();
  } catch (e) { showToast(e.message); }
}
async function leagueLeave(id) {
  try {
    await api('/league/leave', { id });
    showToast('You left the league — your entry has been refunded');
    await refresh(); refreshLeagues();
  } catch (e) { showToast(e.message); }
}

/* ============================ CHAT ============================ */
const FAQ = [
  ['How do I deposit?', 'Wallet → Deposit with Crypto: pick an asset (e.g. USDT-BEP20), send the exact amount shown, then claim it with the transaction hash.'],
  ['How long do withdrawals take?', 'Withdrawals of 5,000 UGX or more are paid to your crypto wallet automatically once compliance checks pass — usually within minutes. Larger payouts may need a quick identity check first.'],
  ['Is my money safe?', 'Balances are held in the licensed operator account; every transaction is recorded in an auditable ledger.'],
  ['How do I set limits?', 'Wallet → Limits. You can lower your daily limit anytime and self-exclude from 1 day to a year.'],
  ['I forgot my password', 'Contact support via live chat with your registered name — ID verification is required before reset.'],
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
function refreshBell() {
  $('bellBadge').classList.add('hidden');
  $('bellList').innerHTML = '<p class="text-emerald-200/50">Nothing new — check the promo banner for the latest events.</p>';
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

/* ============================ FULL-SCREEN GAMES ============================ */
let gsStop = null;
let gsPayFn = null; // optional exact gross-payout function (stake) => UGX; wins over gsPayMult when set
let gsPayMult = 0, gsPayLabel = 'Win'; // set per game by bindGame; 0 hides the preview
function setStake(v) { const el = $('gStake'); if (!el) return; el.value = v; updGsPay(); buzz(); }
function adjStake(f) { const el = $('gStake'); if (!el) return; el.value = Math.max(1000, Math.min(5000000, Math.floor((+el.value || 0) * f))); updGsPay(); buzz(); }
function updGsPay() { // what a win actually pays: 10% platform charge on the PROFIT only
  const el = $('gsPay'); if (!el) return;
  const st = Math.floor(+$('gStake').value || 0);
  const prof = $('dStProfit');
  if (!(st >= 1000) || !(gsPayFn || gsPayMult > 0)) { el.textContent = ''; if (prof) prof.textContent = '—'; return; }
  const gross = gsPayFn ? gsPayFn(st) : Math.floor(st * gsPayMult);
  const net = gross - Math.floor(Math.max(0, gross - st) * PLATFORM_CHARGE);
  const profit = Math.max(0, net - st);
  el.textContent = `${gsPayLabel} → you receive ≈ ${fmt(net)} UGX (a ${Math.round(PLATFORM_CHARGE * 100)}% platform charge applies to the profit)`;
  if (prof) { prof.textContent = '+' + fmt(profit) + ' UGX'; prof.className = 'text-sm font-black text-emerald-300 tabular-nums'; }
}
const stakeRow = (def = 1000) => {
  let last = 0;
  try { last = +localStorage.getItem('gr_stake_' + (currentGame || '')) || 0; } catch {}
  const start = last >= 1000 ? last : def;
  return `<div class="w-full max-w-xs space-y-1.5">
  <div class="flex items-center gap-2">
    <input id="gStake" type="number" inputmode="numeric" value="${start}" oninput="updGsPay()" aria-label="Stake in UGX" class="flex-1 min-w-0 px-4 py-3 rounded-xl bg-[#08150d] border border-emerald-900 text-base font-black tabular-nums" />
    <div class="flex gap-1">${[1000, 5000, 10000].map(v => `<button type="button" class="px-3 py-3 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black" onclick="setStake(${v})">${fmt(v)}</button>`).join('')}</div>
  </div>
  <div class="flex gap-1">
    <button type="button" class="flex-1 py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black" onclick="adjStake(0.5)">½×</button>
    <button type="button" class="flex-1 py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black" onclick="adjStake(2)">2×</button>
    <button type="button" class="flex-1 py-2.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black" onclick="setStake(${start})">Repeat</button>
  </div>
  <div id="gsPay" class="text-xs font-bold text-emerald-200/80 text-center min-h-5" aria-live="polite"></div>
</div>`;
};
const gsMsg = (ok, msg) => { const el = $('gsMsg'); el.textContent = msg; el.className = 'text-sm font-black ' + (ok === true ? 'text-emerald-300' : ok === false ? 'text-red-300' : 'text-emerald-200/70'); if (ok === true) sfx.win(); else if (ok === false) sfx.lose(); };
const wrap = inner => `<div class="w-full max-w-sm flex flex-col items-center gap-4">${inner}</div>`;
const DIE_PIPS = { 1: ['p-c'], 2: ['p-tl','p-br'], 3: ['p-tl','p-c','p-br'], 4: ['p-tl','p-tr','p-bl','p-br'], 5: ['p-tl','p-tr','p-c','p-bl','p-br'], 6: ['p-tl','p-tr','p-ml','p-mr','p-bl','p-br'] };
const DIE_HTML = id => `<div class="die-scene" aria-hidden="true"><div class="die-cube" id="${id}">${[1, 2, 3, 4, 5, 6].map(f => `<div class="die-face df${f}">${DIE_PIPS[f].map(c => `<span class="pip ${c}"></span>`).join('')}</div>`).join('')}</div></div>`;
const GAMES_UI = {
  dice: () => wrap(`
    <div class="w-full max-w-xs flex items-center justify-between">
      <span class="text-xs font-bold uppercase tracking-widest text-emerald-200/60">Gold Dice</span>
      <button type="button" class="px-2.5 py-1.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-100" onclick="sheet('diceinfo')">ⓘ Rules</button>
    </div>
    <div id="dStage" class="w-full max-w-xs rounded-2xl border-2 border-grgold/35 px-4 pt-4 pb-3 flex flex-col items-center gap-2.5" style="background:radial-gradient(circle at 50% 25%, #0f3522, #04100a 78%);transition:border-color .25s,box-shadow .25s">
      <div class="w-full flex items-center justify-evenly gap-2">
        ${DIE_HTML('dDie1')}
        <div class="flex flex-col items-center min-w-[104px]">
          <span class="text-[9px] font-black uppercase tracking-[0.14em] text-emerald-200/60">Rolled</span>
          <div class="text-6xl leading-none font-black gold-text tabular-nums" id="dFace">--</div>
        </div>
        ${DIE_HTML('dDie2')}
      </div>
      <div id="dPill" class="px-3 py-1 rounded-full text-xs font-black bg-white/5 border border-white/10 text-emerald-200/70 min-h-6 flex items-center">Pick target &amp; tap Roll</div>
    </div>
    <div id="dWarn" hidden class="w-full max-w-xs rounded-xl bg-amber-500/10 border border-amber-400/30 px-3 py-2 text-[11px] font-bold text-amber-200 text-center">At this win chance the profit after the ${Math.round(PLATFORM_CHARGE * 100)}% charge is tiny — a win barely pays.</div>
    <div class="w-full max-w-xs rounded-2xl bg-[#08150d] border border-emerald-900 p-3.5">
      <div class="flex justify-between items-center text-xs font-bold mb-8">
        <span>Target <b id="dTargetV" class="text-grgold tabular-nums">50</b></span>
        <span class="text-[11px] font-semibold text-emerald-200/55">Exact target loses</span>
      </div>
      <div class="relative h-8 flex items-center">
        <div id="resPin" class="absolute -top-5 flex flex-col items-center pointer-events-none opacity-0 z-20" style="left:50%;transition:left .42s cubic-bezier(.22,1,.36,1),opacity .2s">
          <span id="pinVal" class="px-1 py-0.5 rounded-md text-[10px] font-black tabular-nums bg-grgold text-[#05130c]">50</span>
          <span id="pinTri" class="border-l-4 border-r-4 border-t-[5px] border-l-transparent border-r-transparent border-t-grgold"></span>
        </div>
        <div class="absolute left-0 right-0 top-1/2 -translate-y-1/2 h-3 rounded-full bg-[#3f1717] border border-red-400/25 overflow-hidden">
          <div id="dZone" class="absolute top-0 bottom-0" style="left:0;width:50%"></div>
        </div>
        <input id="dTarget" type="range" min="2" max="98" value="50" aria-label="Dice target" class="w-full range-gold relative z-10 bg-transparent" style="height:36px">
      </div>
      <div class="flex justify-between text-[10px] font-bold text-emerald-200/50 tabular-nums mt-1"><span>0</span><span>25</span><span>50</span><span>75</span><span>99</span></div>
    </div>
    <div class="grid grid-cols-3 gap-2 w-full max-w-xs">
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 py-2 text-center"><div class="text-[10px] font-bold uppercase tracking-wide text-emerald-200/50">Win chance</div><div id="dStChance" class="text-sm font-black gold-text tabular-nums">50%</div></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 py-2 text-center"><div class="text-[10px] font-bold uppercase tracking-wide text-emerald-200/50">Multiplier</div><div id="dStMult" class="text-sm font-black gold-text tabular-nums">1.98×</div></div>
      <div class="rounded-xl bg-[#08150d] border border-emerald-900 py-2 text-center"><div class="text-[10px] font-bold uppercase tracking-wide text-emerald-200/50">Net profit</div><div id="dStProfit" class="text-sm font-black text-emerald-300 tabular-nums">—</div></div>
    </div>
    <div class="flex gap-2 items-center w-full max-w-xs">
      <div class="flex-1 grid grid-cols-2 gap-0.5 p-0.5 rounded-xl bg-[#08150d] border border-emerald-900">
        <button type="button" id="dSegUnder" class="py-2 rounded-lg text-xs font-black">Roll Under</button>
        <button type="button" id="dSegOver" class="py-2 rounded-lg text-xs font-black">Roll Over</button>
      </div>
      <div class="flex gap-1">${[25, 50, 75].map(c => `<button type="button" class="px-2.5 py-3 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black" onclick="setDiceChance(${c})">${c}%</button>`).join('')}</div>
    </div>
    ${stakeRow()}
    <div class="sticky bottom-0 z-20 w-full flex justify-center pt-3 pb-2 -mb-2" style="background:linear-gradient(to top,#05130c 72%,rgba(5,19,12,0))"><button id="rollBtn" class="w-full max-w-xs py-4 rounded-2xl text-base font-black tracking-wide text-[#1c1002]" style="background:linear-gradient(135deg,#ffe08a,#f5b727 55%,#d97706);box-shadow:0 10px 24px rgba(245,183,39,.32),inset 0 1px 0 rgba(255,255,255,.5)">ROLL UNDER 50</button></div>
    <div class="w-full max-w-xs">
      <div class="text-[10px] font-bold uppercase tracking-widest text-emerald-200/50">Recent rolls</div>
      <div id="dHist" class="flex flex-wrap gap-1 mt-1 min-h-6"></div>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  matatu: () => wrap(`
    <div id="mtLobby" class="w-full max-w-xs flex flex-col items-center gap-4">
      <div class="text-xs text-emerald-200/70 text-center">Staked 1 vs 1 Matatu. The server holds both hands — nobody can see your cards.</div>
      <div class="w-full max-w-xs">
        <div class="text-[10px] font-bold uppercase tracking-widest text-emerald-200/50 mb-1.5">Ruleset</div>
        <div id="mtVariants" class="grid grid-cols-3 gap-2">
          <button type="button" data-variant="draft44" class="mt-var py-2 px-1 rounded-xl border text-[11px] font-black leading-tight">Draft 44<span class="block text-[9px] font-bold opacity-70">Bonus 7 · no cut</span></button>
          <button type="button" data-variant="classic52" class="mt-var py-2 px-1 rounded-xl border text-[11px] font-black leading-tight">Classic 52<span class="block text-[9px] font-bold opacity-70">7 cut · A♠ block</span></button>
          <button type="button" data-variant="joker54" class="mt-var py-2 px-1 rounded-xl border text-[11px] font-black leading-tight">Joker 54<span class="block text-[9px] font-bold opacity-70">Bombs · cut ≤20</span></button>
        </div>
      </div>
      <div class="w-full max-w-xs rounded-2xl bg-[#08150d] border border-emerald-900 p-3.5 text-xs text-emerald-200/80">
        <div class="font-black text-emerald-300 mb-1">Rules in ten seconds</div>
        <ul id="mtRules" class="list-disc pl-4 space-y-0.5"></ul>
        <div class="mt-1.5 text-[11px] text-amber-300">Server turn clock: 2 minutes per move. Idle players lose by timeout.</div>
      </div>
      ${stakeRow()}
      <button id="mtFind" class="w-full max-w-xs py-4 rounded-2xl text-base font-black tracking-wide text-[#1c1002]" style="background:linear-gradient(135deg,#ffe08a,#f5b727 55%,#d97706);box-shadow:0 10px 24px rgba(245,183,39,.32),inset 0 1px 0 rgba(255,255,255,.5)">FIND OPPONENT</button>
      <a href="/practice.html?game=matatu" class="text-xs font-bold text-emerald-300 underline">or practice free vs CPU</a>
      <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>
    </div>
    <div id="mtPlay" hidden class="w-full max-w-xs flex flex-col items-center gap-3">
      <div id="mtStatus" class="w-full text-center text-sm font-black text-emerald-200 min-h-5" role="status" aria-live="polite"></div>
      <div class="w-full flex justify-center"><div id="mtVar" class="px-3 py-1 rounded-full text-[11px] font-black text-grgold bg-[#041009] border border-grgold/45"></div></div>
      <div class="w-full max-w-xs rounded-2xl border-2 border-grgold/35 p-3.5" style="background:radial-gradient(ellipse at 50% 35%, #0f4028, #04170d 85%)">
        <div class="flex justify-between text-[10px] font-bold text-emerald-200/70">
          <span id="mtOpp">Opponent · — cards</span>
          <span id="mtDeck" class="tabular-nums">Deck —</span>
        </div>
        <div class="flex items-center justify-center gap-5 my-3">
          <button id="mtDraw" class="w-16 h-24 rounded-xl text-center font-black flex flex-col items-center justify-center gap-1 border-2 border-grgold" style="background:linear-gradient(145deg,#0f5f42,#041e14);color:#fff3c4"><span id="mtDrawIco" class="text-xl">＋</span><span id="mtDrawLbl" class="text-[9px] uppercase tracking-wide">Draw</span></button>
          <div id="mtCutBase" hidden class="w-12 h-[72px] rounded-lg border-2 border-grgold/60 flex flex-col justify-between p-1 font-black" style="background:linear-gradient(165deg,#0f4028,#04170d);color:#ffe08a" title="Cutter — the face-up base card that sets the cut suit"></div>
          <div id="mtTop" class="w-[72px] h-[104px] rounded-xl border-2 border-grgold flex flex-col justify-between p-1.5 font-black" style="background:linear-gradient(165deg,#fff,#e8edf2);color:#0f172a"></div>
        </div>
        <div class="flex justify-center gap-2">
          <div id="mtSuit" class="px-3 py-1 rounded-full text-[11px] font-black text-grgold bg-[#041009] border border-grgold/45">— Active suit</div>
          <div id="mtPen" hidden class="px-3 py-1 rounded-full text-[11px] font-black text-red-200 bg-red-900/50 border border-red-500/50">Penalty +0</div>
        </div>
      </div>
      <div id="mtSuitPick" hidden class="w-full max-w-xs rounded-xl bg-[#041009] border border-grgold/40 p-2.5">
        <div class="text-[10px] font-black uppercase tracking-wide text-grgold text-center mb-1.5">Ace — name the suit</div>
        <div class="grid grid-cols-4 gap-2">${[['♠','#0f172a'],['♥','#dc2626'],['♦','#dc2626'],['♣','#0f172a']].map(([s, c]) => `<button type="button" data-suit="${s}" class="py-3 rounded-lg bg-white text-2xl font-black" style="color:${c}">${s}</button>`).join('')}</div>
      </div>
      <div id="mtHand" class="flex justify-center flex-wrap gap-1.5 w-full max-w-xs min-h-[96px]"></div>
      <button id="mtCut" hidden class="w-full max-w-xs py-3.5 rounded-2xl text-sm font-black tracking-wide text-[#1c1002]" style="background:linear-gradient(135deg,#ffe08a,#f5b727 55%,#d97706);box-shadow:0 10px 24px rgba(245,183,39,.32)">CUT — END THE ROUND</button>
      <div class="flex gap-2 w-full max-w-xs">
        <button id="mtForfeit" class="flex-1 py-2.5 rounded-xl bg-red-900/40 border border-red-700/50 text-xs font-black text-red-200">Resign</button>
        <button id="mtAgain" hidden class="flex-1 py-2.5 rounded-xl gr-play text-xs font-black">New match</button>
        <button id="mtRefresh" class="flex-1 py-2.5 rounded-xl bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-100">Refresh</button>
      </div>
    </div>`),
  omweso: () => wrap(`
    <div id="owLobby" class="w-full max-w-xs flex flex-col items-center gap-4">
      <div class="text-xs text-emerald-200/70 text-center">Staked 1 vs 1 Omweso — Uganda's royal mancala. The server owns the board and every seed.</div>
      <div class="w-full max-w-xs">
        <div class="text-[10px] font-bold uppercase tracking-widest text-emerald-200/50 mb-1.5">Opening</div>
        <div id="owSetup" class="grid grid-cols-2 gap-2">
          <button type="button" data-setup="classic" class="ow-setup py-2 px-1 rounded-xl border text-[11px] font-black leading-tight">Classic<span class="block text-[9px] font-bold opacity-70">4 per back-row pit</span></button>
          <button type="button" data-setup="balanced" class="ow-setup py-2 px-1 rounded-xl border text-[11px] font-black leading-tight">Balanced<span class="block text-[9px] font-bold opacity-70">2 seeds in every pit</span></button>
        </div>
      </div>
      <div class="w-full max-w-xs rounded-2xl bg-[#08150d] border border-emerald-900 p-3.5 text-xs text-emerald-200/80">
        <div class="font-black text-emerald-300 mb-1">Rules in ten seconds</div>
        <ul class="list-disc pl-4 space-y-0.5">
          <li>Sow from any of your pits holding 2+ seeds, counter-clockwise around your two rows.</li>
          <li>Land your last seed in an occupied pit and that pit sows too — keep going until it lands empty.</li>
          <li>End on an occupied inner pit while both enemy pits in the column hold seeds: you capture them all and re-sow them from where that lap began.</li>
          <li>Reverse-sow clockwise — but only from your four leftmost inner pits, and only to capture.</li>
          <li>Win by leaving your opponent with no pit of 2+ seeds, or capture both end columns in one move (Emitwe-ebiri).</li>
        </ul>
        <div class="mt-1.5 text-[11px] text-amber-300">Server turn clock: 30 seconds per move. Idle players lose by timeout. A never-ending relay annuls the match and refunds both stakes.</div>
      </div>
      ${stakeRow()}
      <button id="owFind" class="w-full max-w-xs py-4 rounded-2xl text-base font-black tracking-wide text-[#1c1002]" style="background:linear-gradient(135deg,#ffe08a,#f5b727 55%,#d97706);box-shadow:0 10px 24px rgba(245,183,39,.32),inset 0 1px 0 rgba(255,255,255,.5)">FIND OPPONENT</button>
      <a href="/practice.html?game=omweso" class="text-xs font-bold text-emerald-300 underline">or practice free vs CPU</a>
      <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>
    </div>
    <div id="owPlay" hidden class="w-full max-w-xs flex flex-col items-center gap-3">
      <div id="owStatus" class="w-full text-center text-sm font-black text-emerald-200 min-h-5" role="status" aria-live="polite"></div>
      <div id="owDirPick" hidden class="w-full max-w-xs rounded-xl bg-[#041009] border border-grgold/40 p-2.5">
        <div class="text-[10px] font-black uppercase tracking-wide text-grgold text-center mb-1.5">Both directions capture — pick one</div>
        <div class="grid grid-cols-2 gap-2">
          <button type="button" data-dir="ccw" class="py-3 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-100">⟲ Counter-clockwise</button>
          <button type="button" data-dir="cw" class="py-3 rounded-lg bg-[#0a1f14] border border-grgold/50 text-xs font-black text-grgold">⟳ Reverse</button>
        </div>
      </div>
      <div id="owBoard" class="w-full max-w-xs rounded-2xl border-2 border-grgold/35 p-2" style="background:radial-gradient(ellipse at 50% 35%, #0f4028, #04170d 85%)"></div>
      <div class="flex gap-2 w-full max-w-xs">
        <button id="owForfeit" class="flex-1 py-2.5 rounded-xl bg-red-900/40 border border-red-700/50 text-xs font-black text-red-200">Resign</button>
        <button id="owAgain" hidden class="flex-1 py-2.5 rounded-xl gr-play text-xs font-black">New match</button>
        <button id="owRefresh" class="flex-1 py-2.5 rounded-xl bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-100">Refresh</button>
      </div>
    </div>`),
  drafts: () => wrap(`
    <div id="drLobby" class="w-full max-w-xs flex flex-col items-center gap-4">
      <div class="text-xs text-emerald-200/70 text-center">Staked 1 vs 1 drafts. The server owns the board, validates every move and pays the winner.</div>
      <div class="w-full max-w-xs rounded-2xl bg-[#08150d] border border-emerald-900 p-3.5 text-xs text-emerald-200/80">
        <div class="font-black text-emerald-300 mb-1">Rules in ten seconds</div>
        <ul class="list-disc pl-4 space-y-0.5">
          <li>Red moves first, up the board. Men step diagonally forward.</li>
          <li>Jump an opponent to capture — jumps are mandatory and chains continue.</li>
          <li>Reach the far row to crown a king. No legal moves left and you lose.</li>
        </ul>
        <div class="mt-1.5 text-[11px] text-amber-300">Server turn clock: 2 minutes per move. Idle players lose by timeout.</div>
      </div>
      ${stakeRow()}
      <button id="drFind" class="w-full max-w-xs py-4 rounded-2xl text-base font-black tracking-wide text-[#1c1002]" style="background:linear-gradient(135deg,#ffe08a,#f5b727 55%,#d97706);box-shadow:0 10px 24px rgba(245,183,39,.32),inset 0 1px 0 rgba(255,255,255,.5)">FIND OPPONENT</button>
      <a href="/practice.html?game=drafts" class="text-xs font-bold text-emerald-300 underline">or practice free vs CPU</a>
      <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>
    </div>
    <div id="drPlay" hidden class="w-full max-w-xs flex flex-col items-center gap-3">
      <div id="drStatus" class="w-full text-center text-sm font-black text-emerald-200 min-h-5" role="status" aria-live="polite"></div>
      <div id="drBoard" class="grid grid-cols-8 rounded-xl overflow-hidden border-2 border-grgold/40 shadow-[0_10px_30px_rgba(0,0,0,.5)]" style="width:min(100%,340px);aspect-ratio:1"></div>
      <div class="flex gap-2 w-full max-w-xs">
        <button id="drForfeit" class="flex-1 py-2.5 rounded-xl bg-red-900/40 border border-red-700/50 text-xs font-black text-red-200">Resign</button>
        <button id="drAgain" hidden class="flex-1 py-2.5 rounded-xl gr-play text-xs font-black">New match</button>
        <button id="drRefresh" class="flex-1 py-2.5 rounded-xl bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-100">Refresh</button>
      </div>
    </div>`),
  slots: () => wrap(`
    <div class="flex justify-end w-full max-w-xs">
      <button type="button" class="px-2.5 py-1.5 rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-100" onclick="sheet('slotsinfo')">ⓘ Paytable &amp; RTP</button>
    </div>
    <div id="slStage" class="w-full max-w-xs rounded-2xl border-2 border-grgold/35 px-3 py-4" style="background:radial-gradient(circle at 50% 20%, #123a26, #04100a 80%)">
      <div class="grid grid-cols-3 gap-2">
        ${[0, 1, 2].map(i => `<div class="reel-window h-28 sm:h-32 rounded-xl flex items-center justify-center overflow-hidden"><div id="reel${i}" class="text-5xl select-none">🎲</div></div>`).join('')}
      </div>
      <div id="slLine" class="mt-3 h-6 text-center text-sm font-black text-emerald-200/80">Match 3 to win — ⭐ pays ×80</div>
    </div>
    <div class="flex gap-2 w-full max-w-xs text-center">
      <div class="flex-1 rounded-xl bg-[#08150d] border border-emerald-900 py-2"><div class="text-[10px] font-bold uppercase text-emerald-200/50">Last win</div><div id="slLast" class="text-sm font-black gold-text tabular-nums">—</div></div>
      <div class="flex-1 rounded-xl bg-[#08150d] border border-emerald-900 py-2"><div class="text-[10px] font-bold uppercase text-emerald-200/50">Top win</div><div class="text-sm font-black gold-text tabular-nums">×80</div></div>
    </div>
    ${stakeRow()}
    <button id="spinBtn" class="w-full max-w-xs py-4 rounded-2xl text-base font-black tracking-wide text-[#1c1002]" style="background:linear-gradient(135deg,#ffe08a,#f5b727 55%,#d97706);box-shadow:0 10px 24px rgba(245,183,39,.32),inset 0 1px 0 rgba(255,255,255,.5)">SPIN REELS</button>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  roulette: () => wrap(`
    <div class="relative w-56 h-56">
      <div id="wheel" class="wheel absolute inset-0 rounded-full border-8 border-grgold transition-transform duration-[3s]" style="transform: rotate(0deg)"></div>
      <div class="absolute inset-0 flex items-center justify-center"><div id="pocket" class="w-16 h-16 rounded-full bg-[#041009] border-4 border-grgold flex items-center justify-center text-2xl font-black">0</div></div>
    </div>
    ${stakeRow()}
    <div class="grid grid-cols-3 gap-1.5 w-full max-w-xs text-xs font-black">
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
    <button id="rbGo" class="w-full max-w-xs py-3.5 rounded-xl gr-play text-sm font-black">SPIN ▸</button>
    <div class="flex items-center gap-2 w-full max-w-xs">
      <input id="straightN" type="number" min="0" max="36" placeholder="Straight number (×36)" class="flex-1 px-3 py-2.5 rounded-xl bg-[#08150d] border border-emerald-900 text-xs font-semibold">
      <button id="straightGo" class="px-4 py-2.5 rounded-xl gr-play text-xs font-black">Bet</button>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  lotto: () => wrap(`
    <div class="text-xs text-emerald-200/70 text-center">Pick exactly 5 numbers (1-36) · 2×2 · 3×10 · 4×500 · 5×100,000 · RTP ≈ 83%</div>
    <div class="grid grid-cols-6 gap-1.5 w-full max-w-xs">${Array.from({ length: 36 }, (_, i) => `<button data-ln="${i + 1}" class="lnb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black">${i + 1}</button>`).join('')}</div>
    ${stakeRow()}
    <div class="flex gap-2 w-full max-w-xs">
      <button id="lottoQuick" type="button" class="flex-1 py-2.5 rounded-xl bg-[#0a1f14] border border-grgold/50 text-xs font-black text-grgold">⚡ Quick Pick</button>
      <button id="lottoClear" type="button" class="px-4 py-2.5 rounded-xl bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-200/80">Clear</button>
    </div>
    <button id="lottoGo" class="px-8 py-3 rounded-xl gr-play text-sm font-black">DRAW</button>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  keno: () => wrap(`
    <div class="text-xs text-emerald-200/70 text-center">Pick 1-10 numbers (1-40) · 10 drawn · RTP ≈ 80–95%</div>
    <div class="grid grid-cols-5 gap-1.5 w-full max-w-xs">${Array.from({ length: 40 }, (_, i) => `<button data-kn="${i + 1}" class="knb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black">${i + 1}</button>`).join('')}</div>
    ${stakeRow()}
    <div class="flex gap-2 w-full max-w-xs">
      <button id="kenoQuick" type="button" class="flex-1 py-2.5 rounded-xl bg-[#0a1f14] border border-grgold/50 text-xs font-black text-grgold">⚡ Quick Pick 5</button>
      <button id="kenoClear" type="button" class="px-4 py-2.5 rounded-xl bg-[#0a1f14] border border-emerald-800 text-xs font-black text-emerald-200/80">Clear</button>
    </div>
    <button id="kenoGo" class="px-8 py-3 rounded-xl gr-play text-sm font-black">DRAW</button>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  numbers: () => wrap(`
    <div class="text-xs text-emerald-200/70 text-center">Lucky digit: match 0-9 for ×8.5 · or coin flip for ×1.95</div>
    <div class="grid grid-cols-5 gap-2 w-full max-w-xs">${Array.from({ length: 10 }, (_, i) => `<button data-nd="${i}" class="py-3 rounded-xl bg-[#0a1f14] border border-emerald-800 text-lg font-black">${i}</button>`).join('')}</div>
    <div class="grid grid-cols-2 gap-2 w-full max-w-xs">
      <button data-nm="odd" class="py-3 rounded-xl gr-green-btn text-xs font-black">ODD ×1.95</button>
      <button data-nm="even" class="py-3 rounded-xl gr-play text-xs font-black">EVEN ×1.95</button>
    </div>
    ${stakeRow()}
    <div class="text-6xl" id="nFace">❓</div>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  poker: () => wrap(`
    <div class="text-xs text-emerald-200/70 text-center">Jacks or Better: tap cards to HOLD, then draw · pair J+ ×1 · two pair ×2 · trips ×3 · straight ×4 · flush ×6 · full house ×9 · quads ×25 · straight flush ×50 · royal ×250</div>
    <div class="flex gap-1.5" id="pCards"></div>
    ${stakeRow()}
    <div class="flex gap-2">
      <button id="pDeal" class="px-6 py-3 rounded-xl gr-play text-xs font-black">DEAL</button>
      <button id="pDraw" class="px-6 py-3 rounded-xl gr-green-btn text-xs font-black" hidden>DRAW</button>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  blackjack: () => wrap(`
    <div class="text-xs text-emerald-200/70 text-center">Dealer stands on 17 · blackjack pays 3:2 · RTP ≈ 99.5%</div>
    <div class="w-full max-w-xs space-y-3">
      <div><div class="text-xs font-bold uppercase text-emerald-300/70 mb-1">Dealer</div><div class="flex gap-1.5 min-h-[68px]" id="bjDealer"></div></div>
      <div><div class="text-xs font-bold uppercase text-grgold mb-1">You</div><div class="flex gap-1.5 min-h-[68px]" id="bjPlayer"></div></div>
    </div>
    ${stakeRow()}
    <div class="flex gap-2 flex-wrap justify-center">
      <button id="bjDeal" class="px-8 py-4 rounded-xl gr-play text-sm font-black">DEAL</button>
      <button id="bjHit" class="flex-1 max-w-[9rem] py-4 rounded-xl gr-green-btn text-sm font-black" hidden>HIT</button>
      <button id="bjStand" class="flex-1 max-w-[9rem] py-4 rounded-xl bg-[#0a1f14] border border-emerald-700 text-sm font-black" hidden>STAND</button>
      <button id="bjDouble" class="flex-1 max-w-[7rem] py-4 rounded-xl bg-[#0a1f14] border border-grgold/60 text-sm font-black text-grgold" hidden>DOUBLE</button>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
  crash: () => wrap(`
    <div class="text-7xl" id="cRocket">🚀</div>
    <div class="text-6xl font-black rocket-glow tabular-nums" id="cMult">1.00×</div>
    <canvas id="cChart" width="320" height="140" class="w-full max-w-xs rounded-2xl bg-[#08150d] border border-emerald-900"></canvas>
    <div class="w-full max-w-xs space-y-1.5">
      <div class="flex justify-between text-xs font-bold"><span class="text-emerald-200/70">Auto cashout</span><b id="cAutoV" class="text-grgold tabular-nums">2.00×</b></div>
      <input id="cAuto" type="range" min="1.2" max="10" step="0.1" value="2" class="w-full range-gold">
    </div>
    ${stakeRow()}
    <button id="cGo" class="w-full max-w-xs py-4 rounded-xl gr-play text-base font-black tracking-wide">LAUNCH</button>
    <button id="cCash" class="w-full max-w-xs py-5 rounded-xl gr-green-btn text-base font-black tracking-wide" hidden>CASH OUT</button>
    <div class="w-full max-w-xs text-center">
      <div class="text-[10px] font-bold uppercase tracking-widest text-emerald-200/50">Your recent rounds</div>
      <div id="cHist" class="flex flex-wrap justify-center gap-1 mt-1"></div>
    </div>
    <div id="gsMsg" class="text-sm font-black h-5" role="status" aria-live="polite"></div>`),
};

let currentGame = null;
function openGame(id) {
  const g = CATALOG.find(x => x.id === id);
  if (!g) return;
  if (isGameClosed(id)) { showToast(GAME_FLAGS[id].note ? `${g.name} closed: ${GAME_FLAGS[id].note}` : `${g.name} is temporarily closed`); return; }
  if (g.lobby) { location.href = `/practice.html?game=${id}`; return; }
  if (location.hash === '#/game/' + id) return showGame(id);
  location.hash = '#/game/' + id;
}
function openPvp(id) {
  const g = CATALOG.find(x => x.id === id);
  if (!g) return;
  if (isGameClosed(id)) { showToast(GAME_FLAGS[id].note ? `${g.name} closed: ${GAME_FLAGS[id].note}` : `${g.name} is temporarily closed`); return; }
  buzz(14); sfx.tap();
  go('leagues');
  const sel = $('qmGame');
  if (sel) {
    sel.value = id;
    const card = sel.closest('.gr-card');
    if (card) {
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.classList.add('ring-2', 'ring-grgold');
      setTimeout(() => card.classList.remove('ring-2', 'ring-grgold'), 1600);
    }
  }
}
function showGame(id) {
  buzz(); sfx.tap();
  const g = CATALOG.find(x => x.id === id);
  if (!g || g.lobby) { location.hash = '#/home'; return; }
  if (!$('gameScreen').hidden && gsStop) { gsStop(); gsStop = null; }
  currentGame = id;
  $('gsTitle').textContent = g.name;
  const vsEl = $('gsVs');
  if (vsEl) {
    vsEl.outerHTML = VS_PILL(g).replace('<span ', '<span id="gsVs" ');
  }
  gsPayMult = 0; gsPayLabel = 'Win'; gsPayFn = null; // each bindGame sets its own
  $('gsBody').innerHTML = GAMES_UI[id]();
  $('gameScreen').hidden = false;
  paintBalances();
  bindGame(id);
}
function closeGame(fromHash = false) {
  if (gsStop) { gsStop(); gsStop = null; }
  $('gameScreen').hidden = true;
  currentGame = null;
  refresh().catch(() => {});
  if (!fromHash && location.hash.startsWith('#/game/')) {
    if (history.length > 1) history.back();
    else location.hash = '#/home';
  }
}
const stakeVal = () => { const v = Math.floor(+$('gStake').value); if (!(v >= 1000)) { showToast('Minimum stake is 1,000 UGX'); return 0; } try { localStorage.setItem('gr_stake_' + (currentGame || ''), String(v)); } catch {} return v; };
async function gsPlay(path, body) {
  try {
    const d = await api(path, body);
    if (typeof d.balance === 'number') { me.balance = d.balance; paintBalances(); refreshSessionNet(); }
    return d;
  } catch (e) { gsMsg(false, e.message); return null; }
}


/* ============================ 3D SWIPE & DRAG-DOWN CARD DECK ============================ */
const DECK_CARDS = [
  { id: 'crash', title: 'Kampala Rocket', badge: 'LIVE MULTIPLIER', icon: '🚀', sub: 'Cash out before the bust', theme: 'gold' },
  { id: 'slots', title: 'Lucky Slots', badge: 'JACKPOT ×80', icon: '🎰', sub: '3 reels · triple pays big', theme: 'emerald' },
  { id: 'dice', title: 'Gold Dice', badge: 'SET YOUR ODDS', icon: '🎲', sub: 'Roll under or over target', theme: 'gold' },
  { id: 'roulette', title: 'Roulette', badge: 'SINGLE-ZERO', icon: '🎡', sub: 'Straight pays ×36', theme: 'crimson' },
  { id: 'lotto', title: 'Uganda Lotto', badge: 'UGANDAN CLASSIC', icon: '🎱', sub: 'Pick 5 of 36 · Quick Pick', theme: 'sapphire' },
  { id: 'blackjack', title: 'Blackjack', badge: 'PAYS 3:2', icon: '🂡', sub: 'Beat the dealer to 21', theme: 'emerald' },
];
let deckIdx = 0, deckLaunching = false, deckRelayout = () => {};
function buildDeckCards() {
  const vp = $('deckViewport');
  if (!vp) return;
  vp.innerHTML = DECK_CARDS.map((c, i) => `
    <div class="deck-card" data-di="${i}" data-theme="${c.theme}">
      <span class="flex gap-1">
        <span class="px-2 py-0.5 rounded-full bg-black/40 border border-amber-300/30 text-[8px] font-black tracking-widest text-amber-200">${esc(c.badge)}</span>
        <span class="px-2 py-0.5 rounded-full bg-amber-400/15 border border-amber-400/30 text-[8px] font-black tracking-widest text-amber-300">VS HOUSE</span>
      </span>
      <div class="text-5xl drop-shadow">${c.icon}</div>
      <div class="text-center">
        <div class="text-sm font-black text-white leading-tight">${esc(c.title)}</div>
        <div class="text-[9px] text-emerald-100/75 mt-0.5">${esc(c.sub)}</div>
      </div>
      <div class="w-full py-1.5 rounded-xl gr-play text-[10px] font-black text-center">Play ▸</div>
    </div>`).join('');
}
function initDeck() {
  const vp = $('deckViewport'), dots = $('deckDots'), drop = $('deckDrop'), dropTxt = $('deckDropText');
  if (!vp || vp.dataset.ready) return;
  vp.dataset.ready = '1';
  buildDeckCards();
  dots.innerHTML = DECK_CARDS.map((_, i) => `<button type="button" aria-label="Show card ${i + 1}" class="h-1.5 rounded-full transition-all" data-dot="${i}"></button>`).join('');
  dots.querySelectorAll('[data-dot]').forEach(b => b.onclick = () => { if (!deckLaunching) { deckIdx = +b.dataset.dot; buzz(6); sfx.tap(); layoutDeck(); } });

  function layoutDeck(dx = 0, dy = 0, dragging = false) {
    const cards = [...vp.querySelectorAll('.deck-card')];
    const n = DECK_CARDS.length;
    cards.forEach((el, i) => {
      let off = i - deckIdx;
      if (off > n / 2) off -= n;
      if (off < -n / 2) off += n;
      const isCenter = off === 0;
      el.classList.toggle('is-center', isCenter);
      el.classList.toggle('is-dragging', dragging && isCenter);
      if (Math.abs(off) > 2) {
        el.style.opacity = '0';
        el.style.pointerEvents = 'none';
        el.style.transform = `translateX(${off * 120}px) scale(0.6)`;
        return;
      }
      el.style.pointerEvents = isCenter ? 'auto' : 'none';
      const shiftX = isCenter ? dx * 0.85 : off * 108 + dx * 0.28;
      const shiftY = isCenter ? Math.max(-18, Math.min(110, dy)) : Math.abs(off) * 14;
      const rotY = isCenter ? Math.max(-22, Math.min(22, -dx * 0.14)) : off * -22;
      const rotZ = isCenter ? Math.max(-8, Math.min(8, dx * 0.04)) : off * 8;
      const dropShrink = isCenter && dy > 0 ? Math.min(0.24, dy / 420) : 0;
      const scale = (isCenter ? 1 : Math.abs(off) === 1 ? 0.84 : 0.7) - dropShrink;
      el.style.zIndex = String(20 - Math.abs(off) * 5);
      el.style.opacity = isCenter ? '1' : Math.abs(off) === 1 ? '0.68' : '0.28';
      el.style.filter = isCenter ? 'none' : 'brightness(0.75) blur(0.6px)';
      el.style.transform = `translate3d(${shiftX}px, ${shiftY}px, 0) rotateY(${rotY}deg) rotateZ(${rotZ}deg) scale(${scale})`;
    });
    dots.querySelectorAll('[data-dot]').forEach((b, i) => {
      b.className = 'h-1.5 rounded-full transition-all ' + (i === deckIdx ? 'w-5 bg-grgold' : 'w-1.5 bg-emerald-500/35');
    });
  }

  function launchDeckCard(i) {
    if (deckLaunching) return;
    deckLaunching = true;
    const c = DECK_CARDS[i];
    buzz(22); sfx.tap();
    $('deckOvIcon').textContent = c.icon;
    $('deckOvText').textContent = `Launching ${c.title}…`;
    $('deckOverlay').classList.add('is-on');
    drop.classList.remove('is-armed');
    setTimeout(() => {
      $('deckOverlay').classList.remove('is-on');
      deckLaunching = false;
      layoutDeck();
      openGame(c.id);
    }, 520);
  }

  let sx = 0, sy = 0, active = false, moved = false, axis = null, armed = false;
  vp.addEventListener('pointerdown', e => {
    if (deckLaunching) return;
    active = true; moved = false; axis = null; armed = false;
    sx = e.clientX; sy = e.clientY;
    try { vp.setPointerCapture(e.pointerId); } catch {}
  });
  vp.addEventListener('pointermove', e => {
    if (!active || deckLaunching) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!axis && (Math.abs(dx) > 8 || Math.abs(dy) > 8)) axis = Math.abs(dy) > Math.abs(dx) && dy > 0 ? 'y' : 'x';
    if (axis) moved = true;
    if (axis === 'y') {
      layoutDeck(0, dy, true);
      const nowArmed = dy >= 62;
      if (nowArmed !== armed) {
        armed = nowArmed;
        drop.classList.toggle('is-armed', armed);
        dropTxt.textContent = armed ? 'Release to launch!' : '↓ Drag card down to play · or tap center card';
        if (armed) buzz(10);
      }
    } else if (axis === 'x') {
      layoutDeck(dx, 0, true);
    }
  });
  const endDrag = e => {
    if (!active) return;
    active = false;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    drop.classList.remove('is-armed');
    dropTxt.textContent = '↓ Drag card down to play · or tap center card';
    if (axis === 'y' && dy >= 62) { launchDeckCard(deckIdx); return; }
    if (axis === 'x' && Math.abs(dx) > 42) {
      deckIdx = (deckIdx + (dx < 0 ? 1 : DECK_CARDS.length - 1)) % DECK_CARDS.length;
      buzz(6); sfx.tap();
      layoutDeck();
      return;
    }
    layoutDeck();
    if (!moved || (Math.abs(dx) < 12 && Math.abs(dy) < 12)) launchDeckCard(deckIdx);
  };
  vp.addEventListener('pointerup', endDrag);
  vp.addEventListener('pointercancel', () => { active = false; drop.classList.remove('is-armed'); dropTxt.textContent = '↓ Drag card down to play · or tap center card'; layoutDeck(); });

  layoutDeck();
  deckRelayout = layoutDeck;
}
document.addEventListener('DOMContentLoaded', initDeck);
if (document.readyState !== 'loading') initDeck();


/* ============================ QUICK MATCH (PvP) ============================ */
let _qmBusy = false;
async function refreshQuickMatch() {
  try {
    // Per-game staking is gated on the server (engine games open, the rest
    // paused in live mode) — the UI no longer hides the controls wholesale.
    if ($('qmPaused')) $('qmPaused').hidden = true;
    const d = await api('/match/mine');
    const act = $('qmActive'), opn = $('qmOpen'), btn = $('qmFindBtn');
    if (d.active) {
      btn.hidden = true;
      const m = d.active;
      if (m.status === 'open') {
        act.innerHTML = `<div class="rounded-xl bg-[#08150d] border border-grgold/40 p-3 flex items-center justify-between gap-2">
          <div><div class="font-black text-grgold">Waiting for opponent…</div><div class="text-[10px] text-emerald-200/70">${esc(m.game.toUpperCase())} · ${fmt(m.stake)} UGX</div></div>
          <button class="px-3 py-1.5 rounded-lg bg-red-900/50 border border-red-700/60 text-[10px] font-black text-red-200" onclick="quickMatchCancel(${m.id})">Cancel</button>
        </div>`;
      } else {
        const opp = m.p1 === me.id ? (m.p2_name || 'Player') : (m.p1_name || 'Player');
        act.innerHTML = `<div class="rounded-xl bg-emerald-950/70 border border-emerald-500/50 p-3 flex items-center justify-between gap-2">
          <div><div class="font-black text-emerald-300">Matched vs ${esc(opp)}!</div><div class="text-[10px] text-emerald-200/70">${esc(m.game.toUpperCase())} · ${fmt(m.stake)} UGX stake</div></div>
          <button class="px-3 py-1.5 rounded-lg gr-play text-[10px] font-black" onclick="openGame('${esc(m.game)}')">Play ▸</button>
        </div>`;
      }
    } else {
      btn.hidden = false;
      act.innerHTML = '';
    }
    opn.innerHTML = (d.open || []).length
      ? '<div class="text-[10px] font-bold uppercase text-emerald-300/70 pt-1">Open opponents</div>' +
        d.open.map(o => `<div class="rounded-xl bg-[#08150d] border border-emerald-900 px-3 py-2 flex items-center justify-between gap-2">
          <span class="font-bold text-emerald-100">${esc(o.host)} · ${esc(o.game.toUpperCase())} · ${fmt(o.stake)} UGX</span>
          <button class="px-3 py-1 rounded-lg gr-green-btn text-[10px] font-black" onclick="quickMatchJoin('${esc(o.game)}', ${o.stake})">Join</button>
        </div>`).join('')
      : '';
  } catch {}
}
async function quickMatchFind() {
  if (_qmBusy) return;
  _qmBusy = true;
  try {
    const d = await api('/match/find', { game: $('qmGame').value, stake: +$('qmStake').value });
    showToast(d.status === 'playing' ? `Matched vs ${d.opponent}!` : 'Waiting for an opponent…');
    refresh();
    refreshQuickMatch();
  } catch (e) { showToast(e.message || 'Could not start match'); }
  finally { _qmBusy = false; }
}
async function quickMatchJoin(game, stake) {
  if (_qmBusy) return;
  _qmBusy = true;
  try {
    const d = await api('/match/find', { game, stake });
    showToast(d.status === 'playing' ? `Matched vs ${d.opponent}!` : 'Joined queue');
    refresh();
    refreshQuickMatch();
  } catch (e) { showToast(e.message || 'Could not join match'); }
  finally { _qmBusy = false; }
}
async function quickMatchCancel(id) {
  try {
    await api('/match/cancel', { id });
    showToast('Match cancelled — stake refunded');
    refresh();
    refreshQuickMatch();
  } catch (e) { showToast(e.message || 'Could not cancel'); }
}


/* ============================ ANIMATED PROMO BANNER ============================ */
let promoIdx = 0, promoTimer = null;
function initPromo() {
  // Live daily-jackpot figures on the jackpot promo slide.
  api('/jackpot').then(j => {
    if (!j || j.error) return;
    if ($('jpPot')) $('jpPot').textContent = `${fmt(j.pot)} UGX`;
    if ($('jpPrize')) $('jpPrize').textContent = `${fmt(j.prize)} UGX`;
  }).catch(() => {});
  const wrap = $('promoBanner'), track = $('promoTrack'), dots = $('promoDots'), bar = $('promoBar');
  if (!wrap || !track || wrap.dataset.ready) return;
  wrap.dataset.ready = '1';
  const slides = track.querySelectorAll('.promo-slide');
  const count = slides.length;
  if (!count) return;
  dots.innerHTML = Array.from({ length: count }, (_, i) => `<button type="button" aria-label="Promo ${i + 1}" data-pd="${i}" class="h-1.5 rounded-full transition-all"></button>`).join('');
  const render = () => {
    track.style.transform = `translateX(-${promoIdx * 100}%)`;
    dots.querySelectorAll('[data-pd]').forEach((b, i) => {
      b.className = 'h-1.5 rounded-full transition-all ' + (i === promoIdx ? 'w-4 bg-grgold' : 'w-1.5 bg-white/30');
    });
    if (bar) { bar.style.animation = 'none'; void bar.offsetWidth; bar.style.animation = 'promoFill 4.5s linear infinite'; }
  };
  const next = () => { promoIdx = (promoIdx + 1) % count; render(); };
  const start = () => { stop(); promoTimer = setInterval(next, 4500); };
  const stop = () => { if (promoTimer) { clearInterval(promoTimer); promoTimer = null; } };
  dots.querySelectorAll('[data-pd]').forEach(b => b.onclick = () => { promoIdx = +b.dataset.pd; render(); start(); });
  let sx = 0;
  wrap.addEventListener('touchstart', e => { sx = e.touches[0].clientX; stop(); }, { passive: true });
  wrap.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - sx;
    if (Math.abs(dx) > 40) promoIdx = (promoIdx + (dx < 0 ? 1 : count - 1)) % count;
    render(); start();
  }, { passive: true });
  wrap.addEventListener('mouseenter', stop);
  wrap.addEventListener('mouseleave', start);
  render(); start();
}
document.addEventListener('DOMContentLoaded', initPromo);
if (document.readyState !== 'loading') initPromo();


/* ============================ AVATARS — sheet picker, rings, initials ============================ */
const AVATARS = [
  ['lion', '🦁', 'Lion'], ['crown', '👑', 'King'], ['crane', '🕊️', 'Crane'], ['gorilla', '🦍', 'Silverback'],
  ['rocket', '🚀', 'Rocket'], ['diamond', '💎', 'Diamond'], ['tiger', '🐯', 'Tiger'], ['dice', '🎲', 'Roller'],
  ['trophy', '🏆', 'Champ'], ['flame', '🔥', 'Fire'], ['star', '⭐', 'Star'], ['chip', '🪙', 'Gold'],
];
const AV_RINGS = [
  ['gold', '#f5b727'], ['emerald', '#34d399'], ['silver', '#cbd5e1'], ['crimson', '#f87171'], ['royal', '#818cf8'],
];
let avRing = lget('gr_ring') || 'gold';
let avMono = lget('gr_mono') === '1';
function avatarGlyph(id, fallback) {
  const f = AVATARS.find(a => a[0] === id);
  if (avMono && me && f) {
    const ini = String(me.name || 'PL').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase();
    return ini || fallback;
  }
  return f ? f[1] : fallback;
}
function paintAvatarDiscs() {
  const glyph = avatarGlyph(me && me.avatar, me ? String(me.id).slice(-2) : 'U');
  const ring = (AV_RINGS.find(r => r[0] === avRing) || AV_RINGS[0])[1];
  ['acAvatar', 'drawerAvatar', 'acSheetAv'].forEach(id => {
    const el = $(id); if (!el) return;
    el.textContent = glyph;
    el.style.borderColor = ring;
    el.style.boxShadow = `0 4px 14px rgba(0,0,0,0.55), 0 0 12px ${ring}55`;
  });
  const pf = $('profileInitial'); if (pf) pf.textContent = glyph;
}
function renderAvatarPicker(active) {
  const grid = $('avatarGrid');
  if (!grid) return;
  grid.innerHTML = AVATARS.map(([id, icon, label]) => {
    const on = id === active && !avMono;
    return `<button type="button" title="${label}" data-av="${id}" class="aspect-square rounded-xl flex items-center justify-center text-2xl transition-transform active:scale-90 ${on ? 'bg-amber-400/20 ring-2 ring-grgold scale-105' : 'bg-[#08150d] border border-emerald-900'}">${icon}</button>`;
  }).join('');
  grid.querySelectorAll('[data-av]').forEach(b => b.onclick = () => { avMono = false; lset('gr_mono', '0'); sheetSel = b.dataset.av; renderAvatarSheet(); });
  const row = $('avRingRow');
  if (row) {
    row.innerHTML = AV_RINGS.map(([id, color]) =>
      `<button type="button" data-ring="${id}" aria-label="${id} ring" class="w-8 h-8 rounded-full border-2 ${id === avRing ? 'ring-2 ring-white/80' : ''}" style="background:${color};border-color:${color}"></button>`).join('');
    row.querySelectorAll('[data-ring]').forEach(b => b.onclick = () => { avRing = b.dataset.ring; lset('gr_ring', avRing); renderAvatarSheet(); });
  }
  const mono = $('acMono');
  if (mono) mono.textContent = avMono ? 'Use icon' : 'Use initials';
}
let sheetSel = null;
function renderAvatarSheet() {
  const cur = sheetSel || (me && me.avatar) || '';
  renderAvatarPicker(cur);
  const av = AVATARS.find(a => a[0] === cur) || AVATARS[0];
  const ini = me ? String(me.name || 'PL').trim().split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase() : 'PL';
  $('acSheetAvName').textContent = avMono ? `Initials · ${ini}` : av[2];
  const ring = (AV_RINGS.find(r => r[0] === avRing) || AV_RINGS[0])[1];
  const disc = $('acSheetAv');
  disc.textContent = avMono ? ini : av[1];
  disc.style.borderColor = ring;
  disc.style.boxShadow = `0 4px 14px rgba(0,0,0,0.55), 0 0 12px ${ring}55`;
}
$('acAvatarBtn').onclick = () => { buzz(); sfx.tap(); sheetSel = (me && me.avatar) || ''; renderAvatarSheet(); avSheet.hidden = false; };
$('acMono').onclick = () => { avMono = !avMono; lset('gr_mono', avMono ? '1' : '0'); renderAvatarSheet(); };
$('acSaveAv').onclick = async () => {
  try {
    buzz(8); sfx.tap();
    if (!avMono && sheetSel) {
      await api('/profile/avatar', { avatar: sheetSel });
      if (me) me.avatar = sheetSel;
      lset('gr_avatar', sheetSel);
    }
    avSheet.hidden = true;
    paintAvatarDiscs();
    showToast('Avatar updated');
  } catch (e) { showToast(e.message || 'Could not update avatar'); }
};

/* ============================ PWA ============================ */
if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
