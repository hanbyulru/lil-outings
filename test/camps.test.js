import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { weeksOf, seasonFor, isCamp, campFromClass, campCandidates, buildCamps } from '../src/camps.js';

const SEASONS = [{ id: 'winter-2026', start: '2026-12-21', end: '2027-01-01', keywords: ['winter'] }];

test('weeksOf: the Monday of every week a session touches', () => {
  assert.deepEqual(weeksOf([{ start: '2026-12-21', end: '2026-12-23' }]), ['2026-12-21']);
  assert.deepEqual(weeksOf([{ start: '2026-12-21', end: '2027-01-01' }]), ['2026-12-21', '2026-12-28']);
  assert.deepEqual(weeksOf([{ start: '2026-12-27', end: '2026-12-27' }]), ['2026-12-21']); // a Sunday belongs to the week before
});

test('seasonFor: overlapping season, or null', () => {
  assert.equal(seasonFor([{ start: '2026-12-28', end: '2026-12-31' }], SEASONS), 'winter-2026');
  assert.equal(seasonFor([{ start: '2027-03-22', end: '2027-03-26' }], SEASONS), null);
  assert.equal(seasonFor([], SEASONS), null);
});

test('isCamp: kind or name', () => {
  assert.ok(isCamp({ kind: 'camp', name: 'Winter Friends' }));
  assert.ok(isCamp({ kind: 'sports', name: 'OFA Winter Break Fencing Camp' }));
  assert.ok(!isCamp({ kind: 'art', name: 'Campfire Songs? no: Watercolor Basics' }));
});

test('campFromClass keeps the registration details', () => {
  const r = campFromClass({ id: 'a1', name: 'Camp - Winter Break Thrills', kind: 'camp', start_date: '2026-12-21', end_date: '2026-12-24', time_text: '9:00 AM - 1:00 PM', openings: 4, district: 'outer-eastside', provider: 'Portland Parks & Recreation', source: { id: 'pdx' } }, SEASONS);
  assert.equal(r.season, 'winter-2026');
  assert.deepEqual(r.weeks, ['2026-12-21']);
  assert.deepEqual(r.districts, ['outer-eastside']);
  assert.equal(r.openings, 4);
});

test('campCandidates: places mentioning camps without an entry', () => {
  const places = [
    { id: 'a', name: 'Clay Co', note: 'Clay classes and seasonal art camps.', url: 'https://clay.example' },
    { id: 'b', name: 'Rock Gym', note: 'Climbing camps', url: 'https://www.rock.example/' },
    { id: 'c', name: 'Gym', note: 'Camps too', url: 'https://gym.example' },
    { id: 'd', name: 'Closed', note: 'camps', closed: true },
    { id: 'e', name: 'Museum', note: 'Exhibits only' }
  ];
  const entries = [{ place: 'c' }, { url: 'https://rock.example/camps/' }];
  assert.deepEqual(campCandidates(places, entries).map((p) => p.id), ['a']);
  assert.deepEqual(campCandidates(places, entries, ['a']).map((p) => p.id), []);
});

test('buildCamps offline: registration camps + entries, pages not checked', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'camps-'));
  const cfg = join(dir, 'camps.json');
  writeFileSync(cfg, JSON.stringify({ seasons: SEASONS, camps: [{ id: 'x', provider: 'P', name: 'Winter Camp', url: 'https://p.example', place: 'p1', sessions: [{ start: '2026-12-28', end: '2026-12-31' }] }] }));
  const out = await buildCamps({ configPath: cfg, classes: [{ id: 1, name: 'Swim lessons', kind: 'swim' }, { id: 2, name: 'Break Camp', kind: 'camp', start_date: '2026-12-21', end_date: '2026-12-22' }], places: [], placeDistrict: (id) => (id === 'p1' ? 'inner-se' : null), offline: true });
  assert.equal(out.camps.length, 2);
  const e = out.camps.find((c) => c.origin === 'curated');
  assert.equal(e.season, 'winter-2026');
  assert.deepEqual(e.districts, ['inner-se']);
  assert.equal(e.page.status, 'not_checked');
});

