import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { parsePortlandGovList } from '../src/adapters/portland_gov.js';
import { parseJsonLdEvents } from '../src/adapters/jsonld.js';
import { parseOverpass } from '../src/adapters/osm_places.js';
import { parseBiblioCommons } from '../src/adapters/bibliocommons.js';

const src = { id: 't', name: 'Test', config: { site: 'https://example.org' } };

test('portland.gov list: date comes from URL, time and label from following text', () => {
  const html = `<article><h3><a href="/parks/events/2026/12/5/oaks-bottom-planting">Oaks Bottom Planting Event</a></h3>
    <div>10:00 am to 1:00 pm</div><div>Label: Volunteer event</div></article>
    <article><a href="https://www.portland.gov/parks/nature/events/2026/12/9/marquam-trail-work">Marquam Trail Work</a> 9:00 am to 12:00 pm</article>`;
  const ev = parsePortlandGovList(html, src);
  assert.equal(ev.length, 2);
  assert.equal(ev[0].start, '2026-12-05T10:00:00-08:00');
  assert.equal(ev[0].end, '2026-12-05T13:00:00-08:00');
  assert.deepEqual(ev[0].raw_categories, ['Volunteer event']);
  assert.equal(ev[1].url, 'https://www.portland.gov/parks/nature/events/2026/12/9/marquam-trail-work');
});

test('portland.gov list: "11:00 am to – 1:00 pm" times and the park in the title (Explore Your Park, Nov 2026)', () => {
  const html = `<article><a href="/parks/events/2026/11/23/explore-your-park-series-event-wallace-park">Explore Your Park Series Event at Wallace Park</a>
    <p>Join us this time at the playground at Wallace Park! November 23, 2026 11:00 am to – 1:00 pm</p></article>`;
  const [e] = parsePortlandGovList(html, src);
  assert.equal(e.start, '2026-11-23T11:00:00-08:00');
  assert.equal(e.end, '2026-11-23T13:00:00-08:00');
  assert.equal(e.all_day, false);
  assert.equal(e.venue_name, 'Wallace Park');
  assert.equal(e.address, 'Wallace Park, Portland, OR');
});

test('JSON-LD: finds Events inside @graph and ItemList, reads price and geo', () => {
  const html = `<script type="application/ld+json">${JSON.stringify({ '@graph': [
    { '@type': 'Event', name: 'Reptile Show', startDate: '2026-12-05T11:00:00', url: 'https://x.org/e/1', offers: { price: 0 }, location: { '@type': 'Place', name: 'Library', geo: { latitude: '45.5', longitude: '-122.7' } } },
    { '@type': 'WebSite', name: 'ignore me' }
  ] })}</script><script type="application/ld+json">{bad json</script>`;
  const ev = parseJsonLdEvents(html, src);
  assert.equal(ev.length, 1);
  assert.equal(ev[0].price_text, 'Free');
  assert.equal(ev[0].lat, 45.5);
  assert.equal(ev[0].start, '2026-12-05T11:00:00-08:00');
});

test('Overpass: uses center for ways, skips unnamed', () => {
  const p = parseOverpass({ elements: [
    { type: 'way', id: 5, center: { lat: 45.5, lon: -122.6 }, tags: { name: 'Big Park', leisure: 'nature_reserve' } },
    { type: 'node', id: 6, lat: 45.4, lon: -122.6, tags: { leisure: 'playground' } }
  ] }, src);
  assert.equal(p.length, 1);
  assert.equal(p[0].source_place_id, 'way/5');
});

test('BiblioCommons parser is defensive about missing fields', () => {
  const ev = parseBiblioCommons({ entities: { events: { e1: { id: 'e1', definition: { title: 'Toddler Time', start: '2026-12-03T10:00:00', branchLocationId: 'b1' } } }, locations: { b1: { name: 'Tigard', latitude: 45.4, longitude: -122.7 } } } }, src);
  assert.equal(ev[0].venue_name, 'Tigard');
  assert.equal(ev[0].start, '2026-12-03T10:00:00-08:00');
  assert.match(ev[0].url, /\/events\/e1$/, 'live data: the id is on the outer event, not definition');
  assert.deepEqual(parseBiblioCommons({}, src), []);
});

