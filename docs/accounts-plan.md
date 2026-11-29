# Accounts, personal lists and a richer admin: plan (draft, Nov 2026)

Branch: `accounts`. Nothing here is live; `main` keeps deploying as before.

## What the owner asked for
1. **Accounts** so families can turn on personal features:
   - **Save** events and places they want to go to.
   - **Been there**: mark events/places they've done so they stop showing in their feed.
   - **Calendar**: saved events show up in their calendar app of choice.
2. **Admin**: events and places as real directories (search, open, edit, hide), and a review queue for changes the daily ingestion flags.
3. **Admin**: see and manage everyone who signs up.

## Where we start from
- The site is static (GitHub Pages, built by the daily GitHub Actions refresh). There is no server, database or login today.
- Cloudflare already sits in front of liloutings.com (DNS, proxy) and guards `/admin/` with Cloudflare Access.
- Event ids are stable across runs (a hash of source + the source's own event id), and place ids are stable (`seed-…`, `osm-…`), so a saved item keeps pointing at the same thing day to day.
- Visitors' choices (interests, ages, place) already live in their browser (localStorage).

## Proposed architecture (recommended)
Keep the site static and fast; add a small API next to it on the same domain.

- **API: a Cloudflare Worker at `liloutings.com/api/*`**, with **Cloudflare D1** (SQLite) as the database. Same domain as the site, so the sign-in cookie is first-party (no third-party cookie problems on iPhone Safari) and no CORS. Free tier covers this comfortably at our size; no servers to run.
- **The site stays on GitHub Pages.** Signed-out visitors see exactly today's site. When signed in, the page asks `/api/me` for the person's saves and "been there" list and adjusts the feed in the browser.
- **The admin API** sits behind the same Cloudflare Access login as `/admin/` (the Worker checks Access's signed header), so there's no second admin password.
- **Pipeline link:** each daily run (1) reads approved admin edits from the API and applies them like today's `place_overrides.json` / `event_overrides.json`, and (2) posts what changed since the last run so it lands in the admin review queue.

Alternatives considered: **Supabase** (Postgres + built-in auth with email codes and Google; more batteries included, but a second vendor and its own domain for auth), **Firebase** (similar, Google-hosted). Both are fine; Cloudflare wins on "already in the stack, same domain, one bill".

## Sign-in
Recommended: **email code** (type your email, get a 6-digit code; no password to forget) plus **Sign in with Google**.
- Email codes need a sending service (Resend or Postmark; free tiers cover early volume), with a verified `liloutings.com` sender.
- Apple sign-in is possible later (needs an Apple developer account, $99/yr).
- Sessions: a long-lived (e.g. 6 months), HttpOnly, Secure cookie; sign out everywhere from the account page.

## Features, in the order I'd build them
### Phase 0: no account needed (quick wins, ship from `main`)
- **Add to calendar** on every event card: one tap gives an .ics file (Apple/Outlook) or opens Google Calendar prefilled.
- **Save on this device**: a heart on cards and place cards, kept in localStorage, with a "Saved" view. Lets us see if people use saving before asking them to sign up.

### Phase 1: accounts
- Sign in / sign up (email code, Google), account page (email, sign out, **delete my account and data**).
- Device saves move into the account on first sign-in.
- Privacy policy and terms pages (we'll now hold emails and lists).

### Phase 2: personal lists in the feed
- **Saved** (heart) and **Been there** (check) on events and places; "Not for us" (hide) as a lighter option.
- Feed rules when signed in: been-there and hidden items drop out of the list; saved items show a filled heart; a **My plans** view lists upcoming saved events by date and saved places by kind.
- Repeating series: saving one date of a series saves that date; been-there on a place applies to the place.

### Phase 3: calendar sync
- A private **calendar feed URL** per person (`/api/cal/<secret>.ics`): add it once in Apple Calendar, Google Calendar or Outlook and saved events appear and update by themselves. Reset the link from the account page.
- (Writing straight into Google Calendar through its API is possible later, but needs Google's app review; the subscribed feed covers every calendar app without it.)

### Phase 4: admin
- **Users**: list with search and sort (signed up, last seen, saves), a person's detail (their saves, sign-in history), disable, delete, export CSV. Sign-up counts over time on the dashboard.
- **Events directory**: search/filter all events (today's columns plus status), open one to see its source data, tags and history; edit fields (title, venue, ages, interests), hide it, or pin a correction so it survives the next refresh.
- **Places directory**: same for places, plus mark closed, set class provider, edit kind/photo/link. (Today these edits are JSON files I change by hand.)
- **Review queue**: the pipeline flags (a) new places from the roundup leads, (b) events whose time/venue/date changed or vanished, (c) low-confidence tags (today's "flagged for review"), (d) untagged events. Each item: approve, edit, hide, ignore. Decisions feed the next run.
- **Audit log** of admin changes.

## Data model (D1)
- `users` (id, email, google_sub, created_at, last_seen_at, status, home_loc, prefs)
- `sessions` (id, user_id, created_at, expires_at, user_agent)
- `login_codes` (email, code_hash, expires_at, attempts)
- `marks` (user_id, item_type event|place, item_id, kind saved|been|hidden, created_at, snapshot json: title/date/venue so lists survive an event leaving the feed)
- `calendar_tokens` (user_id, token_hash, created_at)
- `admin_edits` (id, item_type, item_id, changes json, status, by, at)
- `review_items` (id, run_at, item_type, item_id, reason, details json, status, decided_by, decided_at)
- `audit_log` (at, actor, action, target, details)

## Privacy and safety
- Accounts belong to parents/caregivers; we never ask about children (no names or birthdays; an optional "kids' age groups" preference only).
- Collect the minimum: email (and Google id if used). No selling or ads; GA stays as today.
- Delete account = remove the user, sessions, marks and calendar tokens immediately.
- Rate-limit code requests; codes expire in 10 minutes; hash codes and calendar tokens at rest.
- Admin endpoints accept only Cloudflare Access-verified requests.

## Costs (early)
- Cloudflare Workers + D1: free tier (100k requests/day, 5 GB).
- Email codes: Resend/Postmark free tiers (about 3,000 or 100 emails a month), then roughly $10-20/month.
- Google sign-in: free.

## Decisions (owner, Nov 29 2026)
1. Backend: **Cloudflare Workers + D1**.
2. Sign-in: **email code + Google**.
3. Admin edits: **stored in the database, applied by the pipeline** (with an audit log).
4. Order: **Phase 0 first** (calendar buttons and device saves), then accounts.

## Progress
- Phase 0 built on this branch: "Add to calendar" on event cards and in the Saved list (`web/calendar.js`, tested in `test/calendar.test.js`), hearts on events and places saved in localStorage (`lilOutings.saved`, snapshots so the list outlives the feed), a "Saved" header button with a count, and the Saved dialog (coming up / places / past). GA: `save`, `add_to_calendar`, `open_saved`.

## Open decisions (answered above, kept for the record)
1. Backend: Cloudflare Workers + D1 (recommended), Supabase, or Firebase.
2. Sign-in methods: email code + Google (recommended), email only, or add Apple later.
3. Admin edits: stored in the database and applied by the pipeline (recommended: instant, with an audit log), or written back to the repo as JSON commits (Git history, slower).
4. Order: ship Phase 0 (calendar buttons, device saves) first to gauge interest (recommended), or go straight to accounts.
