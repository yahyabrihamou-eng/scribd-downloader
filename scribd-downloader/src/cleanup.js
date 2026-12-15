import { nowSec } from './util.js';

/** Delete expired files from R2 and prune old rows. Safe to call often. */
export async function cleanupExpired(env, limit = 100) {
  const now = nowSec();
  const { results } = await env.DB.prepare(
    'SELECT id, r2_key FROM jobs WHERE expires_at < ? AND r2_key IS NOT NULL LIMIT ?').bind(now, limit).all();
  if (results.length) {
    await env.BUCKET.delete(results.map((r) => r.r2_key));
    await env.DB.batch(results.map((r) => env.DB.prepare('UPDATE jobs SET r2_key = NULL WHERE id = ?').bind(r.id)));
  }
  await env.DB.batch([
    env.DB.prepare('DELETE FROM jobs WHERE expires_at < ? AND r2_key IS NULL').bind(now - 86400),
    env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 86400),
  ]);
  return results.length;
}
