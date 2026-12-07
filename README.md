# Crossover Dashboard (standalone, Vercel-ready)

A separate web app deployed on **Vercel** — not part of the bot's process — that lets a server
admin log in with Discord and change the bot's per-guild settings (prefix,
game room channel, language, cross-server play) from a form instead of
typing `!settings` in Discord.

It talks to Discord only over REST (login, guild list, channel rename) and
to the **same Upstash Redis database the bot itself uses**. The bot must run
on a separate always-on host (for example, your bot host/Pella); do not run the
Discord Gateway process on Vercel. The dashboard is designed for Vercel's
short-lived serverless functions and does not need a local persistent disk.

## How it stays in sync with the bot

The bot (running separately, e.g. on Pella) loads these values at startup. It has been updated (see `handlers/remoteStore.js`
→ `startAutoRefresh`, used by `handlers/prefix.js`, `handlers/language.js`,
`handlers/gameRoom.js`, and `handlers/onlineMode.js`) to re-read settings, scores, Premium, friends and profile cosmetics from Redis every 15 seconds by default, so a change saved here — prefix,
language, game room, or cross-server play — shows up in the running bot
within about 15 seconds by default, no bot restart needed. Set `CROSSOVER_REMOTE_REFRESH_MS` on the bot to tune the interval (minimum 15 seconds).

## One-time setup

### 1. Discord application

Use the **same application** as the bot (Discord Developer Portal → your
app → OAuth2):
- Note the **Client ID** and generate/copy a **Client Secret**.
- Under **Redirects**, add: `https://<your-vercel-domain>/api/auth/callback`
  (you'll know the exact domain after step 3's first deploy — you can add it
  afterwards, then redeploy).

### 2. Upstash Redis

Use the **same database** the bot's `UPSTASH_REDIS_REST_URL` /
`UPSTASH_REDIS_REST_TOKEN` point to (console.upstash.com → your database →
REST API). If the bot doesn't have Upstash configured yet, set it up there
first (see the bot's own `handlers/remoteStore.js`) — both apps must point
at the exact same database, or the dashboard will be editing settings the
bot never reads.

### 3. Deploy to Vercel

1. Push this folder to its own GitHub repo (or upload it directly in the
   Vercel dashboard).
2. In Vercel: **New Project** → import the repo → it auto-detects Next.js.
3. Add these Environment Variables before the first deploy (Project →
   Settings → Environment Variables):

   | Variable | Value |
   |---|---|
   | `DISCORD_CLIENT_ID` | from step 1 |
   | `DISCORD_CLIENT_SECRET` | from step 1 |
   | `DISCORD_BOT_TOKEN` | the bot's own token (same as the bot's `DISCORD_TOKEN`) |
   | `DASHBOARD_BASE_URL` | `https://<your-vercel-domain>` (no trailing slash; HTTPS required on Vercel) |
   | `SESSION_SECRET` | any long random string — generate with `openssl rand -hex 32` |
   | `UPSTASH_REDIS_REST_URL` | from step 2 |
   | `UPSTASH_REDIS_REST_TOKEN` | from step 2 |
   | `UPSTASH_REDIS_REST_URL_2` | optional backup database REST URL |
   | `UPSTASH_REDIS_REST_TOKEN_2` | optional backup database REST token |
   | `PLAYER_DIRECTORY_ID_SECRET` | recommended long random secret for one-way public player keys (falls back to `SESSION_SECRET`) |
   | `OWNER_DISCORD_ID` | optional; defaults to the bot owner ID configured in the code |

4. Deploy. Copy the `https://....vercel.app` domain Vercel gives you into
   `DASHBOARD_BASE_URL` (redeploy if you added it after the first deploy)
   and into the Discord Developer Portal redirect from step 1.

For production, use the stable Vercel domain or your custom domain. Discord only
redirects to callback URLs registered in the Developer Portal; a random Preview
deployment URL will not be able to complete OAuth unless that exact callback URL is
registered and `DASHBOARD_BASE_URL` is set to that same origin for the Preview
environment.

### 4. Bot permissions

The bot must already have **Manage Channels** in a server for the "rename
the game room channel" feature to work there — this is already requested by
the bot's own `!invite` link, so nothing extra is needed if the server owner
used that link.

## 💎 Premium tab (per server)

Every server page has a **Premium** tab (`/servers/<id>/premium`). It reads the
same Redis keys as the bot (`crossover:premium`, `crossover:game-themes`):

**Who can use the Premium tab:** only the server owner, the bot owner, and the
members the server owner added **from the bot** (`!premium add @user`).
Having **Manage Server** / **Administrator** in Discord gives no access on its
own — other admins don't see the tab, are redirected away from
`/servers/<id>/premium`, and get `403` from `/api/premium/<id>`. The check runs
server-side on every page load and every request, and a member who leaves the
server (or is removed with `!premium remove`) loses access immediately.

