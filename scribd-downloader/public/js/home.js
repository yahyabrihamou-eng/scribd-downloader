(function () {
  const { api, t, $, loadAds } = window.SD;
  const form = $('#start-form'), input = $('#url'), btn = $('#start-btn'), box = $('#form-msg'), ok = $('#confirm');
  const show = (m) => { box.textContent = m; box.hidden = !m; };
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    show('');
    if (!ok.checked) return show('Please confirm that you have the right to download this file.');
    btn.disabled = true; btn.textContent = t('start.busy');
    try {
      const { id } = await api('/api/jobs', { method: 'POST', body: JSON.stringify({ url: input.value, confirm: true }) });
      location.href = '/process?id=' + id;
    } catch (e) {
      show(e.message);
      btn.disabled = false; btn.textContent = t('start.label');
    }
  });
  loadAds('home', $('#ads-home'));
})();
