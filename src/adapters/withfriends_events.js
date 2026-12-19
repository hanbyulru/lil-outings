import { politeFetch } from '../lib/http.js';
import { htmlToText } from '../lib/html.js';
import { withOffset, portlandDate, addDays } from '../lib/time.js';

/**
 * Withfriends shops (verified Dec 2026: Literacy Kid Lounge + Bookshop, withfriends.co/literacy_kid_lounge_and_bookshop).
 * The shop's Events tab is a React page fed by Withfriends' public GraphQL API (the same query the page sends):
 *   business(id) { events(upcoming, fromToday, published, publicOnly) { id name startTime endTime
 *     publicPresentation { calendarPrice freeEvent locationLabel categoryLabel imageUrl actionUrl } } }
 * startTime/endTime are Portland wall-clock "2026-12-31 10:30:00". The list has no descriptions: each event's
 * server-rendered page (`<actionUrl>/raw`) carries one in `.wf-event-description`. Events list only a town, so the
 * shop's own address comes from config.
 * config: { business_id, venue: { name, address, lat, lon }, max_details? }
 */
export const API = 'https://withfriends-api-6c28.onrender.com/graphql';
const SITE = 'https://withfriends.co';
const QUERY = `query PublicStandaloneEvents($id: ID!) { business(id: $id) { id name events(upcoming: true, fromToday: true, published: true, publicOnly: true) {
  id name startTime endTime publicPresentation { calendarPrice freeEvent locationLabel categoryLabel imageUrl actionUrl } } } }`;

/** The text of an event page's description block. */
export function eventDescription(html) {
  const m = String(html || '').match(/<div class="wf-event-description">([\s\S]*?)<\/div>/);
  if (!m) return '';
  return htmlToText(m[1].replace(/<\/(p|li|h\d)>/gi, '\n').replace(/<br\s*\/?>/gi, '\n'))
    .split('\n').map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join(' · ');
}

const local = (s) => (s && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(s) ? withOffset(`${s.slice(0, 10)}T${s.slice(11, 16)}:00`) : null);

export function parseWithfriendsEvents(json, source, descriptions = {}) {
  const v = source.config.venue || {};
  return (json?.data?.business?.events || []).map((e) => {
    const p = e.publicPresentation || {};
    return {
      source_id: source.id,
      source_event_id: String(e.id),
      title: String(e.name || '').replace(/\s+/g, ' ').trim(),
      description: (descriptions[e.id] || '').slice(0, 900),
      start: local(e.startTime),
      end: local(e.endTime),
      all_day: false,
      url: p.actionUrl ? new URL(p.actionUrl, SITE).href : source.homepage || null,
      venue_name: v.name || null,
      address: v.address || null,
      lat: v.lat ?? null,
      lon: v.lon ?? null,
      raw_categories: p.categoryLabel && p.categoryLabel !== 'Other' ? [p.categoryLabel] : [],
      raw_audience: [],
      price_text: p.freeEvent ? 'Free' : p.calendarPrice || null,
      image: p.imageUrl || null,
      cancelled: /cancel(l)?ed/i.test(e.name || '')
    };
  }).filter((e) => e.start);
}

export async function fetchWithfriendsEvents(source, ctx) {
  const c = source.config;
  const text = await politeFetch(API, { ...ctx.http, method: 'POST', headers: { 'content-type': 'application/json', origin: SITE }, body: JSON.stringify({ query: QUERY, variables: { id: String(c.business_id) } }) });
  const json = JSON.parse(text);
  if (json.errors?.length) throw new Error(`Withfriends API: ${json.errors[0].message}`);
  const today = ctx.today || portlandDate(), last = addDays(today, ctx.horizonDays ?? 60);
  const events = (json.data?.business?.events || []).filter((e) => e.startTime?.slice(0, 10) >= today && e.startTime.slice(0, 10) <= last);
  const descriptions = {};
  for (const e of events.slice(0, c.max_details ?? 30)) {
    const path = e.publicPresentation?.actionUrl;
    if (!path) continue;
    try { descriptions[e.id] = eventDescription(await politeFetch(`${SITE}${path}/raw`, ctx.http)); } catch { /* a missing description is fine */ }
  }
  return parseWithfriendsEvents({ data: { business: { events } } }, source, descriptions);
}
