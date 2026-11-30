// Stamp a deployed file with the build's version.
// Usage (CI): node scripts/stamp-version.mjs <file> <commit-sha>
// Replaces `const CACHE_VERSION = '…';` (sw.js) or `export const APP_VERSION = '…';`
// (js/version.js) with the first 12 characters of the SHA. sw.js and
// version.js get the same value, so Settings → About shows exactly the build
// the service worker serves. Exits non-zero if neither line is there, so a
// deploy never ships an unstamped file.
import fs from 'node:fs';

const [file, sha] = process.argv.slice(2);
if (!file || !sha) {
  console.error('Usage: node scripts/stamp-version.mjs <file> <commit-sha>');
  process.exit(2);
}
const version = sha.slice(0, 12);
const patterns = [/^(const CACHE_VERSION = )'[^']*';$/m, /^(export const APP_VERSION = )'[^']*';$/m];
const text = fs.readFileSync(file, 'utf8');
const pattern = patterns.find((p) => p.test(text));
if (!pattern) {
  console.error(`stamp-version: no CACHE_VERSION / APP_VERSION line in ${file}`);
  process.exit(1);
}
fs.writeFileSync(file, text.replace(pattern, `$1'${version}';`));
console.log(`stamp-version: ${file} → '${version}'`);
