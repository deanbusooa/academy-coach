// Stamp the deployed service worker with the build's version.
// Usage (CI): node scripts/stamp-sw.mjs <path/to/sw.js> <commit-sha>
// Replaces `const CACHE_VERSION = '…';` with the first 12 characters of the
// SHA, so every deploy is a new cache and updates arrive atomically. Exits
// non-zero if the line isn't there, so a deploy never ships an unstamped worker.
import fs from 'node:fs';

const [file, sha] = process.argv.slice(2);
if (!file || !sha) {
  console.error('Usage: node scripts/stamp-sw.mjs <sw.js> <commit-sha>');
  process.exit(2);
}
const version = sha.slice(0, 12);
const text = fs.readFileSync(file, 'utf8');
const pattern = /^const CACHE_VERSION = '[^']*';$/m;
if (!pattern.test(text)) {
  console.error(`stamp-sw: no "const CACHE_VERSION = '…';" line in ${file}`);
  process.exit(1);
}
fs.writeFileSync(file, text.replace(pattern, `const CACHE_VERSION = '${version}';`));
console.log(`stamp-sw: ${file} → CACHE_VERSION '${version}'`);
