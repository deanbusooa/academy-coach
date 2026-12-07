// R26: every interactive element has a hit area of at least 44×44 CSS px, and
// neighbouring targets keep apart. Where space is tight the visual stays small
// and an invisible ::after enlarges the hit area, so the hit area is the
// element's box grown by its ::after, cut by any clipping (scrolling) ancestor.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState } from './helpers.js';

const TAP = 44;
const GAP = 8;

function tapProblems(page) {
  return page.evaluate(
    ({ TAP: tap, GAP: gap }) => {
      const scope = [...document.querySelectorAll('.modal')].pop() || document.body;
      const selector =
        'a[href], button, select, input:not([type="hidden"]), textarea, summary, [role="button"], label.btn';
      const name = (el) =>
        `${el.tagName.toLowerCase()}${el.classList.length ? '.' + [...el.classList].slice(0, 2).join('.') : ''} "${(
          el.getAttribute('aria-label') ||
          el.textContent ||
          el.name ||
          ''
        )
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 28)}"`;
      const px = (v) => (v.endsWith('px') ? parseFloat(v) : 0);

      /** The element's hit area: its box grown by an absolutely placed ::after, clipped by ancestors. */
      function hitBox(el) {
        const r = el.getBoundingClientRect();
        let box = { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
        const after = getComputedStyle(el, '::after');
        if (after.content !== 'none' && after.position === 'absolute') {
          // ::after is placed from the padding box, i.e. inside the border.
          const cs = getComputedStyle(el);
          const b = (side) => parseFloat(cs[`border${side}Width`]) || 0;
          box = {
            left: Math.min(box.left, r.left + b('Left') + px(after.left)),
            top: Math.min(box.top, r.top + b('Top') + px(after.top)),
            right: Math.max(box.right, r.right - b('Right') - px(after.right)),
            bottom: Math.max(box.bottom, r.bottom - b('Bottom') - px(after.bottom)),
          };
        }
        for (let n = el.parentElement; n && n !== document.documentElement; n = n.parentElement) {
          const cs = getComputedStyle(n);
          if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue;
          if (n.matches('.modal, .modal-body')) continue; // the sheet's own vertical scroller
          const c = n.getBoundingClientRect();
          box = {
            left: Math.max(box.left, c.left),
            top: Math.max(box.top, c.top),
            right: Math.min(box.right, c.right),
            bottom: Math.min(box.bottom, c.bottom),
          };
        }
        return box;
      }

      const targets = [];
      for (let el of scope.querySelectorAll(selector)) {
        // A checkbox or radio is hit through its label; a visually hidden input through its <label for>.
        if (el.matches('input[type="checkbox"], input[type="radio"]') && el.closest('label')) el = el.closest('label');
        if (el.matches('.visually-hidden')) continue;
        if (el.closest('[inert]') || el.closest('.chart')) continue; // the chart's points aren't controls
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        if (!r.width || !r.height || cs.visibility === 'hidden') continue;
        // Only what can be tapped right now: not scrolled away, not under the tab bar or another layer.
        const atCentre = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        if (!atCentre || !(el === atCentre || el.contains(atCentre))) continue;
        if (targets.some((t) => t.el === el)) continue;
        targets.push({ el, visual: r, hit: hitBox(el) });
      }

      const out = [];
      for (const t of targets) {
        const w = t.hit.right - t.hit.left;
        const hgt = t.hit.bottom - t.hit.top;
        if (w < tap - 0.5 || hgt < tap - 0.5)
          out.push(`too small: ${name(t.el)} hit ${Math.round(w)}x${Math.round(hgt)}`);
      }
      // Neighbours: hit areas never overlap, and small visuals keep 8px apart.
      for (let i = 0; i < targets.length; i++) {
        for (let j = i + 1; j < targets.length; j++) {
          const [a, b] = [targets[i], targets[j]];
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          // Floating layers (tab bar, +, top bar, a sheet's head/foot) sit above the
          // scrolling content: only targets in the same layer can clash.
          const layer = (el) => el.closest('.nav, .fab, .topbar, .modal-head, .modal-body, .modal-foot, #view');
          if (layer(a.el) !== layer(b.el)) continue;
          const ox = Math.min(a.hit.right, b.hit.right) - Math.max(a.hit.left, b.hit.left);
          const oy = Math.min(a.hit.bottom, b.hit.bottom) - Math.max(a.hit.top, b.hit.top);
          if (ox > 0.5 && oy > 0.5) out.push(`hit areas overlap: ${name(a.el)} / ${name(b.el)}`);
          const small = (r) => r.width < tap - 0.5 || r.height < tap - 0.5;
          if (!small(a.visual) && !small(b.visual)) continue;
          const gx = Math.max(a.visual.left, b.visual.left) - Math.min(a.visual.right, b.visual.right);
          const gy = Math.max(a.visual.top, b.visual.top) - Math.min(a.visual.bottom, b.visual.bottom);
          const sameRow = gy < 0;
          const sameCol = gx < 0;
          if ((sameRow && gx >= 0 && gx < gap - 0.5) || (sameCol && gy >= 0 && gy < gap - 0.5))
            out.push(`closer than ${gap}px: ${name(a.el)} / ${name(b.el)}`);
        }
      }
      return out;
    },
    { TAP, GAP },
  );
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  test('every control has a 44×44 hit area and keeps its neighbours apart (phone)', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'phone', 'measured on the phone layout');
    test.slow();
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await loadDemo(page);
    const s = await savedState(page);
    const leo = s.players.find((p) => p.name === 'Leo Martins');
    const session = s.sessions.find((x) => x.drillIds.length);
    const past = s.sessions.find((x) => Object.values(x.attendance || {}).includes('present'));
    const check = async (where) => expect.soft(await tapProblems(page), where).toEqual([]);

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
      if (path === '/drills') await page.locator('details.drill summary').first().click();
      await check(path);
    }
    const sheets = {
      'Add player': ['/players', () => page.getByRole('button', { name: 'Add player', exact: true }).click()],
      'Edit player': [`/players/${leo.id}`, () => page.getByRole('button', { name: /^Edit/ }).first().click()],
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
      'Add drills picker': [
        `/sessions/${session.id}`,
        () => page.getByRole('button', { name: 'Add drills' }).first().click(),
      ],
      'Encrypted backup': ['/settings', () => page.getByRole('button', { name: /Export encrypted/ }).click()],
      'Delete all data': ['/settings', () => page.getByRole('button', { name: 'Delete all data' }).click()],
    };
    for (const [name, [path, open]] of Object.entries(sheets)) {
      await page.goto(`/#${path}`);
      await page.reload();
      await open();
      await expect(page.getByRole('dialog')).toBeVisible();
      await check(`sheet ${name}`);
    }
  });
});