test('The Little Gym: camps from the page calendar JSON', async () => {
  const { parseLittleGym } = await import('../src/adapters/littlegym.js');
  const { readFileSync } = await import('node:fs');
  const camps = parseLittleGym(readFileSync(new URL('./fixtures/littlegym-camps.html', import.meta.url), 'utf8'));
  assert.equal(camps.length, 3);
  assert.equal(camps[0].name, 'Penguins VS. Polar Bears Camp');
  assert.equal(camps[0].start, '2026-12-21');
  assert.deepEqual([camps[0].age_min, camps[0].age_max, camps[0].ages_text], [3, 12, 'Ages 3 - 12']);
  assert.deepEqual(camps[0].sessions[0], { date: '2026-12-21', start_min: 780, end_min: 960, price: 55, spots: 5, name: 'Afternoon Session' });
  assert.equal(camps[2].sessions.length, 2);
  assert.deepEqual(parseLittleGym('<script>window.UC_Season_Camps = [];</script>'), []);
  assert.deepEqual(parseLittleGym('<p>no calendar</p>'), []);
});

test('directoryLeads: provider links, known ones marked', async () => {
  const { directoryLeads } = await import('../src/camps.js');
  const html = '<a href="/portland-or/camps/montavilla-community-center-camps">Montavilla Community Center Camps — Portland Parks &amp; Recreation</a>'
    + '<a href="/portland-or/camps/school-of-rock-portland">School of Rock Portland</a><a href="/portland-or/camps/school-of-rock-portland">School of Rock Portland</a>'
    + '<a href="/portland-or/camps/the-little-gym-of-lake-oswego">The Little Gym of Lake Oswego</a>';
  const leads = directoryLeads(html, 'https://projectkids.io/portland-or/winter-break-camps', ['Montavilla Community Center', 'The Little Gym of Lake Oswego']);
  assert.deepEqual(leads.map((l) => [l.name, l.known]), [['Montavilla Community Center Camps — Portland Parks & Recreation', true], ['School of Rock Portland', false], ['The Little Gym of Lake Oswego', true]]);
  assert.equal(leads[1].url, 'https://projectkids.io/portland-or/camps/school-of-rock-portland');
});

// ---- the public Camps page ----
import { parseHours, campType, campDates, publicCamps } from '../src/camps.js';
import { campWeeks, dayBands, hourRange, spanLabel } from '../web/camps.js';

const WINTER = { id: 'w', name: 'Winter break 2026', start: '2026-12-21', end: '2027-01-01', closed_days: { '2026-12-25': 'Christmas Day', '2027-01-01': "New Year's Day" }, phrase: 'Winter camps' };

test('parseHours reads the usual ways hours are written', () => {
  assert.deepEqual(parseHours('9:00 AM to 3:00 PM'), [540, 900]);
  assert.deepEqual(parseHours('8:15 AM to 3:30 PM (care 7:45 AM-5:30 PM)'), [495, 930]);
  assert.deepEqual(parseHours('9am - 12pm'), [540, 720]);
  assert.deepEqual(parseHours('9-3'), [540, 900]);
  assert.deepEqual(parseHours('1:00 PM - 4:00 PM'), [780, 960]);
  assert.equal(parseHours('See page'), null);
  assert.equal(parseHours('Full day'), null);
});

test('campType: gym over sports by name, a general camp reads its topic from the name', () => {
  assert.equal(campType({ name: 'Snowball Showdown', provider: 'The Little Gym of Lake Oswego', kind: 'sports' }), 'gym');
  assert.equal(campType({ name: 'Rock Climbing Winter Break Camp', provider: 'Portland Rock Gym', kind: 'sports' }), 'sports');
  assert.equal(campType({ name: 'Jordan Kent Winter Break Camp: Multi-Sport', provider: 'Lake Oswego Parks & Recreation', kind: 'camp' }), 'sports');
  assert.equal(campType({ name: 'THRIVE Winter Break Camp', provider: 'THPRD Conestoga Recreation & Aquatic Center', kind: 'camp' }), 'day');
  assert.equal(campType({ name: 'Winter Break Camps', provider: 'Trackers Earth Portland', kind: 'nature' }), 'nature');
  assert.equal(campType({ name: 'Winter Break Circus Theater Camp', provider: 'Echo', kind: 'theater' }), 'stage');
});

