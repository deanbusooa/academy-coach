// Which build of the app this is, shown in Settings → About.
// Stays 'dev' in the repo; the deploy stamps the commit (scripts/stamp-version.mjs),
// the same value as CACHE_VERSION in sw.js.
export const APP_VERSION = 'dev';
