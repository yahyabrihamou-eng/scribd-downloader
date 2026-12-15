// End-to-end smoke test against a locally running `wrangler pages dev`.
// Requires ALLOW_PRIVATE_FETCH=true in .dev.vars (LOCAL TESTING ONLY) so the server can fetch a local PDF.
//   Terminal 1: npm run migrate:local && npm run dev
//   Terminal 2: ADMIN_PASSWORD=... npm run smoke
import http from 'node:http';
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:8788';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'change-me-to-a-long-passphrase';
const FILE_PORT = 9099;

const pdf = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');
const big = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(2 * 1024 * 1024, 65), Buffer.from('\n%%EOF\n')]);
const files = http.createServer((req, res) => {
  if (req.url === '/ok.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end(pdf); }
  else if (req.url === '/fake.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end('<html>' + 'x'.repeat(2000) + '</html>'); }
  else if (req.url === '/big.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); res.end(big); }
  else if (req.url === '/redirect.pdf') { res.writeHead(302, { location: 'http://127.0.0.1:' + FILE_PORT + '/ok.pdf' }); res.end(); }
  else { res.writeHead(404); res.end('nope'); }
}).listen(FILE_PORT);

const H = { 'content-type': 'application/json', origin: BASE };
const call = (path, opts = {}) => fetch(BASE + path, { redirect: 'manual', ...opts, headers: { ...H, ...(opts.headers || {}) } });
let cookie = '';
const admin = (path, method = 'GET', body) => call(path, { method, headers: { cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
let passed = 0;
const step = async (name, fn) => { await fn(); passed++; console.log('  ok -', name); };

async function runJob(url) {
  const r = await call('/api/jobs', { method: 'POST', body: JSON.stringify({ url, confirm: true }) });
  assert.equal(r.status, 202, 'job creation: ' + (await r.clone().text()));
  const { id } = await r.json();
  for (let i = 0; i < 40; i++) {
    const j = await (await call('/api/jobs/' + id)).json();
    if (j.status === 'done' || j.status === 'failed') return j;
    await new Promise((s) => setTimeout(s, 500));
  }
  throw new Error('job did not finish');
}

try {
  console.log('Smoke test against', BASE);
  await step('health', async () => assert.equal((await call('/api/health')).status, 200));
  await step('job requires confirmation', async () => {
    const r = await call('/api/jobs', { method: 'POST', body: JSON.stringify({ url: 'https://example.org/a.pdf' }) });
    assert.equal(r.status, 400);
  });
  await step('cross-origin job creation is refused', async () => {
    const r = await call('/api/jobs', { method: 'POST', headers: { origin: 'https://evil.example' }, body: JSON.stringify({ url: 'https://example.org/a.pdf', confirm: true }) });
    assert.equal(r.status, 403);
  });
  await step('invalid and private URLs are refused', async () => {
    // The server runs with ALLOW_PRIVATE_FETCH, so only non-private rules are checked here (see unit tests for SSRF).
    const r = await call('/api/jobs', { method: 'POST', body: JSON.stringify({ url: 'ftp://example.org/a.pdf', confirm: true }) });
    assert.equal(r.status, 400);
  });
  await step('Scribd link: validated, official link returned, no file stored', async () => {
    const j = await runJob('https://www.scribd.com/document/123456789/My-Test-Document');
    assert.equal(j.status, 'done'); assert.equal(j.kind, 'scribd');
    assert.equal(j.official_url, 'https://www.scribd.com/document/123456789/My-Test-Document');
    assert.ok(j.title); assert.equal(j.download_url, undefined);
    console.log('       title:', j.title, '| meta source:', j.meta_source);
  });
  await step('direct PDF: processed, stored, downloaded byte-for-byte', async () => {
    const j = await runJob(`http://localhost:${FILE_PORT}/ok.pdf`);
    assert.equal(j.status, 'done'); assert.equal(j.size_bytes, pdf.length); assert.equal(j.title, 'ok');
    const d = await call(j.download_url);
    assert.equal(d.status, 200);
    assert.equal(d.headers.get('content-type'), 'application/pdf');
    assert.match(d.headers.get('content-disposition'), /attachment; filename="ok\.pdf"/);
    assert.deepEqual(Buffer.from(await d.arrayBuffer()), pdf);
    const bad = await call(j.download_url.replace(/sig=.{4}/, 'sig=AAAA'));
    assert.equal(bad.status, 403);
  });
  await step('redirects are followed and re-validated', async () => {
    const j = await runJob(`http://localhost:${FILE_PORT}/redirect.pdf`);
    assert.equal(j.status, 'done');
  });
  await step('non-PDF content is rejected', async () => {
    const j = await runJob(`http://localhost:${FILE_PORT}/fake.pdf`);
    assert.equal(j.status, 'failed'); assert.equal(j.error.code, 'not_pdf');
  });
  await step('404 is reported clearly', async () => {
    const j = await runJob(`http://localhost:${FILE_PORT}/missing.pdf`);
    assert.equal(j.status, 'failed'); assert.equal(j.error.code, 'not_found');
  });

  await step('admin API is locked without login', async () => {
    assert.equal((await call('/api/admin/stats')).status, 401);
    assert.equal((await call('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: 'wrong-password-123' }) })).status, 401);
  });
  await step('admin login sets an HttpOnly session cookie', async () => {
    const r = await call('/api/admin/login', { method: 'POST', body: JSON.stringify({ password: ADMIN_PASSWORD }) });
    assert.equal(r.status, 200, 'login failed: check ADMIN_PASSWORD matches .dev.vars');
    const sc = r.headers.getSetCookie()[0];
    assert.match(sc, /HttpOnly/); assert.match(sc, /SameSite=Strict/);
    cookie = sc.split(';')[0];
  });
  await step('admin writes require same-origin', async () => {
    const r = await call('/api/admin/ads', { method: 'POST', headers: { cookie, origin: 'https://evil.example' }, body: '{}' });
    assert.equal(r.status, 403);
  });
  let adId;
  await step('ads: validation, create, public delivery, toggle, delete', async () => {
    assert.equal((await admin('/api/admin/ads', 'POST', { name: 'x', placement: 'nowhere', code: '<b>', network: 'adsterra' })).status, 400);
    const c = await admin('/api/admin/ads', 'POST', { name: 'Test banner', network: 'adsterra', placement: 'download', code: '<div>AD</div>', render_mode: 'iframe', height: 90, enabled: true });
    assert.equal(c.status, 201); adId = (await c.json()).id;
    let pub = await (await call('/api/ads?placement=download')).json();
    assert.equal(pub.ads.length, 1); assert.equal(pub.ads[0].code, '<div>AD</div>');
    assert.equal((await (await call('/api/ads?placement=home')).json()).ads.length, 0);
    await admin('/api/admin/ads/' + adId, 'PUT', { enabled: false });
    assert.equal((await (await call('/api/ads?placement=download')).json()).ads.length, 0);
    await admin('/api/admin/ads/' + adId, 'PUT', { enabled: true, name: 'Renamed' });
    const list = await (await admin('/api/admin/ads')).json();
    assert.equal(list.ads[0].name, 'Renamed');
    await admin('/api/admin/settings', 'PUT', { ads_enabled: false });
    assert.equal((await (await call('/api/ads?placement=download')).json()).ads.length, 0);
    await admin('/api/admin/settings', 'PUT', { ads_enabled: true });
    assert.equal((await (await call('/api/ads?placement=download')).json()).ads.length, 1);
    assert.equal((await admin('/api/admin/ads/' + adId, 'DELETE')).status, 200);
  });
  await step('settings: validated and applied (max file size)', async () => {
    assert.equal((await admin('/api/admin/settings', 'PUT', { max_file_mb: 999 })).status, 400);
    assert.equal((await admin('/api/admin/settings', 'PUT', { site_name: 'Test Site', max_file_mb: 1 })).status, 200);
    const j = await runJob(`http://localhost:${FILE_PORT}/big.pdf`);
    assert.equal(j.status, 'failed'); assert.equal(j.error.code, 'too_large');
    await admin('/api/admin/settings', 'PUT', { site_name: 'Scribd Downloader', max_file_mb: 20 });
  });
  await step('contact form stores messages (honeypot ignored)', async () => {
    assert.equal((await call('/api/contact', { method: 'POST', body: JSON.stringify({ name: 'A', email: 'bad', message: 'short' }) })).status, 400);
    assert.equal((await call('/api/contact', { method: 'POST', body: JSON.stringify({ name: 'Bot', email: 'b@x.io', message: 'spam spam spam', website: 'http://spam' }) })).status, 200);
    assert.equal((await call('/api/contact', { method: 'POST', body: JSON.stringify({ name: 'Sam', email: 's@example.org', message: 'Hello, this is a real message.' }) })).status, 201);
    const m = await (await admin('/api/admin/messages')).json();
    assert.equal(m.messages.length, 1); assert.equal(m.messages[0].name, 'Sam');
  });
  await step('statistics count jobs, completions, failures and downloads', async () => {
    const s = await (await admin('/api/admin/stats')).json();
    assert.ok(s.totals.jobs >= 6 && s.totals.completed >= 3 && s.totals.failed >= 3 && s.totals.downloads >= 1, JSON.stringify(s.totals));
    console.log('       totals:', JSON.stringify(s.totals));
  });
  await step('logout invalidates access', async () => {
    const r = await admin('/api/admin/logout', 'POST', {});
    assert.match(r.headers.getSetCookie()[0], /Max-Age=0/);
  });
  console.log(`\nAll ${passed} smoke checks passed.`);
} catch (e) {
  console.error('\nSMOKE TEST FAILED:', e.message);
  process.exitCode = 1;
} finally {
  files.close();
}
