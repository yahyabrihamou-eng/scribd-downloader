import { nowSec } from './util.js';

/** Prune expired job metadata and rate-limit records. No object storage is used. */
export async function cleanupExpired(env, limit = 100) {
  const now = nowSec();
  const { results } = await env.DB.prepare(
    'SELECT id FROM jobs WHERE expires_at < ? LIMIT ?').bind(now, limit).all();
  if (results.length) {
    await env.DB.batch(results.map((r) => env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(r.id)));
  }
  await env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 86400).run();
  return results.length;
}
