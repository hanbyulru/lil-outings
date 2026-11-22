import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { refresh } from '../src/pipeline.js';
import { dedupe } from '../src/dedupe.js';
import { locate, zipPoint } from '../src/lib/geo.js';

const NOW = new Date('2026-11-16T12:00:00-08:00');

test('offline refresh: runs every adapter, drops non-kid events, tags and locates the rest', async () => {
  const out = mkdtempSync(join(tmpdir(), 'lo-out-'));
  const cache = mkdtempSync(join(tmpdir(), 'lo-cache-'));
  const { events, places, meta } = await refresh({ offline: true, now: NOW, outDir: out, cacheDir: cache, log: () => {} });
  assert.ok(meta.sources.every((s) => s.ok), 'all demo sources succeed');
  assert.ok(events.length >= 40);
  const titles = new Set(events.map((e) => e.title));
  assert.ok(!titles.has('Microsoft Word with Goodwill Industries'), 'adult class dropped');
  assert.ok(!titles.has('Teen Anime Club'), 'teen-only dropped');
  assert.ok(![...titles].some((t) => /volunteer|stewardship|board meeting/i.test(t)), 'volunteer/meeting dropped');
  assert.ok(titles.has('Winter Lantern Walk at Mt. Tabor'), 'community event from parks feed kept');
  for (const e of events) {
    assert.ok(e.age_min != null && e.age_max != null, e.title);
    assert.ok(e.date >= '2026-11-16');
  }
  const inMetro = events.filter((e) => e.district);
  assert.ok(inMetro.length >= events.length - 2, 'nearly every demo event lands in a district');
  assert.ok(new Set(inMetro.map((e) => e.district)).size >= 8, 'events spread across many districts');
  assert.ok(places.some((p) => p.source === 'osm') && places.some((p) => p.source === 'curated'));
  // Owner, Nov 2026: class providers wait for the Classes tab (admin file), closed places are gone.
  assert.ok(!places.some((p) => p.class_provider || p.closed), 'no class providers or closed places on the site');
  const providers = JSON.parse(readFileSync(join(out, 'class_providers.json'), 'utf8'));
  assert.ok(providers.some((p) => p.name === 'Canvas & Code') && !providers.some((p) => /Drip Drop/.test(p.name)));
  const written = JSON.parse(readFileSync(join(out, 'events.json'), 'utf8'));
  assert.equal(written.length, events.length);
});

test('dedupe merges same event from two sources, keeping the higher-trust copy', () => {
  const mk = (src, trust, extra = {}) => ({ source: { id: src, name: src, trust }, also_listed_on: [], title: 'Dino Storytime', date: '2026-12-05', start_min: 630, venue_name: 'Hollywood Library', url: null, lat: null, lon: null, description: '', ...extra });
  const out = dedupe([mk('b', 5, { lat: 45.5, lon: -122.6 }), mk('a', 9)]);
  assert.equal(out.length, 1);
  assert.equal(out[0].source.id, 'a');
  assert.deepEqual(out[0].also_listed_on, ['b']);
  assert.equal(out[0].lat, 45.5);
});

test('dedupe keeps different venues/times apart', () => {
  const mk = (venue, min) => ({ source: { id: 'a', name: 'a', trust: 5 }, also_listed_on: [], title: 'Storytime', date: '2026-12-05', start_min: min, venue_name: venue, url: null, description: '' });
  assert.equal(dedupe([mk('Hollywood Library', 630), mk('Belmont Library', 630), mk('Hollywood Library', 780)]).length, 3);
});

test('geo: neighborhood + area from coordinates, ZIP lookup', () => {
  assert.equal(locate(45.5360, -122.6240).district, 'inner-ne'); // Hollywood
  assert.equal(locate(45.5880, -122.7540).district, 'north-portland'); // St. Johns
  assert.equal(locate(45.4207, -122.6706).neighborhood, 'Downtown LO');
  assert.equal(locate(45.3843, -122.7585).district, 'tualatin-sherwood'); // Tualatin library
  assert.equal(locate(45.6290, -122.6730).district, 'vancouver-central');
  assert.equal(locate(45.30, -122.97), null, 'Newberg: outside every district');
  assert.equal(locate(40.7, -74.0), null, 'far away -> no district');
  assert.ok(zipPoint('97214'));
  assert.equal(zipPoint('00000'), null);
});

import { guessVenue } from '../src/normalize.js';
test('guessVenue infers location from a known place name in the title', () => {
  const places = [{ name: 'Mt. Tabor Park', lat: 45.5119, lon: -122.5937 }, { name: 'Park', lat: 0, lon: 0 }];
  const e = guessVenue({ title: 'Winter Lantern Walk at Mt. Tabor', description: '' }, places);
  assert.equal(e.venue_name, 'Mt. Tabor Park');
  assert.equal(e.district, 'inner-se');
  assert.equal(e.geo_source, 'place-name');
  assert.equal(guessVenue({ title: 'Something else', description: '' }, places).lat, undefined);
});