test('campDates: weekdays in the break, holidays skipped in ranges, listed days of the week kept', () => {
  assert.deepEqual(campDates({ sessions: [{ start: '2026-12-21', end: '2026-12-31' }] }, WINTER), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31']);
  assert.deepEqual(campDates({ sessions: [{ start: '2026-12-21', end: '2026-12-31' }], days: ['Mon', 'Wed'] }, WINTER), ['2026-12-21', '2026-12-23', '2026-12-28', '2026-12-30']);
  assert.deepEqual(campDates({ sessions: [{ start: '2027-01-01', end: '2027-01-01' }] }, WINTER), ['2027-01-01']); // listed on that very day
  assert.deepEqual(campDates({ sessions: [{ start: '2026-12-14', end: '2026-12-18' }] }, WINTER), []);
});

test('publicCamps: the coming season only, dated camps only, no admin notes', () => {
  const built = { seasons: [{ ...WINTER, end: '2026-12-01', id: 'old' }, WINTER], camps: [
    { id: 'a', season: 'w', name: 'Camp A', provider: 'P', kind: 'camp', sessions: [{ start: '2026-12-21', end: '2026-12-23' }], hours: '9am-3pm', districts: ['inner-se'], notes: 'internal', origin: 'curated' },
    { id: 'b', season: 'w', name: 'Camp B', provider: 'P', kind: 'camp', sessions: [], hours: '', districts: [], origin: 'curated' }
  ] };
  const pub = publicCamps(built, '2026-12-17');
  assert.equal(pub.season.id, 'w');
  assert.equal(pub.camps.length, 1);
  assert.deepEqual(pub.camps[0].dates, ['2026-12-21', '2026-12-22', '2026-12-23']);
  assert.deepEqual(pub.camps[0].span, ['2026-12-21', '2026-12-23']);
  assert.equal(pub.camps[0].start_min, 540);
  assert.equal(pub.camps[0].notes, undefined);
  assert.equal(publicCamps(built, '2027-01-02').season, null);
});

test('calendar: weeks, hour range, and blocks that group similar hours into lanes', () => {
  const weeks = campWeeks(WINTER);
  assert.deepEqual(weeks.map((w) => w.monday), ['2026-12-21', '2026-12-28']);
  assert.deepEqual(weeks[0].open, ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
  assert.equal(weeks[0].days[4].closed, 'Christmas Day');
  const d = '2026-12-21', c = (id, a, b) => ({ id, dates: [d], start_min: a, end_min: b });
  const { bands, untimed } = dayBands([c(1, 540, 900), c(2, 540, 960), c(3, 540, 720), c(4, 780, 960), { id: 5, dates: [d], start_min: null, end_min: null }], d);
  assert.equal(untimed.length, 1);
  assert.equal(bands.length, 3); // 9-3 and 9-4 share a block; 9-12 and 1-4 are their own
  const full = bands.find((b) => b.camps.length === 2);
  assert.deepEqual([full.start, full.end, full.lanes], [540, 960, 2]);
  const am = bands.find((b) => b.start === 540 && b.end === 720), pm = bands.find((b) => b.start === 780);
  assert.equal(am.lane, pm.lane); // the morning and afternoon blocks stack in one lane
  assert.deepEqual(hourRange([c(1, 450, 1080)]), [7, 18]);
  assert.equal(spanLabel(540, 900), '9am–3pm');
  assert.equal(spanLabel(510, 690), '8:30–11:30am');
});
