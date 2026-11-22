// Place leads (owner, Nov 2026): new venues reach parent blogs' roundups long before OpenStreetMap or search engines
// (Great Room / Greatroom Play & Cafe was in neither). Every pipeline run reads the roundup pages in
// config/place_leads.json, collects the venue websites they link to, and lists the ones we don't know yet as
// "Possible new places" in the admin dashboard. Matching is by the venue's website domain (roundups link each venue),
// with a name check as backup. Nothing is added to the site automatically: the owner decides.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { politeFetch } from './lib/http.js';
import { decodeEntities } from './lib/html.js';

// Links that are never venues: social, maps, platforms, the roundup sites themselves, image credits.
const NOT_VENUE = /(^|\.)(facebook|instagram|twitter|x|pinterest|youtube|tiktok|linkedin|google|goo|yelp|apple|amazon|squarespace|wordpress|wp|wix|mailchimp|doubleclick|gravatar|spotify|bit|addtoany|shareaholic|schema|w3|mapquest|tripadvisor|eventbrite|creativecommons|wikipedia|wikimedia|vimeo|disqus|unsplash|shopify|cloudflare|paypal|venmo|substack|medium|github|flickr|yelpcdn|linktr|simpletix|amtrak|trimet|michaels|smithsonianmag|traveloregon|activecommunities|ventureportland|multcolib|beavertonlibrary|fvrl|seattletimes|westlinntidings|nba|wnba|chl|clubexpress|wildapricot|ticketmaster|tickettailor|ikea|toasttab|opentable|resy|doordash|instacart|grubhub|ubereats|bridgetownbaby|pdxparent|travelportland|tinybeans|oregonlive|wweek|pdxmonthly|portlandmercury|kgw|koin|opb)\.[a-z.]+$/i;

