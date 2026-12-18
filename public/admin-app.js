const $ = id => document.getElementById(id);
const fmt = n => Number(n || 0).toLocaleString('en-UG');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;' }[c]));
let toastTimer = null;
function toast(msg) {
  const el = $('toast'); el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}
function creds() {
  return {
    key: sessionStorage.getItem('gr_admin_key') || '',
    phrase: sessionStorage.getItem('gr_admin_phrase') || '',
  };
}
async function adm(path, body) {
  const c = creds();
  const headers = { 'x-admin-key': c.key };
  if (c.phrase) headers['x-admin-phrase'] = c.phrase;
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await fetch(path, { method: body !== undefined ? 'POST' : 'GET', headers, body: body !== undefined ? JSON.stringify(body) : undefined });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
  return d;
}

$('btnLogin').onclick = async () => {
  const k = $('inKey').value.trim(), p = $('inPhrase').value.trim();
  $('loginErr').hidden = true;
  if (!k) { $('loginErr').textContent = 'Enter your ADMIN_KEY'; $('loginErr').hidden = false; return; }
  sessionStorage.setItem('gr_admin_key', k);
  sessionStorage.setItem('gr_admin_phrase', p);
  try {
    await adm('/admin/gr');
    $('loginView').hidden = true;
    $('dashView').hidden = false;
    loadAll();
  } catch (e) {
    sessionStorage.removeItem('gr_admin_key');
    sessionStorage.removeItem('gr_admin_phrase');
    $('loginErr').textContent = e.message || 'Access denied';
    $('loginErr').hidden = false;
  }
};
$('inKey').addEventListener('keydown', e => { if (e.key === 'Enter') $('btnLogin').click(); });

function logout() {
  sessionStorage.removeItem('gr_admin_key');
  sessionStorage.removeItem('gr_admin_phrase');
  $('dashView').hidden = true;
  $('loginView').hidden = false;
  $('inKey').value = '';
}

document.querySelectorAll('.tab').forEach(btn => {
  btn.onclick = () => {
    const t = btn.dataset.tab;
    document.querySelectorAll('.tab').forEach(b => {
      const on = b === btn;
      b.className = 'tab py-2 rounded-xl ' + (on ? 'gr-play' : 'text-emerald-200/70');
    });
    ['games', 'cashier', 'players', 'audit'].forEach(x => $('tab-' + x).hidden = x !== t);
  };
});

async function loadAll() {
  await Promise.all([loadGames(), loadCashier(), loadPlayers(), loadAudit()]).catch(e => toast(e.message));
}

async function loadGames() {
  const d = await adm('/admin/games');
  $('gamesList').innerHTML = (d.games || []).map(g => {
    const on = !!g.enabled;
    return `<div class="gr-card rounded-2xl p-3.5 flex flex-col sm:flex-row sm:items-center gap-2.5">
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2">
          <span class="text-sm font-black capitalize">${esc(g.game)}</span>
          <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${on ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}">${on ? 'OPEN' : 'CLOSED'}</span>
          <span class="text-[10px] text-emerald-200/50">${esc(g.group)}</span>
        </div>
        <input id="gn-${esc(g.game)}" value="${esc(g.note || '')}" placeholder="Optional note (e.g. Maintenance)" class="mt-2 w-full px-2.5 py-1.5 rounded-lg bg-[#041009] border border-emerald-900 text-[11px]" />
      </div>
      <button onclick="toggleGame('${esc(g.game)}', ${!on})" class="px-4 py-2.5 rounded-xl text-xs font-black shrink-0 ${on ? 'bg-red-700/90 text-white' : 'gr-green'}">
        ${on ? 'Close Game' : 'Open Game'}
      </button>
    </div>`;
  }).join('');
}

async function toggleGame(game, enabled) {
  try {
    const note = ($('gn-' + game)?.value || '').trim();
    await adm('/admin/games/toggle', { game, enabled, note });
    toast(`${game} is now ${enabled ? 'OPEN' : 'CLOSED'}`);
    loadGames();
  } catch (e) { toast(e.message); }
}

async function toggleNetwork(asset, enabled) {
  try {
    const note = ($('nn-' + asset)?.value || '').trim();
    await adm('/admin/gr/network', { asset, enabled, note });
    toast(`${asset} deposits are now ${enabled ? 'OPEN' : 'CLOSED'}`);
    loadCashier();
  } catch (e) { toast(e.message); }
}

