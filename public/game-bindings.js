/* GREENROOM — per-game bindings, session timer, auth, boot */
function bindGame(id) {
  if (id === 'dice') {
    const upd = () => {
      const v = +$('dTarget').value; $('dTargetV').textContent = v;
      $('dCU').textContent = v + '%'; $('dCO').textContent = (99 - v) + '%';
    };
    $('dTarget').oninput = upd; upd();
    const run = async dir => {
      const s = stakeVal(); if (!s) return;
      $('dFace').classList.add('reel-spin'); buzz();
      const d = await gsPlay('/play/dice', { stake: s, target: +$('dTarget').value, dir });
      $('dFace').classList.remove('reel-spin');
      if (!d) return;
      $('dFace').textContent = d.roll;
      gsMsg(d.won, d.won ? `Rolled ${d.roll} — you won ${fmt(d.payout)} UGX!` : `Rolled ${d.roll} — no luck`);
    };
    $('dUnder').onclick = () => run('under');
    $('dOver').onclick = () => run('over');
  }
  if (id === 'slots') {
    $('spinBtn').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      $('spinBtn').disabled = true; buzz();
      [0, 1, 2].forEach(i => $('reel' + i).classList.add('reel-spin'));
      const d = await gsPlay('/play/slots', { stake: s });
      if (!d) { [0, 1, 2].forEach(i => $('reel' + i).classList.remove('reel-spin')); $('spinBtn').disabled = false; return; }
      d.reels.forEach((sym, i) => setTimeout(() => { $('reel' + i).textContent = sym; $('reel' + i).classList.remove('reel-spin'); buzz(8); }, 300 * i));
      setTimeout(() => { gsMsg(d.payout > 0, d.payout > 0 ? `${d.line} +${fmt(d.payout)} UGX!` : 'No line — spin again'); $('spinBtn').disabled = false; }, 1000);
    };
  }
  if (id === 'roulette') {
    let bet = { kind: 'red' };
    document.querySelectorAll('[data-rb]').forEach(b => b.onclick = () => {
      const [kind, n] = b.dataset.rb.split(':');
      bet = n ? { kind, n: +n } : { kind }; buzz();
      document.querySelectorAll('[data-rb]').forEach(x => x.classList.remove('ring-2', 'ring-grgold'));
      b.classList.add('ring-2', 'ring-grgold');
    });
    const spin = async b2 => {
      const s = stakeVal(); if (!s) return;
      const w = $('wheel');
      w.style.transform = 'rotate(0deg)';
      void w.offsetWidth;
      const d = await gsPlay('/play/roulette', { stake: s, bet: b2 });
      if (!d) return;
      w.style.transform = `rotate(${1440 + d.pocket * (360 / 37)}deg)`;
      setTimeout(() => {
        const p = $('pocket');
        p.textContent = d.pocket;
        p.style.background = d.pocket === 0 ? '#16a34a' : d.isRed ? '#dc2626' : '#0a0a0a';
        p.style.color = '#fff';
        gsMsg(d.payout > 0, d.payout > 0 ? `Pocket ${d.pocket} — you won ${fmt(d.payout)} UGX!` : `Pocket ${d.pocket} — no luck`);
      }, 2900);
    };
    $('straightGo').onclick = () => spin({ kind: 'straight', n: +$('straightN').value || 0 });
    bindGame._rouletteSpin = spin;
    document.querySelectorAll('[data-rb]').forEach(b => { const prev = b.onclick; b.onclick = () => { prev(); spin(bet); }; });
  }
  if (id === 'lotto') {
    const sel = new Set();
    document.querySelectorAll('.lnb').forEach(b => b.onclick = () => {
      const n = +b.dataset.ln; buzz(6);
      if (sel.has(n)) { sel.delete(n); b.className = 'lnb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-[11px] font-black'; }
      else if (sel.size < 5) { sel.add(n); b.className = 'lnb aspect-square rounded-lg gr-play text-[11px] font-black'; }
      else showToast('Only 5 numbers');
    });
    $('lottoGo').onclick = async () => {
      if (sel.size !== 5) return showToast('Pick exactly 5 numbers');
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/lotto', { stake: s, picks: [...sel] });
      if (!d) return;
      document.querySelectorAll('.lnb').forEach(b => {
        const n = +b.dataset.ln;
        b.className = 'lnb aspect-square rounded-lg text-[11px] font-black ' + (d.drawn.includes(n) ? (sel.has(n) ? 'gr-play ring-2 ring-white' : 'bg-emerald-600 text-white') : sel.has(n) ? 'bg-[#0a1f14] border border-grgold text-grgold' : 'bg-[#0a1f14] border border-emerald-800 text-emerald-100/50');
      });
      gsMsg(d.payout > 0, d.payout > 0 ? `${d.matches} matches — ${fmt(d.payout)} UGX!` : `${d.matches} match${d.matches === 1 ? '' : 'es'} — no win`);
    };
  }
  if (id === 'keno') {
    const sel = new Set();
    document.querySelectorAll('.knb').forEach(b => b.onclick = () => {
      const n = +b.dataset.kn; buzz(6);
      if (sel.has(n)) { sel.delete(n); b.className = 'knb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-[10px] font-black'; }
      else if (sel.size < 10) { sel.add(n); b.className = 'knb aspect-square rounded-lg gr-play text-[10px] font-black'; }
      else showToast('Max 10 numbers');
    });
    $('kenoGo').onclick = async () => {
      if (!sel.size) return showToast('Pick at least 1 number');
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/keno', { stake: s, picks: [...sel] });
      if (!d) return;
      document.querySelectorAll('.knb').forEach(b => {
        const n = +b.dataset.kn;
        b.className = 'knb aspect-square rounded-lg text-[10px] font-black ' + (d.drawn.includes(n) ? (sel.has(n) ? 'gr-play ring-2 ring-white' : 'bg-emerald-600 text-white') : sel.has(n) ? 'bg-[#0a1f14] border border-grgold text-grgold' : 'bg-[#0a1f14] border border-emerald-800 text-emerald-100/50');
      });
      gsMsg(d.payout > 0, d.payout > 0 ? `${d.matches} hits — ${fmt(d.payout)} UGX!` : `${d.matches} hits — no win`);
    };
  }
  if (id === 'numbers') {
    const play = async body => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/numbers', body);
      if (!d) return;
      $('nFace').textContent = d.drawn;
      gsMsg(d.won, d.won ? `You won ${fmt(d.payout)} UGX!` : 'No luck this time');
    };
    document.querySelectorAll('[data-nd]').forEach(b => b.onclick = () => play({ stake: stakeVal(), mode: 'digit', pick: +b.dataset.nd }));
    document.querySelectorAll('[data-nm]').forEach(b => b.onclick = () => play({ stake: stakeVal(), mode: 'oddEven', pick: b.dataset.nm }));
  }
  if (id === 'poker') {
    let roundId = null, drawn = false;
    let cards = [], holds = new Set();
    const paint = () => {
      $('pCards').innerHTML = cards.map((c, i) => {
        const red = c.includes('♥') || c.includes('♦');
        return `<button data-hi="${i}" class="card-face ${red ? 'card-red' : ''} w-14 h-20 text-xl font-black flex items-center justify-center ${holds.has(i) ? 'ring-4 ring-grgold' : ''}">${c}</button>`;
      }).join('');
      $('pCards').querySelectorAll('[data-hi]').forEach(b => b.onclick = () => {
        if (drawn) return;
        const i = +b.dataset.hi; buzz(6);
        holds.has(i) ? holds.delete(i) : holds.add(i);
        paint();
      });
    };
    $('pDeal').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/poker', { stake: s });
      if (!d) return;
      roundId = d.id; drawn = false; holds = new Set(); cards = d.cards;
      paint();
      $('pDraw').hidden = false; gsMsg(null, 'Tap cards to hold, then draw');
    };
    $('pDraw').onclick = async () => {
      const d = await gsPlay('/play/poker/draw', { id: roundId, hold: [...holds] });
      if (!d) return;
      drawn = true; cards = d.cards; paint();
      gsMsg(d.payout > 0, d.payout > 0 ? `${d.hand} — ${fmt(d.payout)} UGX!` : 'No winning hand');
      $('pDraw').hidden = true;
    };
  }
  if (id === 'blackjack') {
    let roundId = null;
    const cardHtml = (c, hide) => `<div class="card-face ${!hide && (c.includes('♥') || c.includes('♦')) ? 'card-red' : ''} w-12 h-[68px] text-base font-black flex items-center justify-center">${hide ? '🂠' : c}</div>`;
    const btns = on => { $('bjHit').hidden = $('bjStand').hidden = $('bjDouble').hidden = !on; };
    const endRound = () => { btns(false); $('bjDeal').hidden = false; $('bjDeal').textContent = 'NEW ROUND'; };
    $('bjDeal').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/blackjack', { stake: s });
      if (!d) return;
      roundId = d.id;
      $('bjPlayer').innerHTML = d.cards.map(c => cardHtml(c)).join('');
      $('bjDealer').innerHTML = cardHtml(d.dealerUp) + cardHtml(null, true);
      $('bjDeal').hidden = true;
      if (d.outcome) {
        gsMsg(d.payout > 0, d.outcome === 'push' ? 'Both blackjack — push' : d.outcome === 'blackjack' ? `BLACKJACK! +${fmt(d.payout)} UGX!` : 'Dealer blackjack');
        endRound();
      } else { btns(true); gsMsg(null, 'Hit, stand or double'); }
    };
    const act2 = async action => {
      const d = await gsPlay('/play/blackjack/action', { id: roundId, action });
      if (!d) return null;
      if (d.cards) $('bjPlayer').innerHTML = d.cards.map(c => cardHtml(c)).join('');
      if (d.dealer) $('bjDealer').innerHTML = d.dealer.map(c => cardHtml(c)).join('');
      return d;
    };
    $('bjHit').onclick = async () => {
      const d = await act2('hit'); if (!d) return;
      if (d.outcome === 'bust') { gsMsg(false, 'Bust!'); endRound(); }
      else if (d.outcome === 'win') { gsMsg(true, `Won ${fmt(d.payout)} UGX!`); endRound(); }
      else gsMsg(null, 'Hit again or stand');
    };
    $('bjStand').onclick = async () => {
      const d = await act2('stand'); if (!d) return;
      gsMsg(d.payout > 0, d.outcome === 'push' ? 'Push — stake returned' : d.payout > 0 ? `You won ${fmt(d.payout)} UGX!` : 'Dealer wins');
      endRound();
    };
    $('bjDouble').onclick = async () => {
      const d = await act2('double'); if (!d) return;
      if (d.outcome === 'bust') { gsMsg(false, 'Bust!'); endRound(); }
      else if (d.dealer) { gsMsg(d.payout > 0, d.outcome === 'push' ? 'Push' : d.payout > 0 ? `Doubled win +${fmt(d.payout)}!` : 'Dealer wins'); endRound(); }
    };
  }
  if (id === 'crash') {
    let roundId = null, raf = null, poll = null, startAt = 0, running = false;
    const growth = 0.25;
    const stopAll = () => { cancelAnimationFrame(raf); clearInterval(poll); running = false; };
    gsStop = stopAll;
    const reset = () => {
      $('cRocket').textContent = '🚀'; $('cRocket').classList.remove('busted');
      $('cMult').classList.remove('busted'); $('cMult').textContent = '1.00×';
      $('cCash').hidden = true; $('cGo').hidden = false; $('cGo').textContent = 'LAUNCH';
    };
    const bust = cp => {
      stopAll();
      $('cRocket').textContent = '💥'; $('cRocket').classList.add('busted');
      $('cMult').classList.add('busted');
      $('cMult').textContent = cp.toFixed(2) + '×';
      gsMsg(false, `Busted at ${cp.toFixed(2)}× — new round required`);
      $('cCash').hidden = true; $('cGo').hidden = false; $('cGo').textContent = 'LAUNCH AGAIN';
    };
    $('cGo').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/crash', { stake: s });
      if (!d) return;
      reset(); roundId = d.id; startAt = d.start; running = true;
      $('cGo').hidden = true; $('cCash').hidden = false;
      const tick = () => {
        if (!running) return;
        $('cMult').textContent = Math.exp(growth * (Date.now() - startAt) / 1000).toFixed(2) + '×';
        raf = requestAnimationFrame(tick);
      };
      tick();
      poll = setInterval(async () => {
        const st = await api('/play/crash/status', { id: roundId }).catch(() => null);
        if (st && st.busted) bust(st.cp);
      }, 400);
    };
    $('cCash').onclick = async () => {
      const d = await gsPlay('/play/crash/cashout', { id: roundId });
      if (!d) return;
      if (d.busted) return bust(d.cp);
      stopAll();
      $('cMult').textContent = d.mult.toFixed(2) + '×';
      sfx.cash(); buzz(30);
      gsMsg(true, `Cashed out at ${d.mult.toFixed(2)}× — +${fmt(d.payout)} UGX!`);
      $('cCash').hidden = true; $('cGo').hidden = false; $('cGo').textContent = 'LAUNCH AGAIN';
    };
  }
}

