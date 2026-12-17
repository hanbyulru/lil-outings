// The Camps page's calendar (owner, Dec 2026): one week at a time, by the hour. Layout only (no DOM, no Node APIs), so it
// runs in the browser and in tests. Camps come from data/camps.json (src/camps.js publicCamps).

const DAY_MS = 864e5;
const day = (d) => Date.parse(`${d}T12:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const dow = (d) => new Date(`${d}T12:00:00Z`).getUTCDay();

/** The season's weeks, Monday to Friday: [{ monday, days: [{ date, closed }], open: [dates] }], weeks with no open day dropped. */
export function campWeeks(season) {
  if (!season) return [];
  const closed = season.closed_days || {};
  const isClosed = (d) => (Array.isArray(closed) ? (closed.includes(d) ? 'Closed' : null) : closed[d] || null);
  const weeks = [];
  let t = day(season.start);
  t -= ((dow(season.start) + 6) % 7) * DAY_MS; // back to Monday
  for (; t <= day(season.end); t += 7 * DAY_MS) {
    const days = [0, 1, 2, 3, 4].map((i) => iso(t + i * DAY_MS)).map((date) => ({ date, closed: date < season.start || date > season.end ? 'Not on break' : isClosed(date) }));
    const open = days.filter((d) => !d.closed).map((d) => d.date);
    if (open.length) weeks.push({ monday: iso(t), days, open });
  }
  return weeks;
}

/** The hours the calendar shows: from the earliest start to the latest end (whole hours), at least 9am to 3pm. */
export function hourRange(camps) {
  const timed = camps.filter((c) => c.start_min != null && c.end_min != null);
  if (!timed.length) return [8, 17];
  const lo = Math.floor(Math.min(540, ...timed.map((c) => c.start_min)) / 60);
  const hi = Math.ceil(Math.max(900, ...timed.map((c) => c.end_min)) / 60);
  return [Math.max(6, lo), Math.min(21, hi)];
}

/**
 * One day's camps as calendar blocks. Camps with similar hours (start and end within an hour of the band's first camp)
 * share a block, so a busy day reads as a few blocks ("Full day · 9 camps") instead of a dozen slivers. Overlapping
 * blocks sit side by side in lanes. Camps without clear hours go to `untimed` (the "Hours vary" row).
 * -> { bands: [{ key, start, end, camps, lane, lanes }], untimed: [camps] }
 */
export function dayBands(camps, date, slack = 60) {
  const today = camps.filter((c) => c.dates.includes(date));
  const untimed = today.filter((c) => c.start_min == null || c.end_min == null);
  const timed = today.filter((c) => c.start_min != null && c.end_min != null).sort((a, b) => a.start_min - b.start_min || b.end_min - a.end_min);
  const bands = [];
  for (const c of timed) {
    const b = bands.find((x) => Math.abs(x.first[0] - c.start_min) <= slack && Math.abs(x.first[1] - c.end_min) <= slack);
    if (b) { b.camps.push(c); b.start = Math.min(b.start, c.start_min); b.end = Math.max(b.end, c.end_min); }
    else bands.push({ first: [c.start_min, c.end_min], start: c.start_min, end: c.end_min, camps: [c] });
  }
  bands.sort((a, b) => a.start - b.start || b.end - a.end);
  // Lanes: blocks that overlap in time share the width of their cluster.
  let cluster = [], clusterEnd = -1;
  const close = () => { const n = Math.max(...cluster.map((b) => b.lane)) + 1; for (const b of cluster) b.lanes = n; cluster = []; };
  for (const b of bands) {
    if (cluster.length && b.start >= clusterEnd) close();
    const ends = [];
    for (const o of cluster) ends[o.lane] = Math.max(ends[o.lane] ?? -1, o.end);
    let lane = 0;
    while (ends[lane] != null && ends[lane] > b.start) lane++;
    b.lane = lane;
    cluster.push(b);
    clusterEnd = Math.max(clusterEnd, b.end);
  }
  if (cluster.length) close();
  return { bands: bands.map(({ start, end, camps: cs, lane, lanes }) => ({ key: `${date}|${start}|${end}`, start, end, camps: cs, lane, lanes })), untimed };
}

/** "9am", "8:30am", "12pm" */
export const hourLabel = (m, ampm = true) => {
  const h = Math.floor(m / 60), mm = m % 60, h12 = ((h + 11) % 12) + 1;
  return `${h12}${mm ? `:${String(mm).padStart(2, '0')}` : ''}${ampm ? (h < 12 ? 'am' : 'pm') : ''}`;
};
/** "9am–3pm", "8:30–11:30am" (one am/pm when both ends share it). */
export const spanLabel = (a, b) => ((a < 720) === (b < 720) ? `${hourLabel(a, false)}–${hourLabel(b)}` : `${hourLabel(a)}–${hourLabel(b)}`);
