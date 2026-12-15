(function () {
  const { api, t, $ } = window.SD;
  const f = $('#contact-form'), out = $('#out'), btn = $('#send');
  f.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    out.hidden = true; btn.disabled = true;
    const d = Object.fromEntries(new FormData(f));
    try {
      await api('/api/contact', { method: 'POST', body: JSON.stringify(d) });
      out.className = 'msg ok'; out.textContent = t('contact.sent'); f.reset();
    } catch (e) { out.className = 'msg err'; out.textContent = e.message; }
    out.hidden = false; btn.disabled = false;
  });
})();
