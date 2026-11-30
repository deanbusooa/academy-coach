// Post-deploy check: does the live site serve THIS build?
// Usage (CI): node scripts/check-live.mjs <page-url> <commit-sha>
// Fetches <page-url>sw.js (bypassing caches) until its CACHE_VERSION equals
// the first 12 characters of the SHA (what scripts/stamp-version.mjs wrote).
// GitHub Pages can take a little while to serve a new deploy, so it retries:
// CHECK_TRIES (default 20) times, CHECK_INTERVAL_MS (default 15000) apart.
// Exits non-zero if the live site never serves the expected version.

const [pageUrl, sha] = process.argv.slice(2);
if (!pageUrl || !sha) {
  console.error('Usage: node scripts/check-live.mjs <page-url> <commit-sha>');
  process.exit(2);
}
const expected = sha.slice(0, 12);
const tries = Number(process.env.CHECK_TRIES) || 20;
const interval = Number(process.env.CHECK_INTERVAL_MS) || 15000;
const swUrl = new URL('sw.js', pageUrl.endsWith('/') ? pageUrl : `${pageUrl}/`);

let seen = '(no response)';
for (let attempt = 1; attempt <= tries; attempt++) {
  try {
    swUrl.searchParams.set('check', String(Date.now())); // defeat CDN/browser caches
    const res = await fetch(swUrl, { cache: 'no-store' });
    const text = await res.text();
    seen = res.ok
      ? (text.match(/const CACHE_VERSION = '([^']*)';/)?.[1] ?? '(no CACHE_VERSION line)')
      : `HTTP ${res.status}`;
  } catch (err) {
    seen = `fetch failed: ${err.message}`;
  }
  if (seen === expected) {
    console.log(`check-live: ${swUrl.origin}${swUrl.pathname} serves ${expected} (attempt ${attempt})`);
    process.exit(0);
  }
  console.log(`check-live: attempt ${attempt}/${tries}: expected ${expected}, live has ${seen}`);
  if (attempt < tries) await new Promise((r) => setTimeout(r, interval));
}
console.error(`check-live: the live site never served ${expected} (last seen: ${seen})`);
process.exit(1);
