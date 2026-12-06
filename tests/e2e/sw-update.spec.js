// R4: service-worker updates are atomic. App files come only from the
// versioned cache filled at install, so a phone never runs a mix of two builds.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect } from './fixtures.js';
import { startAppServer, ROOT } from './app-server.mjs';

test.use({ serviceWorkers: 'allow' });

// The text files in the app shell (what a mix of builds would break).
const ASSETS = [
  ...fs
    .readFileSync(path.join(ROOT, 'sw.js'), 'utf8')
    .match(/const ASSETS = \[([\s\S]*?)\];/)[1]
    .matchAll(/'([^']+)'/g),
]
  .map((m) => m[1])
  .filter((a) => /\.(js|css|html)$/.test(a));

/** Which build marker each shell file has, as served through the service worker. */
function buildsServed(page) {
  return page.evaluate(async (assets) => {
    const out = {};
    for (const a of assets) {
      const text = await (await fetch(a)).text();
      out[a] = (text.match(/build-(\d+)/) || [])[0] || 'none';
    }
    return out;
  }, ASSETS);
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  test('install build 1, deploy build 2: never a mix, then all of build 2', async ({ page }) => {
    test.slow();
    // A fake deploy: the version stamped into sw.js, plus a marker in every text file.
    const deploy = { version: 'build1', marker: 'build-1' };
    const { server, url } = await startAppServer({
      transform: (rel, text) => {
        if (rel === '/sw.js')
          return text.replace(/const CACHE_VERSION = '[^']*';/, `const CACHE_VERSION = '${deploy.version}';`);
        // Stamp version.js like the deploy does, then fall through so it gets the build marker too.
        if (rel === '/js/version.js')
          text = text.replace(/export const APP_VERSION = '[^']*';/, `export const APP_VERSION = '${deploy.version}';`);
        if (/\.(js|css)$/.test(rel)) return `${text}\n/* ${deploy.marker} */\n`;
        if (rel.endsWith('.html')) return text.replace('</html>', `<!-- ${deploy.marker} -->\n</html>`);
        return text;
      },
    });
    try {
      // --- Build 1 installed and in control.
      await page.goto(`${url}#/players`);
      await page.evaluate(() => navigator.serviceWorker.ready);
      await page.reload();
      await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
      expect(new Set(Object.values(await buildsServed(page)))).toEqual(new Set(['build-1']));

      // --- Files on the server change but the version doesn't (e.g. a half-finished
      // deploy). Nothing may be refreshed file by file: still all build 1.
      deploy.marker = 'build-2';
      await page.reload();
      await page.reload();
      expect(new Set(Object.values(await buildsServed(page)))).toEqual(new Set(['build-1']));

      // --- A real deploy: new version. After the update, everything is build 2.
      deploy.version = 'build2';
      await page.reload(); // still served by build 1; the browser finds the new sw.js
      await expect
        .poll(() => page.evaluate(async () => (await caches.keys()).filter((k) => k.startsWith('academy-coach-'))), {
          timeout: 20_000,
        })
        .toEqual(['academy-coach-build2']);
      await page.reload();
      expect(new Set(Object.values(await buildsServed(page)))).toEqual(new Set(['build-2']));
      await expect(page.getByRole('heading', { level: 2, name: 'Players' })).toBeVisible(); // the app runs
      // Settings → About shows the build that is running.
      await page.goto(`${url}#/settings`);
      await expect(page.locator('.about')).toContainText('Version build2');
    } finally {
      server.close();
    }
  });
});
