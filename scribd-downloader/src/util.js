const encoder = new TextEncoder();

export const nowSec = () => Math.floor(Date.now() / 1000);

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...headers,
    },
  });
}

export const fail = (status, code, message, headers = {}) =>
  json({ error: { code, message } }, status, headers);

export function b64url(buf) {
  let s = '';
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function hmac(secret, message) {
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64url(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}

export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}

export function randomHex(bytes = 16) {
  const a = crypto.getRandomValues(new Uint8Array(bytes));
  return [...a].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export const clientIp = (request) => request.headers.get('cf-connecting-ip') || '0.0.0.0';

/** Rate-limit keys use a keyed hash, so raw IP addresses are never stored. */
export async function ipHash(secret, ip) {
  return (await hmac(secret, 'ip:' + ip)).slice(0, 32);
}

export const signDownload = (secret, id, exp) => hmac(secret, `dl:${id}:${exp}`);

export async function verifyDownload(secret, id, exp, sig) {
  const e = Number(exp);
  if (!Number.isInteger(e) || e < nowSec() || typeof sig !== 'string') return false;
  return safeEqual(sig, await signDownload(secret, id, e));
}

export async function readJson(request, maxBytes = 65536) {
  const text = await request.text();
  if (text.length > maxBytes) throw new HttpError(413, 'too_large', 'Request body is too large.');
  try {
    const v = JSON.parse(text || '{}');
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw new Error('shape');
    return v;
  } catch {
    throw new HttpError(400, 'invalid_json', 'Invalid request body.');
  }
}

/** Browsers always send Origin on cross-site POST/PUT/DELETE; require it to match. */
export function requireSameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin || origin !== new URL(request.url).origin) {
    throw new HttpError(403, 'bad_origin', 'Cross-origin requests are not allowed.');
  }
}

export const int = (v, d) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : d);
