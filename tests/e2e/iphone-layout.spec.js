// Layout problems found on a real iPhone (portrait and landscape recordings).
// Native controls can't be fully reproduced here, so these tests pin the CSS
// that fixes them; a real-iPhone check is still needed for native controls.
import { test, expect } from './fixtures.js';
import { loadDemo, savedState } from './helpers.js';

const PORTRAIT = { width: 320, height: 700 };
const PORTRAIT_375 = { width: 375, height: 700 };
const LANDSCAPE = { width: 844, height: 390 }; // iPhone 14 on its side

// ---------- 1. Date/time inputs never widen a form ----------

const DATE_FORMS = {
  'Add player': async (page) => {
    await page.goto('/#/players');
    await page.getByRole('button', { name: 'Add player', exact: true }).click();
  },
  'Plan session': async (page) => {
    await page.goto('/#/sessions');
    await page.getByRole('button', { name: 'Plan session', exact: true }).click();
  },
  'New 1-1 booking': async (page) => {
    await page.goto('/#/bookings');
    await page.getByRole('button', { name: 'Add booking', exact: true }).click();
  },
  Rate: async (page) => {
    const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
    await page.goto(`/#/progress/${leo.id}`);
    await page.getByRole('button', { name: 'Rate now' }).click();
  },
};

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  test.describe('1. date/time inputs', () => {
    for (const [name, open] of Object.entries(DATE_FORMS)) {
      test(`${name}: date/time inputs fill their cell; side-by-side fields never overlap`, async ({ page }) => {
        await loadDemo(page);
        for (const size of [PORTRAIT, PORTRAIT_375, LANDSCAPE]) {
          await page.setViewportSize(size);
          await page.reload();
          await open(page);
          const sheet = page.getByRole('dialog');
          await expect(sheet).toBeVisible();
          const inputs = await sheet.locator('input[type="date"], input[type="time"]').evaluateAll((els) =>
            els.map((el) => {
              const cs = getComputedStyle(el);
              const field = el.closest('.field') || el.parentElement;
              const fs = getComputedStyle(field);
              const content = field.clientWidth - parseFloat(fs.paddingLeft) - parseFloat(fs.paddingRight);
              return {
                type: el.type,
                appearance: cs.appearance,
                webkitAppearance: cs.webkitAppearance,
                display: cs.display,
                minWidth: cs.minWidth,
                boxSizing: cs.boxSizing,
                width: Math.round(el.getBoundingClientRect().width),
                fieldWidth: Math.round(content), // the cell's content width
              };
            }),
          );
          expect(inputs.length, `${name} has date/time inputs`).toBeGreaterThan(0);
          for (const i of inputs) {
            const where = `${name} ${i.type} at ${size.width}px`;
            expect.soft(i.appearance, where).toBe('none');
            expect.soft(i.webkitAppearance, where).toBe('none');
            expect.soft(i.display, where).toBe('block');
            expect.soft(i.minWidth, where).toBe('0px');
            expect.soft(i.boxSizing, where).toBe('border-box');
            expect.soft(i.width, `${where}: input width = its cell's content width`).toBe(i.fieldWidth);
          }
          // Rows laid out side by side (e.g. Date | Start | Minutes in landscape):
          // neighbouring fields don't overlap and keep the row's column gap.
          const rows = await sheet.locator('.form-row').evaluateAll((els) =>
            els
              .map((row) => {
                const cols = getComputedStyle(row).gridTemplateColumns.split(' ').filter(Boolean).length;
                const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
                const problems = [];
                // Both the field boxes and the controls inside them: on iOS the
                // field stays in its cell while the date/time control spills out.
                for (const kind of ['field', 'control']) {
                  const boxes = [...row.children]
                    .map((c) => ({
                      label: c.textContent.trim().slice(0, 12),
                      r: (kind === 'control'
                        ? c.querySelector('input, select, textarea') || c
                        : c
                      ).getBoundingClientRect(),
                    }))
                    .sort((a, b) => a.r.left - b.r.left);
                  for (let k = 1; k < boxes.length; k++) {
                    const [a, b] = [boxes[k - 1], boxes[k]];
                    if (Math.abs(a.r.top - b.r.top) > 1 && kind === 'field') continue; // wrapped onto another line
                    if (a.r.bottom <= b.r.top || b.r.bottom <= a.r.top) continue; // not on the same line
                    const space = b.r.left - a.r.right;
                    if (space < -0.5)
                      problems.push(`${kind} "${a.label}" overlaps "${b.label}" by ${Math.round(-space)}px`);
                    else if (space < gap - 0.5)
                      problems.push(`${kind} "${a.label}" | "${b.label}" gap ${Math.round(space)}px < ${gap}px`);
                  }
                }
                return { cols, problems };
              })
              .filter((r) => r.cols > 1),
          );
          if (name === 'New 1-1 booking' && size === LANDSCAPE)
            expect(rows.length, 'the 1-1 form has side-by-side rows in landscape').toBeGreaterThan(0);
          expect
            .soft(
              rows.flatMap((r) => r.problems),
              `${name} at ${size.width}px: rows`,
            )
            .toEqual([]);
          const body = sheet.locator('.modal-body');
          expect
            .soft(await body.evaluate((el) => el.scrollWidth <= el.clientWidth), `${name} at ${size.width}px: no pan`)
            .toBe(true);
        }
      });
    }
  });

  // ---------- 2. Safe areas (notch / Dynamic Island / home indicator) ----------

  /** Pretend to be an iPhone with these insets (the CSS reads them via --safe-*). */
  async function fakeInsets(page, insets) {
    const apply = (ins) => {
      for (const [side, px] of Object.entries(ins))
        document.documentElement.style.setProperty(`--safe-${side}`, `${px}px`);
    };
    await page.addInitScript(apply, insets); // survives a reload (goto to the same URL reloads)
    await page.evaluate(apply, insets);
    // Let the browser restyle before anything is measured.
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  }

  /**
   * Elements whose box crosses into an inset. A plain selector is checked left
   * and right only (it may be scrolled out of view vertically); prefix it with
   * "fixed:" to check all four sides (things pinned to the screen).
   */
  function intoInsets(page, selectors, ins) {
    return page.evaluate(
      ({ selectors: sel, ins: i }) => {
        const vw = document.documentElement.clientWidth;
        const vh = window.innerHeight;
        const bad = [];
        for (const raw of sel) {
          const fixed = raw.startsWith('fixed:');
          const s = fixed ? raw.slice(6) : raw;
          const els = [...document.querySelectorAll(s)].filter((el) => el.getClientRects().length);
          if (!els.length) bad.push(`${s}: not found`);
          for (const el of els) {
            const r = el.getBoundingClientRect();
            const out = [];
            if (r.left < i.left - 0.5) out.push(`left ${Math.round(r.left)} < ${i.left}`);
            if (r.right > vw - i.right + 0.5) out.push(`right ${Math.round(r.right)} > ${vw - i.right}`);
            if (fixed && r.top < i.top - 0.5) out.push(`top ${Math.round(r.top)} < ${i.top}`);
            if (fixed && r.bottom > vh - i.bottom + 0.5) out.push(`bottom ${Math.round(r.bottom)} > ${vh - i.bottom}`);
            if (out.length) bad.push(`${s}: ${out.join(', ')}`);
          }
        }
        if (bad.length) {
          const root = getComputedStyle(document.documentElement);
          bad.push(
            `(insets seen: ${['top', 'right', 'bottom', 'left'].map((k) => root.getPropertyValue(`--safe-${k}`)).join(' ')}; ${location.hash})`,
          );
        }
        return bad;
      },
      { selectors, ins },
    );
  }

  test.describe('2. safe areas', () => {
    // Measure where things come to rest, not mid slide-up (the app honours reduced motion).
    test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));

    test('viewport-fit=cover is set, so the insets apply', async ({ page }) => {
      await page.goto('/');
      expect(await page.locator('meta[name="viewport"]').getAttribute('content')).toContain('viewport-fit=cover');
    });

    test('landscape: rail, top bar, content, + button, sheet and its buttons clear the notch', async ({ page }) => {
      const ins = { top: 0, right: 47, bottom: 21, left: 47 }; // iPhone 14, landscape
      await page.setViewportSize(LANDSCAPE);
      await loadDemo(page);
      await page.goto('/#/players');
      await fakeInsets(page, ins);
      await expect.soft
        .poll(
          () =>
            intoInsets(
              page,
              ['fixed:.nav a', 'fixed:.brand', 'fixed:.topbar-title', '.page-head', '.list-item', 'fixed:.fab'],
              ins,
            ),
          { message: 'page', timeout: 3000 },
        )
        .toEqual([]);

      await page.getByRole('button', { name: 'Add player', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect.soft
        .poll(() => intoInsets(page, ['fixed:.modal', '.modal .input', 'fixed:.modal .form-actions .btn'], ins), {
          message: 'sheet',
          timeout: 3000,
        })
        .toEqual([]);
    });

    test('portrait: bottom tabs above the home indicator, top bar below the island, sheet buttons clear', async ({
      page,
    }) => {
      const ins = { top: 47, right: 0, bottom: 34, left: 0 };
      await page.setViewportSize({ width: 390, height: 664 });
      await loadDemo(page);
      await page.goto('/#/players');
      await fakeInsets(page, ins);
      await expect.soft
        .poll(() => intoInsets(page, ['fixed:.nav a', 'fixed:.brand', 'fixed:.fab'], ins), {
          message: 'page',
          timeout: 3000,
        })
        .toEqual([]);
      await page.getByRole('button', { name: 'Add player', exact: true }).click();
      await expect(page.getByRole('dialog')).toBeVisible();
      await expect.soft
        .poll(() => intoInsets(page, ['fixed:.modal .form-actions .btn'], ins), { message: 'sheet', timeout: 3000 })
        .toEqual([]);
    });

    test('landscape: toasts and the blocked banner clear the notch', async ({ page, context }) => {
      const ins = { top: 0, right: 47, bottom: 21, left: 47 };
      await page.setViewportSize(LANDSCAPE);
      await loadDemo(page);
      await page.goto('/#/players');
      await fakeInsets(page, ins);
      // A toast: "Draft kept" after Back closes a changed form.
      await page.getByRole('button', { name: 'Add player', exact: true }).click();
      await page.getByRole('dialog').getByLabel('Full name').fill('Toast Test');
      await page.evaluate(() => history.back());
      await expect(page.locator('.toast').first()).toBeVisible();
      await expect.soft
        .poll(() => intoInsets(page, ['fixed:.toast'], ins), { message: 'toast', timeout: 3000 })
        .toEqual([]);

      // The banner: data saved by a newer app version in another tab.
      const other = await context.newPage();
      await other.goto('/#/drills');
      await other.evaluate(() => {
        const s = JSON.parse(localStorage.getItem('academyCoach.v1'));
        s.schemaVersion = 99;
        localStorage.setItem('academyCoach.v1', JSON.stringify(s));
      });
      await other.close();
      await expect(page.locator('.blocked-banner')).toBeVisible();
      await expect.soft
        .poll(() => intoInsets(page, ['fixed:.blocked-banner > *'], ins), { message: 'banner content', timeout: 3000 })
        .toEqual([]);
    });
  });

  // ---------- 3. Nothing under the + button ----------

  test.describe('3. the + button never covers content', () => {
    test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }));
    for (const path of ['/players', '/sessions', '/bookings', '/drills']) {
      test(`${path}: at the bottom of the page, no row or badge is under the +`, async ({ page }) => {
        await loadDemo(page);
        for (const [size, ins] of [
          [
            { width: 390, height: 664 },
            { top: 47, right: 0, bottom: 34, left: 0 },
          ],
          [LANDSCAPE, { top: 0, right: 47, bottom: 21, left: 47 }],
        ]) {
          await page.setViewportSize(size);
          await fakeInsets(page, ins);
          await page.goto(`/#${path}`);
          await page.reload();
          await expect(page.locator('.fab')).toBeVisible();
          await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
          const covered = await page.evaluate((bottomInset) => {
            const fab = document.querySelector('.fab').getBoundingClientRect();
            const navEl = document.querySelector('.nav');
            const nav = getComputedStyle(navEl).position === 'fixed' ? navEl.getBoundingClientRect() : null;
            const floor = Math.min(nav ? nav.top : Infinity, window.innerHeight - bottomInset);
            const hit = (a, b) => a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
            const out = [];
            for (const el of document.querySelectorAll(
              '#view .list-item, #view .badge, #view .booking, #view details.drill, #view .card',
            )) {
              const r = el.getBoundingClientRect();
              if (!r.height || r.bottom <= 0) continue;
              if (hit(r, fab)) out.push(`under +: ${el.className} "${el.textContent.trim().slice(0, 20)}"`);
              if (r.bottom > floor + 0.5)
                out.push(`below nav/home bar: ${el.className} (${Math.round(r.bottom)} > ${Math.round(floor)})`);
            }
            if (out.length) {
              // Enough to tell a layout cause from a scrolling one in CI logs.
              const view = document.querySelector('#view');
              const spacer = document.querySelector('.fab-spacer');
              out.push(
                `(view padding-bottom ${getComputedStyle(view).paddingBottom}, spacer ${spacer ? spacer.offsetHeight : 'missing'}px, ` +
                  `scrollY ${Math.round(scrollY)} of ${document.documentElement.scrollHeight - innerHeight}, fab top ${Math.round(fab.top)})`,
              );
            }
            return out;
          }, ins.bottom);
          expect.soft(covered, `${path} at ${size.width}x${size.height}`).toEqual([]);
        }
      });
    }
  });

  // ---------- 4. Labels never break mid-word ----------

  /** Words in matching elements that the browser split across two lines. */
  function brokenWords(page, selector) {
    return page.evaluate((sel) => {
      const out = [];
      for (const el of document.querySelectorAll(sel)) {
        if (!el.getClientRects().length) continue;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          for (const m of node.data.matchAll(/\S+/g)) {
            const range = document.createRange();
            range.setStart(node, m.index);
            range.setEnd(node, m.index + m[0].length);
            const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
            if (lines.size > 1) out.push(`${sel}: "${m[0]}" split over ${lines.size} lines`);
          }
        }
      }
      return out;
    }, selector);
  }

  test.describe('4. labels never break mid-word', () => {
    test('player page stat labels, at every phone width, with a wider font too', async ({ page }) => {
      await loadDemo(page);
      const leo = (await savedState(page)).players.find((p) => p.name === 'Leo Martins');
      for (const wide of [false, true])
        for (const size of [
          { width: 320, height: 700 },
          { width: 375, height: 700 },
          { width: 390, height: 844 },
          { width: 430, height: 932 },
          LANDSCAPE,
        ]) {
          await page.setViewportSize(size);
          await page.goto(`/#/players/${leo.id}`);
          await expect(page.locator('.stat .label').first()).toBeVisible();
          // The iPhone's system font is wider than the test browsers' fonts:
          // widen ours (CSSOM; the CSP blocks an injected <style>).
          if (wide)
            await page.evaluate(() => {
              const sheet = new CSSStyleSheet();
              sheet.replaceSync('.stat .label { letter-spacing: 0.14em !important; }');
              document.adoptedStyleSheets = [sheet];
            });
          expect
            .soft(await brokenWords(page, '.stat .label'), `${size.width}px${wide ? ', wide font' : ''}`)
            .toEqual([]);
        }
    });

    test('form labels and section labels', async ({ page }) => {
      await loadDemo(page);
      for (const width of [320, 390]) {
        await page.setViewportSize({ width, height: 740 });
        await page.goto('/#/bookings');
        await page.reload();
        await page.getByRole('button', { name: 'Add booking', exact: true }).click();
        await expect(page.getByRole('dialog')).toBeVisible();
        expect.soft(await brokenWords(page, '.modal .field > .label, .modal label'), `1-1 form ${width}px`).toEqual([]);
        await page.goto('/#/settings');
        await page.reload();
        expect
          .soft(await brokenWords(page, '.section-label, .field > .label, .kv dt'), `settings ${width}px`)
          .toEqual([]);
      }
    });
  });
});
