import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyUrl, validatePdf, titleFromName, safeFilename, filenameFromContentDisposition, asciiFallback } from '../src/validate.js';

test('accepts Scribd document links and builds canonical URL', () => {
  const r = classifyUrl('https://www.scribd.com/document/123456789/My-Great-Doc?x=1');
  assert.equal(r.kind, 'scribd');
  assert.equal(r.id, '123456789');
  assert.equal(r.canonical, 'https://www.scribd.com/document/123456789/My-Great-Doc');
  assert.equal(classifyUrl('https://de.scribd.com/doc/4567/abc').kind, 'scribd');
});

test('rejects unsupported Scribd paths', () => {
  assert.equal(classifyUrl('https://www.scribd.com/user/1234/someone').error.code, 'unsupported_scribd');
  assert.equal(classifyUrl('https://www.scribd.com/').error.code, 'unsupported_scribd');
});

test('rejects Scribd lookalike hosts as Scribd (they are treated as direct, not Scribd)', () => {
  assert.equal(classifyUrl('https://notscribd.com/document/1234/x').kind, 'direct');
  assert.equal(classifyUrl('https://scribd.com.evil.example/document/1234/x').kind, 'direct');
});

test('blocks Scribd asset hosts for direct fetching', () => {
  assert.equal(classifyUrl('https://html.scribdassets.com/abc/file.pdf').error.code, 'blocked_host');
});

test('accepts normal direct links', () => {
  const r = classifyUrl('https://example.org/papers/report.pdf');
  assert.equal(r.kind, 'direct');
  assert.equal(r.url, 'https://example.org/papers/report.pdf');
});

test('blocks SSRF targets', () => {
  for (const u of [
    'http://localhost/a.pdf', 'http://127.0.0.1/a.pdf', 'http://2130706433/a.pdf', 'http://0x7f000001/a.pdf',
    'http://[::1]/a.pdf', 'http://169.254.169.254/latest', 'http://10.0.0.5/a.pdf', 'http://intranet/a.pdf',
    'http://printer.local/a.pdf', 'https://example.org:8443/a.pdf', 'https://user:pw@example.org/a.pdf',
  ]) assert.ok(classifyUrl(u).error, u);
});

test('rejects bad protocols and junk', () => {
  for (const u of ['ftp://example.org/a.pdf', 'javascript:alert(1)', 'file:///etc/passwd', 'not a url', '', null, 'a'.repeat(3000)]) {
    assert.ok(classifyUrl(u).error, String(u).slice(0, 30));
  }
});

test('allowPrivate only for local testing', () => {
  assert.equal(classifyUrl('http://localhost:9000/a.pdf', { allowPrivate: true }).kind, 'direct');
});

test('validatePdf', () => {
  const body = new TextEncoder().encode('%PDF-1.7\n' + 'x'.repeat(200) + '\n%%EOF\n');
  assert.equal(validatePdf(body).ok, true);
  assert.equal(validatePdf(new TextEncoder().encode('<html>' + 'x'.repeat(200) + '</html>')).code, 'not_pdf');
  assert.equal(validatePdf(new TextEncoder().encode('%PDF-1.7\n' + 'x'.repeat(5000))).code, 'corrupt_pdf');
  assert.equal(validatePdf(new Uint8Array(10)).code, 'not_pdf');
});

test('titles and filenames are sanitised', () => {
  assert.equal(titleFromName('My_great-report.pdf'), 'My great report');
  assert.equal(titleFromName('%D8%AA%D9%82%D8%B1%D9%8A%D8%B1.pdf'), 'تقرير');
  assert.equal(titleFromName(''), 'Document');
  assert.equal(safeFilename('a/b\\c:"d"'), 'abcd.pdf');
  assert.equal(safeFilename(''), 'document.pdf');
  assert.equal(asciiFallback('تقرير "x".pdf'), '_____ _x_.pdf');
  assert.equal(filenameFromContentDisposition(`attachment; filename="rep ort.pdf"`), 'rep ort.pdf');
  assert.equal(filenameFromContentDisposition(`attachment; filename*=UTF-8''%D8%AA.pdf`), 'ت.pdf');
});
