// Credentials for the Claude API (owner, Dec 2026: no more expiring keys).
// 1. With the federation variables set: Workload Identity Federation, falling back to ANTHROPIC_API_KEY if the exchange
//    fails (so it can be tested before the key is deleted).
// 2. Otherwise ANTHROPIC_API_KEY as before (x-api-key). Federation details: in GitHub Actions the workflow asks GitHub for a short-lived identity token
//    (OIDC, audience https://api.anthropic.com) and exchanges it at /v1/oauth/token for a short-lived access token, sent
//    as `authorization: Bearer`. Nothing secret is stored: the IDs below are plain repository variables.
//    ANTHROPIC_FEDERATION_RULE_ID, ANTHROPIC_ORGANIZATION_ID, ANTHROPIC_SERVICE_ACCOUNT_ID, ANTHROPIC_WORKSPACE_ID
//    (the names Anthropic's SDKs read). Outside Actions, ANTHROPIC_IDENTITY_TOKEN or ANTHROPIC_IDENTITY_TOKEN_FILE can
//    supply the identity token instead.
// Tokens are never logged.
import { readFileSync } from 'node:fs';

const AUDIENCE = 'https://api.anthropic.com';
const TOKEN_URL = 'https://api.anthropic.com/v1/oauth/token';

/**
 * The IDs can also come as one block (owner, Dec 2026: the GitHub variable ANTHROPICAPI holds the lines copied from the
 * Console's sample, e.g. "federation_rule_id": "fdrl_...", "organization_id": "...", ...), read from ANTHROPIC_WIF_CONFIG.
 * JSON with or without braces; separate variables win over the block.
 */
export function parseWifBlock(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/["']?(federation_rule_id|organization_id|service_account_id|workspace_id)["']?\s*[:=]\s*["']?([A-Za-z0-9_-]+)/g)) out[m[1]] = m[2];
  return out;
}
export function federationConfig(env = process.env) {
  const b = parseWifBlock(env.ANTHROPIC_WIF_CONFIG);
  const rule = env.ANTHROPIC_FEDERATION_RULE_ID || b.federation_rule_id, org = env.ANTHROPIC_ORGANIZATION_ID || b.organization_id;
  if (!rule || !org) return null;
  return { rule, org, account: env.ANTHROPIC_SERVICE_ACCOUNT_ID || b.service_account_id || '', workspace: env.ANTHROPIC_WORKSPACE_ID || b.workspace_id || '' };
}
/** Is there any way to reach the Claude API? (Without it, tagging uses the keyword rules.) */
export const hasAnthropicAuth = (env = process.env, apiKey) => !!(apiKey || env.ANTHROPIC_API_KEY || federationConfig(env));

/** The identity token's public claims (who GitHub says is asking), for troubleshooting; never the token itself. */
export function tokenClaims(jwt) {
  try { const c = JSON.parse(Buffer.from(String(jwt).split('.')[1], 'base64url').toString('utf8')); return { sub: c.sub, aud: c.aud, iss: c.iss, repository: c.repository, repository_owner: c.repository_owner, ref: c.ref, event_name: c.event_name }; } catch { return null; }
}
export async function fetchIdentityToken(env = process.env, fetchImpl = fetch) { return identityToken(env, fetchImpl); }
/** A fresh identity token: from GitHub Actions' OIDC endpoint, or one given in the environment. Each exchange needs a new one. */
async function identityToken(env, fetchImpl) {
  if (env.ACTIONS_ID_TOKEN_REQUEST_URL && env.ACTIONS_ID_TOKEN_REQUEST_TOKEN) {
    const u = `${env.ACTIONS_ID_TOKEN_REQUEST_URL}${env.ACTIONS_ID_TOKEN_REQUEST_URL.includes('?') ? '&' : '?'}audience=${encodeURIComponent(AUDIENCE)}`;
    const res = await fetchImpl(u, { headers: { authorization: `Bearer ${env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` } });
    if (!res.ok) throw new Error(`GitHub identity token request failed: HTTP ${res.status} (does the job have "permissions: id-token: write"?)`);
    const j = await res.json();
    if (!j.value) throw new Error('GitHub identity token response had no value');
    return j.value;
  }
  if (env.ANTHROPIC_IDENTITY_TOKEN) return env.ANTHROPIC_IDENTITY_TOKEN.trim();
  if (env.ANTHROPIC_IDENTITY_TOKEN_FILE) return readFileSync(env.ANTHROPIC_IDENTITY_TOKEN_FILE, 'utf8').trim();
  throw new Error('Workload Identity Federation is configured but there is no identity token (not in GitHub Actions, and no ANTHROPIC_IDENTITY_TOKEN[_FILE])');
}

/**
 * Headers that authenticate a request to the Claude API. Federation tokens are shared by concurrent callers and renewed a
 * minute before they expire.
 */
export function makeAuth({ env = process.env, fetchImpl = fetch, now = () => Date.now(), onFallback = (err) => console.warn(`Workload Identity Federation failed, using ANTHROPIC_API_KEY if set: ${err.message}`) } = {}) {
  let cached = null, pending = null;
  async function exchange(f) {
    const res = await fetchImpl(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: await identityToken(env, fetchImpl),
        federation_rule_id: f.rule,
        organization_id: f.org,
        ...(f.account ? { service_account_id: f.account } : {}),
        ...(f.workspace ? { workspace_id: f.workspace } : {})
      })
    });
    if (!res.ok) {
      let why = ''; try { const j = await res.json(); why = j?.error?.message || j?.error_description || j?.error || ''; } catch { /* no body */ }
      throw new Error(`Anthropic token exchange failed: HTTP ${res.status}${why ? ` (${String(why).slice(0, 160)})` : ''}`);
    }
    const j = await res.json();
    if (!j.access_token) throw new Error('Anthropic token exchange returned no access_token');
    cached = { token: j.access_token, until: now() + Math.max(60, Number(j.expires_in) || 300) * 1000 };
    return cached.token;
  }
  let failed = null; // a failed exchange isn't retried for every batch in the same run
  return async function headers(apiKey) {
    const key = apiKey || env.ANTHROPIC_API_KEY;
    const f = federationConfig(env);
    // Federation first when it's set up (owner, Dec 2026: so it can be tested while the old key still exists); the key is
    // the fallback if the exchange fails. Without federation variables, the key alone, as before.
    if (!f) {
      if (key) return { 'x-api-key': key };
      throw new Error('No Claude API credentials: set ANTHROPIC_API_KEY, or the ANTHROPIC_FEDERATION_RULE_ID / ANTHROPIC_ORGANIZATION_ID variables');
    }
    if (cached && cached.until - now() > 60000) return { authorization: `Bearer ${cached.token}` };
    if (!failed) {
      pending ||= exchange(f).finally(() => { pending = null; });
      try { return { authorization: `Bearer ${await pending}` }; }
      catch (err) { failed = err; onFallback?.(err); }
    }
    if (key) return { 'x-api-key': key };
    throw failed;
  };
}

const defaultAuth = makeAuth();
export const anthropicAuthHeaders = (apiKey) => defaultAuth(apiKey);