test('BiblioCommons: branch coordinates come from mapLocation.centrePoint (live WCCLS shape, Nov 2026)', () => {
  const tualatin = { id: '31', name: 'Tualatin Public Library', address: { country: 'US', zip: '97062', state: 'OR', city: 'Tualatin', street: 'SW Martinazzi Ave', number: '18878' }, mapLocation: { centrePoint: { lng: -122.75852450000002, lat: 45.3843112 }, isGeocoded: false } };
  const ev = parseBiblioCommons({ entities: { events: { e1: { id: 'e1', definition: { id: 'e1', title: 'Preschool Storytime', start: '2026-11-18T10:30', branchLocationId: '31' } } }, locations: { 31: tualatin } } }, src);
  assert.equal(ev[0].venue_name, 'Tualatin Public Library');
  assert.equal(ev[0].lat, 45.3843112);
  assert.equal(ev[0].lon, -122.75852450000002);
  assert.equal(ev[0].address, '18878 SW Martinazzi Ave, Tualatin, OR 97062');
  assert.equal(ev[0].cancelled, false);
  const pj = parseBiblioCommons({ entities: { events: { e2: { id: 'e2', definition: { id: 'e2', title: 'PJ Storytime - Cancelled', start: '2026-11-18T18:30', branchLocationId: '31' } } }, locations: { 31: tualatin } } }, src);
  assert.equal(pj[0].cancelled, true);
});

test('portland.gov list: each description stops at the next event (no bleed)', () => {
  const html = `<a href="/parks/events/2026/12/5/a-walk">A Walk</a> 10:00 am to 1:00 pm Label: Community event <p>Family fun in the park.</p>
    <a href="/parks/events/2026/12/6/b-meeting">B Meeting</a> 5:00 pm to 7:00 pm Label: Public meeting`;
  const [a, b] = parsePortlandGovList(html, src);
  assert.match(a.description, /Family fun/);
  assert.doesNotMatch(a.description, /Meeting/);
  assert.deepEqual(b.raw_categories, ['Public meeting']);
});

import { parsePortlandGovPrograms } from '../src/adapters/portland_gov_programs.js';
const progHtml = `<h2>North and Northeast Portland</h2><h3>Child with Adult</h3><table><tr><th>Class</th><th>Location</th><th>Register</th></tr><tr><td>Soccer</td><td>Peninsula Park Community Center</td><td><a href="https://anc.example/search?x=1&amp;y=2">Check availability</a></td></tr></table>
<h3>Adult</h3><table><tr><th>Class</th><th>Description</th><th>Location</th><th>Register</th></tr><tr><td>Pickleball</td><td>x</td><td>y</td><td><a href="/z">r</a></td></tr></table>
<h2>Southwest Portland</h2><h3>Youth</h3><table><tr><th>Class</th><th>Description</th><th>Location</th><th>Register</th></tr><tr><td>Tae Kwon Do</td><td>Martial arts</td><td>SW CC</td><td><a href="/reg">r</a></td></tr></table><h3>Intergenerational</h3><table><tr><th>Class</th></tr><tr><td>Walking</td></tr></table>`;
test('PP&R programs: region/age sections, adult + intergenerational skipped, tolerant of missing Description column', () => {
  const p = parsePortlandGovPrograms(progHtml, { id: 'x' });
  assert.deepEqual(p.map((x) => x.name), ['Soccer', 'Tae Kwon Do']);
  assert.deepEqual(p[0].regions, ['north-east']);
  assert.deepEqual([p[0].age_min, p[0].age_max], [0, 5]);
  assert.equal(p[0].url, 'https://anc.example/search?x=1&y=2');
  assert.deepEqual(p[1].regions, ['westside']);
  assert.deepEqual([p[1].age_min, p[1].age_max], [6, 12]);
});

test('portland.gov events: exclude_labels drops volunteer/meeting rows at the source', async () => {
  const { fetchPortlandGov } = await import('../src/adapters/portland_gov.js');
  const html = `<a href="/parks/events/2026/12/5/a">Work Day</a> 9:00 am to 11:00 am Label: Volunteer event
    <a href="/parks/events/2026/12/6/b">Lantern Walk</a> 4:00 pm to 5:00 pm Label: Community event`;
  const fetchImpl = async () => ({ ok: true, status: 200, text: async () => html });
  const out = await fetchPortlandGov({ id: 't', config: { url: 'https://www.portland.gov/parks/events', max_pages: 1, exclude_labels: ['Volunteer event'] } }, { http: { fetchImpl, cacheDir: '/tmp/lo-x', minGapMs: 0, ttlMs: 0 } });
  assert.deepEqual(out.map((e) => e.title), ['Lantern Walk']);
});

