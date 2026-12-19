async function act(p, b) {
  try {
    const d = await api(p, b);
    if (p === '/logout') return location.reload();
    showToast('Done' + (d.id ? ` · table #${d.id}` : '') + (d.status ? ` · ${d.status}` : ''));
    await refresh();
    if (!$('view-wallet').hidden) refreshHistory();
  } catch (e) { showToast(e.message); }
}