/* ============================ SESSION TIMER ============================ */
function tickSession() {
  const mins = Math.floor((Date.now() - sessionStart) / 60000);
  const hours = Math.floor(mins / 60);
  $('sessionLen').textContent = mins >= 60 ? `${hours}h ${mins % 60}m` : `${mins}m`;
  if (token && !$('app').hidden && hours >= 1 && hours > lastBreakHour) {
    lastBreakHour = hours;
    $('breakBox').hidden = false;
    buzz(60);
  }
}
setInterval(tickSession, 60000);

/* ============================ AUTH & BOOT ============================ */
let authMode = 'login';
function authTab(m) {
  authMode = m;
  $('tabLogin').className = `flex-1 py-1.5 rounded-full text-xs font-extrabold ${m === 'login' ? 'gr-play' : 'text-emerald-200/70'}`;
  $('tabReg').className = `flex-1 py-1.5 rounded-full text-xs font-extrabold ${m === 'reg' ? 'gr-play' : 'text-emerald-200/70'}`;
  $('regExtra').hidden = m !== 'reg';
  $('btnAuth').textContent = m === 'login' ? 'Log in' : 'Create account';
  $('authErr').classList.add('hidden');
}
$('tabLogin').onclick = () => authTab('login');
$('tabReg').onclick = () => authTab('reg');
$('btnAuth').onclick = async () => {
  const err = t2 => { $('authErr').textContent = t2; $('authErr').classList.remove('hidden'); };
  const ph = $('phone').value.trim().replace(/\s/g, ''), pw = $('password').value;
  const dg = ph.replace(/\D/g, '');
  const norm = dg.startsWith('256') ? `+${dg}` : `+256${dg.replace(/^0+/, '')}`;
  if (!/^\+256\d{9}$/.test(norm)) return err('Enter a Uganda number, e.g. 0712345678 or +256712345678');
  if (pw.length < 8) return err('Password needs at least 8 characters');
  const body = { phone: norm, password: pw };
  if (authMode === 'reg') {
    body.dob = $('dob').value;
    if (!body.dob) return err('Date of birth is required');
    const d = new Date(body.dob + 'T00:00:00Z');
    const cut = new Date();
    cut.setUTCFullYear(cut.getUTCFullYear() - 18);
    if (Number.isNaN(d.getTime()) || d > cut) return err('You must be 18 or older');
  }
  try {
    const d = await api(authMode === 'login' ? '/login' : '/register', body);
    token = d.token;
    try { sessionStorage.setItem('gr_token', token); } catch {}
    resetSessionTimer();
    $('auth').hidden = true; $('app').hidden = false;
    await refresh();
    showToast(`Karibu GREENROOM, player #${me.id}!`);
  } catch (e) { err(e.message); }
};

