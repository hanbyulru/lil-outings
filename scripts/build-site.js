// Builds _site/: the static site for GitHub Pages (or any static host that supports HTTP Range requests).
// The browser does all filtering (web/query.js), so the site is just web/ plus the published JSON.
// Admin dashboard data (run log, configured sources, the review queue) goes to admin/data/, which Cloudflare Access
// keeps behind a login (docs/admin-login.md); it is not linked from the site and robots.txt keeps crawlers out.
import { cpSync, mkdirSync, rmSync, existsSync, writeFileSync, readFileSync } from 'node:fs';

const OUT = '_site';
const DATA = process.env.DATA_DIR || 'data/public';
for (const f of ['events.json', 'places.json', 'programs.json', 'meta.json']) {
  if (!existsSync(`${DATA}/${f}`)) { console.error(`Missing ${DATA}/${f}: run npm run refresh first.`); process.exit(1); }
}
if (!existsSync('web/map/portland.pmtiles')) console.warn('web/map/portland.pmtiles missing: the site will use the illustrative map. Run npm run build:map.');

rmSync(OUT, { recursive: true, force: true });
cpSync('web', OUT, { recursive: true });
mkdirSync(`${OUT}/data`, { recursive: true });
for (const f of ['events.json', 'places.json', 'programs.json', 'meta.json']) cpSync(`${DATA}/${f}`, `${OUT}/data/${f}`);
cpSync('config/geo.json', `${OUT}/data/geo.json`);
// Camps page data (owner, Dec 2026); an empty file hides the Camps tab.
if (existsSync(`${DATA}/camps.public.json`)) cpSync(`${DATA}/camps.public.json`, `${OUT}/data/camps.json`); else writeFileSync(`${OUT}/data/camps.json`, '{"season":null,"camps":[]}');
mkdirSync(`${OUT}/admin/data`, { recursive: true });
for (const [f, empty] of [['runs.json', '[]'], ['sources.json', '{}'], ['review.json', '[]'], ['curated.json', '[]'], ['classes.json', '[]'], ['class_providers.json', '[]'], ['camps.json', '{"seasons":[],"camps":[],"candidates":[],"lead_pages":[]}'], ['place_leads.json', '{"leads":[],"pages":[]}']]) {
  if (existsSync(`${DATA}/${f}`)) cpSync(`${DATA}/${f}`, `${OUT}/admin/data/${f}`); else writeFileSync(`${OUT}/admin/data/${f}`, empty);
}
// Cache-bust the admin page's script and stylesheet: a browser holding an old admin.js next to a new index.html
// shows a new tab's link but falls back to Sources (Camps, Dec 2026).
const V = Date.now().toString(36);
const adminHtml = `${OUT}/admin/index.html`;
writeFileSync(adminHtml, readFileSync(adminHtml, 'utf8').replace('href="admin.css"', `href="admin.css?v=${V}"`).replace('src="admin.js"', `src="admin.js?v=${V}"`));
writeFileSync(`${OUT}/robots.txt`, 'User-agent: *\nDisallow: /admin/\n');
writeFileSync(`${OUT}/.nojekyll`, ''); // serve files as-is (no Jekyll processing)
console.log(`${OUT}/ ready`);
