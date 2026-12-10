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
2. **GitHub** (github.com/hanbyulru/lil-outings): **Settings -> Secrets and variables -> Actions -> Variables tab -> New repository variable**, four times:
   - `ANTHROPIC_ORGANIZATION_ID`
   - `ANTHROPIC_FEDERATION_RULE_ID`
   - `ANTHROPIC_SERVICE_ACCOUNT_ID`
   - `ANTHROPIC_WORKSPACE_ID`
3. **Switch over:** delete the `ANTHROPIC_API_KEY` secret (Secrets tab). While it exists it takes precedence. Then run the workflow (Actions -> Refresh and deploy -> Run workflow) and check the "Refresh listings" log has no "LLM batch ... failed" lines.
4. **Clean up:** delete the old API key in the Console.

## How it works (src/classify/auth.js)
- With `ANTHROPIC_API_KEY` set, requests use it as before.
- Otherwise, with the federation variables set, the pipeline asks GitHub's OIDC endpoint for an identity token
  (the job has `permissions: id-token: write`), POSTs it to `https://api.anthropic.com/v1/oauth/token`
  (`grant_type` `urn:ietf:params:oauth:grant-type:jwt-bearer`), and sends the returned token as `authorization: Bearer`.
  The token is shared across the tagging batches and renewed (with a fresh identity token) a minute before it expires.
- If anything fails, tagging falls back to the keyword rules for that run and the log says why
  (e.g. `match_subject_prefix` means the rule's repo/branch doesn't match the run).
