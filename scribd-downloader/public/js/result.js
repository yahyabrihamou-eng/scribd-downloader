(function () {
  const { api, t, $, loadAds, fmtBytes } = window.SD;
  const id = new URLSearchParams(location.search).get('id') || '';
  const card = $('#card'), err = $('#err');

  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function showError(m) { card.hidden = true; err.textContent = m; err.hidden = false; $('#again').hidden = false; }

  (async function () {
    if (!/^[0-9a-f]{32}$/.test(id)) return showError(t('result.gone'));
    let job;
    try { job = await api('/api/jobs/' + id); } catch (e) { return showError(e.status === 410 || e.status === 404 ? t('result.gone') : e.message); }
    if (job.status === 'failed') return showError(job.error ? job.error.message : t('err.generic'));
    if (job.status !== 'done') return location.replace('/process?id=' + id);

    $('#title').textContent = job.title || 'Document';
    const minutes = Math.max(1, Math.round((job.expires_at * 1000 - Date.now()) / 60000));
    const meta = [];
    if (job.download_url) meta.push('PDF', fmtBytes(job.size_bytes));
    if (job.author) meta.push('by ' + job.author);
    if (job.download_url) meta.push(t('result.expires', { min: minutes }));
    $('#meta').textContent = meta.filter(Boolean).join(' · ');

    const actions = $('#actions');
    if (job.download_url) {
      const a = el('a', 'btn big', 'Download PDF');
      a.href = job.download_url;
      a.addEventListener('click', async (ev) => {
        ev.preventDefault(); // fetch a fresh signed link so the button never goes stale
        try { const j = await api('/api/jobs/' + id); location.href = j.download_url; } catch (e) { showError(e.message); }
      });
      actions.appendChild(a);
      $('#note').textContent = t('result.pdf.note');
    } else {
      const a = el('a', 'btn big', 'Open on Scribd');
      a.href = job.official_url; a.target = '_blank'; a.rel = 'noopener noreferrer nofollow';
      actions.appendChild(a);
      $('#note').textContent = t('result.scribd.note');
    }
    card.hidden = false;
    loadAds('download', $('#ads-download'));
  })();
})();
