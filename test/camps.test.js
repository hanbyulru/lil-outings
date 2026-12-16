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
