// Usage: node scripts/set-domain.mjs https://your-domain.com
// Replaces the placeholder domain in canonical tags, sitemap and robots.txt.
import fs from 'node:fs';
import path from 'node:path';

const PLACEHOLDER = 'https://YOUR-DOMAIN.example';
const arg = process.argv[2];
if (!arg || !/^https:\/\/[a-z0-9.-]+(\.[a-z]{2,})(:\d+)?$/i.test(arg)) {
  console.error('Usage: node scripts/set-domain.mjs https://your-domain.com   (https, no trailing slash, no path)');
  process.exit(1);
}
let changed = 0;
(function walk(dir) {
  for (const f of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, f.name);
    if (f.isDirectory()) walk(p);
    else if (/\.(html|xml|txt|svg)$/.test(f.name)) {
      const s = fs.readFileSync(p, 'utf8');
      if (s.includes(PLACEHOLDER)) { fs.writeFileSync(p, s.replaceAll(PLACEHOLDER, arg)); changed++; }
    }
  }
})(new URL('../public', import.meta.url).pathname);
console.log(`Updated ${changed} file(s). If you ran this before, the old domain is not replaced; edit manually or restore the placeholder.`);
