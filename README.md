<div align="center">

# 🌐 Domain Notifier Bot

**Check domain availability, inspect RDAP details, and get instant Telegram alerts the moment a taken domain becomes available.**

Serverless. Fast. Zero VPS required.

![Cloudflare Workers](https://img.shields.io/badge/Cloudflare_Workers-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![Cloudflare D1](https://img.shields.io/badge/Cloudflare_D1-SQLite-F38020?style=flat-square&logo=cloudflare&logoColor=white)
![Telegram Bot API](https://img.shields.io/badge/Telegram_Bot_API-26A5E4?style=flat-square&logo=telegram&logoColor=white)
![RDAP](https://img.shields.io/badge/IANA_RDAP-Domain_Lookup-2563EB?style=flat-square)
![Vitest](https://img.shields.io/badge/Tests-Vitest-6E9F18?style=flat-square&logo=vitest&logoColor=white)
![License](https://img.shields.io/badge/License-MIT-111827?style=flat-square)

[Use the Bot](#-for-telegram-users) · [Features](#-highlights) · [Architecture](#-architecture) · [Deploy Your Own](#-step-by-step-deployment) · [Local Testing](#-local-development--testing)

</div>

---

## ✨ Highlights

| | Capability | What it gives you |
| --- | --- | --- |
| 🔎 | **Instant Availability Checks** | Type any domain directly (no `/start` needed) or send `/check example.com` |
| 📦 | **Bulk Check** | Paste up to **5 domains** (one per line) and get one combined summary |
| 🔍 | **Other TLD Comparison** | Compare `.com`, `.dev`, `.io`, `.net`, `.org`, and `.app` variants in one tap |
| 📊 | **RDAP Details** | View registrar, registration date, expiry countdown, and status flags (`redemptionPeriod`, `pendingDelete`) |
| 🎛️ | **Clean Modern UI** | Built around Telegram's `/` command menu and compact inline message options (no bulky bottom keyboard) |
| 📋 | **Watchlist Manager** | Tap any domain in `/list` to **Re-check**, **Pause / Resume**, or **Remove** (with confirmation) |
| 🎉 | **Smart One-Time Alerts** | Notifies once when a domain becomes free (with **Namecheap** & **Porkbun** links) and resets if registered again |
| ⚡ | **Optimized Cron Engine** | Checks each unique domain once per 12-hour run across all users and writes updates in a single D1 batch |
| 🔐 | **Secure & Configurable** | Optional webhook secret verification (`X-Telegram-Bot-Api-Secret-Token`) and per-user watch limit |

---

# 👤 For Telegram Users

No technical knowledge required. Think of **Domain Notifier Bot** as a **price-drop alert for website names**.

### How It Works in 3 Steps

1. **Send a domain** — Just type `example.com` (links like `https://www.example.com/about` are cleaned automatically).
2. **See status & details** — Instantly find out if it is free or registered, when it expires, and whether other extensions are free.
3. **Tap `🔔 Notify Me`** — If it is taken, the bot watches it automatically every **12 hours** and sends you a Telegram message the moment it becomes available.

### What It Looks Like in Chat

```text
You:   coolbrand.dev

Bot:   ❌ Registered (Unavailable)

       🌐 coolbrand.dev
       ⏳ Expires: 2027-05-01 (⚠️ in 18d)
       🔥 Notice: Domain is in redemption/pending delete!

       [ 🔔 Notify Me ]   [ 📊 Details ]
       [ 🔄 Re-check  ]   [ 🔍 Other TLDs ]
       [          📋 My Domains          ]
```

And when a watched domain drops:

```text
Bot:   🎉 GOOD NEWS!

       🌐 coolbrand.dev

       ✅ This domain appears to be AVAILABLE now!
       Register it before someone else does.

       [ 🌐 Namecheap ]   [ 🐷 Porkbun ]
       [        🗑️ Stop Tracking        ]
```

### Bot Commands (`/` Menu)

| Command | What It Does |
| --- | --- |
| `/start` | Opens the quick-options menu (and clears any old v1 bottom keyboard) |
| `/check [domain]` | Checks availability and expiry info with inline options |
| `/watch [domain]` | Checks a domain and starts tracking it if registered |
| `/list` | Opens your watchlist — tap any domain for its management card |
| `/remove [domain]` | Stops tracking a domain (or opens `/list` if omitted) |
| `/pause [domain]` | Mutes alerts for a domain without deleting it |
| `/resume [domain]` | Re-enables alerts for a paused domain |
| `/stats` | Shows your watchlist usage and bot monitoring stats |
| `/help` | Displays all commands and quick tips |

> **Tip:** You can skip `/check` completely — just send any domain name like `myidea.com` directly, or send up to 5 domains separated by new lines for a quick bulk check.

### Inline Options Explained

- **After checking a registered domain:** `🔔 Notify Me` · `📊 Details` · `🔄 Re-check` · `🔍 Other TLDs` · `📋 My Domains`
- **After checking an available domain:** `🌐 Namecheap` · `🐷 Porkbun` · `🔄 Re-check` · `🔍 Other TLDs` · `📋 My Domains`
- **Inside a `/list` domain card:** `🔄 Re-check` · `⏸️ Pause` / `▶️ Resume` · `🗑️ Remove` (asks for confirmation) · `⬅️ Back to List`

### User FAQ

<details>
<summary><b>How often are watched domains checked?</b></summary>

Every **12 hours** automatically (`00:00 UTC` and `12:00 UTC` — **5:30 AM & 5:30 PM IST**). You can also tap **Re-check** anytime on any domain card.
</details>

<details>
<summary><b>Will the bot spam me once a domain becomes available?</b></summary>

No. It sends **one** availability alert per drop. If someone else registers the domain again later, the alert flag resets automatically so you can be notified if it drops again.
</details>

<details>
<summary><b>How many domains can I track?</b></summary>

By default, up to **20 domains per user** (configurable by the bot host via `MAX_WATCHED_DOMAINS`).
</details>

<details>
<summary><b>Why does a domain sometimes say "Couldn't check"?</b></summary>

Some registries either do not publish an RDAP server in IANA's directory or temporarily throttle/time out requests. In those cases, the bot keeps your domain safely in your watchlist and tries again on the next run.
</details>

---

# 🛠️ For Developers

Want to self-host your own instance, study how serverless Telegram bots work, or extend the codebase? Everything runs on **Cloudflare Workers + D1** with zero external servers or always-on processes.

## 🏗️ Architecture

```text
                    Telegram User
                         │
                         │  Message / Command / Inline Tap
                         ▼
               ┌───────────────────┐
               │ Telegram Bot API  │
               └─────────┬─────────┘
                         │  POST Webhook (optional secret token)
                         ▼
     ┌───────────────────────────────────────┐
     │           Cloudflare Worker           │
     │                                       │
     │  ├─ index.js         (router & UI)    │
     │  ├─ formatters.js    (HTML & links)   │
     │  ├─ telegram.js      (API wrapper)    │
     │  ├─ domainChecker.js (RDAP lookups)   │
     │  ├─ database.js      (D1 queries)     │
     │  └─ watcher.js       (cron checker)   │
     └───────────┬───────────────┬───────────┘
                 │               │
      D1 Queries │               │ RDAP (6h cached bootstrap)
      (& batch)  │               ▼
                 │     ┌───────────────────┐
                 │     │    IANA RDAP      │
                 │     │    Bootstrap      │
                 │     └─────────┬─────────┘
                 │               │
                 │               ▼
                 │     Authoritative TLD
                 │        RDAP Server
                 ▼
     ┌───────────────────────┐
     │     Cloudflare D1     │
     │                       │
     │  ├─ watched_domains   │
     │  └─ user_sessions     │
     └───────────────────────┘
                 ▲
                 │  Runs every 12 hours (0 0,12 * * *)
     ┌───────────────────────┐
     │     Cron Trigger      │
     └───────────────────────┘
```

### Design Decisions Worth Knowing

- **No in-memory user state:** All conversation state lives in `user_sessions` (D1), so stateless Worker cold starts never break flows.
- **64-byte-safe `callback_data`:** Watched domain buttons pass compact integer IDs (`w:v:42`, `w:p:42`, `w:rm:42`), scoped by `user_id`. Unusually long checked domains fall back to `user_sessions`.
- **Subrequest-friendly cron runs:** `watcher.js` groups active (`paused = 0`) rows by unique domain, checks RDAP **once per domain**, isolates per-user notification failures, and saves all updates using a single `env.DB.batch()`.
- **Safe HTML formatting:** All user/registry strings are escaped with `escapeHtml()` to avoid MarkdownV2 parsing errors.
- **Defensive RDAP parsing:** 6-hour in-memory bootstrap cache, 10-second request timeouts, trailing-slash normalization, and graceful fallback when registry JSON omits optional fields.

---

## 🧰 Tech Stack

| Technology | Role |
| --- | --- |
| **JavaScript (ES Modules)** | Bot logic & modular handlers |
| **Cloudflare Workers** | Serverless webhook + cron runtime |
| **Cloudflare D1** | SQLite database (`watched_domains`, `user_sessions`) |
| **Telegram Bot API** | Webhooks, `/` menu (`setMyCommands`), inline keyboards, callbacks |
| **IANA RDAP** | Official domain availability, registrar, expiry & status lookups |
| **Cloudflare Cron Triggers** | Scheduled background monitoring (`0 0,12 * * *`) |
| **Wrangler v4** | Local emulation, D1 migrations, secrets, deployment |
| **Vitest + `@cloudflare/vitest-plugin`** | Unit + Worker/D1 integration tests |

---

## 📁 Project Structure

```text
domain-notifier-worker/
├── migrations/
│   └── 0002_v2_features.sql    # Upgrade script for existing v1 D1 databases
├── src/
│   ├── index.js                # Entry point: webhook auth, commands, callbacks, bulk check
│   ├── database.js             # D1 queries, user scoping, stats, batched update statements
│   ├── domainChecker.js        # IANA bootstrap cache, RDAP parser, TLD variant checker
│   ├── formatters.js           # HTML views, expiry countdowns, relative time, registrar links
│   ├── telegram.js             # fetch() wrapper: sendMessage, editMessageText, callbacks
│   └── watcher.js              # Deduplicated 12h monitoring loop + batched D1 updates
├── test/
│   ├── index.spec.js           # Webhook, commands, callbacks, limit & secret tests
│   ├── watcher.spec.js         # Deduplication, notify-once, reset & error isolation tests
│   └── domainChecker.spec.js   # RDAP JSON parsing & TLD variant tests
├── schema.sql                  # Full D1 schema for fresh installations
├── wrangler.jsonc              # Worker entry point, D1 binding & cron trigger
├── package.json
└── vitest.config.mjs
```

---

## ⚙️ Configuration & Secrets

| Name | Type | Required | Default | Purpose |
| --- | --- | --- | --- | --- |
| `TELEGRAM_BOT_TOKEN` | Worker Secret | Yes | — | Bot token from `@BotFather` |
| `TELEGRAM_WEBHOOK_SECRET` | Worker Secret | Recommended | *(disabled)* | Verifies `X-Telegram-Bot-Api-Secret-Token` on webhook `POST` requests (returns `401` on mismatch) |
| `MAX_WATCHED_DOMAINS` | Worker Var | No | `20` | Maximum domains a single user can track |
| `DB` | D1 Binding | Yes | — | Configured in `wrangler.jsonc` (`domain-notifier-db`) |

---

## 🚀 Step-by-Step Deployment

### Prerequisites

- **Node.js** & **npm**
- A **Cloudflare** account
- A **Telegram bot token** from `@BotFather` (`/newbot`)

### 1. Clone & Install

```bash
git clone https://github.com/igamanraj/Domain-Notifier-Bot.git
cd Domain-Notifier-Bot
npm install
```

### 2. Create the D1 Database & Configure `wrangler.jsonc`

```bash
npx wrangler d1 create domain-notifier-db
```

Copy the returned `database_id` into `wrangler.jsonc`:

```json
{
  "name": "domain-notifier-worker",
  "main": "src/index.js",
  "compatibility_date": "2026-11-18",
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "domain-notifier-db",
      "database_id": "YOUR_DATABASE_ID"
    }
  ],
  "triggers": {
    "crons": ["0 0,12 * * *"]
  },
  "vars": {
    "MAX_WATCHED_DOMAINS": "20"
  }
}
```

### 3. Apply the Database Schema

- **Fresh database:**
  ```bash
  npx wrangler d1 execute domain-notifier-db --remote --file=./schema.sql
  ```
- **Upgrading an existing v1 database to v2** *(run once before deploying)*:
  ```bash
  npx wrangler d1 execute domain-notifier-db --remote --file=./migrations/0002_v2_features.sql
  ```

### 4. Set Worker Secrets

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET   # optional, recommended
```

### 5. Deploy the Worker

```bash
npx wrangler deploy
```

Note your Worker URL: `https://domain-notifier-worker.<your-subdomain>.workers.dev`.

### 6. Connect Telegram Webhook & Register `/` Commands

**PowerShell (Windows):**

```powershell
$token = "YOUR_TELEGRAM_BOT_TOKEN"
$workerUrl = "https://YOUR_WORKER_URL"

# 1. Set webhook (uncomment secret_token if you set TELEGRAM_WEBHOOK_SECRET)
$webhookBody = @{ url = $workerUrl }
# $webhookBody.secret_token = "YOUR_WEBHOOK_SECRET"

Invoke-RestMethod -Method Post `
  -Uri ("https://api.telegram.org/bot" + $token + "/setWebhook") `
  -ContentType "application/json" `
  -Body ($webhookBody | ConvertTo-Json)

# 2. Register the / command menu
$commandsBody = @{
  commands = @(
    @{ command = "start";  description = "Open menu & welcome guide" }
    @{ command = "check";  description = "Check if a domain is available" }
    @{ command = "watch";  description = "Track a domain for availability" }
    @{ command = "list";   description = "View & manage tracked domains" }
    @{ command = "remove"; description = "Stop tracking a domain" }
    @{ command = "pause";  description = "Pause alerts for a domain" }
    @{ command = "resume"; description = "Resume alerts for a domain" }
    @{ command = "stats";  description = "View monitoring stats" }
    @{ command = "help";   description = "Show commands & tips" }
  )
} | ConvertTo-Json -Depth 4

Invoke-RestMethod -Method Post `
  -Uri ("https://api.telegram.org/bot" + $token + "/setMyCommands") `
  -ContentType "application/json" `
  -Body $commandsBody
```

<details>
<summary><b>Bash / curl (macOS / Linux)</b></summary>

```bash
TOKEN="YOUR_TELEGRAM_BOT_TOKEN"
WORKER_URL="https://YOUR_WORKER_URL"

# 1. Set webhook (add "secret_token":"YOUR_WEBHOOK_SECRET" if enabled)
curl -X POST "https://api.telegram.org/bot${TOKEN}/setWebhook" \
  -H "Content-Type: application/json" \
  -d "{\"url\":\"${WORKER_URL}\"}"

# 2. Register the / command menu
curl -X POST "https://api.telegram.org/bot${TOKEN}/setMyCommands" \
  -H "Content-Type: application/json" \
  -d '{
    "commands": [
      {"command":"start","description":"Open menu & welcome guide"},
      {"command":"check","description":"Check if a domain is available"},
      {"command":"watch","description":"Track a domain for availability"},
      {"command":"list","description":"View & manage tracked domains"},
      {"command":"remove","description":"Stop tracking a domain"},
      {"command":"pause","description":"Pause alerts for a domain"},
      {"command":"resume","description":"Resume alerts for a domain"},
      {"command":"stats","description":"View monitoring stats"},
      {"command":"help","description":"Show commands & tips"}
    ]
  }'
```

</details>

### 7. Verify It's Live

```powershell
(Invoke-RestMethod ("https://api.telegram.org/bot" + $token + "/getWebhookInfo")).result
```

Confirm `url` matches your `workers.dev` URL and `last_error_message` is empty, then message `/start` to your bot!

---

## 💻 Local Development & Testing

### Run Automated Tests

```bash
npx vitest run
```

Covers webhook auth, command/callback flows, watch limits, inline confirmation, bulk checks, RDAP parsing, TLD variants, watcher deduplication, notify-once logic, and per-user error isolation.

### Run Locally with Real Telegram

1. Initialize local D1 (first time only):
   ```bash
   npx wrangler d1 execute domain-notifier-db --local --file=./schema.sql
   ```
   *(If upgrading an existing local v1 DB, run `--file=./migrations/0002_v2_features.sql` instead.)*
2. Put `TELEGRAM_BOT_TOKEN=...` inside a local `.env` file (never commit it!).
3. **Terminal 1** — Start the local Worker:
   ```bash
   npx wrangler dev --port 8787
   ```
4. **Terminal 2** — Expose port `8787` over HTTPS (using Cloudflare Tunnel or ngrok):
   ```bash
   cloudflared tunnel --url http://127.0.0.1:8787
   ```
5. **Terminal 3** — Run `setWebhook` using the temporary `https://....trycloudflare.com` URL.
6. Test the cron job manually anytime:
   ```bash
   curl "http://127.0.0.1:8787/cdn-cgi/local/scheduled"
   ```

> Remember to point `setWebhook` back to your production `workers.dev` URL once you finish testing locally.

---

## 🗄️ Database Schema

### `watched_domains`

Stores every user's watchlist and the latest RDAP snapshot.

| Column | Type | Notes |
| --- | --- | --- |
| `id` | `INTEGER PRIMARY KEY` | Used in compact inline `callback_data` |
| `user_id` | `TEXT NOT NULL` | Telegram user ID (`UNIQUE(user_id, domain)`) |
| `username` | `TEXT` | Optional Telegram handle |
| `domain` | `TEXT NOT NULL` | Normalized domain name |
| `status` | `TEXT NOT NULL` | `registered` or `available` |
| `notified` | `INTEGER NOT NULL` | `0` = not yet alerted, `1` = already alerted |
| `paused` | `INTEGER NOT NULL` | `0` = active, `1` = paused (skipped by cron) |
| `registrar` | `TEXT` | Parsed from RDAP vCard |
| `registered_at` | `TEXT` | ISO registration date |
| `expires_at` | `TEXT` | ISO expiration date |
| `rdap_status` | `TEXT` | Comma-separated EPP/RDAP status strings |
| `last_checked_at` | `TEXT` | ISO timestamp of most recent check |
| `last_error` | `TEXT` | Last RDAP or delivery error (cleared on success) |
| `created_at` / `updated_at` | `TEXT NOT NULL` | ISO timestamps |

### `user_sessions`

Stores lightweight per-user state (`user_id`, `username`, `step`, `domain`, `status`, `updated_at`) for multi-step prompts and long-domain callback fallbacks.

---

## 🔐 Security

- Never commit `.env`, `.dev.vars`, `.wrangler/`, or `node_modules/`.
- Always store `TELEGRAM_BOT_TOKEN` and `TELEGRAM_WEBHOOK_SECRET` via `wrangler secret put`.
- If a token is ever exposed, revoke/rotate it immediately in `@BotFather`.
- All watched-domain queries and inline actions enforce `WHERE user_id = ?` so users can only view or modify their own domains.

---

## 🛣️ Roadmap

### Shipped (v2)

- [x] Telegram `/` command menu & inline message options (removed reply keyboard)
- [x] Direct domain input without `/start` + bulk checks (up to 5 domains)
- [x] RDAP details parsing (registrar, registration date, expiry countdown, urgent status alerts)
- [x] TLD variant comparison (`.com`, `.dev`, `.io`, `.net`, `.org`, `.app`)
- [x] Direct Namecheap & Porkbun links on available domains
- [x] `/list` domain cards with Re-check, Pause/Resume & confirmed Remove
- [x] Deduplicated cron checks & batched D1 writes
- [x] Optional webhook secret verification & configurable `MAX_WATCHED_DOMAINS`
- [x] `/stats` & `/help` commands
- [x] Vitest unit & integration test suite

### Future Ideas

- [ ] Automatic expiry countdown alerts (30 / 7 / 1 days before expiration)
- [ ] Faster check cadence for domains in `redemptionPeriod` / `pendingDelete`
- [ ] Retry with backoff for transient RDAP timeouts
- [ ] Per-user request rate limiting

---

## 🤝 Contributing

1. Fork the repository and create a branch (`git checkout -b feature/my-feature`).
2. Make your changes and run `npx vitest run`.
3. Commit and push your branch, then open a Pull Request.

---

## 📄 License

Distributed under the **MIT License**.

## 👨‍💻 Author

**Aman Raidas** — [github.com/igamanraj](https://github.com/igamanraj)

<div align="center">

If this project helped you, consider giving it a ⭐ on GitHub!

</div>
