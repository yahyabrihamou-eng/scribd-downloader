import {
  HttpError, nowSec, randomHex, ipHash, clientIp, signDownload, verifyDownload, int, fail,
} from './util.js';
import {
  classifyUrl, validatePdf, hasPdfHeader, titleFromName, cleanText,
  filenameFromContentDisposition, safeFilename, asciiFallback,
} from './validate.js';
import { rateLimit, bump, getSettings, limitsFrom } from './db.js';
import { cleanupExpired } from './cleanup.js';

const UA = 'FileFetcher/1.0 (+document processing service)';
const ACTIVE = "('queued','fetching','validating','storing')";
const STALE_AFTER = 900; // renderer jobs may take several minutes

class JobError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function setStatus(env, id, status, progress) {
  await env.DB.prepare('UPDATE jobs SET status = ?, progress = ? WHERE id = ?').bind(status, progress, id).run();
}

async function failJob(env, id, code, message) {
  await env.DB.prepare("UPDATE jobs SET status = 'failed', error_code = ?, error_message = ? WHERE id = ?")
    .bind(code, message, id).run();
  await bump(env.DB, 'failed');
}

export async function createJob(env, ctx, request, body) {
  if (body.confirm !== true) {
    throw new HttpError(400, 'confirm_required', 'Please confirm that you have the right to download this file.');
  }
  const allowPrivate = env.ALLOW_PRIVATE_FETCH === 'true';
  const c = classifyUrl(body.url, { allowPrivate });
  if (c.error) throw new HttpError(400, c.error.code, c.error.message);

  const iph = await ipHash(env.SESSION_SECRET, clientIp(request));
  const rl = await rateLimit(env.DB, `jobs:${iph}`, int(env.RATE_JOBS_PER_HOUR, 10), 3600);
  if (!rl.ok) throw new HttpError(429, 'rate_limited', `Too many requests. Please try again in ${Math.ceil(rl.retryAfter / 60)} minute(s).`);

  const now = nowSec();
  const busy = await env.DB.prepare(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ${ACTIVE} AND created_at > ?`).bind(now - STALE_AFTER).first();
  if (busy.n >= int(env.MAX_CONCURRENT_JOBS, 25)) throw new HttpError(503, 'busy', 'The service is busy right now. Please try again in a minute.');

  const { maxBytes, retentionSec } = limitsFrom(await getSettings(env.DB));
  const id = randomHex(16);
  await env.DB.prepare(
    `INSERT INTO jobs(id, source_url, kind, status, progress, official_url, ip_hash, created_at, expires_at)
     VALUES(?, ?, ?, 'queued', 0, ?, ?, ?, ?)`)
    .bind(id, c.kind === 'scribd' ? c.canonical : c.url, c.kind, c.kind === 'scribd' ? c.canonical : null, iph, now, now + retentionSec).run();
  await bump(env.DB, 'jobs');

  ctx.waitUntil(cleanupExpired(env, 20).catch(() => {}));
  ctx.waitUntil(c.kind === 'scribd' ? runScribd(env, id, c) : runDirect(env, id, c.url, maxBytes, allowPrivate));
  return { id };
}

/* ---------- Scribd: delegate public-preview rendering to the isolated Python service. ---------- */
export async function runScribd(env, id, info) {
  try {
    if (!env.SCRIBD_RENDERER_URL || !env.SCRIBD_RENDERER_TOKEN) {
      throw new JobError('renderer_not_configured', 'Scribd processing is not configured yet. Set SCRIBD_RENDERER_URL and SCRIBD_RENDERER_TOKEN.');
    }
    await setStatus(env, id, 'fetching', 5);
    const base = env.SCRIBD_RENDERER_URL.replace(/\/$/, '');
    const r = await fetch(`${base}/jobs`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${env.SCRIBD_RENDERER_TOKEN}` },
      body: JSON.stringify({ job_id: id, url: info.canonical }),
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) {
      const detail = await r.text().catch(() => '');
      throw new JobError('renderer_rejected', detail.slice(0, 250) || `Renderer returned ${r.status}.`);
    }
    await env.DB.prepare("UPDATE jobs SET status = 'fetching', progress = 8, meta_source = 'renderer' WHERE id = ?").bind(id).run();
  } catch (e) {
    const code = e.code || 'renderer_unavailable';
    const message = e instanceof JobError ? e.message : 'The document processing service is unavailable. Please try again later.';
    console.error('scribd renderer submit', e);
    await failJob(env, id, code, message).catch(() => {});
  }
}

