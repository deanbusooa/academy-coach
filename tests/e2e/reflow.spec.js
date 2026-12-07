// WCAG 1.4.10 Reflow: at 320 and 375 CSS px every page and every form/sheet
// scrolls vertically only. The one exception is a deliberate swipe strip,
// marked with [data-swipe-strip]: it may scroll sideways inside itself, but must
// never widen the page or the sheet.
import { test, expect, FIXED_NOW } from './fixtures.js';
import { loadDemo, savedState, isoDaysFromToday, STORAGE_KEY, sheetSettled } from './helpers.js';

const WIDTHS = [320, 375];

// Long words, names and emails: what real data does to a narrow screen.
const LONG = {
  player: 'Maximiliano Featherstonehaugh-Wolfeschlegelsteinhausen',
  parent: 'Alexandra Featherstonehaugh-Wolfeschlegelsteinhausen',
  email: 'alexandra.featherstonehaugh.wolfeschlegelsteinhausen@example-football-academy.com.au',
  word: 'Supercalifragilisticexpialidocious-Park-Synthetic-Pitch-Number-Three',
  url: 'https://example-football-academy.com.au/very/long/path/to/a/training/video/without/any/spaces',
  group: 'Girls-Development-Squad-Under-Twelves',
  drill: 'Rondo-with-overloads-and-transitions-into-small-sided-games',
};

/** Demo data plus a player, 1-1, drill and session full of long text. */
async function seed(page) {
  await loadDemo(page);
  const tomorrow = await isoDaysFromToday(page, 1);
  await page.evaluate(
    ({ key, L, tomorrow: d }) => {
      const s = JSON.parse(localStorage.getItem(key));
      s.settings.ageGroups.push(L.group);
      s.players.push({
        id: 'long-player',
        name: L.player,
        ageGroup: L.group,
        position: 'Midfielder',
        parentName: L.parent,
        parentPhone: '+61 491 570 156',
        parentEmail: L.email,
        notes: `${L.word} ${L.url}`,
        archived: false,
      });
      s.bookings.push({
        id: 'long-booking',
        playerId: 'long-player',
        date: d,
        startTime: '16:00',
        durationMin: 60,
        focusArea: 'Finishing',
        price: 30,
        paid: true,
        location: L.word,
        responsibleAdult: L.parent,
        handover: L.url,
        notes: L.word,
        status: 'booked',
      });
      s.drills.push({
        id: 'long-drill',
        name: L.drill,
        durationMin: 15,
        equipment: [L.word],
        coachingPoints: [L.url],
        ageGroups: [L.group],
        notes: L.word,
      });
      s.sessions.push({
        id: 'long-session',
        date: d,
        time: '17:00',
        ageGroup: L.group,
        location: L.word,
        title: L.drill,
        drillIds: ['long-drill'],
        attendance: {},
        notes: L.url,
      });
      // A past session the long-named player came to: "Rate players (1)" and the run.
      s.sessions.push({
        id: 'long-past-session',
        date: '2026-11-20',
        time: '17:00',
        ageGroup: L.group,
        location: L.word,
        title: L.drill,
        drillIds: [],
        attendance: { 'long-player': 'present', 'long-guest': 'late' },
        notes: '',
      });
      // A second long-named player who came: one rated that day by hand (its Ratings
      // card row shows the scores and "Rated separately"), one not ("Not rated" with Rate).
      s.players.push({ ...s.players.find((p) => p.id === 'long-player'), id: 'long-guest', name: `${L.player} II` });
      s.ratings.push({
        id: 'long-run-rating',
        playerId: 'long-guest',
        date: '2026-11-20',
        scores: { passing: 4, fitness: 2 },
        notes: '',
        sessionId: '',
      });
      s.ratings.push({ id: 'long-rating', playerId: 'long-player', date: d, scores: { passing: 4 }, notes: L.url });
      s.ratings.push({ id: 'long-rating-0', playerId: 'long-player', date: '2026-01-05', scores: { passing: 3 } });
      localStorage.setItem(key, JSON.stringify(s));
    },
    { key: STORAGE_KEY, L: LONG, tomorrow },
  );
}

