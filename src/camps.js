// Camps for school breaks (owner, Dec 2026): the admin dashboard's Camps tab. Built each run from
//   1. the Parks & Rec registration sources (classes whose kind or name says camp; src/adapters/activenet.js, capturepoint.js),
//   2. hand-entered camps in config/camps.json (businesses, museums, other rec districts), whose pages are checked
//      every run like curated events: did it load, did it change, does it still mention the season,
//   3. places we list (or set aside as class providers) whose description mentions camps but have no camp entry yet:
//      "check their site" leads for the owner.
// Seasons (school breaks) are in config/camps.json; the same tab works for spring and summer with new seasons and entries.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { politeFetch } from './lib/http.js';
import { htmlToText } from './lib/html.js';
import { textFingerprint, mergeCheck } from './curated.js';
import { fetchLittleGymCamps } from './adapters/littlegym.js';
import { kindOf } from './adapters/activenet.js';

// Camp sources that read a provider's own camp calendar (config/camps.json "sources").
const CAMP_ADAPTERS = { littlegym: fetchLittleGymCamps };

const CAMP_NAME = /\bcamps?\b|no[- ]school day|school'?s? out/i;
const day = (d) => Date.parse(`${d}T12:00:00Z`);
const iso = (t) => new Date(t).toISOString().slice(0, 10);

/** Is a registration class a camp? Its kind (activenet's kindOf) or its name says so. */
export const isCamp = (c) => c.kind === 'camp' || CAMP_NAME.test(`${c.name} ${c.full_name || ''}`);

/** The Monday of each week a set of date ranges touches (weekend-only days count toward that week's Monday). */
export function weeksOf(sessions) {
  const out = new Set();
  for (const s of sessions) {
    if (!s.start) continue;
    for (let t = day(s.start), end = day(s.end || s.start); t <= end; t += 864e5) {
      const d = new Date(t), back = (d.getUTCDay() + 6) % 7; // days since Monday
      out.add(iso(t - back * 864e5));
    }
  }
  return [...out].sort();
}

/** The season whose window overlaps these sessions (first match), or null. */
export function seasonFor(sessions, seasons) {
  for (const se of seasons) if (sessions.some((s) => s.start && s.start <= se.end && (s.end || s.start) >= se.start)) return se.id;
  return null;
}

/** One registration class -> a camp row. */
export function campFromClass(c, seasons) {
  const sessions = c.start_date ? [{ start: c.start_date, end: c.end_date || c.start_date }] : [];
  return {
    id: `class:${c.id}`, origin: 'registration', season: seasonFor(sessions, seasons), provider: c.provider || c.source?.name || '',
    source: c.source?.id || null, name: c.name, url: c.url || null, register_url: c.register_url || null, kind: c.kind,
    sessions, weeks: weeksOf(sessions), days: c.days || [], hours: c.time_text || '', ages_text: c.ages_text || '', age_min: c.age_min ?? null, age_max: c.age_max ?? null,
    price_text: c.free ? 'Free' : c.price != null ? `$${c.price}` : c.fee_text || '', price: c.free ? 0 : c.price ?? null,
    openings: c.unlimited ? null : c.openings ?? null, unlimited: !!c.unlimited, capacity: c.capacity ?? null,
    venue: c.venue || '', districts: c.district ? [c.district] : [], lat: c.lat ?? null, lon: c.lon ?? null, notes: '', page: null
  };
}

/** One hand-entered camp -> a camp row (its page check is added by buildCamps). */
export function campFromEntry(e, seasons, placeDistrict = () => null) {
  const sessions = (e.sessions || []).filter((s) => s.start);
  const districts = e.districts?.length ? e.districts : [placeDistrict(e.place)].filter(Boolean);
  return {
    id: `camp:${e.id}`, origin: 'curated', season: e.season || seasonFor(sessions, seasons), provider: e.provider, source: null,
    name: e.name, url: e.url || null, register_url: e.register_url || null, kind: e.kind || 'camp', place: e.place || null,
    sessions, weeks: weeksOf(sessions), days: [], hours: e.hours || '', ages_text: e.ages_text || '', age_min: e.age_min ?? null, age_max: e.age_max ?? null,
    price_text: e.price_text || '', price: null, openings: null, unlimited: false, capacity: null,
    venue: e.venue || '', districts, notes: e.notes || '', page: null
  };
}