import { exploreFor } from '../src/adapters/osm_places.js';
test('OSM features map to "More to explore" pills', () => {
  assert.deepEqual(exploreFor({ leisure: 'playground' }), ['playgrounds']);
  assert.deepEqual(exploreFor({ leisure: 'playground', indoor: 'yes' }), ['indoor_play']);
  assert.deepEqual(exploreFor({ leisure: 'indoor_play' }), ['indoor_play']);
  // Play spaces tagged as something else (owner, Nov 2026)
  assert.deepEqual(exploreFor({ shop: 'yes', name: 'Wiggle Room' }), ['indoor_play']);
  assert.deepEqual(exploreFor({ amenity: 'restaurant', name: 'Playdate PDX' }), ['indoor_play']);
  assert.deepEqual(exploreFor({ amenity: 'cafe', name: 'Greatroom Play & Cafe' }), ['indoor_play']);
  assert.deepEqual(exploreFor({ amenity: 'kindergarten', name: 'Sunshine Play School' }), [], 'preschools are not play spaces');
  assert.deepEqual(exploreFor({ shop: 'sports', name: 'Play It Again Sports' }), [], 'a name with play in it is not enough');
  assert.deepEqual(exploreFor({ tourism: 'zoo' }), ['nature']);
  assert.deepEqual(exploreFor({ tourism: 'museum', museum: 'art' }), ['art']);
  assert.deepEqual(exploreFor({ tourism: 'museum', museum: 'children' }), ['science']);
  assert.deepEqual(exploreFor({ tourism: 'museum', museum: 'railway' }), ['trains_planes']);
  assert.deepEqual(exploreFor({ tourism: 'museum', museum: 'local' }), ['history']);
  assert.deepEqual(exploreFor({ tourism: 'museum', name: 'Sherwood Heritage Center' }), ['history'], 'untyped museum: history by default');
  assert.deepEqual(exploreFor({ tourism: 'museum', name: 'Depot Rail Museum' }), ['trains_planes']);
  assert.deepEqual(exploreFor({ tourism: 'museum', name: 'Play Street Museum' }), ['indoor_play']);
  assert.deepEqual(exploreFor({ tourism: 'museum', name: 'Vintage Tek' }), ['science']);
  assert.deepEqual(exploreFor({ leisure: 'playground', name: "McDonald's PlayPlace", access: 'customers' }), ['indoor_play'], 'not a public playground');
  assert.deepEqual(exploreFor({ leisure: 'playground', access: 'private' }), [], 'HOA playground left out');
  assert.deepEqual(exploreFor({ leisure: 'sports_centre', sport: 'gymnastics' }), ['gymnastics']);
  assert.deepEqual(exploreFor({ leisure: 'sports_centre', sport: 'cheerleading;gymnastics' }), ['gymnastics']);
  assert.deepEqual(exploreFor({ leisure: 'nature_reserve' }), [], 'not every reserve is stroller friendly');
});

test('curated places: valid explore ids, real coordinates, and every pill but none has something', () => {
  const vocab = JSON.parse(readFileSync('config/vocab.json', 'utf8'));
  const ids = new Set(vocab.explore.map((x) => x.id));
  const seed = JSON.parse(readFileSync('config/places.seed.json', 'utf8'));
  for (const p of seed) {
    for (const e of p.explore || []) assert.ok(ids.has(e), `${p.name}: ${e}`);
    assert.ok(Number.isFinite(p.lat) && Number.isFinite(p.lon), p.name);
    assert.ok(!/verify/i.test(p.address || ''), `${p.name} still has a placeholder address`);
  }
  for (const id of ids) if (!vocab.explore.find((x) => x.id === id).soon) assert.ok(seed.some((p) => (p.explore || []).includes(id)) || id === 'playgrounds' || id === 'science' || id === 'art', `curated coverage for ${id}`);
});