/** Everything that breaks reflow on the current screen, with the widest offenders. */
function reflowProblems(page) {
  return page.evaluate(() => {
    const name = (el) => {
      const cls = [...el.classList]
        .slice(0, 2)
        .map((c) => `.${c}`)
        .join('');
      const label = el.getAttribute('aria-label') || el.getAttribute('name') || el.id;
      const text = (el.textContent || '').trim().slice(0, 24);
      return `${el.tagName.toLowerCase()}${cls}${label ? `[${label}]` : ''}${text && !label ? ` "${text}"` : ''}`;
    };
    const problems = [];
    const de = document.documentElement;
    if (de.scrollWidth > de.clientWidth) problems.push(`page scrolls sideways: ${de.scrollWidth} > ${de.clientWidth}`);
    for (const el of document.querySelectorAll('.modal-backdrop, .modal, .modal-body, .modal-foot')) {
      if (el.scrollWidth > el.clientWidth + 1)
        problems.push(`sheet scrolls sideways: ${name(el)} ${el.scrollWidth} > ${el.clientWidth}`);
    }
    // Any other sideways scroller must be a deliberate, marked swipe strip.
    for (const el of document.querySelectorAll('body *')) {
      const { overflowX } = getComputedStyle(el);
      if (/auto|scroll/.test(overflowX) && el.scrollWidth > el.clientWidth + 1 && !el.matches('[data-swipe-strip]'))
        problems.push(`unmarked sideways scroller: ${name(el)} ${el.scrollWidth} > ${el.clientWidth}`);
    }
    // Fitting by squeezing text to nothing doesn't count: a truncated title or
    // the brand must keep a readable width, and the brand never breaks mid-word.
    for (const el of document.querySelectorAll('.title, .topbar-title')) {
      const r = el.getBoundingClientRect();
      const cutOff = el.scrollWidth > el.clientWidth + 1;
      if (r.height && cutOff && r.width < 60) problems.push(`squeezed: ${name(el)} only ${Math.round(r.width)}px wide`);
    }
    const brand = document.querySelector('.brand');
    if (brand && brand.getBoundingClientRect().height > 40) problems.push('squeezed: brand wraps onto more lines');
    // Widest offenders: visible elements sticking out past their sheet (or the screen).
    if (problems.length) {
      const out = [];
      for (const el of document.querySelectorAll('body *')) {
        if (el.closest('[data-swipe-strip]')) continue;
        const r = el.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        const box = el.closest('.modal')?.getBoundingClientRect() ?? { left: 0, right: de.clientWidth };
        const over = Math.max(r.right - box.right, box.left - r.left);
        if (over > 1) out.push({ over: Math.round(over), width: Math.round(r.width), el: name(el) });
      }
      out.sort((a, b) => b.over - a.over || a.width - b.width);
      for (const o of out.slice(0, 4)) problems.push(`  widest: ${o.el} (${o.width}px wide, ${o.over}px too far)`);
    }
    return problems;
  });
}

async function check(page, what, open) {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 740 });
    await open();
    expect.soft(await reflowProblems(page), `${what} at ${width}px`).toEqual([]);
  }
}

const go = (page, path) => async () => {
  await page.goto(`/#${path}`);
  await page.reload(); // closes any sheet left open from the other width
};
const sheet = (page) => page.getByRole('dialog').last();

/** Open the long drill's card and its Edit form. Centre each control first, so the
 * fixed tab bar never covers it (a covered click retries, waiting for more frames). */
async function editLongDrill(page) {
  const card = page.locator('details.drill', { hasText: LONG.drill });
  const centred = async (target) => {
    await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await target.click();
  };
  await centred(card.locator('summary'));
  await centred(card.getByRole('button', { name: 'Edit drill' }));
}

