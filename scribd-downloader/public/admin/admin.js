/* Admin panel. All dynamic text is inserted with textContent (never innerHTML). */
(function () {
  const app = document.getElementById('app');

  function el(tag, props, ...kids) {
    const e = document.createElement(tag);
    const after = {};
    for (const [k, v] of Object.entries(props || {})) {
      if (k === 'class') e.className = v;
      else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
      else if (k === 'value' || k === 'checked') after[k] = v;
      else if (v === true) e.setAttribute(k, '');
      else if (v !== false && v != null) e.setAttribute(k, v);
    }
    for (const kid of kids.flat()) if (kid != null) e.append(kid instanceof Node ? kid : document.createTextNode(String(kid)));
    for (const [k, v] of Object.entries(after)) e[k] = v;
    return e;
  }

  async function api(path, method = 'GET', body) {
    const res = await fetch(path, {
      method, credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty */ }
    if (res.status === 401 && path !== '/api/admin/login') { showLogin(); throw new Error('Signed out'); }
    if (!res.ok) throw new Error((data && data.error && data.error.message) || 'Request failed');
    return data;
  }

  const notice = (parent, text, ok) => {
    parent.querySelector('.msg')?.remove();
    parent.prepend(el('div', { class: 'msg ' + (ok ? 'ok' : 'err'), role: 'status' }, text));
  };

  /* ---------- login ---------- */
  function showLogin() {
    const pw = el('input', { type: 'password', id: 'pw', autocomplete: 'current-password', required: true });
    const form = el('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      try { await api('/api/admin/login', 'POST', { password: pw.value }); showApp(); }
      catch (e) { notice(form, e.message, false); }
    } },
      el('h1', null, 'Admin sign in'),
      el('label', { class: 'f', for: 'pw' }, 'Password'), pw,
      el('p', null, el('button', { class: 'btn', type: 'submit' }, 'Sign in')));
    app.replaceChildren(el('div', { class: 'narrow' }, form));
    pw.focus();
  }

  /* ---------- shell ---------- */
  const tabs = { Dashboard: renderDashboard, Ads: renderAds, Settings: renderSettings, Messages: renderMessages };
  let current = 'Dashboard';

  function showApp() {
    const panel = el('div', { id: 'panel' });
    const bar = el('div', { class: 'tabs', role: 'tablist' }, Object.keys(tabs).map((name) =>
      el('button', { role: 'tab', 'aria-selected': String(name === current), onclick: () => { current = name; showApp(); } }, name)));
    app.replaceChildren(
      el('div', { class: 'top' }, el('h1', null, 'Admin'),
        el('button', { class: 'btn secondary', onclick: async () => { await api('/api/admin/logout', 'POST', {}); showLogin(); } }, 'Sign out')),
      bar, panel);
    tabs[current](panel).catch((e) => notice(panel, e.message, false));
  }

  /* ---------- dashboard ---------- */
  async function renderDashboard(panel) {
    const s = await api('/api/admin/stats');
    const stat = (label, v) => el('div', { class: 'stat' }, el('b', null, v), el('span', null, label));
    panel.append(
      el('div', { class: 'grid' },
        stat('Jobs processed', s.totals.jobs), stat('Completed', s.totals.completed),
        stat('Failed', s.totals.failed), stat('Downloads', s.totals.downloads),
        stat('Active now', s.active_jobs), stat('Files stored now', s.stored_files), stat('Unread messages', s.unread_messages)),
      el('h2', null, 'Last 14 days'),
      el('div', { class: 'scroll' }, el('table', null,
        el('thead', null, el('tr', null, ['Day', 'Jobs', 'Completed', 'Failed', 'Downloads'].map((h) => el('th', null, h)))),
        el('tbody', null, s.days.map((d) => el('tr', null, [d.day, d.jobs, d.completed, d.failed, d.downloads].map((c) => el('td', null, c))))))));
  }

  /* ---------- ads ---------- */
  async function renderAds(panel) {
    const data = await api('/api/admin/ads');
    const f = { id: null };
    const name = el('input', { type: 'text', maxlength: '80', required: true });
    const network = el('select', null, ['Adsterra', 'Monetag', 'Infolinks', 'Other'].map((n) => el('option', { value: n.toLowerCase() }, n)));
    const placement = el('select', null, data.placements.map((p) => el('option', { value: p }, { home: 'Home page', waiting: 'Waiting page', download: 'Download page' }[p])));
    const mode = el('select', null,
      el('option', { value: 'iframe' }, 'Sandboxed frame (recommended)'),
      el('option', { value: 'inline' }, 'Inline script (needed by some networks)'));
    const height = el('input', { type: 'number', min: '50', max: '1200', value: '250' });
    const code = el('textarea', { class: 'code', spellcheck: 'false', required: true, placeholder: 'Paste the HTML / JavaScript snippet from your ad network' });
    const enabled = el('input', { type: 'checkbox', checked: true });
    const submit = el('button', { class: 'btn', type: 'submit' }, 'Add ad');
    const cancel = el('button', { class: 'btn secondary', type: 'button', hidden: true, onclick: reset }, 'Cancel edit');
    const form = el('form', { class: 'card', onsubmit: save },
      el('h2', null, 'Add / edit ad'),
      el('div', { class: 'warn' }, 'Network and Terms rules: no forced clicks, deceptive redirects, fake buttons or anything that hides or blocks the Download button. Place only ads that comply with your network’s policies.'),
      el('label', { class: 'f' }, 'Name'), name,
      el('div', { class: 'two' }, el('div', null, el('label', { class: 'f' }, 'Network'), network), el('div', null, el('label', { class: 'f' }, 'Placement'), placement)),
      el('div', { class: 'two' }, el('div', null, el('label', { class: 'f' }, 'Render mode'), mode), el('div', null, el('label', { class: 'f' }, 'Height (px)'), height)),
      el('label', { class: 'f' }, 'Ad code'), code,
      el('label', { class: 'check' }, enabled, el('span', null, 'Enabled')),
      el('p', null, submit, ' ', cancel));

    function reset() { f.id = null; form.reset(); enabled.checked = true; height.value = '250'; submit.textContent = 'Add ad'; cancel.hidden = true; }
    async function save(ev) {
      ev.preventDefault();
      const body = { name: name.value, network: network.value, placement: placement.value, render_mode: mode.value, height: Number(height.value), code: code.value, enabled: enabled.checked };
      try {
        if (f.id) await api('/api/admin/ads/' + f.id, 'PUT', body); else await api('/api/admin/ads', 'POST', body);
        showApp();
      } catch (e) { notice(form, e.message, false); }
    }
    function edit(ad) {
      f.id = ad.id; name.value = ad.name; network.value = ad.network; placement.value = ad.placement;
      mode.value = ad.render_mode; height.value = ad.height; code.value = ad.code; enabled.checked = !!ad.enabled;
      submit.textContent = 'Save changes'; cancel.hidden = false; form.scrollIntoView({ behavior: 'smooth' });
    }

    const rows = data.ads.map((ad) => el('tr', null,
      el('td', null, ad.name), el('td', null, ad.network), el('td', null, ad.placement), el('td', null, ad.render_mode),
      el('td', null, el('span', { class: 'badge' + (ad.enabled ? ' on' : '') }, ad.enabled ? 'On' : 'Off')),
      el('td', null, el('div', { class: 'row-actions' },
        el('button', { class: 'btn secondary', onclick: async () => { await api('/api/admin/ads/' + ad.id, 'PUT', { enabled: !ad.enabled }); showApp(); } }, ad.enabled ? 'Turn off' : 'Turn on'),
        el('button', { class: 'btn secondary', onclick: () => edit(ad) }, 'Edit'),
        el('button', { class: 'btn danger', onclick: async () => { if (confirm('Delete "' + ad.name + '"?')) { await api('/api/admin/ads/' + ad.id, 'DELETE'); showApp(); } } }, 'Delete')))));
    panel.append(
      el('h2', null, 'Ads'),
      data.ads.length
        ? el('div', { class: 'scroll' }, el('table', null, el('thead', null, el('tr', null, ['Name', 'Network', 'Placement', 'Mode', 'Status', ''].map((h) => el('th', null, h)))), el('tbody', null, rows)))
        : el('p', null, 'No ads yet.'),
      form);
  }

  /* ---------- settings ---------- */
  async function renderSettings(panel) {
    const s = await api('/api/admin/settings');
    const inp = (id, label, props) => [el('label', { class: 'f', for: id }, label), el('input', { id, ...props })];
    const adsOn = el('input', { type: 'checkbox', id: 'ads_enabled', checked: s.ads_enabled === '1' });
    const form = el('form', { class: 'card', onsubmit: async (ev) => {
      ev.preventDefault();
      const v = (id) => form.querySelector('#' + id).value;
      try {
        await api('/api/admin/settings', 'PUT', { site_name: v('site_name'), contact_email: v('contact_email'), announcement: v('announcement'),
          retention_minutes: Number(v('retention_minutes')), max_file_mb: Number(v('max_file_mb')), ads_enabled: adsOn.checked });
        notice(form, 'Settings saved.', true);
      } catch (e) { notice(form, e.message, false); }
    } },
      el('h2', null, 'Site settings'),
      inp('site_name', 'Site name', { type: 'text', maxlength: '60', value: s.site_name }),
      inp('contact_email', 'Public contact email', { type: 'email', value: s.contact_email }),
      inp('announcement', 'Announcement banner (optional, plain text)', { type: 'text', maxlength: '300', value: s.announcement }),
      el('div', { class: 'two' },
        el('div', null, inp('retention_minutes', 'Keep files for (minutes, 5–1440)', { type: 'number', min: '5', max: '1440', value: s.retention_minutes })),
        el('div', null, inp('max_file_mb', 'Maximum file size (MB, 1–25)', { type: 'number', min: '1', max: '25', value: s.max_file_mb }))),
      el('label', { class: 'check' }, adsOn, el('span', null, 'Show ads on the public site (master switch)')),
      el('p', null, el('button', { class: 'btn', type: 'submit' }, 'Save settings')));
    panel.append(form);
  }

  /* ---------- messages ---------- */
  async function renderMessages(panel) {
    const { messages } = await api('/api/admin/messages');
    panel.append(el('h2', null, 'Contact messages'));
    if (!messages.length) panel.append(el('p', null, 'No messages.'));
    for (const m of messages) {
      panel.append(el('div', { class: 'msgitem' + (m.read ? '' : ' unread') },
        el('strong', null, m.name), ' ', el('a', { href: 'mailto:' + m.email }, m.email), ' · ', new Date(m.created_at * 1000).toLocaleString(),
        el('p', null, m.message),
        el('div', { class: 'row-actions' },
          m.read ? null : el('button', { class: 'btn secondary', onclick: async () => { await api('/api/admin/messages/' + m.id, 'PUT', {}); showApp(); } }, 'Mark read'),
          el('button', { class: 'btn danger', onclick: async () => { if (confirm('Delete this message?')) { await api('/api/admin/messages/' + m.id, 'DELETE'); showApp(); } } }, 'Delete'))));
    }
  }

  api('/api/admin/me').then(showApp).catch(() => showLogin());
})();
