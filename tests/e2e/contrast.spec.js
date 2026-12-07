// WCAG AA contrast as rendered, in light and dark themes (R27, R28): every
// visible piece of text on each page and main sheet, plus the outline of form
// fields. tests/node-only.js checks the theme tokens themselves.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState, sheetSettled } from './helpers.js';

/** Text below 4.5:1 (3:1 if large) and field outlines below 3:1, in the top sheet or the page. */
function lowContrast(page) {
  return page.evaluate(() => {
    const scope = [...document.querySelectorAll('.modal')].pop() || document.body;
    const parse = (c) => {
      const m = /rgba?\(([^)]+)\)/.exec(c);
      if (!m) return null;
      const p = m[1].split(/[\s,/]+/).filter(Boolean);
      const alpha = p[3] === undefined ? 1 : p[3].endsWith('%') ? parseFloat(p[3]) / 100 : Number(p[3]);
      return { r: Number(p[0]), g: Number(p[1]), b: Number(p[2]), a: alpha };
    };
    const over = (fg, bg) => ({
      r: fg.r * fg.a + bg.r * (1 - fg.a),
      g: fg.g * fg.a + bg.g * (1 - fg.a),
      b: fg.b * fg.a + bg.b * (1 - fg.a),
      a: 1,
    });
    /** The solid colour behind an element: its own and its ancestors' backgrounds, blended. */
    const backdrop = (el) => {
      const layers = [];
      for (let n = el; n; n = n.parentElement) {
        const c = parse(getComputedStyle(n).backgroundColor);
        if (c && c.a > 0) {
          layers.push(c);
          if (c.a >= 1) break;
        }
      }
      let bg = parse(getComputedStyle(document.documentElement).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 };
      if (bg.a < 1) bg = over(bg, { r: 255, g: 255, b: 255, a: 1 });
      for (const l of layers.reverse()) bg = over(l, bg);
      return bg;
    };
    const lum = ({ r, g, b }) =>
      [r, g, b]
        .map((v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        })
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
    const ratio = (a, b) => {
      const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
      return (x + 0.05) / (y + 0.05);
    };
    const shown = (el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden';
    };
    const name = (el) =>
      `${el.tagName.toLowerCase()}.${[...el.classList].join('.')} "${el.textContent.trim().slice(0, 24)}"`;
    const out = [];
    const seen = new Set();
    const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT);
    for (let t = walker.nextNode(); t; t = walker.nextNode()) {
      const el = t.parentElement;
      if (!t.data.trim() || !el || seen.has(el) || !shown(el)) continue;
      seen.add(el);
      if (el.closest('button:disabled, [aria-disabled="true"], option')) continue; // disabled: exempt
      const cs = getComputedStyle(el);
      const bg = backdrop(el);
      const fg = over({ ...parse(cs.color), a: parse(cs.color).a * Number(cs.opacity || 1) }, bg);
      const size = parseFloat(cs.fontSize);
      const large = size >= 24 || (parseInt(cs.fontWeight, 10) >= 700 && size >= 18.66);
      const r = ratio(fg, bg);
      if (r < (large ? 3 : 4.5)) out.push(`text ${r.toFixed(2)}: ${name(el)}`);
    }
    for (const el of scope.querySelectorAll('.input, .select, .textarea')) {
      if (!shown(el)) continue;
      const border = parse(getComputedStyle(el).borderTopColor);
      const r = ratio(over(border, backdrop(el.parentElement)), backdrop(el.parentElement));
      if (r < 3) out.push(`field outline ${r.toFixed(2)}: ${el.name || el.getAttribute('aria-label')}`);
    }
    return out;
  });
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  for (const scheme of ['light', 'dark']) {
    test(`every page and main sheet meets AA in the ${scheme} theme`, async ({ page }) => {
      test.slow();
      await page.emulateMedia({ colorScheme: scheme });
      await loadDemo(page);
      const s = await savedState(page);
      const leo = s.players.find((p) => p.name === 'Leo Martins');
      const session = s.sessions.find((x) => x.drillIds.length);
      const past = s.sessions.find((x) => Object.values(x.attendance || {}).includes('present'));
      const check = async (where) => expect.soft(await lowContrast(page), `${scheme}: ${where}`).toEqual([]);

      for (const path of [
        '/players',
        `/players/${leo.id}`,
        '/sessions',
        `/sessions/${session.id}`,
        '/bookings',
        `/progress/${leo.id}`,
        '/drills',
        '/settings',
      ]) {
        await page.goto(`/#${path}`);
        await expect(page.locator('#view')).not.toBeEmpty();
        await check(path);
      }
      const sheets = {
        'Add player': ['/players', () => page.getByRole('button', { name: 'Add player', exact: true }).click()],
        'Plan session': ['/sessions', () => page.getByRole('button', { name: 'Plan session', exact: true }).click()],
        'New 1-1': ['/bookings', () => page.getByRole('button', { name: 'Add booking', exact: true }).click()],
        'Add drill': ['/drills', () => page.getByRole('button', { name: 'Add drill', exact: true }).click()],
        Rate: [`/progress/${leo.id}`, () => page.getByRole('button', { name: 'Rate now' }).click()],
        'Rate players': [`/sessions/${past.id}`, () => page.getByRole('button', { name: /^Rate players \(/ }).click()],
        'Rate players: summary': [
          `/sessions/${past.id}`,
          async () => {
            await page.getByRole('button', { name: /^Rate players \(/ }).click();
            await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
            await page.locator('.run-summary').waitFor();
          },
        ],
        'Encrypted backup': ['/settings', () => page.getByRole('button', { name: /Export encrypted/ }).click()],
        'Delete all data': ['/settings', () => page.getByRole('button', { name: 'Delete all data' }).click()],
      };
      for (const [name, [path, open]] of Object.entries(sheets)) {
        await page.goto(`/#${path}`);
        await page.reload();
        await open();
        await sheetSettled(page); // the sheet fades in: measure its colours at rest
        await check(`sheet ${name}`);
      }
      // Errors shown in a form.
      await page.goto('/#/players');
      await page.reload();
      await page.getByRole('button', { name: 'Add player', exact: true }).click();
      await page.getByRole('dialog').getByRole('button', { name: /^Save/ }).click();
      await expect(page.locator('.modal .error:not([hidden])').first()).toBeVisible();
      await check('Add player with errors');
    });
  }
});
