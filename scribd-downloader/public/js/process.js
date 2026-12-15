(function () {
  const { api, t, $, loadAds } = window.SD;
  const id = new URLSearchParams(location.search).get('id') || '';
  const bar = $('#bar'), label = $('#status'), err = $('#err'), retry = $('#retry');
  const order = ['queued', 'fetching', 'validating', 'storing', 'done'];
  const list = $('#stages');
  order.forEach((s) => { const li = document.createElement('li'); li.dataset.s = s; li.textContent = t('stage.' + s); list.appendChild(li); });

  function render(job) {
    bar.style.width = job.progress + '%';
    bar.parentElement.setAttribute('aria-valuenow', job.progress);
    label.textContent = t('status.' + job.status);
    const idx = order.indexOf(job.status);
    list.querySelectorAll('li').forEach((li, i) => { li.className = i < idx ? 'done' : i === idx ? 'now' : ''; });
  }
  function stop(message) {
    err.textContent = message; err.hidden = false; retry.hidden = false; label.textContent = '';
  }
  if (!/^[0-9a-f]{32}$/.test(id)) { stop(t('result.gone')); return; }

  loadAds('waiting', $('#ads-waiting'));
  let tries = 0, netFails = 0;
  const started = Date.now();
  (async function poll() {
    try {
      const job = await api('/api/jobs/' + id);
      netFails = 0;
      render(job);
      if (job.status === 'done') { location.replace('/result?id=' + id); return; }
      if (job.status === 'failed') { stop(job.error ? job.error.message : t('err.generic')); return; }
    } catch (e) {
      if (e.status === 404 || e.status === 410) return stop(t('result.gone'));
      if (++netFails > 5) return stop(e.message);
    }
    if (Date.now() - started > 900000) return stop(t('err.generic'));
    setTimeout(poll, ++tries < 10 ? 1000 : 2000);
  })();
})();