const GENERIC_TEXT = /^(here|this|click|link|website|site|online|address|phone|cost|hours|ages|when|where|price|admission|location|schedule|details|more|read more|learn more|book now|tickets?|register|info|visit|summer offerings|offerings|this (special |delightful |popular )?(event|attraction|place)|parent night out|check (it )?out|see more|menu|hours|\?)$|^(this|these|their|a|an|the)\b.{0,30}$|^https?:|\.(com|org|net|co)\b/i;
/** The last heading or bold text in the 800 characters before a link (roundups put the venue name there). */
function nearestTitle(html, at) {
  const before = String(html).slice(Math.max(0, at - 800), at);
  const hits = [...before.matchAll(/<(h[2-5]|strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((x) => decodeEntities(x[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim()).map((x) => x.replace(/[:\s]+$/, '')).filter((x) => /[a-z]{3}/i.test(x) && x.length <= 80 && !GENERIC_TEXT.test(x));
  return hits.length ? hits[hits.length - 1].replace(/[:\s]+$/, '') : '';
}

export const domainOf = (url) => { try { return new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; } };
const norm = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/&/g, ' and ').replace(/\b(the|pdx|portland|or|oregon|llc|inc)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();

/** Outbound venue links on a roundup page: [{ domain, url, name }], one per domain (the first link text that has words). */
export function venueLinks(html, pageUrl, skipDomains = []) {
  const own = domainOf(pageUrl);
  const skip = new Set(skipDomains.map((d) => d.toLowerCase().replace(/^www\./, '')));
  const out = new Map();
  for (const m of String(html).matchAll(/<a\b[^>]*href="(https?:\/\/[^"#]+)[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const url = decodeEntities(m[1]);
    const domain = domainOf(url);
    if (!domain || domain === own || NOT_VENUE.test(domain) || skip.has(domain) || [...skip].some((s) => domain.endsWith(`.${s}`))) continue;
    if (/\.(gov|us|edu)$/.test(domain)) continue; // cities, parks departments, schools: not new venues
    let name = decodeEntities(m[2].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    // Generic link text ("here", "schedule", "summer offerings"): use the nearest heading or bold name before the link.
    if (GENERIC_TEXT.test(name.replace(/[:\s]+$/, '')) || !/[a-z]{3}/i.test(name)) name = nearestTitle(html, m.index) || '';
    const prev = out.get(domain);
    if (!prev) out.set(domain, { domain, url, name: /[a-z]{3}/i.test(name) && !/^https?:|\.(com|org|net)\b/i.test(name) ? name : '' });
    else if (!prev.name && /[a-z]{3}/i.test(name) && !/^https?:/i.test(name)) prev.name = name;
  }
  return [...out.values()];
}

/** Is a lead a place we already have (by website domain, or by a name match when it has no domain match)? */
export function knownPlace(lead, places) {
  const domains = new Set(places.map((p) => domainOf(p.url)).filter(Boolean));
  if (domains.has(lead.domain)) return true;
  // A chain's location page on a shared domain (beaverton.playstreetmuseum.com) counts when the base domain is known.
  if ([...domains].some((d) => lead.domain.endsWith(`.${d}`) || d.endsWith(`.${lead.domain}`))) return true;
  // Names: compare the distinctive words, ignoring apostrophes, spacing and generic words ("Two Sisters Café" = "Two Sisters
  // Play Cafe", "Posies Bakery & Café" = "Posie's Bakery & Cafe", "Playstreet" = "Play Street").
  // The website's name itself ("smartypantspdx.com") against place names with spaces removed ("Smartypants PDX").
  // Not for subdomains: beaverton.playstreetmuseum.com is a different location of a place we may already list.
  const stem = lead.domain.split('.').length === 2 ? lead.domain.split('.')[0] : '';
  if (stem.length >= 6 && places.some((p) => { const s = squashAll(p.name); return s && (s === stem || (s.length >= 6 && (stem.startsWith(s) || s.startsWith(stem)))); })) return true;
  const a = distinct(lead.name);
  if (!a.size) return false;
  return places.some((p) => {
    const b = distinct(p.name);
    if (!b.size) return false;
    const aInB = [...a].every((w) => b.has(w)), bInA = [...b].every((w) => a.has(w));
    // One shared word isn't enough ("Play Forest" is not "Forest Park playground"): two or more, or the same full name.
    return (aInB && a.size >= 2) || (bInA && b.size >= 2) || squash(lead.name) === squash(p.name);
  });
}
const GENERIC = new Set(['cafe', 'play', 'playground', 'playgrounds', 'indoor', 'kids', 'kid', 'and', 'bakery', 'museum', 'park', 'place', 'center', 'centre', 'house', 'space', 'room', 'company', 'co', 'brewing', 'brewery', 'bar', 'restaurant', 'beaverton', 'vancouver', 'tigard', 'hillsboro', 'gresham', 'sw', 'se', 'ne', 'nw']);
const distinct = (s) => new Set(norm(String(s || '').replace(/['’]/g, '')).split(' ').filter((w) => w.length >= 2 && !GENERIC.has(w)));
const squashAll = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/&/g, 'and').replace(/[^a-z0-9]/g, '');
const squash = (s) => norm(String(s || '').replace(/['’]/g, '')).replace(/ /g, '');

/** Read every roundup page and return the unknown venues, with when each was first seen (state carried in the cache). */
export async function findPlaceLeads({ configPath = 'config/place_leads.json', statePath, places, http, today, offline, log = () => {} }) {
  if (offline || !existsSync(configPath)) return { leads: [], pages: [] };
  const cfg = JSON.parse(readFileSync(configPath, 'utf8'));
  const state = statePath && existsSync(statePath) ? JSON.parse(readFileSync(statePath, 'utf8')) : {};
  const ignore = new Set((cfg.ignore || []).map((d) => d.toLowerCase()));
  const found = new Map(), pages = [];
  for (const page of cfg.pages || []) {
    try {
      const html = await politeFetch(page.url, { ...http, ttlMs: 24 * 3600 * 1000 });
      const links = venueLinks(html, page.url, cfg.skip_domains || []);
      pages.push({ url: page.url, label: page.label, ok: true, links: links.length });
      for (const l of links) {
        if (ignore.has(l.domain) || knownPlace(l, places)) continue;
        const f = found.get(l.domain) || { ...l, kinds: [], found_on: [] };
        if (!f.name && l.name) f.name = l.name;
        if (page.kind && !f.kinds.includes(page.kind)) f.kinds.push(page.kind); // the roundups' categories, e.g. ['art']; none = a mixed list
        f.found_on.push(page.label);
        found.set(l.domain, f);
      }
    } catch (err) {
      pages.push({ url: page.url, label: page.label, ok: false, error: String(err.message || err).slice(0, 120) });
    }
  }
  const leads = [...found.values()].map((l) => ({ ...l, first_seen: state[l.domain] || today }))
    .sort((a, b) => b.first_seen.localeCompare(a.first_seen) || b.found_on.length - a.found_on.length || a.name.localeCompare(b.name));
  if (statePath) {
    mkdirSync(dirname(statePath), { recursive: true });
    writeFileSync(statePath, JSON.stringify(Object.fromEntries(leads.map((l) => [l.domain, l.first_seen])), null, 1));
  }
  log(`  place leads: ${leads.length} possible new places from ${pages.filter((p) => p.ok).length}/${pages.length} roundup pages`);
  return { leads, pages };
}
