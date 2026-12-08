// End-to-end tests (real browser). Run: npm run test:e2e
// Projects: phone (Pixel 7, Chromium), desktop (Chromium), iphone (iPhone 14, WebKit).
// Locally you can reuse an installed Chrome for the Chromium projects:
//   PW_CHANNEL=chrome npm run test:e2e
import { defineConfig, devices } from '@playwright/test';

// The test server's port: PW_PORT, else 4199 (away from common dev-server ports;
// 4173 is Vite preview's, and the VS Code Playwright extension's server can hold it).
const PORT = Number(process.env.PW_PORT) || 4199;
const channel = process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 30_000,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // Tests are independent (each gets its own browser context and storage; the
  // only shared thing is the read-only static server; servers a test starts
  // itself use a free port), so CI uses one worker per CPU (GitHub's Linux
  // runners for public repos have 4). Locally Playwright's default applies.
  // PW_WORKERS overrides both: CI sets it per job (the iphone job uses 2, as
  // WebKit draws frames seconds apart when 4 workers share the runner).
  workers: Number(process.env.PW_WORKERS) || (process.env.CI ? 4 : undefined),
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/`,
    // The SW would serve cached files between runs; tests that need it opt in.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    // Every project prefers reduced motion, so sheets and toasts don't slide while
    // tests measure them (CI's WebKit can take seconds per frame). The app's CSS
    // still runs; keyboard.spec.js checks the animation with 'no-preference'.
    contextOptions: { reducedMotion: 'reduce' },
  },
  // `channel` (e.g. local Chrome) only applies to the Chromium projects.
  // desktop runs every test. phone and iphone run only tests tagged @device
  // (layout, safe areas, tap targets, Back, native controls, share sheet,
  // CSP, contrast, service worker): logic and flows don't change by device.
  projects: [
    { name: 'phone', use: { ...devices['Pixel 7'], channel }, grep: /@device/ },
    { name: 'desktop', use: { ...devices['Desktop Chrome'], channel } },
    // Safari engine on an iPhone layout: most coaches using a home-screen app are on iOS.
    { name: 'iphone', use: { ...devices['iPhone 14'] }, grep: /@device/ },
  ],
  webServer: {
    command: `node tests/e2e/serve.mjs ${PORT}`,
    url: `http://127.0.0.1:${PORT}/index.html`,
    // Always start our own server: reusing one would silently test whatever else answers
    // on this port. serve.mjs explains a busy port (R20).
    reuseExistingServer: false,
    timeout: 20_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
