// Tests that read the source tree, so they only run under Node (tests/run-node.mjs).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, assert, eq } from './harness.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function walk(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((e) => {
    const rel = `${dir}/${e.name}`;
    return e.isDirectory() ? walk(rel) : [rel];
  });
}

test('sw.js ASSETS matches the app files on disk', () => {
  const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  const block = sw.match(/const ASSETS = \[([\s\S]*?)\];/);
  assert(block, 'ASSETS array not found in sw.js');
  const listed = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

  const dupes = listed.filter((a, i) => listed.indexOf(a) !== i);
  assert(!dupes.length, `duplicate ASSETS entries: ${dupes.join(', ')}`);

  // Everything the app loads: the shell plus every file under js/, css/, assets/.
  const expected = [
    './',
    './index.html',
    './manifest.webmanifest',
    ...['js', 'css', 'assets'].flatMap(walk).map((f) => `./${f}`),
  ];

  const missing = expected.filter((f) => !listed.includes(f));
  const stale = listed.filter((f) => f !== './' && !fs.existsSync(path.join(ROOT, f)));
  const unexpected = listed.filter((f) => !expected.includes(f) && !stale.includes(f));
  assert(!missing.length, `add to ASSETS (and bump CACHE_VERSION): ${missing.join(', ')}`);
  assert(!stale.length, `ASSETS lists files that don't exist (install would fail): ${stale.join(', ')}`);
  assert(!unexpected.length, `ASSETS lists files outside the app shell: ${unexpected.join(', ')}`);
});

test('source: no .slice(0, 10) on timestamps — use localDateOf() (regression)', () => {
  const offenders = [];
  for (const file of walk('js').filter((f) => f.endsWith('.js'))) {
    fs.readFileSync(path.join(ROOT, file), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (/(createdAt|updatedAt|lastExportAt|exportedAt)\b[^;\n]*\.slice\(0,\s*10\)/.test(line))
          offenders.push(`${file}:${i + 1}`);
      });
  }
  assert(!offenders.length, `UTC date slicing found at ${offenders.join(', ')}`);
});