// Device-specific: runs on every project (phone, desktop, iphone). See CLAUDE.md, "Where a test goes".
test.describe('@device', () => {
  test.describe('reflow: pages', () => {
    const pages = [
      '/players',
      '/players/long-player',
      '/sessions',
      '/sessions/long-session',
      '/sessions/long-past-session',
      '/bookings',
      '/progress/long-player',
      '/drills',
      '/settings',
    ];
    for (const path of pages) {
      test(`page ${path}`, async ({ page }) => {
        await seed(page);
        await check(page, `page ${path}`, async () => {
          await go(page, path)();
          if (path === '/drills') await page.locator('details.drill summary').first().click(); // an open card
        });
      });
    }
  });

  test.describe('reflow: forms and sheets', () => {
    // Each test opens its sheet at two widths, and on CI's WebKit runner a frame
    // can take seconds (every click waits for some): give them the slow budget.
    test.beforeEach(() => test.slow());
    const opens = {
      'add player': async (page) => {
        await go(page, '/players')();
        await page.getByRole('button', { name: 'Add player', exact: true }).click();
      },
      'edit player': async (page) => {
        await go(page, '/players/long-player')();
        await page.getByRole('button', { name: 'Edit' }).click();
      },
      'add drill': async (page) => {
        await go(page, '/drills')();
        await page.getByRole('button', { name: 'Add drill', exact: true }).click();
      },
      'edit drill': async (page) => {
        await go(page, '/drills')();
        await editLongDrill(page);
      },
      'plan session': async (page) => {
        await go(page, '/sessions')();
        await page.getByRole('button', { name: 'Plan session', exact: true }).click();
      },
      'edit session': async (page) => {
        await go(page, '/sessions/long-session')();
        await page.getByRole('button', { name: /^Edit (player|session) / }).click();
      },
      'add drills picker': async (page) => {
        await go(page, '/sessions/long-session')();
        await page.getByRole('button', { name: 'Add drills' }).first().click();
      },
      'new 1-1 booking': async (page) => {
        await go(page, '/bookings')();
        await page.getByRole('button', { name: 'Add booking', exact: true }).click();
      },
      'edit 1-1 booking': async (page) => {
        await go(page, '/players/long-player')();
        await page.locator('.list-item', { hasText: 'Finishing' }).first().click();
      },
      'rate player': async (page) => {
        await go(page, '/progress/long-player')();
        await page.getByRole('button', { name: 'Rate now' }).click();
      },
      'edit rating': async (page) => {
        await go(page, '/progress/long-player')();
        await page.locator('.list-item').first().click();
      },
      'rate players from a session': async (page) => {
        await go(page, '/sessions/long-past-session')();
        await page.getByRole('button', { name: 'Continue rating (1 left)' }).click();
      },
      'rate players: summary': async (page) => {
        await go(page, '/sessions/long-past-session')();
        await page.getByRole('button', { name: 'Continue rating (1 left)' }).click();
        await page.waitForTimeout(450); // the run ignores taps for a moment after showing a player
        await sheet(page).getByRole('button', { name: 'Skip', exact: true }).click();
        await sheet(page).locator('.run-summary').waitFor();
      },
      'rename age group': async (page) => {
        await go(page, '/settings')();
        await page.getByRole('button', { name: `Rename ${LONG.group}` }).click();
      },
      'encrypted backup passphrase': async (page) => {
        await go(page, '/settings')();
        await page.getByRole('button', { name: 'Export encrypted…' }).click();
      },
      'import: passphrase prompt': async (page) => {
        await go(page, '/settings')();
        await page.locator('#import-file').setInputFiles({
          name: 'academy-coach-backup-encrypted.json',
          mimeType: 'application/json',
          buffer: Buffer.from(
            JSON.stringify({ app: 'academy-coach', encrypted: true, format: 1, data: 'AAAA', kdf: {}, cipher: {} }),
          ),
        });
      },
      'import: replace all data confirm': async (page) => {
        const state = await savedState(page);
        await go(page, '/settings')();
        await page.locator('#import-file').setInputFiles({
          name: 'academy-coach-backup.json',
          mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify({ ...state, app: 'academy-coach', exportedAt: FIXED_NOW.toISOString() })),
        });
      },
      'confirm: archive with paid 1-1': async (page) => {
        await go(page, '/players/long-player')();
        await page.getByRole('button', { name: 'Edit' }).click();
        await sheet(page).getByRole('button', { name: 'Archive' }).click();
      },
      'confirm: discard changes': async (page) => {
        await go(page, '/players/long-player')();
        await page.getByRole('button', { name: 'Edit' }).click();
        await sheet(page).getByLabel('Notes').fill(`${LONG.word} edited`);
        await sheet(page).getByRole('button', { name: 'Cancel' }).click();
      },
      'confirm: delete drill': async (page) => {
        await go(page, '/drills')();
        await editLongDrill(page);
        await sheet(page).getByRole('button', { name: 'Delete' }).click();
      },
      "notice: can't remove age group": async (page) => {
        await go(page, '/settings')();
        await page.getByRole('button', { name: `Remove ${LONG.group}` }).click();
      },
      'confirm: delete all data': async (page) => {
        await go(page, '/settings')();
        await page.getByRole('button', { name: 'Delete all data' }).click();
      },
    };
    for (const [what, open] of Object.entries(opens)) {
      test(what, async ({ page }) => {
        await seed(page);
        await check(page, what, async () => {
          await open(page);
          await sheetSettled(page); // measure where the sheet comes to rest
        });
      });
    }
  });

  test.describe('reflow: top bar', () => {
    test('below 360px the brand is the logo mark only; the page title keeps its room', async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 740 });
      await page.goto('/#/bookings');
      const brand = page.getByRole('link', { name: 'Academy Coach home' });
      await expect(brand).toBeVisible();
      await expect(brand.locator('span')).toBeHidden();
      await page.setViewportSize({ width: 360, height: 740 });
      await expect(brand.locator('span')).toBeVisible();
    });

    test('survives a wider font than ours (CI and other devices differ)', async ({ page }) => {
      await page.goto('/#/bookings');
      // A constructed stylesheet (CSSOM): the CSP rightly blocks an injected <style>.
      await page.evaluate(() => {
        const wide = new CSSStyleSheet();
        wide.replaceSync('* { letter-spacing: 0.2em !important; }');
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, wide];
      });
      for (const width of [320, 360, 375]) {
        await page.setViewportSize({ width, height: 740 });
        expect.soft(await reflowProblems(page), `wide font at ${width}px`).toEqual([]);
      }
    });
  });
});
