/* Shared helpers: API client, i18n, ads loader, announcement banner. No third-party code. */
(function () {
  const lang = (document.documentElement.lang || 'en').slice(0, 2);
  const dict = Object.assign({}, window.SD_I18N.en, window.SD_I18N[lang] || {});
  const t = (k, vars) => (dict[k] || k).replace(/\{(\w+)\}/g, (_, v) => (vars && vars[v] != null ? vars[v] : ''));
  const $ = (s, r = document) => r.querySelector(s);

  async function api(path, opts = {}) {
    let res;
    try {
      res = await fetch(path, {
        credentials: 'same-origin',
        ...opts,
        headers: { 'content-type': 'application/json', ...(opts.headers || {}) },
      });
    } catch {
      const e = new Error(t('err.network')); e.code = 'network'; throw e;
    }
    let data = null;
    try { data = await res.json(); } catch { /* non-JSON error page */ }
    if (!res.ok) {
      const e = new Error((data && data.error && data.error.message) || t('err.generic'));
      e.code = data && data.error && data.error.code; e.status = res.status; throw e;
    }
    return data;
  }

  /* Ads: "iframe" ads run in a sandboxed frame that cannot navigate or script the page.
     "inline" ads are injected into the page (needed by some networks' scripts). */
  async function loadAds(placement, box) {
    if (!box) return;
    try {
      const { ads } = await api('/api/ads?placement=' + encodeURIComponent(placement));
      if (!ads.length) return;
      for (const ad of ads) {
        const wrap = document.createElement('div');
        if (ad.mode === 'inline') {
          wrap.style.minHeight = ad.height + 'px';
          const range = document.createRange();
          range.selectNode(wrap);
          wrap.appendChild(range.createContextualFragment(ad.code));
        } else {
          const f = document.createElement('iframe');
          f.setAttribute('sandbox', 'allow-scripts allow-popups allow-popups-to-escape-sandbox');
          f.setAttribute('referrerpolicy', 'no-referrer');
          f.setAttribute('loading', 'lazy');
          f.setAttribute('title', 'Advertisement');
          f.height = ad.height;
          f.srcdoc = '<!doctype html><html><head><meta charset="utf-8"><base target="_blank"></head><body style="margin:0;font-family:sans-serif">' + ad.code + '</body></html>';
          wrap.appendChild(f);
        }
        box.appendChild(wrap);
      }
      box.hidden = false;
    } catch { /* ads are optional; never block the page */ }
  }

  async function settings() {
    try { return await api('/api/settings/public'); } catch { return null; }
  }

  function fmtBytes(n) {
    if (!n) return '';
    const u = ['B', 'KB', 'MB', 'GB'];
    let i = 0;
    while (n >= 1024 && i < 3) { n /= 1024; i++; }
    return n.toFixed(i ? 1 : 0) + ' ' + u[i];
  }

  window.SD = { api, t, $, loadAds, settings, fmtBytes };

  document.addEventListener('DOMContentLoaded', async () => {
    const s = await settings();
    if (!s) return;
    if (s.announcement) {
      const bar = document.createElement('div');
      bar.className = 'notice';
      bar.setAttribute('role', 'status');
      bar.textContent = s.announcement; // textContent: never HTML
      document.body.prepend(bar);
    }
    document.querySelectorAll('[data-setting]').forEach((el) => {
      const v = s[el.dataset.setting];
      if (v) el.textContent = v;
    });
    document.querySelectorAll('[data-contact-email]').forEach((el) => {
      if (s.contact_email) { el.textContent = s.contact_email; el.href = 'mailto:' + s.contact_email; }
      else el.closest('[data-contact-wrap]')?.setAttribute('hidden', '');
    });
  });
})();
