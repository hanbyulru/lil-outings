// The Little Gym camps (owner, Dec 2026: "they have camps the next two weeks"). Each location's camps page
// (thelittlegym.com/<state>-<town>/camps/) carries its camp calendar as JSON for the page's popups:
//   window.UC_Season_Camps = [{ eventName, ageRange: "3 - 12 years", description, startDate, endDate,
//                               sessions: [{ sessionName, date, startTime: "13:00:00", endTime, price, spotsAvailable }] }]
// One camp row per event (most are single days with one or two sessions). Used by src/camps.js, not the events feed.
import { politeFetch } from '../lib/http.js';

const hm = (t) => { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };
const clock = (min) => { if (min == null) return ''; const h = Math.floor(min / 60), m = min % 60; return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };

/** The camps in one location's page; [] when the page has none (or no calendar data). */
export function parseLittleGym(html) {
  const m = String(html).match(/UC_Season_Camps\s*=\s*(\[[\s\S]*?\]);\s*(?:\n|<\/script>)/);
  if (!m) return [];
  let list;
  try { list = JSON.parse(m[1]); } catch { return []; }
  return list.filter((c) => c && c.eventName && !c.isPast).map((c) => {
    const ages = String(c.ageRange || '').match(/(\d+)\s*-\s*(\d+)/);
    const sessions = (c.sessions || []).map((s) => ({ date: s.date || c.startDate, start_min: hm(s.startTime), end_min: hm(s.endTime), price: typeof s.price === 'number' ? s.price : null, spots: typeof s.spotsAvailable === 'number' ? s.spotsAvailable : null, name: s.sessionName || '' }));
    return {
      name: String(c.eventName).trim(), description: String(c.description || '').trim(),
      ages_text: c.ageRange ? `Ages ${String(c.ageRange).replace(/\s*years?/i, '').trim()}` : '',
      age_min: ages ? Number(ages[1]) : null, age_max: ages ? Number(ages[2]) : null,
      start: c.startDate, end: c.endDate || c.startDate, sessions
    };
  }).filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.start || ''));
}

/** Camp rows (src/camps.js shape) for one source's locations. */
export async function fetchLittleGymCamps(src, { http }) {
  const out = [];
  for (const loc of src.locations || []) {
    const url = `https://www.thelittlegym.com/${loc.slug}/camps/`;
    const html = await politeFetch(url, http);
    for (const c of parseLittleGym(html)) {
      const prices = [...new Set(c.sessions.map((s) => s.price).filter((p) => p != null))];
      const spots = c.sessions.map((s) => s.spots).filter((s) => s != null);
      const times = c.sessions.map((s) => `${clock(s.start_min)}–${clock(s.end_min)}`).filter((x) => x !== '–');
      out.push({
        id: `${src.id}:${loc.slug}:${c.start}:${c.name}:${c.sessions[0]?.start_min ?? ''}`.toLowerCase().replace(/[^a-z0-9:-]+/g, '-'),
        provider: loc.name || src.provider, name: c.name, url, kind: src.kind || 'sports', description: c.description,
        sessions: [{ start: c.start, end: c.end }], hours: times.join(', '),
        ages_text: c.ages_text, age_min: c.age_min, age_max: c.age_max,
        price_text: prices.length ? `$${prices.join(' / $')} a session` : '', price: prices.length ? Math.min(...prices) : null,
        openings: spots.length ? spots.reduce((a, b) => a + b, 0) : null, venue: loc.venue || '', districts: loc.district ? [loc.district] : []
      });
    }
  }
  return out;
}