async function refresh() {
  await loadMe();
  const my = await api('/my-matches');
  const actionable = my.filter(m => m.status === 'playing' || m.status === 'disputed' || (m.status === 'open' && m.p1 === me.id));
  $('bellBadge').textContent = actionable.length;
  $('bellBadge').classList.toggle('hidden', !actionable.length);
  paintRewardsAndVip();
}

(async function boot() {
  applyLang();
  renderTiles();
  renderFaq();
  try {
    cfg = await fetch('/config').then(r => r.json());
    if (cfg.rate) {
      $('bannerRate').textContent = `1 USDT ≈ ${fmt(cfg.rate)} UGX · updates hourly`;
      $('rateLine').hidden = false;
      $('rateLine').textContent = `Live rate: 1 USDT ≈ ${cfg.rate.toLocaleString()} UGX`;
    }
    if (!cfg.live) {
      $('demoBanner').hidden = false;
      $('footMode').textContent = 'Demo credits · 18+ · not redeemable';
    } else {
      $('footMode').textContent = `Real money${cfg.licence ? ' · Licence ' + cfg.licence : ''} · 18+ · Play responsibly`;
    }
    (cfg.assets || []).forEach(a => $('asset').add(new Option(ASSET_NAMES[a] || a, a)));
    $('cashier').hidden = !(cfg.live && (cfg.assets || []).length);
  } catch { /* config optional for boot */ }
  if (token) {
    try { await loadMe(); $('auth').hidden = true; $('app').hidden = false; await refresh(); }
    catch { /* 401 handled by signOut */ }
  }
  const deep = new URLSearchParams(location.search).get('game');
  if (deep) setTimeout(() => { if (!$('app').hidden) openGame(deep); }, 400);
  startBanner();
})();
