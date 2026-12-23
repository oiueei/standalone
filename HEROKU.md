# Deploying OIUEEI to Heroku

This guide covers deploying OIUEEI on a single Heroku Dyno. Django serves both the API and the React SPA — React is compiled during the build phase and served as static files via WhiteNoise.

## Architecture

```
Build phase (runs once on each deploy):
  Node buildpack  → npm run build → frontend/dist/
  Python buildpack → collectstatic → copies frontend/dist/ to staticfiles/

Runtime (single gunicorn process):
  /api/*      → Django REST Framework
  /static/*   → WhiteNoise serves JS, CSS, fonts
  /*          → Django serves index.html → React Router handles routing
```

## Prerequisites

- [Heroku CLI](https://devcenter.heroku.com/articles/heroku-cli) installed and logged in
- A Heroku account
- **Three external services** the app cannot run without:
  - **PostgreSQL** — the database (added as a Heroku add-on below)
  - **An S3-compatible object store** — image and document uploads. One option is [Hetzner Object Storage](https://www.hetzner.com/storage/object-storage/) (Falkenstein), which keeps the files inside the EU
  - **An SMTP provider** — magic-link sign-in emails, e.g. Mailgun or SendGrid

## Font Notice

OIUEEI's display typeface is **Curiosa** (by [Fabio Haag Type](https://fabiohaagtype.com)). Its licence **does not permit redistribution**, so the binary (`frontend/public/fonts/curiosa/Curiosa-Variable.woff2`) is **not in this repository** and the folder is listed in `.gitignore`. The app works without it — browsers fall back to a system sans, and only the visual appearance changes. When the file is in the build (`frontend/dist/fonts/curiosa/`), the server adds a `<link rel="preload" as="font">` for it to every page's `<head>` by itself, at the address the stylesheet asks for (`core/services/brand_font.py`); without the file nothing is added, and there is no failed request on any visit.

Vite needs the file at `frontend/public/fonts/curiosa/` **when the build runs** for it to reach `frontend/dist/`. Heroku builds from git and rebuilds on every deploy, so it has to be there each time — **without committing it**. Two ways:

**Option A — Fetch it during the build** (if you hold a Curiosa licence)
Keep a copy in storage you control (a private bucket, a presigned URL) and download it in `heroku-postbuild`, before the frontend build. In the root `package.json`:

```json
"heroku-postbuild": "mkdir -p frontend/public/fonts/curiosa && curl -sSfL -o frontend/public/fonts/curiosa/Curiosa-Variable.woff2 \"$CURIOSA_FONT_URL\" && cd frontend && npm install && npm run build"
```

with `CURIOSA_FONT_URL` set as a config var. **Do not `git add` the font** — not on your deploy branch, not on a private one. OIUEEI is EUPL-1.2: run a modified copy as a service and you owe your users its source, and whatever you hand them must not carry a font you have no right to pass on. Keeping it out of git keeps that clean.

**Option B — Use a different typeface**
Edit `frontend/src/fonts/oiueei-fonts.css`, swap the `@font-face` declarations for a font you may redistribute (or drop them), and keep the `Curiosa` family name so the HDS `--font-default` token still resolves. Nothing else — the app already falls back to a system sans when the file is absent.

## Step-by-step Setup

### 1. Create the Heroku app

Create the app via the [Heroku Dashboard](https://dashboard.heroku.com/) (recommended if you want to choose the Europe region) or via CLI:

```bash
heroku create your-app-name
```

Then link your local repo to the app:

```bash
heroku git:remote -a your-app-name
```

### 2. Add buildpacks

Order matters — Node must run before Python so the React build happens before `collectstatic`.

```bash
heroku buildpacks:add heroku/nodejs -a your-app-name
heroku buildpacks:add heroku/python -a your-app-name
```

### 3. Add PostgreSQL

```bash
heroku addons:create heroku-postgresql:essential-0 -a your-app-name
```

This automatically sets the `DATABASE_URL` config var.

### 4. Set config vars

Generate a secure secret key first:

```bash
python -c "import secrets; print(secrets.token_urlsafe(50))"
```

Then set all required variables (replace `your-app-name` and the values as appropriate):

```bash
heroku config:set \
  DJANGO_SETTINGS_MODULE=config.settings.production \
  DJANGO_SECRET_KEY='<your generated key>' \
  DJANGO_ALLOWED_HOSTS='your-app-name.herokuapp.com' \
  CSRF_TRUSTED_ORIGINS='https://your-app-name.herokuapp.com' \
  MAGIC_LINK_BASE_URL='https://your-app-name.herokuapp.com/verify' \
  RSVP_BASE_URL='https://your-app-name.herokuapp.com/rsvp' \
  SHARE_LINK_BASE_URL='https://your-app-name.herokuapp.com/share' \
  OBJECT_STORAGE_ENDPOINT='https://fsn1.your-objectstorage.com' \
  OBJECT_STORAGE_BUCKET='<your-bucket>' \
  OBJECT_STORAGE_REGION='fsn1' \
  OBJECT_STORAGE_ACCESS_KEY='<access-key>' \
  OBJECT_STORAGE_SECRET_KEY='<secret-key>' \
  NPM_CONFIG_PRODUCTION=false \
  -a your-app-name
```

> **Object storage:** the five `OBJECT_STORAGE_*` vars power image and document uploads — the browser gets a short-lived signed URL and writes straight to the bucket, so the file never passes through the dyno. Without them the app runs and serves what it already has; uploads and asset deletion are what fail.
>
> **Create the bucket private, and do not enable object locking.** Objects are made public individually at upload time, which is what keeps a *listable* bucket from exposing the photos of a collection its owner chose to keep private; and locking would break record deletion, `seed_demo --reset` and `cleanup_orphan_images`, all of which delete for real. Give the app credentials scoped to that bucket alone, and use a **separate bucket with separate credentials** for development — the orphan sweep deletes what it finds, and it must never be looking at production.
>
> **Then write the bucket's CORS rules, or nobody can upload anything.** The browser `PUT`s the file straight to the bucket, which makes it a cross-origin request with custom headers — so it sends a preflight `OPTIONS` first, and a store with **no CORS configuration answers that 403**. The upload dies in the browser, before the file leaves the laptop, and **your server sees nothing wrong**: it issued a perfectly good ticket. Worse, the deployment looks healthy from the outside, because every photo already in the bucket goes on loading — reading one is an `<img src>`, which is not a cross-origin request and needs no rules at all. Run this once per bucket, and again whenever your domains change:
>
> ```bash
> heroku run --app your-app-name "python manage.py set_bucket_cors --origin https://your-domain"
> ```
>
> Quote the inner command or the Heroku CLI eats `--origin`. With no `--origin` it falls back to `CORS_ALLOWED_ORIGINS`. It is idempotent, it prints what the bucket allows before and after, and it refuses to overwrite rules it did not write unless you pass `--replace`. `--show` reports without changing anything.

> Set `MEDIA_PUBLIC_BASE_URL` only if you put a CDN or a custom domain in front; it defaults to the bucket's own URL. It says where files are **read** from and nothing else — an upload is a `PUT` to a presigned URL, which is always signed for the bucket, so the Content-Security-Policy names both hosts and a CDN does not break uploading. A wrong value shows up as images that silently refuse to load.

> **Optional — feedback form:** `VITE_FEEDBACK_URL` points the in-app feedback link (foot of Home) at your own form, e.g. `heroku config:set VITE_FEEDBACK_URL='https://<your-form-service>/<your-form>' -a your-app-name`. It is baked into the frontend at build time (config vars are visible to the Heroku build), so changing it requires a redeploy. **No default any more**: without it the component renders nothing rather than quietly forwarding your users' feedback to the upstream project's own form, which they'd have had no way to know about or to name as a processor in their own legal text.

> **Recommended — invitation-email cap:** `INVITE_EMAILS_PER_DAY` caps the invitation emails one
> account may send per day (single + bulk combined), e.g. `heroku config:set INVITE_EMAILS_PER_DAY=150
> -a your-app-name`. **Unset or `0` means no limit** — that is deliberate, because the cap protects
> *your* sending domain's reputation and only you know what your provider tolerates, but it does mean
> a deployment that never sets it has no ceiling on invitation fan-out. A free account can otherwise
> send 100 owner-authored emails per bulk request, riding your domain. Set it before opening sign-ups.

> **Recommended — joins per collection:** `COLLECTION_JOINS_PER_DAY` caps how many people **one
> collection** may be joined by per day through `POST /auth/join/`, e.g. `heroku config:set
> COLLECTION_JOINS_PER_DAY=200 -a your-app-name`. The cap above guards what an *account* sends; this
> guards the door that needs no account at all, and the two are not interchangeable. **Neither way in
> is a secret**: a PUBLIC collection's code is printed in that collection's own URL, and a share token
> exists to be passed around — so without this, anyone can ask your app to mail a magic link to any
> address they type, from your domain. The per-IP rate limit does not reach it: it caps one caller
> asking often, not many callers each mailing a different stranger once, which is the shape of the
> abuse. **Unset or `0` means no limit**, deliberately — a share link pasted into a group chat can
> legitimately bring in hundreds in one evening, and only you know how big a link you handed out.
> Counted per collection, so an abused public code costs that group its day and leaves every other
> collection working. A refusal looks exactly like a success to the caller (the endpoint's unified
> response is what stops it being used to probe which codes are real); you see it in the `security`
> log — `grep` your dyno logs for `COLLECTION_JOINS_PER_DAY` if joins go quiet.
>
> **Optional — a joins alarm:** `COLLECTION_JOINS_ALARM` (e.g. `heroku config:set
> COLLECTION_JOINS_ALARM=500 -a your-app-name`) emails your superusers **once per collection and
> day** when the joins counted for a collection reach that number. It blocks nothing and the owner
> is never told, so you can set the cap above high, or leave it off, and still hear about a group
> that grows suddenly. It counts requests to join, not people who have clicked the link, and works
> with or without the cap. **Unset or `0` is off.**

> **Leave alone — anonymous read ceiling:** `ANON_API_RATE` (default `300/m`) caps how many API
> requests one IP may make per minute **while not signed in**, so a script cannot scrape a PUBLIC
> collection's things, calendars, FAQ and journeys as fast as your dynos answer. It is on by default
> and you do not need to set anything: a signed-in member is never counted, a page is a handful of
> reads (the link preview and the old-address redirect, which ask the database for a visitor, spend the same count and go quiet past it), and the bucket is the real client IP (`TRUSTED_PROXY_COUNT`, `1` on Heroku). Two things to
> know. The count lives in each web process's memory, not in Postgres — it costs no query, and it
> is approximate: every gunicorn process (`WEB_CONCURRENCY` per dyno) counts on its own, so one
> address gets up to the rate times your processes, and a restart or deploy forgets it. And an office
> or school behind a single address shares one allowance — raise it (`heroku config:set
> ANON_API_RATE=1000/m -a your-app-name`) if you serve a group like that, or set it to `0` to switch
> it off. A value that is not a rate (`300/M`, `abc`) fails `manage.py check`, so the release phase
> stops before the dyno boots.

> **Recommended — mass-upload guards:** four per-collection thresholds, all **off unless set**
> (`COLLECTION_THINGS_ALARM` / `_BLOCK`, `COLLECTION_INVITES_ALARM` / `_BLOCK`). The `_ALARM` pair
> emails your superusers once per collection and changes nothing else — a tripwire you watch. The
> `_BLOCK` pair refuses adds that would cross it, including whole CSV batches, until a superuser
> ticks `capacity_unblocked` on that collection in the admin. Things and members are counted
> separately: dumping stock and harvesting a mailing list are different abuses. Pick your own
> numbers — they are infrastructure defence, so they are meant to be adjusted without notice.

> **Recommended — time zone:** `DJANGO_TIME_ZONE` is the deployment's wall clock (an IANA name,
> default `UTC`). It decides what "today" and "now" mean for every date rule — reservation
> horizons, which reminders go out "tomorrow", the day an event counts towards — and it is the
> zone hourly spaces' opening hours are read in, which is what lets the server refuse a slot that
> already began. Set it to where your groups are:
> `heroku config:set DJANGO_TIME_ZONE='Europe/Madrid' -a your-app-name`. Changing it moves every
> day boundary from midnight UTC to local midnight; nothing stored changes (timestamps are kept in
> UTC either way).

> **Leave alone on Heroku — proxy trust:** `TRUSTED_PROXY_COUNT` says how many proxies in front of
> the app are trusted to have appended to `X-Forwarded-For`, and so which entry every per-IP rate
> limit buckets on (counted from the right — only the tail of that header is written by a proxy).
> The default `1` is exactly the Heroku router, which appends the connecting client's address, so
> **you do not need to set it here**. It exists for the two deployments that are not this one:
> `0` when nothing trusted sits in front (gunicorn facing the internet — otherwise the header is
> caller-supplied and one caller mints a fresh bucket per request, defeating every IP limit in the
> app), and `2` when a CDN sits in front of the router.

> **Optional — your own extensions:** `DEPLOYMENT_URLCONFS` mounts URL modules of your own and
> `CREATOR_POLICY` names the class deciding who may create what. Both are how a deployment adds to
> OIUEEI without editing files this repository also edits — see [SELF_HOSTING.md](SELF_HOSTING.md).
>
> **Both are checked before the dyno boots.** They name code by dotted path and are resolved
> lazily, so a typo used to pass every gate and surface as a 500 — for `CREATOR_POLICY`, on
> `GET /auth/me/`, which the SPA calls on every load, i.e. the whole frontend down after a deploy
> that reported success. A Django system check (`core/checks.py`) now imports and instantiates the
> policy, and Django's own URLconf check covers the URL modules. The `release` command runs
> `migrate`, which runs system checks, so a bad value **fails the release phase and Heroku keeps
> the previous release** rather than promoting a broken one.

> **A third check covers the bucket, as a warning rather than an error** (`core.W001`). The five
> `OBJECT_STORAGE_*` vars are one credential set, and storage is genuinely optional — unset, the app
> runs and uploads are simply off. Set **four of the five** and the deployment looks perfectly
> healthy: images already stored keep rendering, the CSP is right, nothing complains — and the first
> person to press Upload gets a 500. `manage.py check` now says so at deploy time. It is a warning
> so it cannot refuse to start the no-storage checkout the setting is optional for; run
> `manage.py check --fail-level WARNING` if you would rather it were fatal on yours.

> **Optional — email language:** `EMAIL_LANGUAGE` sets the **default** language for outbound email (`en`|`es`|`ca`; default `en`), e.g. `heroku config:set EMAIL_LANGUAGE=ca -a your-app-name`. It is the **weakest** level of the hierarchy **deployment → collection (`Collection.language`) → recipient (`User.language`)** (`core/services/email_service.py`, `resolve_email_language`), so it only applies when neither the group nor the member has chosen a language. Catalogues live in `core/services/email_texts/` — to add a language, copy `en.py` → `{lang}.py` and translate the values.

> **Email** is configured separately — see the [Email](#email) section below. Magic-link sign-in does not work until SMTP is set.

> **Note:** Heroku sometimes appends a random suffix to the hostname (e.g. `your-app-name-a1b2c3d4.herokuapp.com`). Check the exact URL after the first deploy and update `DJANGO_ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` if needed.

### 5. Deploy

Heroku deploys from its `main` branch. Push your branch:

```bash
git push heroku HEAD:main
```

### 6. Run migrations

The `Procfile` release command runs migrations automatically on each deploy. If for any reason you need to run them manually:

> **Before a deploy that carries migrations**, take a capture of your own — `heroku pg:backups:capture -a your-app-name` — rather than trusting that last night's scheduled one is close enough. **And delete it once the release has settled**: manual captures do not rotate with the daily ones, so one left behind quietly outlives whatever retention window you promise your members. See [Backups & the restore drill](#backups--the-restore-drill).

```bash
heroku run python manage.py migrate -a your-app-name
```

**A new required column needs a `db_default`.** While the release phase runs, the dynos of the previous version keep serving, and a Django `default` exists only in the new model: their `INSERT`s would leave the column out and fail. Give an `AddField` that is not nullable a `db_default` as well, and drop the column in a later release than the one that stops using it. `reservation_max_hours` is the example: it left the model in one release and its column, kept meanwhile with a database default, was dropped in the next.

### 7. Create a superuser (optional)

Required to access the Django admin at `/oiueei-admin/`:

```bash
heroku run python manage.py createsuperuser -a your-app-name
```

The admin also requires 2FA (`django-otp`) — bootstrap a TOTP device for that superuser and scan the printed `otpauth://` URI into an authenticator app:

```bash
heroku run --app your-app-name "python manage.py add_totp_device <email>"
```

### 8. Seed demo data (optional — and think before you do)

Populates the database with the demo people (Lala/Lele/Lili/Lolo/Lulu) and their collections. Idempotent — safe to re-run.

This is here because it is the fastest way to *see* a populated OIUEEI, which is worth a lot on a local checkout. On a public deployment it puts five fictional people and their things into the same database as your real members, so seed it if you want a guided tour and skip it if you are opening the doors.

```bash
heroku run -a your-app-name "python manage.py seed_demo"           # seed, or update an earlier seed
heroku run -a your-app-name "python manage.py seed_demo --reset"   # wipe demos and re-seed
```

**Quote the inner command.** Without quotes (or a `--` separator), the Heroku CLI intercepts inner flags such as `--reset` as its own and fails with `Nonexistent flag`. Equivalent forms that also work:

```bash
heroku run -a your-app-name -- python manage.py seed_demo --reset
```

`--reset` only deletes demo data (the seeded users/collections/things), leaving any other users and content intact.

### 9. Open the app

```bash
heroku open -a your-app-name
```

## Custom Domain & SSL

### 1. Add domains to Heroku

```bash
heroku domains:add your-domain.com -a your-app-name
heroku domains:add www.your-domain.com -a your-app-name
```

Note the DNS targets returned for each domain — you will need them for your DNS provider.

### 2. Configure DNS

**For `www.your-domain.com`** — add a CNAME record pointing to the DNS target Heroku gave you:

| Type  | Host | Value |
|-------|------|-------|
| CNAME | www  | `<dns-target-from-heroku>` |

**For the root `your-domain.com`** — most DNS providers do not allow a CNAME on the root (`@`). Use your provider's domain forwarding / redirect feature to forward `your-domain.com` → `https://www.your-domain.com`.

> Example (IONOS): Go to Domains → your domain → Domain Forwarding. Set source to `your-domain.com`, destination to `https://www.your-domain.com`, type HTTP redirect (301).

### 3. Enable Automated Certificate Management (SSL)

```bash
heroku certs:auto:enable -a your-app-name
```

After DNS propagates (up to 48 h), Heroku will issue a free TLS certificate for your domain. Check status with:

```bash
heroku domains -a your-app-name
```

Look for `Cert issued` next to your domains.

### 4. Update config vars

```bash
heroku config:set \
  DJANGO_ALLOWED_HOSTS='www.your-domain.com,your-app-name.herokuapp.com' \
  CSRF_TRUSTED_ORIGINS='https://www.your-domain.com,https://your-app-name.herokuapp.com' \
  MAGIC_LINK_BASE_URL='https://www.your-domain.com/verify' \
  RSVP_BASE_URL='https://www.your-domain.com/rsvp' \
  SHARE_LINK_BASE_URL='https://www.your-domain.com/share' \
  -a your-app-name
```

> **Note:** The root domain (`your-domain.com`) will show "Failing - Incorrect DNS Settings" in `heroku domains` because Heroku verifies via DNS CNAME, which cannot be set on the root. This is expected — your DNS provider's redirect will forward users from `your-domain.com` to `https://www.your-domain.com` transparently.

## Email

Sign-in uses magic links, so a working SMTP provider is **mandatory** — without it nobody can log in. Any provider works; below is an example for Mailgun (for SendGrid, set `EMAIL_HOST=smtp.sendgrid.net` and `EMAIL_HOST_USER=apikey`):

```bash
heroku config:set \
  EMAIL_HOST='smtp.mailgun.org' \
  EMAIL_PORT=587 \
  EMAIL_HOST_USER='postmaster@<your-domain>' \
  EMAIL_HOST_PASSWORD='<your SMTP password or API key>' \
  DEFAULT_FROM_EMAIL='noreply@<your-domain>' \
  -a your-app-name
```

| Variable | Description |
|----------|-------------|
| `EMAIL_HOST` | SMTP host (default: `smtp.sendgrid.net`) |
| `EMAIL_PORT` | SMTP port (default: `587`) |
| `EMAIL_HOST_USER` | SMTP username (default: `apikey`) |
| `EMAIL_HOST_PASSWORD` | SMTP password or API key |
| `DEFAULT_FROM_EMAIL` | Sender address |

## Scheduled jobs (cron)

The app relies on seven management commands run on [Heroku Scheduler](https://devcenter.heroku.com/articles/scheduler). Run them as **one daily job** (05:00 UTC is a good choice), each guarded so that one failure does not cancel the rest:

An eighth, `cleanup_orphan_images`, is **its own second job**, and a ninth, `sync_google_calendars`, **a third, every 10 minutes** — see the end of this section.

```
rc=0; python manage.py expire_bookings || rc=1; python manage.py cleanup_rsvps || rc=1; python manage.py close_transfers || rc=1; python manage.py send_reminders || rc=1; python manage.py send_join_summaries || rc=1; python manage.py send_digests || rc=1; python manage.py purge_expired_data --commit || rc=1; exit $rc
```

**Why not `&&`.** It was `&&`, and the shape is wrong for this chain: `&&` stops at the first failure, so a transient error in `expire_bookings` silently cancels the five behind it — `purge_expired_data` included, which is the command that keeps the retention policy true rather than aspirational. A plain `;` runs them all but reports the **last** command's status, so the job exits 0 and scheduler-monitor never says a word. The form above does both jobs: every command runs, `rc` remembers that one of them failed, and `exit $rc` is what Heroku sees — so a broken stage still turns the run red.

⚠️ **Read this before you paste the last one.** `purge_expired_data` deletes real rows, and it is the command that turns the retention policy from a paragraph into something true — a deployment that never arms it keeps everything forever, which is not a valid answer to "how long do you keep this?". But the periods it enforces are the `RETENTION_*` settings, and their defaults are **one deployment's decisions**, not a law you inherit: set them for your own regime first (`0` keeps a category indefinitely — see the retention section of `README.md`). Then run it **by hand, without the flag**, and read what it says it would do:

```bash
heroku run --app <app> "python manage.py purge_expired_data"
```

Without `--commit` it only counts, so that is safe to run at any time; the flag is the whole difference between a preview and a deletion. Once the counts look like your policy, leave it armed in the chain above. Quote the inner command or the Heroku CLI eats the flag.

One more thing about that first armed run: on an established database **every** account dormant for the full period becomes a candidate on the same night, and the warnings are sent synchronously. `--max-warnings` caps them at **200 per run** by default so a backlog drains over several nights instead of arriving at your mail provider as one burst. Nobody is dropped by that — the mark is written only on a successful send, so whoever is not reached tonight is a candidate again tomorrow, and each grace period is counted from that person's own warning. `--max-warnings 0` lifts the cap if you know your provider can take it.

Heroku Scheduler config lives in the dashboard and nowhere else, so keep the dashboard in sync with this table — it is the only version of the schedule you can read.

| Command | Cadence | What it does |
|---|---|---|
| `python manage.py expire_bookings` | daily (chained) | Expires PENDING bookings past 72h; restores single-use things to ACTIVE. Also lapses the orders whose day has passed, the requests to give up a shared thing's booking that can no longer be answered (that booking has started, gone or stopped holding), and the swaps with no move in 7 days. |
| `python manage.py cleanup_rsvps` | daily (chained) | Deletes RSVP tokens that expired 24h+ ago. |
| `python manage.py close_transfers` | daily (chained) | Sets `returned_date` on transfers whose ACCEPTED booking's `end_date` has passed. |
| `python manage.py send_reminders` | daily (chained) | Pickup reminders for loans and rentals that start tomorrow and return reminders for those that end tomorrow (to the borrower and to the team that runs the thing), and arrival reminders for on-site reservations that start tomorrow (to the member who booked). Also reminds whoever's turn it is in a swap, the day before it lapses. |
| `python manage.py send_join_summaries` | daily (chained, **before** `send_digests`) | Tells each group's curators (founder and co-curators) who joined since the last summary, one email each; names only people still in the group; a curator who silenced the group's summaries (`Collection.digest_muted`) gets none, and each email carries the one-click link to do it. Safe to run twice: the day is claimed in `Collection.join_summary_sent_on` before anything is sent, and a day the Scheduler skipped is picked up (up to 7 days back). NULL there means "never looked at" (first summary: only yesterday); each pass dates the groups that had nothing to tell. |
| `python manage.py send_digests` | daily (chained) | Weekly digests (Mondays) and monthly digests (1st); the command no-ops on other days. |
| `python manage.py purge_expired_data --commit` | daily (chained) | Enforces the retention periods (GDPR art. 5.1.e): anonymises the analytics log, and deletes invited guests who never came in, old activity rows, notifications, reports, and inactive accounts after a warning email (at most 200 warnings per run — see `--max-warnings`). Also, on fixed periods that are not settings: invitation records after 12 months, members' suggestions of somebody to invite (12 months after a decision, 60 days unanswered), a reservation's contact phone the day after the booking (sealing any still in plain text first), and the contact details a library asked a borrower for, 90 days after the return date. **Dry-run without `--commit`** — read the warning above before arming it. |
| `python manage.py sync_google_calendars` | every 10 minutes (its own job) | Brings each curator's connected Google Calendar up to date with their collection's reservations; one link failing never stops the others. Does nothing, and says so, while `GOOGLE_CALENDAR_CLIENT_ID` / `GOOGLE_CALENDAR_CLIENT_SECRET` are not set. **Not chained** — see the end of this section. |
| `python manage.py cleanup_orphan_images --bucket <bucket> --commit` | daily (its own job, after the chain) | Deletes uploads that never became a record (a form opened, a photo uploaded, never submitted) from the bucket, between 24 hours and 30 days old. **Not chained**, and **dry-run without `--commit`** — see the end of this section. |

The daily commands are safe to run every day — each checks the current state and no-ops when there's nothing to do, so a repeated run costs a few seconds and changes nothing.

If you want a periodic report on your own numbers, the `Event` log and `DailyActivity` are there to be queried and a command of your own can ride the same chain — this repository ships the instrumentation, not the report.

**A job of its own, not in the chain:** `cleanup_orphan_images` (delete orphaned uploads from the bucket) runs **daily, as a second Scheduler job** a little after the chain (05:30 UTC is a good choice):

```
python manage.py cleanup_orphan_images --bucket <bucket> --commit
```

`<bucket>` is the **real name of your bucket**, the value of `OBJECT_STORAGE_BUCKET`, not the placeholder: the command refuses to run with `--commit` unless `--bucket` names the very bucket the app has configured, and refuses a mismatched name even on a dry-run, so a wrong name is a refusal and never a deletion from another deployment's storage. It is a job of its own because it is the one command here that deletes from the **bucket** rather than from the database: if it fails (a storage hiccup) it must not cancel the chain behind it, and a failing chain must not hide it — each job reports its own status. (Quote the inner command if you run it by hand, or the Heroku CLI eats the flags: `heroku run --app <app> "python manage.py cleanup_orphan_images --bucket <bucket> --commit"`.)

**Why it is safe to schedule now.** The work it used to share happens at the moment it matters: a photo that a save replaces or removes is deleted from the bucket by that very save, and a key another row still holds is never deleted (`core/services/asset_cleanup.py`). What is left for the sweep is only the uploads whose form was never submitted. And it keeps its own rails:

- **A window, not the whole bucket.** It only considers objects between `--min-age-hours` (24 by default, so an upload in the middle of a form is never mistaken for an orphan) and `--max-age-days` (30 by default). A daily run catches each orphan well inside it.
- **Only the upload folders** (`oiueei/things`, `/collections`, `/users`, `/documents`) — anything else in the bucket is out by construction, not by exception: a dry-run over the whole `oiueei/` tree lists the build's own Curiosa font (`oiueei/assets/`, downloaded by `heroku-postbuild`, not in git), and deleting it would have broken every deploy after it. A `--prefix` outside the upload folders is refused before anything is listed.
- **Keys in use are kept.** Every asset field in the database (thing photos and galleries, profile photos, collection covers and welcome documents) is cross-referenced before anything is deleted.
- **`--bucket` is mandatory** with `--commit`, as above.

Before you arm it, run it **once by hand without `--commit`** and read what it says it would delete — it only lists, so that is safe at any time: `heroku run --app <app> "python manage.py cleanup_orphan_images"`.

**Another job of its own, every 10 minutes:** `sync_google_calendars`, only if the deployment configured a Google OAuth client (without one it prints that there is nothing to do and exits, so arming it anyway costs a dyno start every 10 minutes and nothing else):

```
python manage.py sync_google_calendars
```

It is not in the daily chain on purpose: it runs far more often, it calls Google and can be slow or fail on its own, and a failing chain must not hide it any more than it should cancel the chain. It is also what finishes a sync a web request left half done: "Sync now" and the first sync after connecting stop after 20 calls to Google to stay inside the router's 30 seconds, and this pass carries on from where they stopped.

## Backups & the restore drill

Scheduled logical backups run daily (`heroku pg:backups:schedule DATABASE_URL --at '04:00 Europe/Madrid' -a your-app-name`; check with `heroku pg:backups:schedules`).

**What that buys, and what it doesn't.** `heroku pg:info` prints two lines that read like a contradiction and are not: on an Essential-tier database `Rollback: Unsupported` sits next to `Continuous Protection: On`. The continuous protection is Heroku's own — it is how *they* recover their fleet, and you cannot invoke it. Your instrument is the daily dump, so **the worst case is losing up to a day** (a failure at 03:59 falls back to yesterday's 04:00 run). Point-in-time recovery starts at the Standard tier; if a day of loss is too much for what your deployment holds, that is the decision to take, not a backup setting to tune.

**The schedule belongs to one database, not to the app.** It is armed against a specific `DATABASE_URL`. Recreate or swap the Postgres add-on — a plan change, a restore-from-scratch, anything that gives you a new database — and the schedule does not follow: re-arm it and check `pg:backups:schedules` afterwards.

**Scheduled backups rotate; the ones you take by hand do not.** A capture before a risky deploy (`heroku pg:backups:capture`) is a good habit, and it lives on its own for as long as you leave it there — the daily window closes over the automatic ones around it and steps over yours. That matters beyond tidiness: **if your privacy notice tells people how long backups keep their data, a forgotten manual capture makes that sentence false**, and in the direction that counts. So delete it once the release has settled — `heroku pg:backups:delete <id> -a your-app-name --confirm your-app-name` — and make that the step after "the deploy is good", not a thing you remember later. Automating the deletion is the wrong reflex: the daily ones already rotate, so a cron would only ever clean up after a human decision, and it needs a write-scoped Heroku token — which on Heroku is account-wide, so the job that prunes backups can also delete the app. If you want a safety net, let it be one that **tells** you a backup has aged past your stated window (a read-scoped token, `heroku authorizations:create --scope read`), and keep the deletion in human hands.

**An untested backup is a hope, not a backup** — run this drill after any big schema change, and at least every ~6 months. It restores the latest backup into a **throwaway** database and never touches the one your app is serving from:

```bash
# 1. Confirm backups exist and are Completed
heroku pg:backups -a your-app-name

# 2. Create a throwaway database (cents/hour, prorated), then STOP and read
#    `pg:info`: DATABASE_URL must still name your original add-on, and the new
#    one comes up as HEROKU_POSTGRESQL_<COLOR>_URL. Copy that name from the
#    output — the next command is the one that can go wrong, and typing the
#    colour from memory is how it does.
heroku addons:create heroku-postgresql:essential-0 -a your-app-name
heroku addons:wait -a your-app-name
heroku pg:info -a your-app-name

# 3. Restore the latest backup INTO THE THROWAWAY — always name the target.
#    Two things protect you here, and neither is the confirmation prompt:
#    the name is VALIDATED (a target that doesn't exist errors out and lists
#    the valid ones — it never falls back to DATABASE), and the target is in
#    the line you typed, so re-read that line before pressing enter. The
#    prompt itself says only "This command will affect the app <name>": it is
#    identical for a drill and for an overwrite, so it cannot be what tells
#    them apart. Run it without --confirm anyway — the pause is worth having,
#    and --confirm with no target at all restores over DATABASE without ever
#    stopping: that is disaster recovery, in the same keystrokes as a drill.
heroku pg:backups:restore <backup-id> HEROKU_POSTGRESQL_<COLOR>_URL -a your-app-name

# 4. Verify from a one-off dyno (no local psql needed): row counts + the last
#    migration the restored database knows. The NAME, not the count: a count
#    tells you how many migrations ran, never which — and "did this backup
#    catch the release I just shipped?" is the question the drill exists to
#    answer.
#    ONE LINE, semicolons, no inner quotes in the python. Split across lines it
#    breaks twice over: the shell hands `-c` an empty argument and runs the
#    rest as commands, and the continuation lines arrive indented, which is a
#    syntax error even if they didn't. Copy it whole.
heroku run -a your-app-name -- bash -c 'DATABASE_URL=$HEROKU_POSTGRESQL_<COLOR>_URL python manage.py shell -c "from core.models import User, Collection, Thing; from core.models.booking import BookingPeriod; from django.db.migrations.recorder import MigrationRecorder; print(User.objects.count(), Collection.objects.count(), Thing.objects.count(), BookingPeriod.objects.count()); print(MigrationRecorder.Migration.objects.last().name)"'

# 5. Sanity-check: the counts should match what the app holds, minus whatever
#    happened after the backup's timestamp, and the migration name should be the
#    newest one in core/migrations/. Then destroy the throwaway (stops the
#    billing) — note this takes the ADD-ON name (postgresql-<word>-<digits>,
#    from step 2), not the colour:
heroku addons:destroy <addon-name> -a your-app-name --confirm your-app-name
heroku pg:info -a your-app-name   # only DATABASE_URL should remain
```

The app restarts briefly when the throwaway is attached and again when destroyed (config vars change) — harmless, but not something to do at a busy hour.

**The throwaway may come up on a newer Postgres major than the one you run** (a 17.9 database, a 18.3 throwaway, observed 2026-09). Let it: a logical dump restores forward, so the drill still proves what it is for — and it proves, for free, that your data goes into the next major, which is the rehearsal you would otherwise have to arrange for the upgrade. A restore that fails *there* is a finding about the upgrade, not about your backups; the database your app serves from was never involved.

## Troubleshooting

**Bad Request (400)** — Check `DJANGO_ALLOWED_HOSTS`. The actual Heroku hostname may include a random suffix. Run `heroku open -a your-app-name` to confirm the exact URL.

**Build fails in `heroku-postbuild`** — if you use Option A for the font, a wrong or unreachable `CURIOSA_FONT_URL` makes `curl -f` exit non-zero and fails the build. Check the URL, or switch to Option B (a different typeface). See the Font Notice section above.

**Release command fails (migrate)** — `DATABASE_URL` may not be set. Verify with `heroku config -a your-app-name` and ensure the Postgres add-on was created.

**App works but fonts look wrong** — Font files were not included in the build. See Option A or Option B in the Font Notice section.

**`ERR_SSL_UNRECOGNIZED_NAME_ALERT` on custom domain** — SSL cert not yet issued. Run `heroku certs:auto:enable -a your-app-name` and wait for DNS propagation. Check with `heroku domains -a your-app-name`.