test('stamp-version: CI stamps the commit into CACHE_VERSION, and fails loudly if it cannot (R4)', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-version-'));
  const script = path.join(ROOT, 'scripts/stamp-version.mjs');
  const target = path.join(dir, 'sw.js');
  try {
    // The repo copy carries the dev placeholder; CI replaces it.
    const original = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert(/const CACHE_VERSION = 'dev';/.test(original), "repo sw.js should have CACHE_VERSION = 'dev'");
    fs.writeFileSync(target, original);
    execFileSync(process.execPath, [script, target, '0123456789abcdef0123'], { stdio: 'pipe' });
    const stamped = fs.readFileSync(target, 'utf8');
    assert(stamped.includes("const CACHE_VERSION = '0123456789ab';"), 'stamped with a 12-char sha');
    assert(!stamped.includes("const CACHE_VERSION = 'dev';"), 'placeholder version gone');

    // No version line to replace: the deploy must stop rather than ship an unstamped worker.
    fs.writeFileSync(target, '// no version here');
    let failed = false;
    try {
      execFileSync(process.execPath, [script, target, 'abc'], { stdio: 'pipe' });
    } catch {
      failed = true;
    }
    assert(failed, 'exits non-zero when the line is missing');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-live: passes when the live site serves this build, fails when it does not (post-deploy)', async () => {
  const http = await import('node:http');
  const { execFile } = await import('node:child_process');
  let served = 'old000000000';
  const server = http.createServer((req, res) => {
    res.writeHead(200, { 'content-type': 'text/javascript' });
    res.end(`// sw\nconst CACHE_VERSION = '${served}';\n`);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}/`;
  const run = (sha) =>
    new Promise((resolve) => {
      execFile(
        process.execPath,
        [path.join(ROOT, 'scripts/check-live.mjs'), url, sha],
        { env: { ...process.env, CHECK_TRIES: '3', CHECK_INTERVAL_MS: '20' } },
        (err, stdout, stderr) => resolve({ code: err ? err.code : 0, out: stdout + stderr }),
      );
    });
  try {
    const stale = await run('abcdef123456789');
    assert(stale.code !== 0, 'fails while the live site still serves another build');
    assert(/abcdef123456/.test(stale.out) && /old000000000/.test(stale.out), 'says which version it wanted and saw');

    served = 'abcdef123456';
    const ok = await run('abcdef123456789');
    eq(ok.code, 0, ok.out);
  } finally {
    server.close();
  }
});

test('stamp-version: stamps js/version.js with the same version as sw.js (Settings → About)', async () => {
  const { execFileSync } = await import('node:child_process');
  const os = await import('node:os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stamp-version-'));
  const target = path.join(dir, 'version.js');
  try {
    const original = fs.readFileSync(path.join(ROOT, 'js/version.js'), 'utf8');
    assert(
      original.includes("export const APP_VERSION = 'dev';"),
      "repo js/version.js should have APP_VERSION = 'dev'",
    );
    fs.writeFileSync(target, original);
    execFileSync(process.execPath, [path.join(ROOT, 'scripts/stamp-version.mjs'), target, '0123456789abcdef0123'], {
      stdio: 'pipe',
    });
    assert(fs.readFileSync(target, 'utf8').includes("export const APP_VERSION = '0123456789ab';"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('source: no doc comment stacked on another one (each sits on what it describes) (R17)', () => {
  const stacked = [];
  for (const rel of [...walk('js'), 'sw.js'].filter((f) => f.endsWith('.js'))) {
    const lines = fs.readFileSync(path.join(ROOT, rel), 'utf8').split('\n');
    lines.forEach((line, i) => {
      if (i && /\*\/\s*$/.test(lines[i - 1]) && /^\s*\/\*\*/.test(line)) stacked.push(`${rel}:${i + 1}`);
    });
  }
  eq(stacked, []);
});

test('source: every export in js/ is used somewhere else (app or tests) (R18)', () => {
  const files = [...walk('js'), ...walk('tests'), 'sw.js'].filter((f) => /\.(m?js)$/.test(f));
  const text = Object.fromEntries(files.map((f) => [f, fs.readFileSync(path.join(ROOT, f), 'utf8')]));
  const unused = [];
  for (const f of files.filter((x) => x.startsWith('js/'))) {
    for (const [, name] of text[f].matchAll(/^export (?:async )?(?:function\*?|const|let|class) (\w+)/gm)) {
      // Used elsewhere = named in an import { … } (static, or destructured from a
      // dynamic `await import(…)`), or read off a namespace import (store.getAll).
      const imported = new RegExp(
        `import\\s*\\{[^}]*\\b${name}\\b[^}]*\\}|\\{[^}]*\\b${name}\\b[^}]*\\}\\s*=\\s*await\\s+import\\(`,
      );
      const viaNamespace = new RegExp(`\\w\\.${name}\\b(?!\\s*=)`);
      const usedElsewhere = files.some((g) => g !== f && (imported.test(text[g]) || viaNamespace.test(text[g])));
      const usedInFile = (text[f].match(new RegExp(`\\b${name}\\b`, 'g')) || []).length > 1; // e.g. also called locally
      if (!usedElsewhere && !usedInFile) unused.push(`${f}: ${name}`);
    }
  }
  eq(unused, []);
});

test('css: components and views use colour tokens only, no literal colours (R19)', () => {
  const literal = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?)\(|:\s*(?:white|black)\s*;/i;
  const found = [];
  for (const rel of ['css/components.css', 'css/views.css']) {
    fs.readFileSync(path.join(ROOT, rel), 'utf8')
      .split('\n')
      .forEach((line, i) => {
        if (literal.test(line.replace(/\/\*.*?\*\//g, ''))) found.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
  }
  eq(found, []);
});

test('e2e: never test whatever else is on the port; README names all three projects (R20)', async () => {
  const { default: config } = await import('../playwright.config.js');
  eq(config.webServer.reuseExistingServer, false); // a busy port must fail the run, not be tested
  const readme = fs.readFileSync(path.join(ROOT, 'README.md'), 'utf8');
  const line = readme.split('\n').find((l) => l.startsWith('npm run test:e2e '));
  assert(/iPhone/.test(line) && /phone/.test(line) && /desktop/.test(line), `README e2e line: ${line}`);
});

test('e2e: every spec runs at the fixed clock (imports test/expect from ./fixtures.js)', () => {
  const direct = walk('tests/e2e')
    .filter((f) => /\.m?js$/.test(f) && !f.endsWith('/fixtures.js'))
    .filter((f) => fs.readFileSync(path.join(ROOT, f), 'utf8').includes("from '@playwright/test'"));
  eq(direct, []);
});

// ---------- Colour contrast (WCAG AA), both themes ----------

/** The colour tokens of each theme, read from css/base.css. */
function themeTokens() {
  const css = fs.readFileSync(path.join(ROOT, 'css/base.css'), 'utf8');
  const block = (src) =>
    Object.fromEntries([...src.matchAll(/(--c-[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
  const light = block(css.match(/:root\s*\{([\s\S]*?)\n\}/)[1]);
  const darkSrc = css.match(/@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([\s\S]*?)\n {2}\}/)[1];
  return { light, dark: { ...light, ...block(darkSrc) } };
}

function hexToRgb(value) {
  const m = /^#([0-9a-f]{6})$/i.exec(value);
  if (!m) throw new Error(`not a #rrggbb colour: ${value}`);
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function contrast(a, b) {
  const lum = (rgb) =>
    rgb
      .map((v) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
      })
      .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// [foreground, background, minimum]: every pair the components use.
const TEXT = 4.5; // normal text
const UI = 3; // large text, control borders, meaningful icons and chart lines
const PAIRS = [
  ...['--c-text', '--c-muted'].flatMap((fg) => ['--c-bg', '--c-surface', '--c-surface-2'].map((bg) => [fg, bg, TEXT])),
  // Status words and figures: on the page, on cards and on their own tint (badges).
  ...['ok', 'warn', 'bad'].flatMap((s) =>
    ['--c-bg', '--c-surface', '--c-surface-2', `--c-${s}-tint`].map((bg) => [`--c-${s}`, bg, TEXT]),
  ),
  // Text on filled buttons and markers.
  ['--c-on-pitch', '--c-pitch', TEXT], // .btn-pitch, avatars, drill numbers, chosen scores
  ['--c-accent-ink', '--c-accent', TEXT], // .btn-primary, the +
  ['--c-on-fill', '--c-navy', TEXT], // top bar, toasts, chosen chips (light)
  ['--c-on-bad', '--c-bad', TEXT], // .btn-danger
  ['--c-pitch-ink', '--c-pitch-tint', TEXT], // default badge
  ['--c-pitch-ink', '--c-surface', TEXT], // links and green text
  ['--c-pitch-ink', '--c-bg', TEXT],
  // Control boundaries.
  ['--c-field-border', '--c-surface', UI],
  ['--c-field-border', '--c-bg', UI],
  // Chart lines and legend dots.
  ...[1, 2, 3, 4, 5, 6].map((n) => [`--c-skill-${n}`, '--c-surface', UI]),
];

test('contrast: every theme token pair meets WCAG AA, light and dark (R27, R28)', () => {
  const failures = [];
  for (const [theme, tokens] of Object.entries(themeTokens())) {
    for (const [fg, bg, min] of PAIRS) {
      if (!tokens[fg] || !tokens[bg]) {
        failures.push(`${theme}: missing ${tokens[fg] ? bg : fg}`);
        continue;
      }
      const r = contrast(hexToRgb(tokens[fg]), hexToRgb(tokens[bg]));
      if (r < min) failures.push(`${theme}: ${fg} on ${bg} ${r.toFixed(2)} < ${min}`);
    }
  }
  eq(failures, []);
});

// ---------- index.html: page-level settings (moved from browser tests: no UI behaviour) ----------

const indexMeta = (attr, value) => {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const tag = [...html.matchAll(/<meta\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(`${attr}="${value}"`));
  assert(tag, `index.html has <meta ${attr}="${value}">`);
  return /content="([^"]*)"/.exec(tag)[1];
};