import { samePlace } from '../src/pipeline.js';
test('samePlace: a curated place and its OSM twin are one place', () => {
  const omsi = { name: 'OMSI (Oregon Museum of Science and Industry)', lat: 45.50835, lon: -122.66566, wikidata: 'Q174617' };
  assert.ok(samePlace(omsi, { name: 'Oregon Museum of Science and Industry', lat: 45.50835, lon: -122.66597, wikidata: 'Q174617' }));
  assert.ok(samePlace({ ...omsi, wikidata: undefined }, { name: 'Oregon Museum of Science and Industry', lat: 45.50835, lon: -122.66597 }), 'name inside name, same spot');
  assert.ok(!samePlace(omsi, { name: 'USS Blueback', lat: 45.5079, lon: -122.6670, wikidata: 'Q2468659' }), 'a neighbour is not a duplicate');
});

test('Lake Oswego splits by Oswego Lake: Downtown LO, North of the Lake, South of the Lake (owner, Nov 2026)', () => {
  assert.equal(locate(45.4202, -122.6688).neighborhood, 'Downtown LO'); // library on 4th St
  assert.equal(locate(45.4240, -122.6910).neighborhood, 'North of the Lake'); // Lake Oswego High School
  assert.equal(locate(45.3960, -122.6830).neighborhood, 'South of the Lake'); // Lakeridge High School
  assert.equal(locate(45.4060, -122.6740).neighborhood, 'South of the Lake'); // just south of the lake's east end
});

import { applyEventOverrides } from '../src/pipeline.js';
test('event overrides: an off-site storytime with no venue gets one (config/event_overrides.json)', () => {
  const cfg = JSON.parse(readFileSync('config/event_overrides.json', 'utf8'));
  const items = [{ source_id: 'wccls', title: 'Storytime On Location', venue_name: null, lat: null }, { source_id: 'mcl', title: 'Storytime On Location', venue_name: null }];
  applyEventOverrides(items, cfg);
  assert.equal(items[0].venue_name, 'Sherwood School District Office');
  assert.ok(Math.abs(items[0].lat - 45.361) < 0.01);
  assert.equal(items[1].venue_name, null, 'only the named source');
});

import { overrideInterests } from '../src/pipeline.js';
test('event overrides: add_interests tags a listing after the classifier (Recyclesaurus = Music & Art + Science)', () => {
  const cfg = JSON.parse(readFileSync('config/event_overrides.json', 'utf8'));
  assert.deepEqual(overrideInterests({ source: { id: 'wccls' }, title: 'Super Saturday: Recyclesaurus' }, [], cfg), ['art', 'science']);
  assert.deepEqual(overrideInterests({ source: { id: 'mcl' }, title: 'Super Saturday: Recyclesaurus' }, [], cfg), [], 'only the named source');
  assert.deepEqual(overrideInterests({ source: { id: 'x' }, title: 't' }, [], { rules: [{ source: 'x', title: 't', add_interests: ['dinosaurs'] }] }), [], 'no new vocabulary');
});

test('event overrides: only_interests replaces the tags (tabletop RPG = Play only)', () => {
  const cfg = JSON.parse(readFileSync('config/event_overrides.json', 'utf8'));
  assert.deepEqual(overrideInterests({ source: { id: 'fvrl' }, title: 'Tween and Teen Tabletop Role-Playing Game Adventure' }, ['books', 'play'], cfg), ['play']);
});

test('run log: newest first, capped, and each source keeps its result', async () => {
  const { appendRun, runSummary } = await import('../src/runlog.js');
  const meta = { mode: 'live', counts: { kid_events: 3 }, sources: [{ id: 'a', name: 'A', ok: true, fetched: 10, published: 3, ms: 5 }, { id: 'b', name: 'B', ok: false, error: 'HTTP 403' }], place_sources: [], program_sources: [] };
  const run = runSummary({ meta, startedAt: new Date('2026-11-20T12:00:00Z'), finishedAt: new Date('2026-11-20T12:05:00Z'), env: { GITHUB_EVENT_NAME: 'schedule', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '9', GITHUB_SHA: 'abcdef123' } });
  assert.equal(run.duration_ms, 300000);
  assert.equal(run.trigger, 'schedule');
  assert.equal(run.run_url, 'https://github.com/o/r/actions/runs/9');
  assert.equal(run.sources[1].error, 'HTTP 403');
  assert.equal(run.sources[0].error, undefined);
  let h = [];
  for (let i = 0; i < 5; i++) h = appendRun(h, { at: String(i) }, 3);
  assert.deepEqual(h.map((r) => r.at), ['4', '3', '2']);
});

