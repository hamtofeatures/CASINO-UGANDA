/* GREENROOM — per-game bindings, session timer, auth, boot */
function bindGame(id) {
  if (id === 'dice') {
    let rolling = false, dDir = 'under';
    try {
      dDir = localStorage.getItem('gr_dice_dir') === 'over' ? 'over' : 'under';
      const t = +localStorage.getItem('gr_dice_target');
      if (t >= 2 && t <= 98) $('dTarget').value = t;
    } catch {}
    const FACE_ROT = { 1: 'rotateX(-12deg) rotateY(14deg)', 2: 'rotateX(-12deg) rotateY(-78deg)', 3: 'rotateX(-100deg) rotateY(10deg)', 4: 'rotateX(78deg) rotateY(-10deg)', 5: 'rotateX(-12deg) rotateY(102deg)', 6: 'rotateX(-12deg) rotateY(194deg)' };
    const paintFace = (dieEl, roll, isTens) => {
      const n = isTens ? (Math.floor(roll / 10) % 6) + 1 : ((roll % 10) % 6) + 1;
      dieEl.style.transform = FACE_ROT[n];
    };
    // The lit zone marks the winning side of the track. calc() puts its inner
    // edge exactly under the 24px thumb's centre at any track width.
    const zone = () => {
      const v = +$('dTarget').value, pct = (v - 2) / 96 * 100;
      const z = $('dZone'); if (!z) return;
      const atThumb = `calc(${pct}% + ${(0.5 - pct / 100) * 24}px)`;
      if (dDir === 'under') { z.style.left = '0'; z.style.width = atThumb; z.style.background = 'linear-gradient(90deg,#059669,#34d399)'; }
      else { z.style.left = atThumb; z.style.width = `calc(${100 - pct}% + ${(pct / 100 - 0.5) * 24}px)`; z.style.background = 'linear-gradient(90deg,#34d399,#059669)'; }
    };
    const upd = () => {
      const v = +$('dTarget').value; $('dTargetV').textContent = v;
      const chance = dDir === 'over' ? 99 - v : v;
      const under = dDir !== 'over';
      $('dSegUnder').className = under ? 'py-3 rounded-lg text-xs font-black bg-emerald-600 text-white shadow-inner' : 'py-3 rounded-lg text-xs font-black text-emerald-200/60';
      $('dSegOver').className = !under ? 'py-3 rounded-lg text-xs font-black bg-emerald-600 text-white shadow-inner' : 'py-3 rounded-lg text-xs font-black text-emerald-200/60';
      $('dStChance').textContent = chance + '%';
      gsPayMult = 99 / chance; gsPayFn = st => Math.floor(st * 99 / chance);
      $('dStMult').textContent = gsPayMult.toFixed(2) + '×';
      gsPayLabel = under ? 'Under win' : 'Over win';
      updGsPay();
      if ($('dWarn')) $('dWarn').hidden = chance <= 90;
      const btn = $('rollBtn');
      btn.textContent = `ROLL ${under ? 'UNDER' : 'OVER'} ${v}`;
      zone();
      try { localStorage.setItem('gr_dice_target', String(v)); localStorage.setItem('gr_dice_dir', dDir); } catch {}
    };
    const setDir = dir => {
      if (rolling || dDir === dir) return;
      dDir = dir; buzz(6); sfx.tap(); upd();
    };
    $('dSegUnder').onclick = () => setDir('under');
    $('dSegOver').onclick = () => setDir('over');
    // Presets set the WIN CHANCE, not the raw target, in both directions.
    window.setDiceChance = c => {
      if (rolling) return;
      const t = dDir === 'over' ? 99 - c : c;
      $('dTarget').value = Math.min(98, Math.max(2, t));
      buzz(6); sfx.tap(); upd();
    };
    $('dTarget').oninput = upd; upd();
    const HKEY = 'gr_dice_hist';
    const paintHist = () => {
      const el = $('dHist'); if (!el) return;
      let h = [];
      try { h = JSON.parse(localStorage.getItem(HKEY)) || []; } catch {}
      el.innerHTML = h.slice(-10).reverse().map(e =>
        `<span class="px-1.5 py-0.5 rounded-md text-xs font-black tabular-nums ${e.w ? 'bg-emerald-600/40 text-emerald-100' : 'bg-red-900/40 text-red-200'}">${String(e.r).padStart(2, '0')}</span>`).join('');
    };
    const addHist = (r, w) => {
      try { const h = JSON.parse(localStorage.getItem(HKEY)) || []; h.push({ r, w: w ? 1 : 0 }); localStorage.setItem(HKEY, JSON.stringify(h.slice(-10))); } catch {}
      paintHist();
    };
    paintHist();
    const run = async () => {
      if (rolling) return;
      const s = stakeVal(); if (!s) return;
      rolling = true;
      const btn = $('rollBtn');
      btn.disabled = true; btn.classList.add('opacity-60');
      const stage = $('dStage');
      const d1 = $('dDie1'), d2 = $('dDie2');
      d1.classList.add('tumbling-a'); d2.classList.add('tumbling-b');
      $('dPill').textContent = 'Rolling…';
      buzz();
      try {
        const d = await gsPlay('/play/dice', { stake: s, target: +$('dTarget').value, dir: dDir });
        if (d) {
          d1.classList.remove('tumbling-a'); d2.classList.remove('tumbling-b');
          $('dFace').textContent = String(d.roll).padStart(2, '0');
          paintFace(d1, d.roll, true); paintFace(d2, d.roll, false);
          stage.classList.remove('stage-win', 'stage-lose'); void stage.offsetWidth;
          stage.classList.add(d.won ? 'stage-win' : 'stage-lose');
          const pin = $('resPin'), pv = $('pinVal'), tri = $('pinTri');
          const pct = Math.min(1, Math.max(0, (d.roll - 2) / 96)); // same scale as the handle, so a win is never drawn outside the lit zone
          pin.style.left = `calc(${pct * 100}% + ${(0.5 - pct) * 24}px)`;
          pv.textContent = d.roll;
          const color = d.won ? '#34d399' : '#f87171';
          pv.style.background = color; tri.style.borderTopColor = color;
          pin.classList.remove('opacity-0');
          const pill = $('dPill');
          if (d.won) {
            pill.textContent = `WIN · +${fmt(d.payout - s)} UGX`;
            pill.className = 'px-3 py-1 rounded-full text-xs font-black bg-emerald-600/25 border border-emerald-400/50 text-emerald-200 min-h-6 flex items-center';
            celebrate(d.payout >= s * 3);
          } else if (d.roll === +$('dTarget').value) {
            pill.textContent = `Exact target (${d.roll}) — loss`;
            pill.className = 'px-3 py-1 rounded-full text-xs font-black bg-red-900/40 border border-red-500/40 text-red-200 min-h-6 flex items-center';
          } else {
            pill.textContent = `Rolled ${String(d.roll).padStart(2, '0')} — missed`;
            pill.className = 'px-3 py-1 rounded-full text-xs font-black bg-red-900/40 border border-red-500/40 text-red-200 min-h-6 flex items-center';
          }
          gsMsg(d.won, d.won ? `Rolled ${d.roll} — you won ${fmt(d.payout)} UGX!` : `Rolled ${d.roll} — no luck`);
          addHist(d.roll, d.won);
        }
      } finally {
        d1.classList.remove('tumbling-a'); d2.classList.remove('tumbling-b');
        btn.disabled = false; btn.classList.remove('opacity-60');
        rolling = false;
        upd();
      }
    };
    $('rollBtn').onclick = run;
  }
  if (id === 'matatu') {
    const SUITS = ['♠', '♥', '♦', '♣'];
    const isRed = s => s === '♥' || s === '♦';
    let mid = null, sel = null, dstate = null, poll = null, busy = false, resetView = false, wildIdx = null;
    const VAR_META = {
      draft44: { label: 'Draft 44', stack: 'a 2/3', block: false, skips: [], rules: [
        "Match the top card's suit or rank — or play an Ace and name the suit.",
        '2 / 3 stack penalties: play one to pass them on, or draw them all.',
        '7 is a bonus — play again. Empty your hand to shout MATATU! and win.',
      ] },
      classic52: { label: 'Classic 52', stack: 'a 2', block: true, skips: ['8', 'J'], rules: [
        "Match the top card's suit or rank — or play an Ace and name the suit.",
        'A 2 forces 2 draws. Counter with your own 2, block with A♠, or take the cards.',
        '8 and J skip your opponent — you play again.',
        'The 7 of the cut suit ends the round: lowest hand total wins, ties go to the cutter.',
      ] },
      joker54: { label: 'Joker 54', stack: 'a 2/3/Joker', block: true, skips: ['8', 'J'], rules: [
        "Match the top card's suit or rank — or play an Ace and name the suit.",
        'Bombs stack: 2 (+2), 3 (+3), Joker (+5, names the suit). Any bomb answers a penalty.',
        'The opposite Joker counters a Joker bomb; A♠ cancels any penalty and opens the suit.',
        'Cut with the 7 of the cut suit only if the rest of your hand is 20 points or less.',
      ] },
    };
    let mtVariant = 'draft44';
    try { mtVariant = localStorage.getItem('gr_mt_variant') || 'draft44'; } catch {}
    if (!VAR_META[mtVariant]) mtVariant = 'draft44';
    let cutIdx = null;
    const paintVariants = () => {
      const box = $('mtVariants');
      if (box) box.querySelectorAll('[data-variant]').forEach(b => {
        const on = b.dataset.variant === mtVariant;
        b.className = `mt-var py-2 px-1 rounded-xl border text-[11px] font-black leading-tight ${on ? 'border-grgold bg-grgold/15 text-grgold' : 'border-emerald-800 bg-[#08150d] text-emerald-200/70'}`;
      });
      const meta = VAR_META[mtVariant];
      const rules = $('mtRules');
      if (rules) rules.innerHTML = meta.rules.map(r => `<li>${r}</li>`).join('');
    };
    paintVariants();
    if ($('mtVariants')) $('mtVariants').querySelectorAll('[data-variant]').forEach(b => b.onclick = () => {
      mtVariant = b.dataset.variant;
      try { localStorage.setItem('gr_mt_variant', mtVariant); } catch {}
      buzz(6); sfx.tap();
      paintVariants();
    });
    const status = (t, cls = 'text-emerald-200') => { const el = $('mtStatus'); if (el) { el.textContent = t; el.className = 'w-full text-center text-sm font-black min-h-5 ' + cls; } };
    const show = lobby => { if ($('mtLobby')) $('mtLobby').hidden = !lobby; if ($('mtPlay')) $('mtPlay').hidden = lobby; };
    const cardFace = (c, extra = '', tag = null, variant = 'draft44') => {
      if (c.r === 'Joker') {
        const red = c.s === 'red';
        return `<div class="w-[54px] h-[80px] rounded-lg border-2 flex flex-col justify-between p-1 font-black ${extra}" style="background:linear-gradient(165deg,#fff,${red ? '#fde3e3' : '#e6ebf7'});border-color:#94a3b8;color:${red ? '#b91c1c' : '#1e3a8a'}">
          <span class="text-[8px] uppercase font-black">${red ? 'Red' : 'Black'}</span>
          <span class="text-2xl text-center leading-none">🃏</span>
          <span class="text-[8px] uppercase text-center text-amber-700">+5</span>
        </div>`;
      }
      const vm = VAR_META[variant] || VAR_META.draft44;
      const auto = variant === 'draft44'
        ? (c.r === '7' ? 'Bonus' : c.r === '2' || c.r === '3' ? '+' + c.r : c.r === 'A' ? 'Wild' : '')
        : (c.r === 'A' ? (c.s === '♠' && vm.block ? 'Block' : 'Wild')
          : c.r === '2' ? '+2'
          : variant === 'joker54' && c.r === '3' ? '+3'
          : vm.skips.includes(c.r) ? 'Skip' : '');
      return `<div class="w-[54px] h-[80px] rounded-lg border-2 flex flex-col justify-between p-1 font-black ${extra}" style="background:linear-gradient(165deg,#fff,#e5e9ef);border-color:#94a3b8;color:#0f172a">
        <span class="text-[11px] ${isRed(c.s) ? 'text-red-600' : ''}">${c.r}${c.s}</span>
        <span class="text-xl text-center ${isRed(c.s) ? 'text-red-600' : ''}">${c.s}</span>
        <span class="text-[8px] uppercase text-center text-amber-700">${tag != null ? tag : auto}</span>
      </div>`;
    };
    const paint = () => {
      if (!dstate) return;
      const st = dstate.state;
      const vm = VAR_META[st.variant] || VAR_META.draft44;
      const varEl = $('mtVar');
      if (varEl) varEl.textContent = st.cutSuit ? `${vm.label} · Cut suit ${st.cutSuit} · Hand ${st.points} pts` : `${vm.label} · Hand ${st.points} pts`;
      $('mtOpp').textContent = `Opponent · ${st.oppCount} card${st.oppCount === 1 ? '' : 's'}`;
      $('mtDeck').textContent = `Deck ${st.deckCount}`;
      $('mtDrawIco').textContent = st.penalty > 0 ? `+${st.penalty}` : '＋';
      $('mtDrawLbl').textContent = st.penalty > 0 ? 'Take' : 'Draw';
      $('mtDraw').classList.toggle('border-red-500', st.penalty > 0);
      $('mtDraw').classList.toggle('border-grgold', !(st.penalty > 0));
      const suitEl = $('mtSuit');
      suitEl.textContent = st.suit ? `${st.suit} Active suit` : 'Suit open — first play names it';
      const pen = $('mtPen');
      pen.hidden = !(st.penalty > 0);
      if (st.penalty > 0) pen.textContent = `Penalty +${st.penalty}`;
      const t = st.top;
      $('mtTop').innerHTML = `<div class="flex justify-between text-[11px] ${isRed(t.s) ? 'text-red-600' : ''}"><span>${t.r}</span><span>${t.s}</span></div>
        <div class="text-3xl text-center ${isRed(t.s) ? 'text-red-600' : ''}">${t.s}</div>
        <div class="text-[7px] uppercase text-center text-amber-700">${st.suit || t.s} active</div>`;
      const legal = dstate.legal || [];
      const myTurn = dstate.status === 'playing' && st.t === dstate.youAre;
      const cutEntry = legal.find(m => m.cut);
      cutIdx = cutEntry ? cutEntry.idx : null;
      const cutBtn = $('mtCut');
      if (cutBtn) cutBtn.hidden = !(myTurn && cutEntry);
      const cb = $('mtCutBase');
      if (cb) {
        cb.hidden = !st.cut;
        if (st.cut) {
          const red = isRed(st.cut.s);
          cb.innerHTML = `<span class="text-[10px] ${red ? 'text-red-300' : ''}">${st.cut.r}</span>
            <span class="text-lg text-center ${red ? 'text-red-300' : ''}">${st.cut.s}</span>
            <span class="text-[6px] uppercase text-center text-grgold">Cutter</span>`;
        }
      }
      const fanMid = (st.hand.length - 1) / 2;
      $('mtHand').innerHTML = st.hand.map((c, i) => {
        const lm = legal.find(x => x.idx === i);
        const ok = myTurn && !!lm;
        const rot = (i - fanMid) * Math.min(4, 16 / Math.max(1, st.hand.length));
        const cutOnly = lm && lm.cut && !lm.wild && !(st.suit && (c.s === st.suit || c.r === st.top.r));
        return `<button type="button" data-mi="${i}" ${ok ? '' : 'disabled'} class="mt-card ${ok ? '' : 'opacity-45'}" style="transform:rotate(${rot}deg)">${cardFace(c, ok ? '!border-grgold' : '', cutOnly ? 'Cut' : null, st.variant)}</button>`;
      }).join('');
      $('mtHand').querySelectorAll('[data-mi]').forEach(btn => btn.onclick = () => tapCard(+btn.dataset.mi));
    };
    const banner = () => {
      const ff = $('mtForfeit'), again = $('mtAgain');
      if (!dstate) return;
      if (dstate.status === 'playing') {
        const myTurn = dstate.state.t === dstate.youAre;
        const vm = VAR_META[dstate.state.variant] || VAR_META.draft44;
        status(myTurn ? (dstate.state.penalty > 0 ? `Penalty +${dstate.state.penalty} — stack ${vm.stack}${vm.block ? ', block with A♠' : ''}, or draw` : 'Your turn') : 'Opponent thinking…', myTurn ? 'text-grgold' : 'text-emerald-200/70');
        if (ff) ff.hidden = false; if (again) again.hidden = true;
      } else if (dstate.status === 'settled') {
        if (dstate.winner == null) status('Draw — both stakes refunded', 'text-emerald-300');
        else if (dstate.winner === dstate.youAre) status('MATATU! You won the pot 🎉', 'text-emerald-300');
        else status('Opponent went out first — they win', 'text-red-300');
        if (ff) ff.hidden = true; if (again) again.hidden = false;
      } else if (dstate.status === 'cancelled') { status('Match cancelled — stake refunded', 'text-emerald-200/70'); if (ff) ff.hidden = true; if (again) again.hidden = false; }
      else status('Waiting for an opponent…', 'text-emerald-200/70');
    };
    const tapCard = i => {
      if (!dstate || dstate.status !== 'playing' || dstate.state.t !== dstate.youAre) return;
      const lm = (dstate.legal || []).find(x => x.idx === i);
      if (!lm) return;
      if (lm.cut) {
        const st = dstate.state, c = st.hand[i];
        const normal = !!st.suit && (c.s === st.suit || c.r === st.top.r);
        if (!normal) { send({ type: 'cut', idx: i }); return; }
      }
      if (lm.wild) { wildIdx = i; $('mtSuitPick').hidden = false; return; }
      send({ type: 'play', idx: i });
    };
    const send = async move => {
      if (busy) return;
      busy = true;
      try {
        const d = await api('/match/move', { id: mid, move });
        if (d && d.result) { /* settled — the poll picks it up */ }
      } catch (err) { status(err.message || 'Move failed', 'text-red-300'); }
      finally { busy = false; wildIdx = null; $('mtSuitPick').hidden = true; load(); }
    };
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const mine = await api('/match/mine');
        const active = mine.active;
        if (!active || active.game !== 'matatu') {
          if (dstate && dstate.status === 'settled' && !resetView) return;
          show(true); mid = null; dstate = null; resetView = false;
          const f0 = $('mtFind'); if (f0) { f0.disabled = false; f0.textContent = 'FIND OPPONENT'; }
          return;
        }
        mid = active.id;
        if (active.status === 'open') {
          show(true);
          const f = $('mtFind'); if (f) { f.disabled = true; f.textContent = 'WAITING FOR OPPONENT…'; }
          return;
        }
        const d = await api(`/match/state?id=${mid}`);
        dstate = d;
        show(false);
        paint(); banner();
        const f = $('mtFind'); if (f) { f.disabled = false; f.textContent = 'FIND OPPONENT'; }
      } catch {} finally { busy = false; }
    };
    $('mtSuitPick').querySelectorAll('[data-suit]').forEach(btn => btn.onclick = () => {
      if (wildIdx == null) return;
      send({ type: 'play', idx: wildIdx, suit: btn.dataset.suit });
    });
    $('mtDraw').onclick = () => {
      if (!dstate || dstate.status !== 'playing' || dstate.state.t !== dstate.youAre) return;
      send({ type: 'draw' });
    };
    $('mtFind').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/match/find', { game: 'matatu', stake: s, variant: mtVariant });
      if (d && d.id) { mid = d.id; showToast(d.status === 'playing' ? `Matched vs ${d.opponent}!` : 'Waiting for an opponent…'); load(); }
    };
    $('mtCut').onclick = () => {
      if (cutIdx == null) return;
      send({ type: 'cut', idx: cutIdx });
    };
    $('mtForfeit').onclick = async () => { if (mid) { await gsPlay('/match/forfeit', { id: mid }); load(); } };
    $('mtAgain').onclick = () => { resetView = true; show(true); };
    $('mtRefresh').onclick = () => load();
    load();
    poll = setInterval(load, 2500);
    gsStop = () => { clearInterval(poll); poll = null; };
  }
  if (id === 'omweso') {
    let mid = null, dstate = null, poll = null, busy = false, resetView = false, pendingPit = null;
    let owSetup = 'classic';
    try { owSetup = localStorage.getItem('gr_ow_setup') || 'classic'; } catch {}
    if (owSetup !== 'balanced') owSetup = 'classic';
    const paintSetup = () => {
      const box = $('owSetup');
      if (box) box.querySelectorAll('[data-setup]').forEach(b => {
        const on = b.dataset.setup === owSetup;
        b.className = `ow-setup py-2 px-1 rounded-xl border text-[11px] font-black leading-tight ${on ? 'border-grgold bg-grgold/15 text-grgold' : 'border-emerald-800 bg-[#08150d] text-emerald-200/70'}`;
      });
    };
    paintSetup();
    if ($('owSetup')) $('owSetup').querySelectorAll('[data-setup]').forEach(b => b.onclick = () => {
      owSetup = b.dataset.setup;
      try { localStorage.setItem('gr_ow_setup', owSetup); } catch {}
      buzz(6); sfx.tap();
      paintSetup();
    });
    const status = (t, cls = 'text-emerald-200') => { const el = $('owStatus'); if (el) { el.textContent = t; el.className = 'w-full text-center text-sm font-black min-h-5 ' + cls; } };
    const show = lobby => { if ($('owLobby')) $('owLobby').hidden = !lobby; if ($('owPlay')) $('owPlay').hidden = lobby; };
    // Display rows top→bottom: opponent's back, opponent's front, your front, your back.
    const ROWS = you => you === 1
      ? [[24, 31], [16, 23], [0, 7], [8, 15]]
      : [[8, 15], [0, 7], [16, 23], [24, 31]];
    const paint = () => {
      if (!dstate) return;
      const st = dstate.state;
      const legal = dstate.legal || [];
      const myTurn = dstate.status === 'playing' && st.t === dstate.youAre;
      const board = $('owBoard');
      if (board) {
        board.innerHTML = ROWS(dstate.youAre).map(([lo, hi]) => `<div class="grid grid-cols-8 gap-1 mb-1">${Array.from({ length: hi - lo + 1 }, (_, k) => {
          const pit = dstate.youAre === 1 ? lo + k : hi - k;
          const mine = dstate.youAre === 1 ? pit < 16 : pit >= 16;
          const n = st.b[pit];
          const lm = legal.find(m => m.pit === pit);
          const ok = myTurn && !!lm;
          const inner = dstate.youAre === 1 ? pit < 8 : pit >= 16 && pit < 24;
          return `<button type="button" data-pit="${pit}" ${ok ? '' : 'disabled'} class="ow-pit ${ok ? 'cursor-pointer' : 'opacity-55'} rounded-lg flex flex-col items-center justify-center font-black"
            style="aspect-ratio:.72;border:1px solid ${ok ? '#f5b727' : mine ? 'rgba(52,211,153,.35)' : 'rgba(148,163,184,.22)'};background:${inner ? 'rgba(16,185,129,.14)' : 'rgba(4,16,9,.5)'};color:${n ? '#f8fafc' : 'rgba(248,250,252,.35)'}">
            <span class="text-sm leading-none">${n || ''}</span>${lm && lm.dir === 'cw' ? '<span class="text-[7px] text-grgold leading-none mt-0.5">⟳</span>' : ''}</button>`;
        }).join('')}</div>`).join('');
        board.querySelectorAll('[data-pit]').forEach(btn => btn.onclick = () => tapPit(+btn.dataset.pit));
      }
      if ($('owDirPick')) $('owDirPick').hidden = pendingPit == null;
    };
    const banner = () => {
      const ff = $('owForfeit'), again = $('owAgain');
      if (!dstate) return;
      if (dstate.status === 'playing') {
        const myTurn = dstate.state.t === dstate.youAre;
        status(myTurn ? 'Your turn — sow from a pit with 2+ seeds' : 'Opponent thinking…', myTurn ? 'text-grgold' : 'text-emerald-200/70');
        if (ff) ff.hidden = false; if (again) again.hidden = true;
      } else if (dstate.status === 'settled') {
        const end = dstate.state && dstate.state.end;
        if (dstate.winner == null) status(end === 'loop' ? 'Never-ending relay — match annulled, both stakes refunded' : 'Draw — both stakes refunded', 'text-emerald-300');
        else if (dstate.winner === dstate.youAre) status(end === 'emitwe-ebiri' ? 'Emitwe-ebiri! Both end columns captured — you win 🎉' : 'You win — your opponent cannot move 🎉', 'text-emerald-300');
        else status(end === 'emitwe-ebiri' ? 'Opponent scored Emitwe-ebiri — both end columns captured' : 'You cannot move — opponent wins', 'text-red-300');
        if (ff) ff.hidden = true; if (again) again.hidden = false;
      } else if (dstate.status === 'cancelled') { status('Match cancelled — stake refunded', 'text-emerald-200/70'); if (ff) ff.hidden = true; if (again) again.hidden = false; }
      else status('Waiting for an opponent…', 'text-emerald-200/70');
    };
    const tapPit = pit => {
      if (!dstate || dstate.status !== 'playing' || dstate.state.t !== dstate.youAre) return;
      const opts = (dstate.legal || []).filter(m => m.pit === pit);
      if (!opts.length) return;
      if (opts.length === 1) { pendingPit = null; send({ pit, dir: opts[0].dir }); return; }
      pendingPit = pit; // both directions capture — let the player choose
      paint();
    };
    const send = async move => {
      if (busy) return;
      busy = true;
      try { await api('/match/move', { id: mid, move }); }
      catch (err) { status(err.message || 'Move failed', 'text-red-300'); }
      finally { busy = false; pendingPit = null; if ($('owDirPick')) $('owDirPick').hidden = true; load(); }
    };
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const mine = await api('/match/mine');
        const active = mine.active;
        if (!active || active.game !== 'omweso') {
          if (dstate && dstate.status === 'settled' && !resetView) return;
          show(true); mid = null; dstate = null; resetView = false;
          const f0 = $('owFind'); if (f0) { f0.disabled = false; f0.textContent = 'FIND OPPONENT'; }
          return;
        }
        mid = active.id;
        if (active.status === 'open') {
          show(true);
          const f = $('owFind'); if (f) { f.disabled = true; f.textContent = 'WAITING FOR OPPONENT…'; }
          return;
        }
        const d = await api(`/match/state?id=${mid}`);
        dstate = d;
        show(false);
        paint(); banner();
        const f = $('owFind'); if (f) { f.disabled = false; f.textContent = 'FIND OPPONENT'; }
      } catch {} finally { busy = false; }
    };
    if ($('owDirPick')) $('owDirPick').querySelectorAll('[data-dir]').forEach(btn => btn.onclick = () => {
      if (pendingPit == null) return;
      send({ pit: pendingPit, dir: btn.dataset.dir });
    });
    $('owFind').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/match/find', { game: 'omweso', stake: s, setup: owSetup });
      if (d && d.id) { mid = d.id; showToast(d.status === 'playing' ? `Matched vs ${d.opponent}!` : 'Waiting for an opponent…'); load(); }
    };
    $('owForfeit').onclick = async () => { if (mid) { await gsPlay('/match/forfeit', { id: mid }); load(); } };
    $('owAgain').onclick = () => { resetView = true; show(true); };
    $('owRefresh').onclick = () => load();
    load();
    poll = setInterval(load, 2500);
    gsStop = () => { clearInterval(poll); poll = null; };
  }
  if (id === 'drafts') {
    const ownsSq = (s, p) => s && ((s === 'r' || s === 'R') === (p === 1));
    const KING = { r: 'R', b: 'B' };
    let mid = null, sel = null, dstate = null, poll = null, lastKey = '', busy = false, resetView = false;
    const status = (t, cls = 'text-emerald-200') => { const el = $('drStatus'); if (el) { el.textContent = t; el.className = 'w-full text-center text-sm font-black min-h-5 ' + cls; } };
    const show = lobby => { if ($('drLobby')) $('drLobby').hidden = !lobby; if ($('drPlay')) $('drPlay').hidden = lobby; };
    const disc = s => `<span class="dr-disc ${s === 'r' || s === 'R' ? 'dr-red' : 'dr-blue'}${s === 'R' || s === 'B' ? ' dr-king' : ''}"></span>`;
    const paint = () => {
      const board = $('drBoard'); if (!board || !dstate) return;
      const flip = dstate.youAre === 2;
      const b = dstate.state.b;
      const targets = sel != null ? (dstate.legal || []).filter(m => m.from === sel).map(m => m.to) : [];
      const myTurn = dstate.status === 'playing' && (dstate.state.mid != null ? dstate.state.t === dstate.youAre : dstate.state.t === dstate.youAre);
      board.innerHTML = Array.from({ length: 64 }, (_, di) => {
        const i = flip ? 63 - di : di;
        const r = Math.floor(i / 8), c = i % 8;
        const dark = (r + c) % 2 === 1;
        const s = b[i];
        const isTarget = targets.includes(i);
        const isSel = sel === i;
        return `<div data-i="${i}" class="dr-cell ${dark ? 'dr-dark' : 'dr-light'} ${isSel ? 'dr-sel' : ''} ${isTarget ? 'dr-mv' : ''}">${s ? disc(s) : ''}</div>`;
      }).join('');
    };
    const banner = () => {
      const ff = $('drForfeit'), again = $('drAgain');
      if (dstate.status === 'playing') {
        const myTurn = dstate.state.t === dstate.youAre;
        status(myTurn ? (dstate.state.mid != null ? 'Your turn — keep jumping!' : 'Your turn') : 'Opponent thinking…', myTurn ? 'text-grgold' : 'text-emerald-200/70');
        if (ff) ff.hidden = false; if (again) again.hidden = true;
      } else if (dstate.status === 'settled') {
        if (dstate.winner == null) status('Draw — both stakes refunded', 'text-emerald-300');
        else if (dstate.winner === dstate.youAre) status('You won the pot! 🎉', 'text-emerald-300');
        else status('Opponent won this one', 'text-red-300');
        if (ff) ff.hidden = true; if (again) again.hidden = false;
      } else if (dstate.status === 'cancelled') { status('Match cancelled — stake refunded', 'text-emerald-200/70'); if (ff) ff.hidden = true; if (again) again.hidden = false; }
      else status('Waiting for an opponent…', 'text-emerald-200/70');
    };
    const load = async () => {
      if (busy) return;
      busy = true;
      try {
        const mine = await api('/match/mine');
        const active = mine.active;
        if (!active || active.game !== 'drafts') {
          if (dstate && dstate.status === 'settled' && !resetView) return; // keep the result on screen until the player moves on
          show(true); mid = null; dstate = null; resetView = false;
          const f0 = $('drFind'); if (f0) { f0.disabled = false; f0.textContent = 'FIND OPPONENT'; }
          return;
        }
        mid = active.id;
        if (active.status === 'open') {
          show(true);
          status(''); banner();
          const f = $('drFind'); if (f) { f.disabled = true; f.textContent = 'WAITING FOR OPPONENT…'; }
          return;
        }
        const d = await api(`/match/state?id=${mid}`);
        dstate = d;
        show(false);
        paint(); banner();
        const f = $('drFind'); if (f) { f.disabled = false; f.textContent = 'FIND OPPONENT'; }
      } catch {} finally { busy = false; }
    };
    $('drBoard').onclick = e => {
      const cell = e.target.closest('.dr-cell'); if (!cell || !dstate || dstate.status !== 'playing') return;
      if (dstate.state.t !== dstate.youAre) return;
      const i = +cell.dataset.i;
      const b = dstate.state.b;
      if (sel != null && (dstate.legal || []).some(m => m.from === sel && m.to === i)) {
        const from = sel; sel = null; busy = true;
        api('/match/move', { id: mid, move: { from, to: i } })
          .then(d => { if (d && d.result) { paint(); } })
          .catch(err => status(err.message || 'Move failed', 'text-red-300'))
          .finally(() => { busy = false; load(); });
        return;
      }
      if (ownsSq(b[i], dstate.youAre) && (dstate.legal || []).some(m => m.from === i)) { sel = i; buzz(6); sfx.tap(); paint(); }
      else { sel = null; paint(); }
    };
    $('drFind').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/match/find', { game: 'drafts', stake: s });
      if (d && d.id) { mid = d.id; showToast(d.status === 'playing' ? `Matched vs ${d.opponent}!` : 'Waiting for an opponent…'); load(); }
    };
    $('drForfeit').onclick = async () => {
      if (!mid) return;
      await gsPlay('/match/forfeit', { id: mid });
      load();
    };
    $('drAgain').onclick = () => { resetView = true; show(true); };
    $('drRefresh').onclick = () => load();
    load();
    poll = setInterval(load, 2500);
    gsStop = () => { clearInterval(poll); poll = null; };
  }
  if (id === 'slots') {
    gsPayMult = 80; gsPayLabel = 'Top win'; updGsPay();
    $('spinBtn').onclick = async () => {
      const s = stakeVal(); if (!s) return;
      $('spinBtn').disabled = true; buzz();
      [0, 1, 2].forEach(i => { $('reel' + i).classList.remove('win-pulse'); $('reel' + i).classList.add('reel-spin'); });
      $('slLine').textContent = 'Spinning…';
      const timers = [];
      gsStop = () => timers.forEach(clearTimeout);
      const d = await gsPlay('/play/slots', { stake: s });
      if (!d) {
        timers.forEach(clearTimeout); gsStop = null;
        [0, 1, 2].forEach(i => $('reel' + i).classList.remove('reel-spin'));
        $('slLine').textContent = 'Match 3 to win — ⭐ pays ×80';
        $('spinBtn').disabled = false; return;
      }
      d.reels.forEach((sym, i) => timers.push(setTimeout(() => { const el = $('reel' + i); if (!el) return; el.textContent = sym; el.classList.remove('reel-spin'); buzz(8); }, 380 + i * 260)));
      timers.push(setTimeout(() => {
        const line = $('slLine');
        if (d.payout > 0) {
          [0, 1, 2].forEach(i => { const el = $('reel' + i); if (el) el.classList.add('win-pulse'); });
          line.textContent = `${d.line} +${fmt(d.payout)} UGX`;
          line.className = 'mt-3 h-6 text-center text-sm font-black text-grgold';
          celebrate(d.payout >= s * 5);
        } else {
          line.textContent = 'No line — spin again';
          line.className = 'mt-3 h-6 text-center text-sm font-black text-emerald-200/80';
        }
        const last = $('slLast');
        if (last) last.textContent = d.payout > 0 ? '+' + fmt(d.payout) : '—';
        const btn = $('spinBtn'); if (btn) btn.disabled = false;
        gsStop = null;
      }, 1220));
    };
  }
  if (id === 'roulette') {
    let bet = { kind: 'red' }, spinning = false;
    // European wheel pocket order — the animation must land where the real
    // wheel would, not in numerical sort order.
    const EURO = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
    const rbMult = (kind, n) => kind === 'dozen' ? 3 : kind === 'straight' ? 36 : 2;
    const rbBtns = [...document.querySelectorAll('[data-rb]')];
    rbBtns.forEach(b => b.onclick = () => {
      const [kind, n] = b.dataset.rb.split(':');
      bet = n ? { kind, n: +n } : { kind }; buzz();
      rbBtns.forEach(x => x.classList.remove('ring-2', 'ring-grgold'));
      b.classList.add('ring-2', 'ring-grgold');
      gsPayMult = rbMult(kind, n); gsPayLabel = 'Win'; updGsPay();
    });
    const spin = async b2 => {
      if (spinning) return;
      const s = stakeVal(); if (!s) return;
      spinning = true;
      const w = $('wheel');
      w.style.transform = 'rotate(0deg)';
      void w.offsetWidth;
      const d = await gsPlay('/play/roulette', { stake: s, bet: b2 });
      if (!d) { spinning = false; return; }
      const idx = EURO.indexOf(d.pocket);
      w.style.transform = `rotate(${1440 + Math.max(0, idx) * (360 / 37)}deg)`;
      const reveal = setTimeout(() => {
        const p = $('pocket');
        if (p) {
          p.textContent = d.pocket;
          p.style.background = d.pocket === 0 ? '#16a34a' : d.isRed ? '#dc2626' : '#0a0a0a';
          p.style.color = '#fff';
        }
        gsMsg(d.payout > 0, d.payout > 0 ? `Pocket ${d.pocket} — you won ${fmt(d.payout)} UGX!` : `Pocket ${d.pocket} — no luck`);
        spinning = false;
      }, 2900);
      gsStop = () => { clearTimeout(reveal); spinning = false; };
    };
    $('straightGo').onclick = () => {
      if (spinning) return;
      gsPayMult = 36; gsPayLabel = 'Win'; updGsPay();
      spin({ kind: 'straight', n: +$('straightN').value || 0 });
    };
    bindGame._rouletteSpin = spin;
    // Tapping a bet only SELECTS it — a real stake needs the SPIN button, so a
    // mis-tap on mobile cannot place an instant wager.
    const go = $('rbGo');
    if (go) go.onclick = () => { if (!spinning) spin(bet); };
  }
  if (id === 'lotto') {
    gsPayMult = 100000; gsPayLabel = 'Top win'; updGsPay();
    const sel = new Set();
    let playing = false;
    const lock = on => {
      $('lottoGo').disabled = on; $('lottoGo').classList.toggle('btn-busy', on);
      if ($('lottoQuick')) $('lottoQuick').disabled = on;
      if ($('lottoClear')) $('lottoClear').disabled = on;
      document.querySelectorAll('.lnb').forEach(b => b.disabled = on);
    };
    const paintLotto = () => document.querySelectorAll('.lnb').forEach(b => {
      const n = +b.dataset.ln;
      b.className = 'lnb aspect-square rounded-lg text-xs font-black ' + (sel.has(n) ? 'gr-play' : 'bg-[#0a1f14] border border-emerald-800');
    });
    if ($('lottoQuick')) $('lottoQuick').onclick = () => {
      if (playing) return;
      sel.clear();
      while (sel.size < 5) sel.add(1 + Math.floor(Math.random() * 36));
      buzz(10); sfx.tap(); paintLotto();
    };
    if ($('lottoClear')) $('lottoClear').onclick = () => { if (playing) return; sel.clear(); buzz(6); paintLotto(); };
    document.querySelectorAll('.lnb').forEach(b => b.onclick = () => {
      const n = +b.dataset.ln; buzz(6);
      if (sel.has(n)) { sel.delete(n); b.className = 'lnb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black'; }
      else if (sel.size < 5) { sel.add(n); b.className = 'lnb aspect-square rounded-lg gr-play text-xs font-black'; }
      else showToast('Only 5 numbers');
    });
    $('lottoGo').onclick = async () => {
      if (playing) return;
      if (sel.size !== 5) return showToast('Pick exactly 5 numbers');
      const s = stakeVal(); if (!s) return;
      playing = true; lock(true);
      try {
        const d = await gsPlay('/play/lotto', { stake: s, picks: [...sel] });
        if (!d) return;
        document.querySelectorAll('.lnb').forEach(b => {
          const n = +b.dataset.ln;
          b.className = 'lnb aspect-square rounded-lg text-xs font-black ' + (d.drawn.includes(n) ? (sel.has(n) ? 'gr-play ring-2 ring-white' : 'bg-emerald-600 text-white') : sel.has(n) ? 'bg-[#0a1f14] border border-grgold text-grgold' : 'bg-[#0a1f14] border border-emerald-800 text-emerald-100/50');
        });
        gsMsg(d.payout > 0, d.payout > 0 ? `${d.matches} matches — ${fmt(d.payout)} UGX!` : `${d.matches} match${d.matches === 1 ? '' : 'es'} — no win`);
      } finally { playing = false; lock(false); }
    };
  }
  if (id === 'keno') {
    gsPayMult = 60000; gsPayLabel = 'Top win'; updGsPay();
    const sel = new Set();
    let playing = false;
    const lock = on => {
      $('kenoGo').disabled = on; $('kenoGo').classList.toggle('btn-busy', on);
      if ($('kenoQuick')) $('kenoQuick').disabled = on;
      if ($('kenoClear')) $('kenoClear').disabled = on;
      document.querySelectorAll('.knb').forEach(b => b.disabled = on);
    };
    const paintKeno = () => document.querySelectorAll('.knb').forEach(b => {
      const n = +b.dataset.kn;
      b.className = 'knb aspect-square rounded-lg text-xs font-black ' + (sel.has(n) ? 'gr-play' : 'bg-[#0a1f14] border border-emerald-800');
    });
    if ($('kenoQuick')) $('kenoQuick').onclick = () => {
      if (playing) return;
      sel.clear();
      while (sel.size < 5) sel.add(1 + Math.floor(Math.random() * 40));
      buzz(10); sfx.tap(); paintKeno();
    };
    if ($('kenoClear')) $('kenoClear').onclick = () => { if (playing) return; sel.clear(); buzz(6); paintKeno(); };
    document.querySelectorAll('.knb').forEach(b => b.onclick = () => {
      const n = +b.dataset.kn; buzz(6);
      if (sel.has(n)) { sel.delete(n); b.className = 'knb aspect-square rounded-lg bg-[#0a1f14] border border-emerald-800 text-xs font-black'; }
      else if (sel.size < 10) { sel.add(n); b.className = 'knb aspect-square rounded-lg gr-play text-xs font-black'; }
      else showToast('Max 10 numbers');
    });
    $('kenoGo').onclick = async () => {
      if (playing) return;
      if (!sel.size) return showToast('Pick at least 1 number');
      const s = stakeVal(); if (!s) return;
      playing = true; lock(true);
      try {
        const d = await gsPlay('/play/keno', { stake: s, picks: [...sel] });
        if (!d) return;
        document.querySelectorAll('.knb').forEach(b => {
          const n = +b.dataset.kn;
          b.className = 'knb aspect-square rounded-lg text-xs font-black ' + (d.drawn.includes(n) ? (sel.has(n) ? 'gr-play ring-2 ring-white' : 'bg-emerald-600 text-white') : sel.has(n) ? 'bg-[#0a1f14] border border-grgold text-grgold' : 'bg-[#0a1f14] border border-emerald-800 text-emerald-100/50');
        });
        gsMsg(d.payout > 0, d.payout > 0 ? `${d.matches} hits — ${fmt(d.payout)} UGX!` : `${d.matches} hits — no win`);
      } finally { playing = false; lock(false); }
    };
  }
  if (id === 'numbers') {
    let busy = false;
    const btns = [...document.querySelectorAll('[data-nd],[data-nm]')];
    const play = async body => {
      if (busy) return;
      const s = stakeVal(); if (!s) return;
      busy = true;
      btns.forEach(b => { b.disabled = true; b.classList.add('btn-busy'); });
      try {
        const d = await gsPlay('/play/numbers', { stake: s, ...body });
        if (!d) return;
        const face = $('nFace');
        face.textContent = d.drawn;
        face.classList.remove('pop-in'); void face.offsetWidth; face.classList.add('pop-in');
        gsMsg(d.won, d.won ? `You won ${fmt(d.payout)} UGX!` : 'No luck this time');
      } finally {
        busy = false;
        btns.forEach(b => { b.disabled = false; b.classList.remove('btn-busy'); });
      }
    };
    document.querySelectorAll('[data-nd]').forEach(b => b.onclick = () => { gsPayMult = 8.5; gsPayLabel = 'Win'; updGsPay(); play({ mode: 'digit', pick: +b.dataset.nd }); });
    document.querySelectorAll('[data-nm]').forEach(b => b.onclick = () => { gsPayMult = 1.95; gsPayLabel = 'Win'; updGsPay(); play({ mode: 'oddEven', pick: b.dataset.nm }); });
  }
  if (id === 'poker') {
    gsPayMult = 250; gsPayLabel = 'Top win'; updGsPay();
    let roundId = null, drawn = false, busy = false;
    let cards = [], holds = new Set();
    const paint = () => {
      $('pCards').innerHTML = cards.map((c, i) => {
        const red = c.includes('♥') || c.includes('♦');
        return `<button data-hi="${i}" class="relative card-face ${red ? 'card-red' : ''} w-14 h-20 text-xl font-black flex items-center justify-center transition-transform ${holds.has(i) ? 'ring-4 ring-grgold card-lift' : ''}">${c}${holds.has(i) ? '<span class="absolute -top-2.5 left-1/2 -translate-x-1/2 px-1.5 py-0.5 rounded-full bg-grgold text-[#1a1203] text-[8px] font-black tracking-wider">HELD</span>' : ''}</button>`;
      }).join('');
      $('pCards').querySelectorAll('[data-hi]').forEach(b => b.onclick = () => {
        if (drawn) return;
        const i = +b.dataset.hi; buzz(6);
        holds.has(i) ? holds.delete(i) : holds.add(i);
        paint();
      });
    };
    $('pDeal').onclick = async () => {
      if (busy) return;
      const s = stakeVal(); if (!s) return;
      busy = true; $('pDeal').disabled = true;
      let dealt = false;
      try {
        const d = await gsPlay('/play/poker', { stake: s });
        if (!d) return;
        roundId = d.id; drawn = false; holds = new Set(); cards = d.cards;
        paint();
        $('pDraw').hidden = false; gsMsg(null, 'Tap cards to hold, then draw');
        // A live hand keeps Deal locked so a mis-tap cannot forfeit it and
        // charge another stake — Deal only returns after the draw settles.
        $('pDeal').hidden = true; dealt = true;
      } finally {
        busy = false;
        if (!dealt) $('pDeal').hidden = false; // deal failed: keep the button
      }
    };
    $('pDraw').onclick = async () => {
      if (busy) return;
      busy = true; $('pDraw').disabled = true;
      try {
        const d = await gsPlay('/play/poker/draw', { id: roundId, hold: [...holds] });
        if (!d) return;
        drawn = true; cards = d.cards; paint();
        gsMsg(d.payout > 0, d.payout > 0 ? `${d.hand} — ${fmt(d.payout)} UGX!` : 'No winning hand');
        $('pDraw').hidden = true;
        $('pDeal').hidden = false;
      } finally { busy = false; $('pDraw').disabled = false; }
    };
    api('/play/poker/state').then(st => {
      if (!st || !st.live) return;
      roundId = st.id; drawn = false; holds = new Set(); cards = st.cards;
      paint();
      $('pDraw').hidden = false; $('pDeal').hidden = true;
      gsMsg(null, 'Live hand resumed — tap cards to hold, then draw');
    }).catch(() => {});
  }
  if (id === 'blackjack') {
    gsPayMult = 2; gsPayLabel = 'Win'; updGsPay();
    let roundId = null, acting = false;
    const cardHtml = (c, hide) => `<div class="card-face ${!hide && (c.includes('♥') || c.includes('♦')) ? 'card-red' : ''} w-12 h-[68px] text-base font-black flex items-center justify-center">${hide ? '🂠' : c}</div>`;
    const btns = on => { $('bjHit').hidden = $('bjStand').hidden = $('bjDouble').hidden = !on; };
    const endRound = () => { btns(false); $('bjDeal').hidden = false; $('bjDeal').textContent = 'NEW ROUND'; };
    const lock = on => { $('bjDeal').disabled = $('bjHit').disabled = $('bjStand').disabled = $('bjDouble').disabled = on; };
    $('bjDeal').onclick = async () => {
      if (acting) return;
      const s = stakeVal(); if (!s) return;
      acting = true; lock(true);
      try {
        const d = await gsPlay('/play/blackjack', { stake: s });
        if (!d) return;
        roundId = d.id;
        $('bjPlayer').innerHTML = d.cards.map(c => cardHtml(c)).join('');
        $('bjDealer').innerHTML = d.dealer ? d.dealer.map(c => cardHtml(c)).join('') : cardHtml(d.dealerUp) + cardHtml(null, true);
        $('bjDeal').hidden = true;
        if (d.outcome) {
          gsMsg(d.payout > 0, d.outcome === 'push' ? 'Both blackjack — push' : d.outcome === 'blackjack' ? `BLACKJACK! +${fmt(d.payout)} UGX!` : 'Dealer blackjack');
          endRound();
        } else { btns(true); gsMsg(null, 'Hit, stand or double'); }
      } finally { acting = false; lock(false); }
    };
    const act2 = async action => {
      if (acting) return null;
      acting = true; lock(true);
      try {
        const d = await gsPlay('/play/blackjack/action', { id: roundId, action });
        if (!d) return null;
        if (d.cards) {
          $('bjPlayer').innerHTML = d.cards.map(c => cardHtml(c)).join('');
          // Double is only legal on the first two cards: hide it once they're gone.
          if (d.cards.length > 2) $('bjDouble').hidden = true;
        }
        if (d.dealer) $('bjDealer').innerHTML = d.dealer.map(c => cardHtml(c)).join('');
        return d;
      } finally { acting = false; lock(false); }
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
    api('/play/blackjack/state').then(st => {
      if (!st || !st.live) return;
      roundId = st.id;
      $('bjPlayer').innerHTML = st.cards.map(c => cardHtml(c)).join('');
      $('bjDealer').innerHTML = cardHtml(st.dealerUp) + cardHtml(null, true);
      $('bjDeal').hidden = true;
      btns(true);
      if (st.doubled || st.cards.length > 2) $('bjDouble').hidden = true;
      gsMsg(null, 'Live hand resumed — hit or stand');
    }).catch(() => {});
  }
  if (id === 'crash') {
    let roundId = null, raf = null, poll = null, startAt = 0, localStart = 0, running = false;
    const growth = 0.25;
    const KEY = 'gr_crash_round';
    const HKEY = 'gr_crash_hist';
    // Only the player's own results: cashed-out rounds are wins (green),
    // busted rounds are losses (red) — the raw crash point of a cashed-out
    // round never appears, and old untyped entries render neutral.
    const paintHist = () => {
      const el = $('cHist'); if (!el) return;
      let h = [];
      try { h = JSON.parse(localStorage.getItem(HKEY)) || []; } catch {}
      el.innerHTML = h.slice(-10).reverse().map(e => {
        const v = typeof e === 'number' ? e : e.v;
        const win = typeof e === 'object' && e && e.w;
        const cls = typeof e === 'object' && e ? (win ? 'bg-emerald-600/40 text-emerald-100' : 'bg-red-900/40 text-red-200') : 'bg-white/5 text-emerald-200/60';
        return `<span class="px-1.5 py-0.5 rounded-md text-xs font-black tabular-nums ${cls}">${win ? '↑' : '💥'} ${v.toFixed(2)}×</span>`;
      }).join('');
    };
    const addHist = (v, win) => {
      try { const h = JSON.parse(localStorage.getItem(HKEY)) || []; h.push({ v, w: win ? 1 : 0 }); localStorage.setItem(HKEY, JSON.stringify(h.slice(-10))); } catch {}
      paintHist();
    };
    paintHist();
    const saveRound = () => { try { localStorage.setItem(KEY, JSON.stringify({ id: roundId, start: startAt })); } catch {} };
    const clearRound = () => { try { localStorage.removeItem(KEY); } catch {} };
    const drawCurve = mult => {
      const cv = $('cChart'); if (!cv) return;
      const ctx = cv.getContext('2d'); const W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      const TOP = Math.max(mult, 2.2);
      const yOf = v => H - 14 - (Math.log(Math.max(v, 1)) / Math.log(TOP)) * (H - 30);
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.25)'; ctx.lineWidth = 1;
      [1, 2, 5, 10].filter(v => v <= TOP).forEach(v => {
        ctx.beginPath(); ctx.moveTo(10, yOf(v)); ctx.lineTo(W - 10, yOf(v)); ctx.stroke();
        ctx.fillStyle = 'rgba(209, 250, 229, 0.4)'; ctx.font = '9px Inter, sans-serif'; ctx.fillText(v + '×', 4, yOf(v) - 2);
      });
      ctx.beginPath();
      const N = 44;
      for (let i = 0; i <= N; i++) {
        const v = Math.pow(mult, i / N);
        const x = 16 + (i / N) * (W - 34);
        const y = yOf(v);
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      }
      ctx.strokeStyle = '#f5b727'; ctx.lineWidth = 2.5; ctx.stroke();
      ctx.beginPath(); ctx.arc(W - 18, yOf(mult), 5, 0, Math.PI * 2);
      ctx.fillStyle = '#22c55e'; ctx.fill();
    };
    const stopAll = () => { cancelAnimationFrame(raf); clearTimeout(poll); running = false; };
    gsStop = () => { stopAll(); clearRound(); };
    const reset = () => {
      $('cRocket').textContent = '🚀'; $('cRocket').classList.remove('busted');
      $('cMult').classList.remove('busted'); $('cMult').textContent = '1.00×';
      $('cCash').hidden = true; $('cGo').hidden = false; $('cGo').textContent = 'LAUNCH';
      drawCurve(1);
    };
    const bust = cp => {
      stopAll(); clearRound();
      buzz(120); addHist(cp, false);
      $('cRocket').textContent = '💥'; $('cRocket').classList.add('busted');
      $('cMult').classList.add('busted');
      $('cMult').textContent = cp.toFixed(2) + '×';
      drawCurve(cp);
      gsMsg(false, `Busted at ${cp.toFixed(2)}× — new round required`);
      $('cCash').hidden = true; $('cGo').hidden = false; $('cGo').textContent = 'LAUNCH AGAIN';
    };
    const fly = () => {
      running = true;
      $('cGo').hidden = true; $('cCash').hidden = false;
      const tick = () => {
        if (!running) return;
        // Elapsed time is measured from the local moment the round data
        // arrived — a skewed phone clock must not fire auto-cashout early
        // (the server still computes the real multiplier authoritatively).
        const mult = Math.exp(growth * (Date.now() - localStart) / 1000);
        $('cMult').textContent = mult.toFixed(2) + '×';
        drawCurve(mult);
        if (mult >= +$('cAuto').value) { $('cCash').click(); return; } // auto cashout
        raf = requestAnimationFrame(tick);
      };
      tick();
      // Chained poll: the next status request goes out only after the previous
      // one returns, so slow 3G connections never stack overlapping calls.
      const pollOnce = async () => {
        const st = await api('/play/crash/status', { id: roundId }).catch(() => null);
        if (!running) return;
        if (st && st.busted) return bust(st.cp);
        poll = setTimeout(pollOnce, 450);
      };
      pollOnce();
    };
    $('cAuto').oninput = () => { $('cAutoV').textContent = (+$('cAuto').value).toFixed(2) + '×'; };
    $('cGo').onclick = async () => {
      if (running) return;
      const s = stakeVal(); if (!s) return;
      const d = await gsPlay('/play/crash', { stake: s });
      if (!d) return;
      reset(); roundId = d.id; startAt = d.start; localStart = Date.now(); saveRound();
      fly();
    };
    let cashing = false;
    $('cCash').onclick = async () => {
      if (cashing) return;
      cashing = true;
      try {
        const d = await gsPlay('/play/crash/cashout', { id: roundId });
        if (!d) return;
        if (d.busted) return bust(d.cp);
        stopAll(); clearRound();
        $('cMult').textContent = d.mult.toFixed(2) + '×';
        drawCurve(d.mult);
        sfx.cash(); buzz(30);
        addHist(d.mult, true);
        celebrate(d.mult >= 2);
        gsMsg(true, `Cashed out at ${d.mult.toFixed(2)}× — +${fmt(d.payout)} UGX!`);
        $('cCash').hidden = true; $('cGo').hidden = false; $('cGo').textContent = 'LAUNCH AGAIN';
      } finally { cashing = false; }
    };
    // Reconnect: a reload mid-flight resumes the round the server still holds live.
    api('/play/crash/status', {}).then(st => {
      if (!st || !st.live) { clearRound(); if (st && st.busted) bust(st.cp); return; }
      reset(); roundId = st.id; startAt = st.start; localStart = Date.now(); saveRound();
      gsMsg(true, 'Round resumed — cash out before the bust!');
      fly();
    }).catch(() => {});
  }
}

