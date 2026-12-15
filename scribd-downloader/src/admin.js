import { HttpError, json, fail, readJson, requireSameOrigin, ipHash, clientIp, nowSec } from './util.js';
import { rateLimit, getSettings, saveSettings } from './db.js';
import { adminConfigured, checkPassword, issueSession, sessionCookie, clearCookie, verifySession } from './auth.js';

export const PLACEMENTS = ['home', 'waiting', 'download'];
const MODES = ['iframe', 'inline'];

function validateAd(b) {
  const name = String(b.name ?? '').trim();
  const network = String(b.network ?? 'other').trim().toLowerCase();
  const code = String(b.code ?? '');
  const height = Number(b.height ?? 250);
  if (!name || name.length > 80) throw new HttpError(400, 'invalid_ad', 'Name is required (max 80 characters).');
  if (!network || network.length > 40) throw new HttpError(400, 'invalid_ad', 'Network name is required (max 40 characters).');
  if (!PLACEMENTS.includes(b.placement)) throw new HttpError(400, 'invalid_ad', `Placement must be one of: ${PLACEMENTS.join(', ')}.`);
  if (!MODES.includes(b.render_mode ?? 'iframe')) throw new HttpError(400, 'invalid_ad', 'Render mode must be iframe or inline.');
  if (!code.trim() || code.length > 20000) throw new HttpError(400, 'invalid_ad', 'Ad code is required (max 20,000 characters).');
  if (!Number.isInteger(height) || height < 50 || height > 1200) throw new HttpError(400, 'invalid_ad', 'Height must be between 50 and 1200 pixels.');
  return { name, network, placement: b.placement, code, mode: b.render_mode ?? 'iframe', height, enabled: b.enabled ? 1 : 0 };
}

export async function handleAdmin(request, env, path, method) {
  if (!adminConfigured(env)) return fail(503, 'admin_not_configured', 'Admin is not configured. Set the ADMIN_PASSWORD secret (12+ characters).');

  if (path === '/api/admin/login' && method === 'POST') {
    requireSameOrigin(request);
    const iph = await ipHash(env.SESSION_SECRET, clientIp(request));
    const rl = await rateLimit(env.DB, `login:${iph}`, 5, 900);
    if (!rl.ok) return fail(429, 'rate_limited', 'Too many login attempts. Try again in a few minutes.');
    const body = await readJson(request, 2048);
    if (!(await checkPassword(env, body.password))) return fail(401, 'bad_credentials', 'Wrong password.');
    await env.DB.prepare('DELETE FROM rate_limits WHERE key = ?').bind(`login:${iph}`).run();
    return json({ ok: true }, 200, { 'set-cookie': sessionCookie(await issueSession(env)) });
  }

  if (!(await verifySession(env, request))) return fail(401, 'unauthorized', 'Please sign in.');
  if (method !== 'GET') requireSameOrigin(request);

  if (path === '/api/admin/logout' && method === 'POST') return json({ ok: true }, 200, { 'set-cookie': clearCookie() });
  if (path === '/api/admin/me') return json({ authenticated: true });

  if (path === '/api/admin/stats' && method === 'GET') {
    const now = nowSec();
    const [tot, days, active, stored, unread] = await Promise.all([
      env.DB.prepare('SELECT COALESCE(SUM(jobs),0) jobs, COALESCE(SUM(completed),0) completed, COALESCE(SUM(failed),0) failed, COALESCE(SUM(downloads),0) downloads FROM stats_daily').first(),
      env.DB.prepare('SELECT day, jobs, completed, failed, downloads FROM stats_daily ORDER BY day DESC LIMIT 14').all(),
      env.DB.prepare("SELECT COUNT(*) n FROM jobs WHERE status IN ('queued','fetching','validating','storing') AND created_at > ?").bind(now - 900).first(),
      env.DB.prepare("SELECT COUNT(*) n FROM jobs WHERE status = 'done' AND expires_at > ?").bind(now).first(),
      env.DB.prepare('SELECT COUNT(*) n FROM messages WHERE read = 0').first(),
    ]);
    return json({ totals: tot, days: days.results, active_jobs: active.n, available_results: stored.n, unread_messages: unread.n });
  }

  if (path === '/api/admin/settings') {
    if (method === 'GET') return json(await getSettings(env.DB));
    if (method === 'PUT') { await saveSettings(env.DB, await readJson(request)); return json(await getSettings(env.DB)); }
  }

  if (path === '/api/admin/ads') {
    if (method === 'GET') {
      const { results } = await env.DB.prepare('SELECT id, name, network, placement, code, render_mode, height, enabled FROM ads ORDER BY placement, id').all();
      return json({ ads: results, placements: PLACEMENTS });
    }
    if (method === 'POST') {
      const a = validateAd(await readJson(request));
      const r = await env.DB.prepare('INSERT INTO ads(name, network, placement, code, render_mode, height, enabled, created_at, updated_at) VALUES(?,?,?,?,?,?,?,?,?)')
        .bind(a.name, a.network, a.placement, a.code, a.mode, a.height, a.enabled, nowSec(), nowSec()).run();
      return json({ id: r.meta.last_row_id }, 201);
    }
  }

  let m = path.match(/^\/api\/admin\/ads\/(\d+)$/);
  if (m) {
    const id = Number(m[1]);
    if (method === 'PUT') {
      const body = await readJson(request);
      const existing = await env.DB.prepare('SELECT * FROM ads WHERE id = ?').bind(id).first();
      if (!existing) return fail(404, 'not_found', 'Ad not found.');
      // allow partial updates such as { enabled: false }
      const merged = { name: existing.name, network: existing.network, placement: existing.placement, code: existing.code,
        render_mode: existing.render_mode, height: existing.height, enabled: existing.enabled, ...body };
      const a = validateAd(merged);
      await env.DB.prepare('UPDATE ads SET name=?, network=?, placement=?, code=?, render_mode=?, height=?, enabled=?, updated_at=? WHERE id=?')
        .bind(a.name, a.network, a.placement, a.code, a.mode, a.height, a.enabled, nowSec(), id).run();
      return json({ ok: true });
    }
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM ads WHERE id = ?').bind(id).run();
      return json({ ok: true });
    }
  }

  if (path === '/api/admin/messages' && method === 'GET') {
    const { results } = await env.DB.prepare('SELECT id, name, email, message, created_at, read FROM messages ORDER BY id DESC LIMIT 200').all();
    return json({ messages: results });
  }
  m = path.match(/^\/api\/admin\/messages\/(\d+)$/);
  if (m) {
    if (method === 'PUT') { await env.DB.prepare('UPDATE messages SET read = 1 WHERE id = ?').bind(Number(m[1])).run(); return json({ ok: true }); }
    if (method === 'DELETE') { await env.DB.prepare('DELETE FROM messages WHERE id = ?').bind(Number(m[1])).run(); return json({ ok: true }); }
  }
  return fail(404, 'not_found', 'Not found.');
}
