import { HttpError, nowSec } from './util.js';

export const HARD_MAX_FILE_MB = 25;
export const HARD_MAX_RETENTION_MIN = 1440;
export const DEFAULT_SETTINGS = {
  site_name: 'Scribd Downloader',
  contact_email: '',
  announcement: '',
  ads_enabled: '1',
  retention_minutes: '60',
  max_file_mb: '20',
};

/** Atomic fixed-window counter. Returns { ok, retryAfter }. */
export async function rateLimit(db, key, limit, windowSec) {
  const now = nowSec();
  const row = await db.prepare(
    `INSERT INTO rate_limits(key, window_start, count) VALUES(?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET
       count = CASE WHEN ?2 - window_start >= ?3 THEN 1 ELSE count + 1 END,
       window_start = CASE WHEN ?2 - window_start >= ?3 THEN ?2 ELSE window_start END
     RETURNING count, window_start`).bind(key, now, windowSec).first();
  return { ok: row.count <= limit, retryAfter: Math.max(1, row.window_start + windowSec - now) };
}

const STAT_FIELDS = new Set(['jobs', 'completed', 'failed', 'downloads']);
export async function bump(db, field) {
  if (!STAT_FIELDS.has(field)) throw new Error('bad stat field');
  const day = new Date().toISOString().slice(0, 10);
  await db.prepare(
    `INSERT INTO stats_daily(day, ${field}) VALUES(?, 1) ON CONFLICT(day) DO UPDATE SET ${field} = ${field} + 1`
  ).bind(day).run();
}

export async function getSettings(db) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all();
  const s = { ...DEFAULT_SETTINGS };
  for (const r of results) if (r.key in s) s[r.key] = r.value;
  return s;
}

export function limitsFrom(s) {
  const mb = Math.min(Math.max(parseInt(s.max_file_mb, 10) || 20, 1), HARD_MAX_FILE_MB);
  const min = Math.min(Math.max(parseInt(s.retention_minutes, 10) || 60, 5), HARD_MAX_RETENTION_MIN);
  return { maxBytes: mb * 1024 * 1024, retentionSec: min * 60 };
}

export function publicSettings(s) {
  const { maxBytes, retentionSec } = limitsFrom(s);
  return {
    site_name: s.site_name, contact_email: s.contact_email, announcement: s.announcement,
    max_file_mb: Math.round(maxBytes / 1048576), retention_minutes: Math.round(retentionSec / 60),
  };
}

export async function saveSettings(db, input) {
  const clean = {};
  const num = (k, min, max) => {
    const n = Number(input[k]);
    if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, 'invalid_setting', `${k} must be a whole number between ${min} and ${max}.`);
    clean[k] = String(n);
  };
  if ('site_name' in input) {
    const v = String(input.site_name).trim();
    if (!v || v.length > 60) throw new HttpError(400, 'invalid_setting', 'Site name must be 1-60 characters.');
    clean.site_name = v;
  }
  if ('contact_email' in input) {
    const v = String(input.contact_email).trim();
    if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw new HttpError(400, 'invalid_setting', 'Contact email is not valid.');
    clean.contact_email = v;
  }
  if ('announcement' in input) {
    const v = String(input.announcement).trim();
    if (v.length > 300) throw new HttpError(400, 'invalid_setting', 'Announcement is limited to 300 characters.');
    clean.announcement = v;
  }
  if ('ads_enabled' in input) clean.ads_enabled = input.ads_enabled ? '1' : '0';
  if ('retention_minutes' in input) num('retention_minutes', 5, HARD_MAX_RETENTION_MIN);
  if ('max_file_mb' in input) num('max_file_mb', 1, HARD_MAX_FILE_MB);
  const stmts = Object.entries(clean).map(([k, v]) =>
    db.prepare('INSERT INTO settings(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, v));
  if (stmts.length) await db.batch(stmts);
}