test('index.html sets a strict Content-Security-Policy (was csp.spec.js)', () => {
  const csp = indexMeta('http-equiv', 'Content-Security-Policy');
  const directives = Object.fromEntries(
    csp
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((d) => d[0])
      .map(([name, ...values]) => [name, values]),
  );
  eq(directives['default-src'], ["'self'"]);
  eq(directives['script-src'], ["'self'"]); // no 'unsafe-inline', no 'unsafe-eval'
  eq(directives['object-src'], ["'none'"]);
  eq(directives['base-uri'], ["'none'"]);
  assert(!/unsafe-inline|unsafe-eval|\*|https?:/.test(csp), 'no unsafe or remote sources');
});

test('index.html viewport has viewport-fit=cover, so the safe-area insets apply (was iphone-layout.spec.js)', () => {
  assert(indexMeta('name', 'viewport').includes('viewport-fit=cover'));
});

test('e2e: device-specific spec files stay tagged @device, and the device projects only run @device', () => {
  const device = [
    'reflow',
    'iphone-layout',
    'tap-targets',
    'back-button',
    'discard-changes',
    'backup-share',
    'csp',
    'contrast',
    'sw-update',
    'unit-in-browser',
  ];
  const untagged = device.filter(
    (name) =>
      !fs.readFileSync(path.join(ROOT, `tests/e2e/${name}.spec.js`), 'utf8').includes("test.describe('@device'"),
  );
  eq(untagged, []);
  const config = fs.readFileSync(path.join(ROOT, 'playwright.config.js'), 'utf8');
  for (const project of ['phone', 'iphone'])
    assert(
      new RegExp(`name: '${project}'[^\\n]*grep: /@device/`).test(config),
      `${project} project runs only @device tests`,
    );
});

test('e2e: the test server port is PW_PORT, else 4199 (config and serve.mjs agree)', async () => {
  const { execFileSync } = await import('node:child_process');
  const baseURL = (env) =>
    execFileSync(
      process.execPath,
      ['--input-type=module', '-e', "import('./playwright.config.js').then((m) => console.log(m.default.use.baseURL))"],
      { cwd: ROOT, env: { ...process.env, PW_PORT: '', ...env }, encoding: 'utf8' },
    ).trim();
  eq(baseURL({}), 'http://127.0.0.1:4199/');
  eq(baseURL({ PW_PORT: '4300' }), 'http://127.0.0.1:4300/');
  const serve = fs.readFileSync(path.join(ROOT, 'tests/e2e/serve.mjs'), 'utf8');
  assert(/process\.env\.PORT \|\| 4199\)/.test(serve), 'serve.mjs defaults to 4199 too');
});
