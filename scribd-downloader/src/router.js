import { HttpError, json, fail, readJson, requireSameOrigin, ipHash, clientIp, nowSec, int } from './util.js';
import { rateLimit, getSettings, publicSettings } from './db.js';
import { createJob, getJob, downloadJob } from './jobs.js';
import { handleAdmin, PLACEMENTS } from './admin.js';

export async function handle(request, env, ctx) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = request.method;
  try {
    if (path === '/api/health') return json({ ok: true });
    if (!env.DB || !env.BUCKET) return fail(503, 'not_configured', 'Server storage is not configured yet.');
    if (!env.SESSION_SECRET || env.SESSION_SECRET.length < 32) return fail(503, 'not_configured', 'Server secrets are not configured yet.');

    if (method === 'POST' && path === '/api/jobs') {
      requireSameOrigin(request);
      return json(await createJob(env, ctx, request, await readJson(request, 4096)), 202);
    }
    let m = path.match(/^\/api\/jobs\/([0-9a-f]{32})$/);
    if (m && method === 'GET') return json(await getJob(env, m[1]));
    m = path.match(/^\/api\/download\/([0-9a-f]{32})$/);
    if (m && method === 'GET') return downloadJob(env, ctx, request, m[1]);

    if (path === '/api/settings/public' && method === 'GET') {
      return json(publicSettings(await getSettings(env.DB)), 200, { 'cache-control': 'public, max-age=60' });
    }
    if (path === '/api/ads' && method === 'GET') {
      const placement = url.searchParams.get('placement');
      if (!PLACEMENTS.includes(placement)) return fail(400, 'invalid_placement', 'Unknown placement.');
      const settings = await getSettings(env.DB);
      if (settings.ads_enabled !== '1') return json({ ads: [] }, 200, { 'cache-control': 'public, max-age=60' });
      const { results } = await env.DB.prepare('SELECT id, code, render_mode AS mode, height FROM ads WHERE enabled = 1 AND placement = ? ORDER BY id').bind(placement).all();
      return json({ ads: results }, 200, { 'cache-control': 'public, max-age=60' });
    }
    if (path === '/api/contact' && method === 'POST') {
      requireSameOrigin(request);
      const b = await readJson(request, 8192);
      if (b.website) return json({ ok: true }); // honeypot: bots fill hidden fields
      const name = String(b.name ?? '').trim().slice(0, 100);
      const email = String(b.email ?? '').trim().slice(0, 200);
      const message = String(b.message ?? '').trim();
      if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || message.length < 10 || message.length > 3000) {
        throw new HttpError(400, 'invalid_message', 'Please enter your name, a valid email and a message of 10-3000 characters.');
      }
      const iph = await ipHash(env.SESSION_SECRET, clientIp(request));
      const rl = await rateLimit(env.DB, `contact:${iph}`, int(env.RATE_CONTACT_PER_HOUR, 5), 3600);
      if (!rl.ok) throw new HttpError(429, 'rate_limited', 'Too many messages. Please try again later.');
      await env.DB.prepare('INSERT INTO messages(name, email, message, created_at, ip_hash) VALUES(?,?,?,?,?)').bind(name, email, message, nowSec(), iph).run();
      return json({ ok: true }, 201);
    }
    if (path.startsWith('/api/admin/')) return await handleAdmin(request, env, path, method);
    return fail(404, 'not_found', 'Not found.');
  } catch (e) {
    if (e instanceof HttpError) return fail(e.status, e.code, e.message);
    console.error(e);
    return fail(500, 'internal', 'Something went wrong. Please try again.');
  }
}