async function syncScribdRenderer(env, job) {
  if (job.kind !== 'scribd' || job.meta_source !== 'renderer' || !['queued','fetching','validating','storing'].includes(job.status)) return job;
  if (!env.SCRIBD_RENDERER_URL || !env.SCRIBD_RENDERER_TOKEN) return job;
  const base = env.SCRIBD_RENDERER_URL.replace(/\/$/, '');
  const headers = { authorization: `Bearer ${env.SCRIBD_RENDERER_TOKEN}` };
  try {
    const sr = await fetch(`${base}/jobs/${job.id}`, { headers, signal: AbortSignal.timeout(12000) });
    if (!sr.ok) {
      if (sr.status === 404) await failJob(env, job.id, 'renderer_lost', 'The processing service restarted before this job finished. Please try again.');
      return job;
    }
    const state = await sr.json();
    if (state.status === 'failed') {
      await failJob(env, job.id, 'scribd_unavailable', cleanText(state.error, 300) || 'No accessible document pages were found.');
    } else if (state.status === 'done') {
      await setStatus(env, job.id, 'validating', 92);
      const fr = await fetch(`${base}/jobs/${job.id}/file`, { headers, signal: AbortSignal.timeout(60000) });
      if (!fr.ok) throw new Error('The renderer did not return the completed PDF.');
      const bytes = new Uint8Array(await fr.arrayBuffer());
      const v = validatePdf(bytes);
      if (!v.ok) throw new Error(v.message);
      const settings = await getSettings(env.DB);
      const { maxBytes } = limitsFrom(settings);
      if (bytes.length > maxBytes) throw new Error(`The generated PDF exceeds the ${Math.round(maxBytes / 1048576)} MB file limit.`);
      const title = titleFromName(state.title || job.title || 'Scribd Document');
      await env.DB.prepare("UPDATE jobs SET status = 'done', progress = 100, title = ?, size_bytes = ?, r2_key = NULL, meta_source = 'renderer' WHERE id = ?")
        .bind(title, bytes.length, job.id).run();
      await bump(env.DB, 'completed');
    } else {
      const progress = Math.max(8, Math.min(88, Number(state.progress) || 8));
      const title = cleanText(state.title || '', 150) || job.title;
      await env.DB.prepare("UPDATE jobs SET progress = ?, title = COALESCE(?, title) WHERE id = ?")
        .bind(progress, title || null, job.id).run();
    }
  } catch (e) {
    console.error('scribd renderer sync', e);
    if (e instanceof Error && /PDF|file limit|incomplete|damaged/i.test(e.message)) {
      await failJob(env, job.id, 'renderer_result_invalid', e.message.slice(0, 300)).catch(() => {});
    }
  }
  return await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(job.id).first() || job;
}

/* ---------- Direct links to PDF files ---------- */
async function fetchFollow(url, allowPrivate, signal) {
  let current = url;
  for (let hop = 0; hop <= 3; hop++) {
    const r = await fetch(current, { redirect: 'manual', signal, headers: { 'user-agent': UA, accept: 'application/pdf,*/*;q=0.5' } });
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) {
      await r.body?.cancel();
      const next = classifyUrl(new URL(loc, current).toString(), { allowPrivate });
      if (next.kind !== 'direct') throw new JobError('blocked_redirect', 'The link redirects to a location that is not allowed.');
      current = next.url;
      continue;
    }
    return { response: r, finalUrl: current };
  }
  throw new JobError('too_many_redirects', 'The link redirects too many times.');
}