import { parseOverpass as po } from '../src/adapters/osm_places.js';
test('unnamed playgrounds are named after their park, one per park', () => {
  const park = (id, name, b, extra = {}) => ({ type: 'way', id, tags: { leisure: 'park', name, ...extra }, bounds: b });
  const els = [
    park(1, 'Irving Park', { minlat: 45.540, minlon: -122.660, maxlat: 45.546, maxlon: -122.650 }, { wikidata: 'Q6074' }),
    park(2, 'Big Regional Park', { minlat: 45.50, minlon: -122.70, maxlat: 45.60, maxlon: -122.60 }),
    park(3, 'Gabriel Park', { minlat: 45.474, minlon: -122.726, maxlat: 45.482, maxlon: -122.716 }),
    { type: 'node', id: 9, lat: 45.5431, lon: -122.6551, tags: { leisure: 'playground', access: 'private' } }, // private: doesn't claim Irving
    { type: 'node', id: 10, lat: 45.543, lon: -122.655, tags: { leisure: 'playground' } }, // inside Irving (smallest box wins)
    { type: 'node', id: 11, lat: 45.544, lon: -122.656, tags: { leisure: 'playground' } }, // second one in Irving: skipped
    { type: 'node', id: 12, lat: 45.478, lon: -122.721, tags: { leisure: 'playground' } }, // Gabriel already has a named one
    { type: 'node', id: 13, lat: 45.479, lon: -122.721, tags: { leisure: 'playground', name: 'Gabriel Park Playground' } },
    { type: 'node', id: 14, lat: 45.300, lon: -122.900, tags: { leisure: 'playground' } }, // in no park: no name, dropped
    { type: 'node', id: 15, lat: 45.545, lon: -122.652, tags: { leisure: 'playground', access: 'private' } }
  ];
  const out = po({ elements: els }, { id: 'osm' });
  const names = out.map((p) => p.name).sort();
  assert.deepEqual(names, ['Gabriel Park Playground', 'Irving Park playground']);
  const irving = out.find((p) => p.name === 'Irving Park playground');
  assert.deepEqual(irving.explore, ['playgrounds']);
  assert.equal(irving.wikidata, 'Q6074', "the park's photo can be the card banner");
  assert.ok(!out.some((p) => p.kind === 'park'), 'parks themselves are not listed');
});