- **No active Premium** → only the server owner / bot owner see the tab, locked
  (blurred preview + 🔒). Premium can only be granted/extended by the bot owner
  (`!premium add …`); the dashboard never grants it.
- **Active Premium** → the allowed-members list is **read-only on the site**;
  add/remove it from the bot only (`!premium add` / `!premium remove`). Game
  colors: server owner + listed members (same rule as `!gametheme`). Mafia /
  Musical Chairs player limits: server owner (or bot owner) only, same rule as
  `!premium players`.

**Bot side:** `handlers/premium.js` and `handlers/gameTheme.js` now poll Redis
every 15 s (like prefix/language do), so dashboard edits reach the running bot
without a restart. Deploy the updated bot too, or the bot will only see the
changes after its next restart.

## Local development

```bash
npm install
cp .env.example .env.local   # fill in the real values
npm run dev
```

Set `DASHBOARD_BASE_URL=http://localhost:3000` for local testing, and add
`http://localhost:3000/api/auth/callback` as an extra Redirect in the
Discord Developer Portal.

## What this does NOT do (by design)

- It can recreate a game-room channel when the configured room is missing. The bot needs **Manage Channels** in the server. It will not create a duplicate when an existing room is healthy or merely has a permissions issue.
- It only lists servers where you have **Manage Server** or **Administrator**
  permission and the bot is already a member — it can't add the bot to a
  new server (use the bot's own `!invite` command for that).
- Login sessions last up to 7 days and are encrypted in an HttpOnly, SameSite cookie. Set a unique `SESSION_SECRET` (at least 32 random characters) and a separate `PLAYER_DIRECTORY_ID_SECRET`; never commit `.env.local` or paste real secrets into GitHub. There is no refresh-token flow yet; sign in again when the Discord access token expires.


## Add Crossover invite permissions

The dashboard's **Add Crossover** button uses the exact same permission bitfield as the bot's own `!invite` command:

`327222946833`

That covers the permissions declared in `handlers/invite.js` (game play, cross-server chat, server setup, and notification roles). The dashboard does not fall back to a different permission value.

## Discord permissions required

The dashboard uses two different identities:

- **Logged-in user OAuth token:** used for checking that the user can manage the guild and for reading AutoMod rules. The user must have **Manage Server** or **Administrator**. Discord documents AutoMod access as requiring Manage Server/Administrator.
- **Bot token:** used to inspect the bot's member roles, channel permissions, list channels, rename/create the game room, and perform bot-side operations.

The game-room health check resolves the bot's actual user ID through `/users/@me` before requesting `/guilds/{guildId}/members/{botUserId}`. It does not use `/members/@me`, which Discord rejects for this endpoint.


### AutoMod permissions
The dashboard reads Discord AutoMod rules using the dashboard bot token. The bot must have **Manage Server** (or **Administrator**) in the target server. Using the logged-in user's OAuth bearer token for `/guilds/:guild_id/auto-moderation/rules` can return `401 Unauthorized`, so the dashboard intentionally does not use that token for AutoMod.


## Chat (`/chat`)

Real-time chat between mutual friends, inside the dashboard. It reuses the
bot's friend list and block list, so only people who are friends in
Crossover can talk, and blocking/unfriending closes the chat.

- **No new setup** — same Upstash Redis, same env vars. Data lives under
  `crossover:chat:*` keys and never touches the bot's JSON blobs.
- **Saved history** — last 300 messages per conversation, so an offline
  friend sees everything when they come back (the bot's `!chat` relay loses
  messages if the other side is away).
- **Display name + avatar**: read from Discord with the bot token (`lib/profiles.js`) and cached in Redis for 6 hours, so it costs one lookup per person per 6h. Falls back to the stored username and Discord's default avatar if Discord can't be reached.
- **Presence, unread badges, typing indicator, "Seen" receipts**, optimistic
  sending with retry, day separators, Arabic/RTL support, mobile layout.
- **Anti-flood**: 12 messages per 10 seconds per user; 1000 characters max.
- **How "live" works**: Vercel functions can't hold WebSockets, so the page
  polls (every 2s for the open conversation, 6s for the friends list, 15s
  for the nav badge) and pauses while the tab is hidden. Each poll is 1–2
  Redis round trips (Upstash `/pipeline`).
- The friends page now has a 💬 button that opens `/chat?with=<friendId>`.

The bot's own `!chat` / `!end` DM relay is untouched and keeps working.

Files: `lib/chat.js`, `pages/api/chat/[action].js`, `pages/chat.js`,
`components/ChatBadge.js` (+ small edits in `lib/redis.js`, `lib/i18n.js`,
`components/NavBar.js`, `pages/friends.js`, `styles/globals.css`).

### Chat extras: edit, delete, reply, reactions, notifications

- **Reply** (↩): the message keeps a short quote of the original; clicking the quote scrolls to it.
  If the original is later deleted, the quote says so and its text is removed from storage too.
- **Edit** (✎, own messages): reuses the input box ("Editing message", Esc cancels); shows an "edited" mark.
- **Delete** (🗑️, own messages): removes it for both people. A tombstone stays so replies and ids remain valid,
  and it stops counting as unread for a friend who never opened it.
- **Reactions**: 👍 ❤️ 😂 😮 😢 🔥 (list in `lib/chatShared.js`, checked on the server). Same emoji again removes it.
  On a mouse the action bar appears on hover; on touch, tap the message.
- **How old messages stay in sync**: every edit / delete / reaction bumps `crossover:chat:rev:<conv>`.
  A poll whose `rev` is out of date gets the whole latest page again; unchanged polls stay as cheap as before.
  Each message is updated with an atomic compare-and-swap (`EVAL` + `LPOS` + `LSET`), so two people reacting at
  the same moment cannot overwrite each other. This needs `EVAL` on your Upstash database (available on all plans).
- **Discord DM when you are away**: if a message arrives and the receiver has not been on the dashboard for ~45 s,
  the bot (same `DISCORD_BOT_TOKEN`, no change to the bot itself) sends one DM with a link to the chat.
  At most one DM per conversation per 10 minutes (`DM_COOLDOWN` in `lib/chat.js`). The DM never contains the message
  text. It is skipped silently if the person has DMs closed or shares no server with the bot.
- **Tab title + sound**: `(3) Crossover` while there are unread messages, updated even from a background tab
  (`components/ChatNotifier.js`, one poller shared with the nav badge). The 🔔 button above the friends list turns on a
  soft two-note ping when the unread total increases; it is off by default and remembered in the browser.


## Reliability and security notes

- Mutating API routes validate the request Origin/Referer (including the exact Vercel Preview hostname) and apply an atomic per-user Redis rate limit. If Upstash cannot enforce the limit, mutations fail closed with HTTP 503 instead of bypassing the limit in one serverless instance.
- Store purchases, loot-box openings, gifts, equips and owner inventory edits use atomic Redis Lua operations, so concurrent requests cannot spend the same balance twice.
- The public player directory removes hidden fields before they are serialized to the browser; a hidden Discord ID is not sent as a React key. Visibility preferences are normalized to actual booleans before use.
- Optional Redis backup variables ending in `_2` are supported by the dashboard and write pipelines are mirrored to configured databases. Keep the bot and dashboard configured with the same primary/backup pair.
- The bot publishes `crossover:bot:heartbeat` every 20 seconds. The dashboard considers the process online only while the heartbeat is fresh (within 60 seconds).
- The bot polls Redis changes every 15 seconds by default. A shorter interval increases Upstash command usage; tune `CROSSOVER_REMOTE_REFRESH_MS` intentionally.


## Framework maintenance

The dashboard now pins Next.js 16.5.0 and React / React DOM 19.3.1. The previous lockfile targeted Next.js 14 / React 18 and has been removed so it cannot conflict with package.json. Run `npm install` in this directory to generate a matching lockfile, then commit it and use `npm ci` in CI. The Pages Router remains in use. The patch environment could not reach the npm registry, so the lockfile regeneration and production build must be verified in a connected environment; see `DEPENDENCY-UPDATE.md`.

## Crossover Platform Update

The dashboard includes Ranked leaderboards, host-managed single-elimination tournaments, Clubs, Community Events, Seasons and reward claims, Live Operations, Analytics, owner Moderation/Reports, shareable Crossover ID profiles, private transaction history, Crossover Arena, Crossover Social, Crossover Community and Crossover Core 2.0. Sensitive player fields are filtered server-side before serialization. Economic actions in the dashboard are performed through Redis Lua transactions; the per-user ledger is bounded to the latest 100 entries and is shown at `/transactions`.

See `VERCEL_DEPLOYMENT.md` for the deployment model and Primary/Backup semantics. The combined bundle includes the top-level release notes and deployment checklist with the Arena, Social, Community and Core 2.0 scope and release limitations.

## Control Center 2.0, Ranked Anti-Abuse and Server Setup

See [`CONTROL-CENTER-2-ANTIABUSE-SETUP-WIZARD.md`](./CONTROL-CENTER-2-ANTIABUSE-SETUP-WIZARD.md) for deployment and first-run verification. Open `/admin/bot` for owner controls, `/admin/anti-abuse` for manual Ranked integrity review, and `/setup` for the three-step server setup wizard. The separate Pella bot deployment must use the same primary Upstash REST credentials and matching `shared/` contracts.

### Hidden Owner Panel

The dashboard owner can open `/owner-panel` by pressing the notification bell 12 times within 30 seconds. The page is a navigation and monitoring hub; every linked owner page and API keeps its own server-side authorization check. Users who are not the bot owner are redirected to `/servers`, where Discord server managers can access only the servers they are allowed to manage. The hidden click gesture is not treated as an access-control mechanism.
