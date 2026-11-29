/**
 * "Add to calendar" links for one event (owner, Nov 2026: accounts plan, Phase 0). No account or server needed:
 * Google Calendar opens prefilled from a link; Apple Calendar and Outlook take an .ics file built in the browser.
 * Works from a full event or from a saved snapshot (title, start, end, all_day, date, venue_name, address, url).
 * No browser or Node APIs here, so the test suite can import it.
 */
const pad = (n) => String(n).padStart(2, '0');
/** "2026-12-08T19:00:00-08:00" -> "20261209T030000Z" (UTC, the form both Google and .ics accept). */
export function utcStamp(iso) {
  const d = new Date(iso);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
const ymd = (date) => date.replace(/-/g, '');
const nextDay = (date) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10); };
const timed = (e) => !e.all_day && /T\d\d:\d\d/.test(e.start || '');
/** Start and end: a timed event with no end gets an hour; an all-day one covers its day. */
function span(e) {
  if (!timed(e)) { const day = e.date || String(e.start || '').slice(0, 10); return { allDay: true, start: ymd(day), end: ymd(nextDay(day)) }; }
  const end = e.end && /T\d\d:\d\d/.test(e.end) && new Date(e.end) > new Date(e.start) ? e.end : new Date(new Date(e.start).getTime() + 3600e3).toISOString();
  return { allDay: false, start: utcStamp(e.start), end: utcStamp(end) };
}
const where = (e) => [e.venue_name, e.address].filter(Boolean).filter((x, i, a) => i === 0 || !a[0].includes(x)).join(', ');
const about = (e) => [e.description ? String(e.description).slice(0, 400) : '', e.url ? `Details: ${e.url}` : '', 'Found on Lil\u2019 Outings (liloutings.com). Check the details link before you go.'].filter(Boolean).join('\n\n');

export function googleCalendarUrl(e) {
  const s = span(e);
  const q = new URLSearchParams({ action: 'TEMPLATE', text: e.title || '', dates: `${s.start}/${s.end}`, details: about(e), location: where(e) });
  if (!s.allDay) q.set('ctz', 'America/Los_Angeles');
  return `https://calendar.google.com/calendar/render?${q}`;
}

/** iCalendar text escaping, and lines folded at 75 octets as the spec asks. */
const esc = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
function fold(line) {
  const out = []; let cur = '';
  for (const ch of line) { if (new TextEncoder().encode(cur + ch).length > 75) { out.push(cur); cur = ' ' + ch; } else cur += ch; }
  return [...out, cur].join('\r\n');
}
export function icsText(e, now = new Date()) {
  const s = span(e);
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Lil Outings//liloutings.com//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
    'BEGIN:VEVENT', `UID:${e.id || utcStamp(e.start || now)}@liloutings.com`, `DTSTAMP:${utcStamp(now)}`,
    s.allDay ? `DTSTART;VALUE=DATE:${s.start}` : `DTSTART:${s.start}`, s.allDay ? `DTEND;VALUE=DATE:${s.end}` : `DTEND:${s.end}`,
    `SUMMARY:${esc(e.title)}`, where(e) ? `LOCATION:${esc(where(e))}` : '', `DESCRIPTION:${esc(about(e))}`, e.url ? `URL:${e.url}` : '',
    'END:VEVENT', 'END:VCALENDAR'
  ].filter(Boolean);
  return lines.map(fold).join('\r\n') + '\r\n';
}