async function readLimited(response, maxBytes) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) throw new JobError('too_large', `The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) { await reader.cancel(); throw new JobError('too_large', `The file is larger than the ${Math.round(maxBytes / 1048576)} MB limit.`); }
    if (chunks.length === 0 && value.length >= 1024 && !hasPdfHeader(value)) {
      await reader.cancel();
      throw new JobError('not_pdf', 'The link did not return a valid PDF file.');
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

export async function runDirect(env, id, url, maxBytes, allowPrivate) {
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 25000);
  try {
    await setStatus(env, id, 'fetching', 15);
    const { response, finalUrl } = await fetchFollow(url, allowPrivate, ac.signal);
    if (response.status === 401 || response.status === 403) throw new JobError('access_denied', 'The file requires authorization, so it cannot be processed.');
    if (response.status === 404 || response.status === 410) throw new JobError('not_found', 'The file was not found at that link.');
    if (!response.ok || !response.body) throw new JobError('fetch_failed', `The remote server answered with status ${response.status}.`);

    await setStatus(env, id, 'fetching', 30);
    const bytes = await readLimited(response, maxBytes);

    await setStatus(env, id, 'validating', 70);
    const v = validatePdf(bytes);
    if (!v.ok) throw new JobError(v.code, v.message);

    const disp = filenameFromContentDisposition(response.headers.get('content-disposition'));
    const title = titleFromName(disp || new URL(finalUrl).pathname.split('/').filter(Boolean).pop() || '');

    // No-R2 mode: keep only job metadata in D1. The signed download endpoint
    // redirects the visitor to this already-public PDF URL instead of storing a copy.
    await env.DB.prepare("UPDATE jobs SET status = 'done', progress = 100, title = ?, size_bytes = ?, r2_key = NULL WHERE id = ?")
      .bind(title, bytes.length, id).run();
    await bump(env.DB, 'completed');
  } catch (e) {
    let code = e.code, message = e.message;
    if (!(e instanceof JobError)) {
      if (e.name === 'AbortError') { code = 'timeout'; message = 'The remote server took too long to respond.'; }
      else { console.error('direct job', e); code = 'fetch_failed'; message = 'Could not download the file from that link.'; }
    }
    await failJob(env, id, code, message).catch((x) => console.error(x));
  } finally {
    clearTimeout(timer);
  }
}

/* ---------- Reading jobs & downloads ---------- */
export async function getJob(env, id) {
  let job = await env.DB.prepare('SELECT * FROM jobs WHERE id = ?').bind(id).first();
  if (!job) throw new HttpError(404, 'not_found', 'This job does not exist.');
  job = await syncScribdRenderer(env, job);
  const now = nowSec();
  if (job.expires_at < now) throw new HttpError(410, 'expired', 'This result has expired. Please start again.');
  if (['queued', 'fetching', 'validating', 'storing'].includes(job.status) && now - job.created_at > STALE_AFTER) {
    await failJob(env, id, 'timeout', 'Processing took too long. Please try again.');
    job = { ...job, status: 'failed', error_code: 'timeout', error_message: 'Processing took too long. Please try again.' };
  }
  const out = {
    id: job.id, kind: job.kind, status: job.status, progress: job.progress,
    title: job.title, author: job.author, size_bytes: job.size_bytes,
    official_url: job.official_url, meta_source: job.meta_source,
    expires_at: job.expires_at,
    error: job.status === 'failed' ? { code: job.error_code, message: job.error_message } : null,
  };
  if (job.status === 'done' && ['direct','scribd'].includes(job.kind)) {
    const exp = Math.min(job.expires_at, now + 600);
    out.download_url = `/api/download/${job.id}?exp=${exp}&sig=${await signDownload(env.SESSION_SECRET, job.id, exp)}`;
  }
  return out;
}

export async function downloadJob(env, ctx, request, id) {
  const url = new URL(request.url);
  if (!(await verifyDownload(env.SESSION_SECRET, id, url.searchParams.get('exp'), url.searchParams.get('sig')))) {
    return fail(403, 'bad_link', 'This download link is invalid or has expired. Reload the result page.');
  }
  const iph = await ipHash(env.SESSION_SECRET, clientIp(request));
  const rl = await rateLimit(env.DB, `dl:${iph}`, int(env.RATE_DOWNLOADS_PER_HOUR, 30), 3600);
  if (!rl.ok) return fail(429, 'rate_limited', 'Too many downloads. Please try again later.', { 'retry-after': String(rl.retryAfter) });

  const job = await env.DB.prepare("SELECT title, source_url, kind, expires_at FROM jobs WHERE id = ? AND status = 'done' AND kind IN ('direct','scribd')").bind(id).first();
  if (!job || job.expires_at < nowSec()) return fail(410, 'expired', 'This file has expired. Please start again.');

  ctx.waitUntil(bump(env.DB, 'downloads').catch(() => {}));
  if (job.kind === 'direct') {
    // The source was URL-validated at job creation; no copy is stored by this service.
    return Response.redirect(job.source_url, 302);
  }
  if (!env.SCRIBD_RENDERER_URL || !env.SCRIBD_RENDERER_TOKEN) {
    return fail(503, 'renderer_not_configured', 'Scribd processing is not configured.');
  }
  const base = env.SCRIBD_RENDERER_URL.replace(/\/$/, '');
  const upstream = await fetch(`${base}/jobs/${id}/file`, {
    headers: { authorization: `Bearer ${env.SCRIBD_RENDERER_TOKEN}` },
    signal: AbortSignal.timeout(60000),
  });
  if (!upstream.ok || !upstream.body) return fail(410, 'renderer_file_missing', 'The temporary result is no longer available. Please process the document again.');
  const name = safeFilename(job.title || 'Scribd_Document');
  return new Response(upstream.body, {
    headers: {
      'content-type': 'application/pdf',
      'content-disposition': `attachment; filename="${asciiFallback(name)}"; filename*=UTF-8''${encodeURIComponent(name)}`,
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
    },
  });
}