test('place overrides: valid JSON keyed by place id, https links only', () => {
  const o = JSON.parse(readFileSync('config/place_overrides.json', 'utf8'));
  for (const [id, v] of Object.entries(o)) {
    if (id.startsWith('_')) continue;
    assert.match(id, /^(osm-(node|way|relation)-\d+|seed-[a-z0-9-]+)$/, id);
    if (v.url) assert.match(v.url, /^https:\/\//, id);
  }
});

test('curated events seed: runs expand to one listing per day, in Portland time', async () => {
  const { expandSeed, runDates, portlandOffset } = await import('../src/adapters/manual.js');
  assert.equal(portlandOffset('2026-12-01'), '-08:00');
  assert.equal(portlandOffset('2026-07-01'), '-07:00');
  assert.deepEqual(runDates({ from: '2026-11-27', to: '2026-12-06', days: ['fri', 'sat', 'sun'], except: ['2026-11-28'] }), ['2026-11-27', '2026-11-29', '2026-12-04', '2026-12-05', '2026-12-06']);
  const out = expandSeed([{ id: 'x', title: 'Lights', runs: [{ dates: ['2026-12-15'], start: '18:00', end: '22:00', note: 'Walk-only night.' }], interests: ['holidays'], description: 'A street.' }], 'manual');
  assert.equal(out.length, 1);
  assert.equal(out[0].start, '2026-12-15T18:00:00-08:00');
  assert.equal(out[0].end, '2026-12-15T22:00:00-08:00');
  assert.equal(out[0].description, 'Walk-only night. A street.');
  assert.equal(out[0].source_event_id, 'x-2026-12-15');
  assert.equal(out[0].interests, undefined);
  // the real seed parses and every entry has a title, a place, and at least one date
  const seed = JSON.parse(readFileSync('config/events.seed.json', 'utf8'));
  for (const e of expandSeed(seed, 'manual')) { assert.ok(e.title && e.start && e.lat && e.lon, e.title); }
});

test('ActiveNet (PP&R registration) classes: ages, days, times, fee, openings, kind', async () => {
  const { parseActiveNet, parseTimeRange, kindOf } = await import('../src/adapters/activenet.js');
  const item = (o) => ({ id: 1, name: 'X', ages: '', age_min_year: 0, age_min_month: 0, age_max_year: 0, age_max_month: 0, date_range: '', date_range_start: '2026-11-03', date_range_end: '2026-12-10', time_range: '', days_of_week: '', location: { label: 'N/A' }, fee: { label: '' }, total_open: 10, openings: '5', already_enrolled: 5, allow_drop_in_reg: false, only_one_day: false, detail_url: 'https://apm.activecommunities.com/x', enroll_now: { href: 'https://anc.apm.activecommunities.com/e' }, desc: '<p>Hi</p>', ...o });
  const json = { headers: { response_code: '0000', page_info: { total_page: 1 } }, body: { activity_items: [
    item({ id: 1, name: 'MDCC - Starfish', ages: 'At least 1&#189; but less than 3', age_min_year: 1, age_min_month: 6, age_max_year: 3, time_range: '9:25 AM - 9:55 AM', days_of_week: 'Tue,Thu', location: { label: 'Matt Dishman Indoor Pool' }, fee: { label: 'View fee details' } }),
    item({ id: 2, name: 'Dance - Movement Explorations', ages: 'At least 6 but less than 10', age_min_year: 6, age_max_year: 10, time_range: '5:15 PM - 6:00 PM', days_of_week: 'Mon', location: { label: 'Multnomah Arts Ctr' }, fee: { label: '$121.00' }, openings: '1' }),
    item({ id: 3, name: 'Music - School Year Private Lessons', ages: '5 and up', age_min_year: 5, total_open: -1, openings: 'Unlimited', fee: { label: 'Free' } })
  ] } };
  const [swim, dance, lessons] = parseActiveNet(json, { id: 'pp', name: 'PP&R', config: {} });
  assert.equal(swim.name, 'Starfish');
  assert.equal(swim.kind, 'swim', 'a class at a pool is swim');
  assert.equal(swim.ages_text, 'At least 1½ but less than 3');
  assert.equal(swim.age_min, 1.5); assert.equal(swim.age_max, 2);
  assert.deepEqual(swim.days, ['Tue', 'Thu']);
  assert.equal(swim.start_min, 565); assert.equal(swim.end_min, 595);
  assert.equal(swim.price, null);
  assert.equal(dance.venue, 'Multnomah Arts Center');
  assert.equal(dance.price, 121); assert.equal(dance.openings, 1); assert.equal(dance.kind, 'dance');
  assert.equal(lessons.unlimited, true); assert.equal(lessons.openings, null); assert.equal(lessons.free, true); assert.equal(lessons.age_max, null);
  assert.deepEqual(parseTimeRange('12:00 PM - 12:30 AM'), [720, 30]);
  assert.equal(kindOf('Tae Kwon Do - Beginning'), 'sports');
  assert.equal(kindOf('PreBallet'), 'dance');
  const { venueQuery } = await import('../src/adapters/activenet.js');
  assert.equal(venueQuery('Mt Scott Indoor Pool'), 'Mt Scott Community Center');
  assert.equal(venueQuery('Roller Rink'), null);
  assert.equal(venueQuery('Academy of Ballet & Dance Arts, 311 B Avenue, Suite Z, Lake Oswego, OR 97034'), '311 B Avenue');
  assert.equal(venueQuery('Lake Oswego Recreation & Aquatic Center Gymnasium', { 'Lake Oswego Recreation & Aquatic Center': '17525 Stafford Rd' }), '17525 Stafford Rd');
  const { isAdultOnly } = await import('../src/adapters/activenet.js');
  assert.equal(isAdultOnly({ full_name: 'Independent Workout Time; ACC', age_min: 12, age_max: null }), true);
  assert.equal(isAdultOnly({ full_name: 'Mah-Jongg Tuesday; ACC', age_min: 0, age_max: null, venue: 'Adult Community Center' }), true);
  assert.equal(isAdultOnly({ full_name: 'Parent & Me Art', age_min: 2, age_max: 5 }), false);
});

test('CapturePoint (Tualatin Parks & Rec) catalog: kids groups only, ages, dates, venue, partner programs, full/past/teen dropped', async () => {
  const { fetchCapturePoint, parseGroups } = await import('../src/adapters/capturepoint.js');
  const { capturePointFixture } = await import('../src/offline.js');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const future = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  const venue = { loc: 'Van Raden Community Center/Main Room', addr: '8509 SW Tualatin Rd, Tualatin , OR 97062' };
  const cp = capturePointFixture([
    { id: 1, title: 'Winter Break Camp I', desc: 'Games and crafts.', ...venue, ages: [5, 11], days: 'Mon Tue Wed', hours: '8:00 AM-4:00 PM', event: [future(10), future(12)], price: '$225.00', spots: 12 },
    { id: 2, title: 'Boots and Bowties Family Dance', desc: 'Live DJ.', loc: 'Juanita Pohl Center/Full Dining Room', addr: '8513 SW Tualatin Rd, Tualatin , OR 97062', ages: [1, 100], days: 'Sat', hours: '6:30 PM-8:30 PM', event: future(20), price: '$20.00', spots: 112 },
    { id: 3, title: 'Play-Well LEGO Challenge', desc: 'Fri. 1/15 | 9am-12pm | Van Raden Community Center | Ages 7-12 | $40', event: future(30), website: 'https://play-well.example/reg/1' },
    { id: 4, title: 'Full Class', desc: 'x', ...venue, ages: [3, 5], days: 'Tue', hours: '9:00 AM-10:00 AM', event: [future(5), future(40)], price: '$90.00', full: true },
    { id: 5, title: 'Last Season Class', desc: 'x', ...venue, ages: [3, 5], days: 'Tue', hours: '9:00 AM-10:00 AM', event: [future(-60), future(-2)], price: '$90.00' },
    { id: 6, title: 'Junk Journal Club', desc: 'Teen class.', ...venue, ages: [13, 18], days: 'Fri', hours: '10:00 AM-1:00 PM', event: future(9), price: '$45.00' }
  ]);
  assert.deepEqual(parseGroups(cp.page).map((g) => g.name), ['Adult Trips & Travel', "Children's Activities", 'Teen Program', 'Family Activities']);
  const posts = [];
  const fetchImpl = async (url, init = {}) => {
    if (init.method === 'POST') posts.push({ url, body: init.body, xhr: init.headers['x-requested-with'] });
    const text = url.includes('cat_program_list.cfm') ? cp.page : url.includes('get_program_filtered_id_list') ? cp.ids : cp.list;
    return { ok: true, status: 200, text: async () => text };
  };
  const src = { id: 'tu', name: 'Tualatin', config: { season_ids: [1], provider: 'Tualatin Parks & Recreation' } };
  const out = await fetchCapturePoint(src, { http: { fetchImpl, cacheDir: mkdtempSync(join(tmpdir(), 'cp-')), minGapMs: 0 } });
  const groups = JSON.parse(posts[0].body).filter((f) => f.name === 'program_group').map((f) => f.value);
  assert.deepEqual(groups, ['2811', '2829'], 'adult and teen groups are left out');
  assert.ok(posts.every((p) => p.xhr === 'XMLHttpRequest'));
  assert.deepEqual(out.map((c) => c.name), ['Winter Break Camp I', 'Boots and Bowties Family Dance', 'Play-Well LEGO Challenge']);
  const [camp, dance, lego] = out;
  assert.equal(camp.venue, 'Van Raden Community Center, 8509 SW Tualatin Rd');
  assert.equal(camp.venue_short, 'Van Raden Community Center');
  assert.deepEqual(camp.days, ['Mon', 'Tue', 'Wed']);
  assert.equal(camp.start_min, 480); assert.equal(camp.end_min, 960);
  assert.equal(camp.price, 225); assert.equal(camp.openings, 12); assert.equal(camp.kind, 'camp');
  assert.equal(camp.age_min, 5); assert.equal(camp.age_max, 11);
  assert.equal(dance.age_max, null, '1-100 means all ages'); assert.equal(dance.one_day, true); assert.equal(dance.days.length, 1);
  assert.equal(lego.venue, 'Van Raden Community Center', 'partner programs name the venue in their text');
  assert.equal(lego.age_min, 7); assert.equal(lego.age_max, 12);
  assert.equal(lego.start_min, 540); assert.equal(lego.price, 40);
  assert.equal(lego.register_url, 'https://play-well.example/reg/1');
  assert.match(lego.url, /cat_program_list_detail\.cfm\?season_id=1&program_id=3/);
});

test('Locable calendar (Downtown Hillsboro): list cards + event microdata (venue, address, end time, price)', async () => {
  const { fetchLocableEvents, locableDate, locableTime } = await import('../src/adapters/locable_events.js');
  const { locableFixture } = await import('../src/offline.js');
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  assert.equal(locableDate('Dec 01, 2026, 5:00 PM PDT'), '2026-12-01');
  assert.equal(locableTime('Dec 01, 2026, 5:00 PM PDT'), '17:00');
  const fx = locableFixture([
    { id: 620146, title: 'Hillsboro Holly Days Celebration - Santa @ HART', date: '2026-11-21', start: '2:00 PM', end: '7:00 PM', venue: "Hillsboro Artists&#39; Regional Theatre (HART)", address: '185 SE Washington St., Hillsboro, OR 97123', price: 'Free', desc: 'Santa photos 2-5pm, then the tree lighting at 6p.' },
    { id: 665469, title: 'HILLSBORO ART WALK', date: '2026-12-01', start: '5:00 PM', end: '8:00 PM', venue: 'Downtown Hillsboro Main Street', address: '150 East Main Street, Hillsboro, OR 97123', desc: 'First Tuesday art walk.' },
    { id: 700000, title: 'Far Future Thing', date: '2027-06-01', start: '5:00 PM', end: '8:00 PM', venue: 'X', address: 'Y', desc: 'z' }
  ]);
  const fetchImpl = async (url) => ({ ok: true, status: 200, text: async () => (url.includes('/community-calendar/') ? (url.includes('?page=') ? '' : fx.list) : fx.pages[new URL(url).pathname] || '') });
  const src = { id: 'dh', config: { site: 'https://www.downtownhillsboro.org', town: 'Hillsboro, OR', fallback_venue: { name: 'Downtown Hillsboro', lat: 45.52, lon: -122.99 } } };
  const out = await fetchLocableEvents(src, { today: '2026-11-20', horizonDays: 60, http: { fetchImpl, cacheDir: mkdtempSync(join(tmpdir(), 'loc-')), minGapMs: 0 } });
  assert.equal(out.length, 2, 'past the horizon is left out');
  const [holly, walk] = out;
  assert.equal(holly.start, '2026-11-21T14:00:00-08:00');
  assert.equal(holly.end, '2026-11-21T19:00:00-08:00');
  assert.equal(holly.venue_name, "Hillsboro Artists' Regional Theatre (HART)");
  assert.equal(holly.address, '185 SE Washington St, Hillsboro, OR 97123');
  assert.equal(holly.price_text, 'Free');
  assert.match(holly.description, /tree lighting/);
  assert.equal(holly.source_event_id, '620146');
  assert.equal(walk.start, '2026-12-01T17:00:00-08:00', 'a wrong PDT label is read as Portland time');
});

test('Squarespace events (Christmas Ships): Portland times, body text, borrowed and doubtful locations', async () => {
  const { parseSquarespaceEvents, portlandIso } = await import('../src/adapters/squarespace_events.js');
  assert.equal(portlandIso(Date.parse('2026-12-09T03:00:00Z')), '2026-12-08T19:00:00-08:00');
  const loc = (addressTitle, mapLat, mapLng, addressLine1 = '1 Main St') => ({ addressTitle, addressLine1, addressLine2: 'Portland, OR, 97201', mapLat, mapLng });
  const json = { upcoming: [
    { id: 'a', title: 'Willamette Fleet: Riverplace Marina to Milwaukie ', fullUrl: '/parade-schedule/a', startDate: Date.parse('2026-12-09T03:00:00Z'), endDate: Date.parse('2026-12-09T05:00:00Z'), body: '<p>7:00PM - Fleet assembles.</p><style>.x{}</style><p>Outdoor viewing:</p><p>Milwaukie Bay Park</p>#block-abc { --x: 1 }', location: loc('Riverplace Marina', 45.5094, -122.6728) },
    { id: 'b', title: 'Willamette Fleet: Riverplace Marina to Johns Landing', fullUrl: '/parade-schedule/b', startDate: Date.parse('2026-12-10T03:00:00Z'), body: '', location: { addressTitle: '', mapLat: 40.7207559, mapLng: -74.0007613 } },
    { id: 'c', title: 'Santa Escort to Vancouver Waterfront', fullUrl: '/parade-schedule/c', startDate: Date.parse('2026-11-28T00:00:00Z'), body: '', location: loc('Grant Street Pier', 45.5988, -122.6132, '115 SE Columbia Way') },
    { id: 'd', title: 'Gleason Boat Ramp to Vancouver', fullUrl: '/parade-schedule/d', startDate: Date.parse('2026-12-04T03:00:00Z'), body: '', location: loc('M. James Gleason Boat Ramp', 45.5988, -122.6132, '4325 NE Marine Dr') }
  ] };
  const src = { id: 'cs', config: { site: 'https://www.christmasships.org', title_prefix: 'Christmas Ships: ', title_replace: [['^(Willamette) Fleet: ', '$1 Fleet, ']] } };
  const [a, b, c, d] = parseSquarespaceEvents(json, src);
  assert.equal(a.title, 'Christmas Ships: Willamette Fleet, Riverplace Marina to Milwaukie');
  assert.equal(a.start, '2026-12-08T19:00:00-08:00'); assert.equal(a.end, '2026-12-08T21:00:00-08:00');
  assert.equal(a.description, '7:00PM - Fleet assembles. · Outdoor viewing: · Milwaukie Bay Park');
  assert.equal(a.url, 'https://www.christmasships.org/parade-schedule/a');
  assert.equal(a.lat, 45.5094);
  assert.equal(b.venue_name, 'Riverplace Marina', 'no location: borrowed from the place named in the title');
  assert.equal(b.lat, 45.5094);
  assert.equal(c.lat, null, 'two places sharing one map point: geocode the address instead');
  assert.equal(c.address, '115 SE Columbia Way, Portland, OR, 97201');
  assert.equal(d.lat, null);
});

test('Withfriends shop events (Literacy Kid Lounge): Portland times, price, shop address, description', async () => {
  const { parseWithfriendsEvents, eventDescription } = await import('../src/adapters/withfriends_events.js');
  const json = { data: { business: { id: '27071850', events: [
    { id: '31827963', name: 'Noon Years Eve Party', startTime: '2026-12-31 10:30:00', endTime: '2026-12-31 12:30:00', publicPresentation: { calendarPrice: '$15', freeEvent: false, categoryLabel: 'Other', imageUrl: 'https://ucarecdn.com/x/', actionUrl: '/event/31827963/Noon_Years_Eve_Party' } },
    { id: '2', name: 'Free Playgroup', startTime: '2027-04-01 09:00:00', endTime: null, publicPresentation: { calendarPrice: '$0', freeEvent: true, categoryLabel: 'Kids', actionUrl: '/event/2/x' } },
    { id: '3', name: 'No date', startTime: null, publicPresentation: {} }
  ] } } };
  const src = { id: 'lkl', config: { venue: { name: 'Literacy Kid Lounge + Bookshop', address: '2200 SE Oak Grove Blvd, Oak Grove, OR 97267', lat: 45.41573, lon: -122.6401 } } };
  const desc = eventDescription('<style>.x{}</style><div class="wf-event-description">\n<p>Join us to ring in the new year.</p><p><strong>Noisemaker crafts</strong></p></div><a>map</a>');
  assert.equal(desc, 'Join us to ring in the new year. · Noisemaker crafts');
  const [a, b, ...rest] = parseWithfriendsEvents(json, src, { 31827963: desc });
  assert.equal(rest.length, 0, 'an event with no start time is dropped');
  assert.equal(a.start, '2026-12-31T10:30:00-08:00'); assert.equal(a.end, '2026-12-31T12:30:00-08:00');
  assert.equal(a.url, 'https://withfriends.co/event/31827963/Noon_Years_Eve_Party');
  assert.equal(a.price_text, '$15'); assert.equal(a.lat, 45.41573); assert.equal(a.venue_name, 'Literacy Kid Lounge + Bookshop');
  assert.deepEqual(a.raw_categories, [], '"Other" is no category');
  assert.equal(a.description, desc);
  assert.equal(b.start, '2027-04-01T09:00:00-07:00', 'daylight time after March');
  assert.equal(b.price_text, 'Free'); assert.deepEqual(b.raw_categories, ['Kids']);
});