test('curated monitor: page fingerprint, change tracking, and entry dates', async () => {
  const { textFingerprint, entryDates, mergeCheck } = await import('../src/curated.js');
  const a = textFingerprint('<html><nav>Menu</nav><p>Holiday Express  runs Fri-Sun</p><script>var t=1</script></html>');
  const b = textFingerprint('<html><nav>Other menu</nav><p>Holiday Express runs Fri-Sun</p><script>var t=2</script></html>');
  const c = textFingerprint('<p>Holiday Express runs Sat-Sun</p>');
  assert.equal(a.hash, b.hash, 'menus, scripts and spacing do not count');
  assert.notEqual(a.hash, c.hash);
  const e = { runs: [{ from: '2026-11-27', to: '2026-12-27', days: ['fri', 'sat', 'sun'] }] };
  assert.equal(entryDates(e, '2026-11-20').state, 'upcoming');
  assert.equal(entryDates(e, '2026-12-01').state, 'running');
  assert.equal(entryDates(e, '2026-12-22').state, 'ending_soon');
  assert.equal(entryDates(e, '2027-01-02').state, 'ended');
  assert.equal(entryDates({ runs: [{ dates: ['2026-11-21'] }] }, '2026-11-20').state, 'upcoming', 'a one-off date is not "ending soon"');
  const first = mergeCheck(null, { ok: true, status: 'ok', hash: 'x' }, 't1');
  assert.equal(first.changed_now, false);
  const same = mergeCheck(first, { ok: true, status: 'ok', hash: 'x' }, 't2');
  assert.equal(same.changed_at, null);
  const changed = mergeCheck(same, { ok: true, status: 'ok', hash: 'y' }, 't3');
  assert.equal(changed.changed_now, true); assert.equal(changed.changed_at, 't3');
  const down = mergeCheck(changed, { ok: false, status: 'blocked', http: 403 }, 't4');
  assert.equal(down.last_ok_at, 't3'); assert.equal(down.hash, 'y', 'a failed check keeps the last good fingerprint');
});

test('place leads: venue links from roundups, known places (by domain or name) left out', async () => {
  const { venueLinks, knownPlace } = await import('../src/leads.js');
  const html = `<p><a href="https://www.thewiggleroom.com/">The Wiggle Room</a> and <a href="https://www.instagram.com/x">insta</a>
    <a href="https://www.portlandoregon.gov/parks">Portland Parks</a> <a href="https://blog.example.com/other">own</a>
    <a href="https://beaverton.playstreetmuseum.com/">Playstreet Museum Beaverton</a> <a href="https://twosisterscafepdx.com">Two Sisters Café</a>
    <a href="https://posiescafe.com/">Posies Bakery &amp; Café</a> <a href="https://newplace.example/">New Play Spot</a></p>`;
  const links = venueLinks(html, 'https://blog.example.com/roundup');
  assert.deepEqual(links.map((l) => l.domain), ['thewiggleroom.com', 'beaverton.playstreetmuseum.com', 'twosisterscafepdx.com', 'posiescafe.com', 'newplace.example'], 'social, .gov and the blog itself are skipped');
  const places = [
    { name: 'The Wiggle Room', url: 'https://www.thewiggleroom.com/' },
    { name: 'Play Street Museum', url: 'https://www.vancouver.playstreetmuseum.com' },
    { name: 'Two Sisters Play Cafe', url: 'https://twosistersplaycafe.net' },
    { name: "Posie's Bakery & Cafe" },
    { name: 'Forest Park playground' }
  ];
  const unknown = links.filter((l) => !knownPlace(l, places)).map((l) => l.domain);
  assert.deepEqual(unknown, ['beaverton.playstreetmuseum.com', 'newplace.example'], 'a chain\'s other location and a new venue stay; name variants match');
  assert.ok(!knownPlace({ domain: 'playforestkids.com', name: 'Play Forest' }, places), 'one shared word (forest) is not a match');
  // Generic link text takes the nearest heading; a website named like a known place counts as known.
  const named = venueLinks('<h3>Ground Kontrol</h3><p>Arcade.</p><p><strong>Online:</strong> <a href="https://groundkontrol.com/">here</a></p>', 'https://blog.example.com/x');
  assert.equal(named[0].name, 'Ground Kontrol');
  assert.ok(knownPlace({ domain: 'smartypantspdx.com', name: '' }, [{ name: 'Smartypants PDX' }]));
  assert.ok(!knownPlace({ domain: 'beaverton.playstreetmuseum.com', name: '' }, [{ name: 'Play Street Museum' }]), 'a subdomain is another location');
});
