import { hmac, safeEqual, nowSec } from './util.js';

const COOKIE = 'sd_admin';
const TTL = 8 * 3600;

export const adminConfigured = (env) => typeof env.ADMIN_PASSWORD === 'string' && env.ADMIN_PASSWORD.length >= 12;

export async function checkPassword(env, input) {
  if (typeof input !== 'string') return false;
  // Compare keyed hashes so length and timing do not leak the password.
  const [a, b] = await Promise.all([hmac(env.SESSION_SECRET, 'pw:' + input), hmac(env.SESSION_SECRET, 'pw:' + env.ADMIN_PASSWORD)]);
  return safeEqual(a, b);
}

export async function issueSession(env) {
  const exp = nowSec() + TTL;
  return `${exp}.${await hmac(env.SESSION_SECRET, 'session:' + exp)}`;
}

export const sessionCookie = (token) => `${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${TTL}`;
export const clearCookie = () => `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;

export async function verifySession(env, request) {
  const cookie = request.headers.get('cookie') || '';
  const m = cookie.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  if (!m) return false;
  const [exp, sig] = m[1].split('.');
  if (!/^\d+$/.test(exp || '') || Number(exp) < nowSec()) return false;
  return safeEqual(sig || '', await hmac(env.SESSION_SECRET, 'session:' + exp));
}
