# Claude tagging without an API key (Workload Identity Federation)

The daily refresh uses Claude to tag events. Instead of a stored API key that expires, GitHub Actions can prove it is
our workflow, and Anthropic gives it a short-lived token for each run. Nothing secret is stored anywhere.

## One-time setup (owner, about 10 minutes)
1. **Claude Console** (platform.claude.com), signed in as an Admin:
   - Open **API keys / Workload identity** (platform.claude.com/keys/workload-identity), or the "Connect to the Claude API" dialog -> **CI pipeline**.
   - Choose **GitHub Actions**. Fill in:
     - Repository: `hanbyulru/lil-outings`
     - Branch: `main` (the subject becomes `repo:hanbyulru/lil-outings:ref:refs/heads/main`)
     - Audience: `https://api.anthropic.com` (the default)
     - Workspace: the one the old key belonged to
     - Token lifetime: 3600 seconds is fine (each run uses a token for well under that; the pipeline renews it if needed)
   - The wizard shows four IDs: **organization ID**, **federation rule ID** (`fdrl_...`), **service account ID** (`svac_...`) and **workspace ID** (`wrkspc_...`). These are identifiers, not secrets.
2. **GitHub** (github.com/hanbyulru/lil-outings): **Settings -> Secrets and variables -> Actions -> Variables tab -> New repository variable**, four times (the Secrets tab works too; not an Environment's variables):
   - `ANTHROPIC_ORGANIZATION_ID`
   - `ANTHROPIC_FEDERATION_RULE_ID`
   - `ANTHROPIC_SERVICE_ACCOUNT_ID`
   - `ANTHROPIC_WORKSPACE_ID`
   Or one variable named `ANTHROPICAPI` holding the four lines copied from the Console's sample (`"federation_rule_id": "fdrl_..."`, `"organization_id": ...`, `"service_account_id": ...`, `"workspace_id": ...`); that's what the owner set up.
3. **Test it:** in the Console wizard click **Listen again**, then run **Actions -> Check Claude sign-in -> Run workflow** (about a minute; it does only the exchange, and prints what's missing or why it failed). The wizard's own sample workflow isn't needed. The full refresh (Refresh and deploy) works too. With the variables set, the pipeline tries federation first even while the old `ANTHROPIC_API_KEY` secret still exists, so the wizard should see the exchange within a few minutes. If it fails, the log says why ("Workload Identity Federation failed, using ANTHROPIC_API_KEY...") and the run carries on with the key.
4. **Clean up:** once the wizard shows a successful exchange, delete the `ANTHROPIC_API_KEY` secret in GitHub and the old API key in the Console.

## How it works (src/classify/auth.js)
- With the federation variables set, the pipeline asks GitHub's OIDC endpoint for an identity token
  (the job has `permissions: id-token: write`), POSTs it to `https://api.anthropic.com/v1/oauth/token`
  (`grant_type` `urn:ietf:params:oauth:grant-type:jwt-bearer`), and sends the returned token as `authorization: Bearer`.
  The token is shared across the tagging batches and renewed (with a fresh identity token) a minute before it expires.
- Without them, `ANTHROPIC_API_KEY` is used as before.
- If the exchange fails, the run uses `ANTHROPIC_API_KEY` when it still exists, else the keyword rules, and the log says why
  (e.g. `match_subject_prefix` means the rule's repo/branch doesn't match the run).
