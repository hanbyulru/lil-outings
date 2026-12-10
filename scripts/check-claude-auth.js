// Run by .github/workflows/claude-auth-check.yml: one Workload Identity Federation exchange, then one tiny API call
// (list models) to prove the token works. Prints what's missing or why it failed; never prints a token.
import { federationConfig, makeAuth, fetchIdentityToken, tokenClaims } from '../src/classify/auth.js';

const f = federationConfig();
if (f) console.log(`IDs found: rule ${f.rule.slice(0, 9)}..., organization ${f.org.slice(0, 8)}..., service account ${f.account ? f.account.slice(0, 9) + '...' : 'none'}, workspace ${f.workspace ? f.workspace.slice(0, 11) + '...' : 'none'}`);
const missing = f ? [] : ['ANTHROPIC_ORGANIZATION_ID', 'ANTHROPIC_FEDERATION_RULE_ID', 'ANTHROPIC_SERVICE_ACCOUNT_ID', 'ANTHROPIC_WORKSPACE_ID'].filter((k) => !process.env[k]);
if (missing.length) console.log(`Repository variables not set: ${missing.join(', ')} (Settings > Secrets and variables > Actions: the Variables or Secrets tab of the repository, not an Environment; names must match exactly).`);
if (!f) { console.log('Federation is not configured, nothing to check.'); process.exit(1); }

let failure = null;
// No API key here on purpose: this checks federation alone.
const auth = makeAuth({ env: { ...process.env, ANTHROPIC_API_KEY: '' }, onFallback: (err) => { failure = err; } });
try {
  const headers = await auth();
  console.log('Token exchange: OK (short-lived token received).');
  const res = await fetch('https://api.anthropic.com/v1/models?limit=1', { headers: { ...headers, 'anthropic-version': '2023-06-01' } });
  console.log(res.ok ? 'API call with the token: OK. Claude tagging can run without an API key.' : `API call with the token failed: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
  process.exit(res.ok ? 0 : 1);
} catch (err) {
  console.log(`Token exchange failed: ${(failure || err).message}`);
  // Show what GitHub vouched for, to compare with the rule in the Claude Console (Workload identity > the rule).
  try {
    const c = tokenClaims(await fetchIdentityToken());
    if (c) console.log(`GitHub says this run is: subject "${c.sub}", audience "${c.aud}", repository "${c.repository}", owner "${c.repository_owner}", issuer "${c.iss}".`);
  } catch { /* not in Actions */ }
  console.log('Common causes: the rule\'s repository/branch doesn\'t match "repo:hanbyulru/lil-outings:ref:refs/heads/main", the audience isn\'t https://api.anthropic.com, or an ID is mistyped.');
  process.exit(1);
}