/* ============================ SESSION TIMER ============================ */
function tickSession() {
  const mins = Math.floor((Date.now() - sessionStart) / 60000);
  const hours = Math.floor(mins / 60);
  $('sessionLen').textContent = mins >= 60 ? `${hours}h ${mins % 60}m` : `${mins}m`;
  if (typeof paintProfileSession === 'function' && $('view-account') && !$('view-account').hidden) paintProfileSession();
  if (token && !$('app').hidden && hours >= 1 && hours > lastBreakHour && breakOn) {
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
  if ($('dob') && !$('dob').max) $('dob').max = new Date().toISOString().slice(0, 10);
  $('btnAuth').textContent = m === 'login' ? 'Log in' : 'Create account';
  $('authErr').classList.add('hidden');
}
$('tabLogin').onclick = () => authTab('login');
$('tabReg').onclick = () => authTab('reg');
$('btnAuth').onclick = async () => {
  const err = t2 => { $('authErr').textContent = t2; $('authErr').classList.remove('hidden'); };
  const name = $('phone').value.replace(/[^\w .\-]/g, '').trim().replace(/\s+/g, ' ').toLowerCase(), pw = $('password').value;
  if (name.length < 2 || name.length > 40) return err('Name must be 2 to 40 characters');
  if (pw.length < 8) return err('Password needs at least 8 characters');
  const body = { name, password: pw };
  if (authMode === 'reg') {
    const dob = $('dob') ? $('dob').value : '';
    if (!dob) return err('Enter your date of birth — you must be 18 or older');
    body.dob = dob;
  }
  try {
    const d = await api(authMode === 'login' ? '/login' : '/register', body);
    token = d.token;
    try { sessionStorage.setItem('gr_token', token); } catch {}
    resetSessionTimer();
    $('auth').hidden = true; $('app').hidden = false;
    await refresh();
    showToast(`Karibu GREENROOM, ${me.name || 'player #' + me.id}!`);
  } catch (e) { err(e.message); }
};

async function refresh() {
  await loadMe();
  $('bellBadge').classList.add('hidden');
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
    paintCashierState();
    if (!$('cashier').hidden) loadGr();
  } catch { /* config optional for boot */ }
  if (token) {
    try { await loadMe(); $('auth').hidden = true; $('app').hidden = false; await refresh(); }
    catch { /* 401 handled by signOut */ }
  }
  const route = location.hash.replace(/^#\/?/, '') || 'home';
  if (route.startsWith('game/')) { openView('home', false); showGame(route.split('/')[1]); }
  else openView(route, false);
  const deep = new URLSearchParams(location.search).get('game');
  if (deep) setTimeout(() => { if (!$('app').hidden) openGame(deep); }, 400);
})();