async function loadCashier() {
  const d = await adm('/admin/gr');
  const tr = d.treasury || {};
  $('treasuryBox').innerHTML = `
    <div class="flex justify-between"><span class="text-emerald-200/70">Treasury wallet</span><b class="text-grgold truncate max-w-[200px]">${esc(tr.address || 'Not set')}</b></div>
    <div class="flex justify-between"><span class="text-emerald-200/70">Tax owed to treasury</span><b>${fmt(tr.sweepOwedUgx)} UGX (${tr.taxEvents || 0} events)</b></div>`;
  $('netList').innerHTML = (d.networks || []).map(n => {
    const on = !!n.enabled;
    return `<div class="rounded-xl bg-[#041009] border border-emerald-900 p-2.5 flex flex-col sm:flex-row sm:items-center gap-2">
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2">
          <span class="text-xs font-black">${esc(n.asset)}</span>
          <span class="px-2 py-0.5 rounded-full text-[9px] font-black ${on ? 'bg-emerald-500/20 text-emerald-300' : 'bg-red-500/20 text-red-300'}">${on ? 'OPEN' : 'CLOSED'}</span>
        </div>
        <input id="nn-${esc(n.asset)}" value="${esc(n.note || '')}" placeholder="Optional note (e.g. Maintenance)" class="mt-1.5 w-full px-2.5 py-1.5 rounded-lg bg-[#041009] border border-emerald-900 text-[11px]" />
      </div>
      <button onclick="toggleNetwork('${esc(n.asset)}', ${!on})" class="px-3.5 py-2 rounded-xl text-[11px] font-black shrink-0 ${on ? 'bg-red-700/90 text-white' : 'gr-green'}">
        ${on ? 'Close' : 'Open'}
      </button>
    </div>`;
  }).join('') || '<p class="text-emerald-200/50">No networks.</p>';
  $('depQueue').innerHTML = (d.deposits || []).length
    ? d.deposits.map(x => `<div class="rounded-xl bg-[#041009] border border-emerald-900 p-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <div class="font-black">#${x.id} · User #${x.user} · ${fmt(x.ugx)} UGX (${x.usd} ${esc(x.asset)})</div>
          <div class="text-[10px] text-emerald-200/60">Status: ${esc(x.status)} ${x.tx ? '· tx ' + esc(x.tx.slice(0, 14)) + '…' : ''}</div>
        </div>
        ${x.status === 'review' ? `<div class="flex gap-1.5">
          <button onclick="resolveDep(${x.id},true)" class="px-3 py-1.5 rounded-lg gr-green text-[11px] font-black">Approve</button>
          <button onclick="resolveDep(${x.id},false)" class="px-3 py-1.5 rounded-lg bg-red-700 text-white text-[11px] font-black">Reject</button>
        </div>` : ''}
      </div>`).join('')
    : '<p class="text-emerald-200/50">No pending deposits.</p>';
  $('wdQueue').innerHTML = (d.withdrawals || []).length
    ? d.withdrawals.map(w => `<div class="rounded-xl bg-[#041009] border border-emerald-900 p-3 space-y-2">
        <div>
          <div class="font-black">#${w.id} · User #${w.user} · ${fmt(w.ugx)} UGX (tax ${fmt(w.tax)}) · ${esc(w.asset)}</div>
          <div class="text-[10px] text-emerald-200/60 break-all">To: ${esc(w.dest)} ${w.note ? '· ' + esc(w.note) : ''}</div>
        </div>
        <div class="flex gap-1.5 flex-wrap">
          <input id="wtx-${w.id}" placeholder="Broadcast tx hash" class="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-[#08150d] border border-emerald-800 text-[11px]" />
          <button onclick="resolveWd(${w.id},true)" class="px-3 py-1.5 rounded-lg gr-green text-[11px] font-black">Mark Paid</button>
          <button onclick="resolveWd(${w.id},false)" class="px-3 py-1.5 rounded-lg bg-red-700 text-white text-[11px] font-black">Reject & Refund</button>
        </div>
      </div>`).join('')
    : '<p class="text-emerald-200/50">No pending withdrawals.</p>';
}

async function resolveDep(id, approve) {
  try { await adm('/admin/gr/deposit', { id, approve }); toast(approve ? 'Deposit approved' : 'Deposit rejected'); loadCashier(); }
  catch (e) { toast(e.message); }
}
async function resolveWd(id, approve) {
  try {
    const tx = ($('wtx-' + id)?.value || '').trim();
    await adm('/admin/gr/withdraw', { id, approve, tx });
    toast(approve ? 'Withdrawal marked paid' : 'Withdrawal refunded');
    loadCashier();
  } catch (e) { toast(e.message); }
}

async function loadPlayers() {
  const d = await adm('/admin/queue');
  $('verifyQueue').innerHTML = (d.users || []).length
    ? d.users.map(u => `<div class="rounded-xl bg-[#041009] border border-emerald-900 px-3 py-2 flex items-center justify-between gap-2">
        <span class="font-bold">#${u.id} · ${esc(u.phone)}</span>
        <button onclick="verifyUser(${u.id})" class="px-3 py-1 rounded-lg gr-green text-[11px] font-black">Verify</button>
      </div>`).join('')
    : '<p class="text-emerald-200/50">No unverified players.</p>';
}
async function verifyUser(user) {
  try { await adm('/admin/verify', { user }); toast(`User #${user} verified`); loadPlayers(); }
  catch (e) { toast(e.message); }
}
async function suspendUser() {
  try {
    await adm('/admin/suspend', { user: +$('susUser').value, days: +$('susDays').value || 7 });
    toast('Player suspended');
  } catch (e) { toast(e.message); }
}

async function loadAudit() {
  const rows = await adm('/admin/audit');
  $('auditList').innerHTML = (rows || []).slice(0, 80).map(r =>
    `<div class="rounded-lg bg-[#041009] border border-emerald-900/70 px-2.5 py-1.5 break-all"><span class="text-grgold">${esc(r.action)}</span> · <span class="text-emerald-200/60">${esc(r.at)}</span> · ${esc(r.detail)}</div>`
  ).join('') || '<p class="text-emerald-200/50">No admin actions yet.</p>';
}

if (creds().key) {
  adm('/admin/gr').then(() => { $('loginView').hidden = true; $('dashView').hidden = false; loadAll(); }).catch(() => {});
}