/** Places whose description mentions camps, minus those with a camp entry (by place id or website) or ruled out. */
export function campCandidates(places, entries, ignore = []) {
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } };
  const covered = new Set(entries.map((e) => e.place).filter(Boolean));
  const hosts = new Set(entries.map((e) => host(e.url)).filter(Boolean));
  const seen = new Set();
  return places.filter((p) => !p.closed && !ignore.includes(p.id) && /\bcamps?\b/i.test(`${p.note || ''} ${p.hours_text || ''}`)
    && !covered.has(p.id) && !(p.url && hosts.has(host(p.url))) && !seen.has(p.id) && seen.add(p.id))
    .map((p) => ({ id: p.id, name: p.name, url: p.url || null, address: p.address || '', note: p.note || '', class_provider: !!p.class_provider, district: p.district || null, explore: p.explore || [] }));
}

const norm = (s) => String(s || '').toLowerCase().replace(/[—–].*$/, '').replace(/&/g, ' and ').replace(/\b(camps?|the|of|inc|llc|pdx|portland)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Camp providers listed on a camp directory page (ProjectKids: links to /<city>/camps/<slug>), each marked known when
 * its name matches a provider, camp name or venue we already have, or a place we list. Only names and links are kept:
 * the owner checks the provider's own page before adding anything.
 */
export function directoryLeads(html, pageUrl, knownNames) {
  const known = knownNames.map(norm).filter((k) => k.length >= 4);
  const out = new Map();
  for (const m of String(html).matchAll(/href="(\/[a-z-]+\/camps\/[a-z0-9-]+)"[^>]*>\s*([^<]{2,100}?)\s*</g)) {
    const url = new URL(m[1], pageUrl).href;
    if (out.has(url)) continue;
    const name = m[2].replace(/&amp;/g, '&').replace(/&#8217;|&rsquo;/g, '’').trim();
    const n = norm(name);
    out.set(url, { name, url, known: !!n && known.some((k) => k === n || (n.length >= 6 && k.includes(n)) || (k.length >= 6 && n.includes(k))) });
  }
  return [...out.values()];
}

export async function buildCamps({ configPath = 'config/camps.json', classes = [], places = [], placeDistrict = () => null, statePath, http, offline = false, log = () => {} }) {
  if (!existsSync(configPath)) return { seasons: [], camps: [], candidates: [], lead_pages: [] };
  const cfg = JSON.parse(readFileSync(configPath, 'utf8'));
  const seasons = cfg.seasons || [], entries = cfg.camps || [];
  let state = {};
  try { if (statePath && existsSync(statePath)) state = JSON.parse(readFileSync(statePath, 'utf8')); } catch { state = {}; }
  const nowIso = new Date().toISOString();
  const mentions = {};
  for (const url of [...new Set(entries.map((e) => e.url).filter(Boolean))]) {
    if (offline) continue; // the demo never fetches
    let check, text = '';
    try {
      const html = await politeFetch(url, { ...http, ttlMs: Math.min(http.ttlMs ?? 0, 60 * 60 * 1000) });
      text = htmlToText(html).toLowerCase();
      check = { ok: true, status: 'ok', ...textFingerprint(html) };
    } catch (err) {
      const code = Number(String(err.message).match(/HTTP (\d{3})/)?.[1]) || null;
      check = { ok: false, status: code === 403 || code === 401 ? 'blocked' : code === 404 || code === 410 ? 'gone' : 'failed', http: code, error: String(err.message || err).slice(0, 200) };
    }
    state[url] = mergeCheck(state[url], check, nowIso);
    mentions[url] = text;
  }
  if (!offline && statePath) { mkdirSync(dirname(statePath), { recursive: true }); writeFileSync(statePath, JSON.stringify(state)); }

  const curated = entries.map((e) => {
    const row = campFromEntry(e, seasons, placeDistrict);
    const se = seasons.find((s) => s.id === row.season);
    const p = !e.url ? null : offline ? { status: 'not_checked', ok: null } : state[e.url];
    const words = se?.keywords || [];
    row.page = p ? { status: p.status, ok: p.ok, http: p.http || null, checked_at: p.checked_at || null, changed_at: p.changed_at || null, changed_now: !!p.changed_now,
      mentions_season: p.ok && words.length ? words.some((w) => (mentions[e.url] || '').includes(w.toLowerCase())) : null } : null;
    return row;
  });
  const fromClasses = classes.filter(isCamp).map((c) => campFromClass(c, seasons));

  // Providers' own camp calendars (The Little Gym...).
  const fromSources = [], sourceStatus = [];
  for (const src of (cfg.sources || []).filter((s) => s.enabled !== false)) {
    if (offline || !CAMP_ADAPTERS[src.type]) { sourceStatus.push({ id: src.id, name: src.name, ok: null, status: offline ? 'not_checked' : 'unknown_type' }); continue; }
    try {
      const rows = await CAMP_ADAPTERS[src.type](src, { http });
      for (const r of rows) {
        const sessions = r.sessions || [];
        fromSources.push({ origin: 'provider', source: src.id, register_url: null, days: [], unlimited: false, capacity: null, notes: '', page: null, place: src.place || null, ...r, id: `src:${r.id}`, season: seasonFor(sessions, seasons), weeks: weeksOf(sessions) });
      }
      sourceStatus.push({ id: src.id, name: src.name, ok: true, found: rows.length });
    } catch (err) {
      sourceStatus.push({ id: src.id, name: src.name, ok: false, error: String(err.message || err).slice(0, 200) });
    }
  }
  const camps = [...fromClasses, ...fromSources, ...curated];

  // Camp directories: providers they list that we don't have yet.
  const knownNames = [...camps.flatMap((c) => [c.provider, c.name, c.venue]), ...places.map((p) => p.name), ...(cfg.ignore_leads || []), ...(cfg.sources || []).flatMap((s) => (s.locations || []).map((l) => l.name))];
  const leadPages = [];
  for (const lp of cfg.lead_pages || []) {
    if (lp.parse !== 'directory' || offline) { leadPages.push({ ...lp, leads: null }); continue; }
    try { leadPages.push({ ...lp, ok: true, leads: directoryLeads(await politeFetch(lp.url, http), lp.url, knownNames) }); }
    catch (err) { leadPages.push({ ...lp, ok: false, error: String(err.message || err).slice(0, 200), leads: null }); }
  }
  const candidates = campCandidates(places, entries, cfg.ignore_places || []);
  const bad = curated.filter((c) => c.page && c.page.ok === false).length;
  const newLeads = leadPages.reduce((a, lp) => a + (lp.leads || []).filter((l) => !l.known).length, 0);
  log(`  camps: ${fromClasses.length} from registration, ${fromSources.length} from provider calendars, ${curated.length} hand-entered (${bad} page${bad === 1 ? '' : 's'} unreachable), ${candidates.length} places to check, ${newLeads} directory leads`);
  return { seasons, camps, candidates, sources: sourceStatus, lead_pages: leadPages };
}

// ---- The public Camps page (owner, Dec 2026): a week-by-hour calendar of the coming break ----

// Camp types for the headline's "[Winter camps▾]" menu, in menu order: [id, label, phrase]. A camp gets one type.
export const CAMP_TYPES = [
  ['sports', 'Sports', 'Sports camps'],
  ['gym', 'Gym', 'Gym camps'],
  ['art', 'Art & music', 'Art & music camps'],
  ['stage', 'Theater & dance', 'Theater & dance camps'],
  ['science', 'Science & STEM', 'Science camps'],
  ['nature', 'Nature & outdoors', 'Nature camps'],
  ['swim', 'Swim', 'Swim camps'],
  ['day', 'Day camps', 'Day camps']
];
const GYM = /gymnast|tumbl|\bacro|cheer|ninja|little gym|my gym/i;
const NATURE = /\bnature|outdoor|forest|wild|farm|zoo|animal|trackers|horse|survival/i;
// Words every camp name has, dropped before reading its topic from the name ("Winter Break Camp: Multi-Sport" -> sports).
const CAMP_WORDS = /\b(winter|spring|summer|break|camps?|day|week of [\d/]+|no[- ]school|vacation|full|half)\b/gi;
/** One type per camp: gym over sports by name (The Little Gym, tumbling), else from its kind; a general "camp" kind reads its topic from the name. */
export function campType(c) {
  const text = `${c.name} ${c.provider}`;
  let kind = c.kind;
  if (['camp', 'other', 'early'].includes(kind) || !kind) kind = kindOf(c.name.replace(CAMP_WORDS, ' '));
  if (kind === 'swim') return 'swim';
  if (GYM.test(text) && ['sports', 'camp', 'other', 'early'].includes(kind)) return 'gym';
  if (kind === 'sports') return 'sports';
  if (kind === 'art' || kind === 'music') return 'art';
  if (kind === 'theater' || kind === 'dance') return 'stage';
  if (NATURE.test(c.name) || NATURE.test(c.provider)) return 'nature';
  if (kind === 'science') return 'science';
  return 'day';
}

/** "9:00 AM to 3:00 PM", "9am-3pm", "8:15 AM - 3:30 PM (care ...)" -> [540, 900]; null when the text has no clear range. */
export function parseHours(s) {
  const t = String(s || '').replace(/\bnoon\b/gi, '12:00 pm');
  const re = /\b(\d{1,2})(?::(\d\d))?\s*([ap])\.?m\.?\b/gi;
  const ts = [...t.matchAll(re)].slice(0, 2).map((m) => (+m[1] % 12 + (/p/i.test(m[3]) ? 12 : 0)) * 60 + (+m[2] || 0));
  if (ts.length < 2) {
    // "9:00-3:00" or "9-12" with one am/pm (or none): read the first as morning, the second as its own half of the day.
    const m = t.match(/\b(\d{1,2})(?::(\d\d))?\s*(?:[ap]\.?m\.?)?\s*(?:-|–|to)\s*(\d{1,2})(?::(\d\d))?\s*([ap])?/i);
    if (!m) return null;
    const a = (+m[1] % 12 + (+m[1] < 7 ? 12 : 0)) * 60 + (+m[2] || 0);
    let b = (+m[3] % 12) * 60 + (+m[4] || 0);
    if (m[5] ? /p/i.test(m[5]) : b <= a) b += 12 * 60;
    return b > a ? [a, b] : null;
  }
  return ts[1] > ts[0] ? ts : null;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const DOW_FULL = { sunday: 'Sun', monday: 'Mon', tuesday: 'Tue', wednesday: 'Wed', thursday: 'Thu', friday: 'Fri', saturday: 'Sat', su: 'Sun', m: 'Mon', tu: 'Tue', w: 'Wed', th: 'Thu', f: 'Fri', sa: 'Sat' };
const dowOf = (d) => DOW[new Date(`${d}T12:00:00Z`).getUTCDay()];
const normDow = (x) => { const k = String(x).toLowerCase().replace(/[^a-z]/g, ''); return DOW_FULL[k] || DOW.find((d) => k.startsWith(d.toLowerCase())) || null; };

/** The weekdays a camp meets inside a season: its sessions' days, minus weekends and the season's closed days, limited to the days of the week it lists. */
export function campDates(c, season) {
  const days = (c.days || []).map(normDow).filter(Boolean);
  const cd = season.closed_days || {};
  const closed = new Set(Array.isArray(cd) ? cd : Object.keys(cd)); // { date: "Christmas Day" } or a plain list
  const out = new Set();
  for (const s of c.sessions || []) {
    if (!s.start) continue;
    const single = !s.end || s.end === s.start;
    for (let t = day(s.start), end = day(s.end || s.start); t <= end; t += 864e5) {
      const d = iso(t), w = dowOf(d);
      if (d < season.start || d > season.end || w === 'Sat' || w === 'Sun') continue;
      if (closed.has(d) && !single) continue; // a range skips holidays; a camp listed on that very day keeps it
      if (days.length && !days.includes(w)) continue;
      out.add(d);
    }
  }
  return [...out].sort();
}

/**
 * The site's data/camps.json: the season that's on or coming next (the first whose end hasn't passed and that has dated
 * camps), and its camps with what the calendar needs. Internal notes, page checks and leads stay in the admin data.
 */
export function publicCamps(built, today, placeCoords = () => null) {
  const season = (built.seasons || []).find((s) => s.end >= today && built.camps.some((c) => c.season === s.id && c.sessions.length));
  if (!season) return { season: null, camps: [] };
  const camps = [];
  for (const c of built.camps) {
    if (c.season !== season.id) continue;
    const dates = campDates(c, season);
    if (!dates.length) continue;
    const h = parseHours(c.hours) || (c.start_min != null && c.end_min != null ? [c.start_min, c.end_min] : null);
    const ll = c.lat != null ? { lat: c.lat, lon: c.lon } : placeCoords(c.place) || null;
    camps.push({
      id: c.id, name: c.name, provider: c.provider, type: campType(c), dates,
      // A multi-day camp signed up for as one session ("Dec 21-23"), vs. days booked one at a time.
      span: c.sessions.length === 1 && c.sessions[0].end && c.sessions[0].end !== c.sessions[0].start ? [c.sessions[0].start, c.sessions[0].end] : null,
      start_min: h ? h[0] : null, end_min: h ? h[1] : null, hours: c.hours || '',
      ages_text: c.ages_text || '', age_min: c.age_min ?? null, age_max: c.age_max ?? null,
      price_text: c.price_text || '', openings: c.unlimited ? null : c.openings ?? null,
      venue: c.venue || '', districts: c.districts || [], lat: ll?.lat ?? null, lon: ll?.lon ?? null,
      url: c.register_url || c.url || null, from: c.origin === 'registration' ? 'registration' : c.origin === 'provider' ? 'provider' : 'listing'
    });
  }
  const { id, name, start, end, closed_days = {}, phrase } = season;
  return { season: { id, name, start, end, closed_days, phrase: phrase || `${name.replace(/\s*\d{4}$/, '')} camps` }, camps };
}
