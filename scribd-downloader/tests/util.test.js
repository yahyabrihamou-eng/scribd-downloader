import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hmac, safeEqual, signDownload, verifyDownload, nowSec, randomHex, requireSameOrigin, readJson, HttpError } from '../src/util.js';
import { checkPassword, issueSession, verifySession, adminConfigured } from '../src/auth.js';
import { limitsFrom } from '../src/db.js';

const env = { SESSION_SECRET: 's'.repeat(48), ADMIN_PASSWORD: 'a-long-test-password' };

test('download signatures verify, expire and resist tampering', async () => {
  const exp = nowSec() + 60;
  const sig = await signDownload(env.SESSION_SECRET, 'abc', exp);
  assert.equal(await verifyDownload(env.SESSION_SECRET, 'abc', String(exp), sig), true);
  assert.equal(await verifyDownload(env.SESSION_SECRET, 'abd', String(exp), sig), false);
  assert.equal(await verifyDownload(env.SESSION_SECRET, 'abc', String(exp + 1), sig), false);
  const past = nowSec() - 5;
  assert.equal(await verifyDownload(env.SESSION_SECRET, 'abc', String(past), await signDownload(env.SESSION_SECRET, 'abc', past)), false);
  assert.equal(await verifyDownload(env.SESSION_SECRET, 'abc', 'NaN', sig), false);
});

test('safeEqual / hmac / randomHex', async () => {
  assert.equal(safeEqual('abc', 'abc'), true);
  assert.equal(safeEqual('abc', 'abd'), false);
  assert.equal(safeEqual('abc', 'ab'), false);
  assert.notEqual(await hmac('k1', 'm'), await hmac('k2', 'm'));
  assert.match(randomHex(16), /^[0-9a-f]{32}$/);
  assert.notEqual(randomHex(16), randomHex(16));
});

test('admin password and session', async () => {
  assert.equal(adminConfigured(env), true);
  assert.equal(adminConfigured({ ADMIN_PASSWORD: 'short' }), false);
  assert.equal(await checkPassword(env, 'a-long-test-password'), true);
  assert.equal(await checkPassword(env, 'wrong'), false);
  assert.equal(await checkPassword(env, undefined), false);
  const token = await issueSession(env);
  const req = (c) => new Request('https://x.test/', { headers: { cookie: c } });
  assert.equal(await verifySession(env, req(`sd_admin=${token}`)), true);
  assert.equal(await verifySession(env, req(`sd_admin=${token}x`)), false);
  assert.equal(await verifySession(env, req('sd_admin=1.abc')), false);
  assert.equal(await verifySession(env, req('')), false);
  assert.equal(await verifySession({ SESSION_SECRET: 'z'.repeat(48) }, req(`sd_admin=${token}`)), false);
});

test('same-origin check and JSON parsing', async () => {
  const mk = (origin) => new Request('https://site.test/api/jobs', { method: 'POST', headers: origin ? { origin } : {}, body: '{"a":1}' });
  assert.doesNotThrow(() => requireSameOrigin(mk('https://site.test')));
  assert.throws(() => requireSameOrigin(mk('https://evil.test')), HttpError);
  assert.throws(() => requireSameOrigin(mk(null)), HttpError);
  assert.deepEqual(await readJson(mk('https://site.test')), { a: 1 });
  await assert.rejects(readJson(new Request('https://x.test', { method: 'POST', body: '[1]' })), HttpError);
  await assert.rejects(readJson(new Request('https://x.test', { method: 'POST', body: 'x'.repeat(100) }), 10), HttpError);
});

test('settings limits are clamped to hard caps', () => {
  assert.equal(limitsFrom({ max_file_mb: '9999', retention_minutes: '999999' }).maxBytes, 25 * 1048576);
  assert.equal(limitsFrom({ max_file_mb: '9999', retention_minutes: '999999' }).retentionSec, 1440 * 60);
  assert.equal(limitsFrom({ max_file_mb: '0', retention_minutes: '1' }).retentionSec, 5 * 60);
});
