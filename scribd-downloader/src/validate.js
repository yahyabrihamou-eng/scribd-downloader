const SCRIBD_HOST = /(^|\.)scribd\.com$/i;
const BLOCKED_DIRECT = /(^|\.)(scribd\.com|scribdassets\.com)$/i;
const bad = (code, message) => ({ error: { code, message } });

function decodeSafe(s) {
  try { return decodeURIComponent(s); } catch { return s; }
}

function isPrivateHost(h) {
  if (h === 'localhost' || /\.(localhost|local|internal|localdomain|lan|home|corp)$/.test(h)) return true;
  if (h.startsWith('[') || h.includes(':')) return true; // IPv6 literal
  if (/^[\d.]+$/.test(h) || /^0x[0-9a-f]+/i.test(h)) return true; // IPv4 literal in any notation
  return !h.includes('.');
}

/**
 * Classify user input.
 *  - kind 'scribd': a Scribd document link (never fetched for content; official link only)
 *  - kind 'direct': a plain http(s) link to a file (fetched server-side, must be a real PDF)
 */
export function classifyUrl(raw, opts = {}) {
  if (typeof raw !== 'string' || !raw.trim()) return bad('invalid_url', 'Please enter a link.');
  const s = raw.trim();
  if (s.length > 2048) return bad('invalid_url', 'That link is too long.');
  let u;
  try { u = new URL(s); } catch { return bad('invalid_url', 'That does not look like a valid link. Include https://'); }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return bad('invalid_url', 'Only http and https links are supported.');
  if (u.username || u.password) return bad('invalid_url', 'Links with embedded credentials are not allowed.');
  const host = u.hostname.toLowerCase();

  if (SCRIBD_HOST.test(host)) {
    const m = u.pathname.match(/^\/(document|doc|presentation)\/(\d{3,15})(?:\/([^/?#]+))?/i);
    if (!m) return bad('unsupported_scribd', 'This Scribd link type is not supported. Use a link to a document page, like scribd.com/document/123456/Title.');
    const slug = m[3] ? decodeSafe(m[3]) : '';
    return {
      kind: 'scribd', id: m[2], slug,
      canonical: `https://www.scribd.com/${m[1].toLowerCase()}/${m[2]}${slug ? '/' + encodeURIComponent(slug) : ''}`,
    };
  }
  if (BLOCKED_DIRECT.test(host)) return bad('blocked_host', 'Links to Scribd content delivery hosts are not supported.');
  if (!opts.allowPrivate) {
    if (isPrivateHost(host)) return bad('blocked_host', 'That address is not allowed.');
    if (u.port && u.port !== '80' && u.port !== '443') return bad('blocked_host', 'Only standard web ports are allowed.');
  }
  return { kind: 'direct', url: u.toString() };
}

export function titleFromName(name) {
  const t = decodeSafe(String(name || ''))
    .replace(/\.pdf$/i, '').replace(/[-_+]+/g, ' ')
    .replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim();
  return t.slice(0, 150) || 'Document';
}

export function cleanText(v, max = 150) {
  return typeof v === 'string' ? v.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max) : '';
}

export function filenameFromContentDisposition(h) {
  if (!h) return '';
  const star = h.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
  if (star) return decodeSafe(star[1]);
  const plain = h.match(/filename\s*=\s*"?([^";]+)"?/i);
  return plain ? plain[1] : '';
}

export function safeFilename(title) {
  const base = String(title || '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 100);
  return (base || 'document') + '.pdf';
}

export const asciiFallback = (name) => name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');

const latin1 = new TextDecoder('latin1');

export function hasPdfHeader(bytes) {
  return latin1.decode(bytes.subarray(0, 1024)).includes('%PDF-');
}

export function validatePdf(bytes) {
  if (bytes.length < 64 || !hasPdfHeader(bytes)) {
    return { ok: false, code: 'not_pdf', message: 'The link did not return a valid PDF file.' };
  }
  const tail = latin1.decode(bytes.subarray(Math.max(0, bytes.length - 2048)));
  if (!tail.includes('%%EOF')) {
    return { ok: false, code: 'corrupt_pdf', message: 'The PDF looks incomplete or damaged.' };
  }
  return { ok: true };
}
