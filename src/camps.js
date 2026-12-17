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
    venue: c.venue || '', districts: c.district ? [c.district] : [], notes: '', page: null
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
