import test from 'node:test';
import assert from 'node:assert/strict';
import { makeAuth, hasAnthropicAuth, federationConfig, parseWifBlock } from '../src/classify/auth.js';

const fed = { ANTHROPIC_FEDERATION_RULE_ID: 'fdrl_1', ANTHROPIC_ORGANIZATION_ID: 'org-1', ANTHROPIC_SERVICE_ACCOUNT_ID: 'svac_1', ANTHROPIC_WORKSPACE_ID: 'wrkspc_1', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://gh.example/token?x=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'gh-request-token' };
const fakeFetch = (calls, { expires = 600, fail } = {}) => async (url, init = {}) => {
  calls.push({ url, init });
  if (url.startsWith('https://gh.example/')) return { ok: true, status: 200, json: async () => ({ value: `jwt-${calls.length}` }) };
  if (url === 'https://api.anthropic.com/v1/oauth/token') {
    if (fail) return { ok: false, status: 400, json: async () => ({ error: { message: 'match_subject_prefix' } }) };
    return { ok: true, status: 200, json: async () => ({ access_token: `sk-ant-oat01-${calls.length}`, expires_in: expires }) };
  }
  throw new Error(`unexpected ${url}`);
};

test('auth: an API key alone is used as before; with federation set up, federation comes first', async () => {
  const calls = [];
  const h = await makeAuth({ env: { ANTHROPIC_API_KEY: 'sk-ant-api-x' }, fetchImpl: fakeFetch(calls) })();
  assert.deepEqual(h, { 'x-api-key': 'sk-ant-api-x' });
  assert.equal(calls.length, 0);
  const both = await makeAuth({ env: { ...fed, ANTHROPIC_API_KEY: 'sk-ant-api-x' }, fetchImpl: fakeFetch(calls) })();
  assert.match(both.authorization, /^Bearer sk-ant-oat01-/, 'federation first, even with the old key still set');
  const fallbackCalls = []; const warned = [];
  const auth = makeAuth({ env: { ...fed, ANTHROPIC_API_KEY: 'sk-ant-api-x' }, fetchImpl: fakeFetch(fallbackCalls, { fail: true }), onFallback: (e) => warned.push(e.message) });
  assert.deepEqual(await auth(), { 'x-api-key': 'sk-ant-api-x' }, 'a failed exchange falls back to the key');
  assert.deepEqual(await auth(), { 'x-api-key': 'sk-ant-api-x' });
  assert.equal(fallbackCalls.length, 2, 'and is not retried for every batch');
  assert.equal(warned.length, 1);
  assert.equal(hasAnthropicAuth({}), false);
  assert.equal(hasAnthropicAuth(fed), true);
  assert.equal(federationConfig({ ANTHROPIC_FEDERATION_RULE_ID: 'x' }), null, 'needs the organization id too');
});

test('auth: federation asks GitHub for an identity token and exchanges it', async () => {
  const calls = [];
  const auth = makeAuth({ env: fed, fetchImpl: fakeFetch(calls) });
  const h = await auth();
  assert.equal(calls[0].url, 'https://gh.example/token?x=1&audience=https%3A%2F%2Fapi.anthropic.com');
  assert.equal(calls[0].init.headers.authorization, 'Bearer gh-request-token');
  const body = JSON.parse(calls[1].init.body);
  assert.deepEqual(body, { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: 'jwt-1', federation_rule_id: 'fdrl_1', organization_id: 'org-1', service_account_id: 'svac_1', workspace_id: 'wrkspc_1' });
  assert.deepEqual(h, { authorization: 'Bearer sk-ant-oat01-2' });
});

test('auth: the token is shared by concurrent callers and renewed before it expires', async () => {
  const calls = []; let t = 0;
  const auth = makeAuth({ env: fed, fetchImpl: fakeFetch(calls, { expires: 600 }), now: () => t });
  const [a, b, c] = await Promise.all([auth(), auth(), auth()]);
  assert.equal(calls.length, 2, 'one identity token + one exchange for three callers');
  assert.equal(a.authorization, b.authorization); assert.equal(b.authorization, c.authorization);
  t = 500e3; await auth(); assert.equal(calls.length, 2, 'still valid with over a minute left');
  t = 560e3; const d = await auth(); assert.equal(calls.length, 4, 'renewed with a fresh identity token in its last minute');
  assert.notEqual(d.authorization, a.authorization);
});

test('auth: a failed exchange says why, without leaking tokens', async () => {
  const auth = makeAuth({ env: fed, fetchImpl: fakeFetch([], { fail: true }), onFallback: () => {} });
  await assert.rejects(auth(), (err) => /HTTP 400 \(match_subject_prefix\)/.test(err.message) && !/jwt|gh-request-token/.test(err.message));
  await assert.rejects(makeAuth({ env: {} })(), /No Claude API credentials/);
});

test('auth: the IDs can come as one block copied from the Console', () => {
  const block = '"federation_rule_id": "fdrl_01ABC", "organization_id": "1b2c3d4e-0000-4111-8222-333344445555",\n  "service_account_id": "svac_01DEF",\n  "workspace_id": "wrkspc_01GHI"';
  assert.deepEqual(parseWifBlock(block), { federation_rule_id: 'fdrl_01ABC', organization_id: '1b2c3d4e-0000-4111-8222-333344445555', service_account_id: 'svac_01DEF', workspace_id: 'wrkspc_01GHI' });
  assert.deepEqual(federationConfig({ ANTHROPIC_WIF_CONFIG: `{${block}}` }), { rule: 'fdrl_01ABC', org: '1b2c3d4e-0000-4111-8222-333344445555', account: 'svac_01DEF', workspace: 'wrkspc_01GHI' });
  assert.equal(federationConfig({ ANTHROPIC_WIF_CONFIG: block, ANTHROPIC_WORKSPACE_ID: 'wrkspc_other' }).workspace, 'wrkspc_other', 'separate variables win');
  assert.equal(federationConfig({ ANTHROPIC_WIF_CONFIG: '"federation_rule_id": "fdrl_x"' }), null, 'the organization id is required');
});
