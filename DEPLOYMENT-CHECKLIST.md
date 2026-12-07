# Crossover deployment checklist

## 1. Redis / Upstash

- Create the primary Upstash Redis database.
- Copy the **REST URL** (`https://...upstash.io`) and its matching REST token. Do not use `redis://` / `rediss://` TCP URLs.
- Optional: create a second Upstash database for best-effort backup mirroring. Keep Eviction disabled.
- Keep the primary and backup URL/token pairs consistent between the bot host and Vercel.
- The primary is authoritative. Backup is not a writable failover; if primary is unavailable, write operations pause until primary is restored.

## 2. Discord application

Use the same Discord application for bot and site OAuth.

- Bot host: `DISCORD_TOKEN`.
- Vercel: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, and `DISCORD_BOT_TOKEN` (same bot token as `DISCORD_TOKEN`).
- Add the exact OAuth callback `https://YOUR_DOMAIN/api/auth/callback` to Discord Developer Portal.
- Set `DASHBOARD_BASE_URL` to the canonical HTTPS site origin, without trailing slash.

## 3. Bot host

Working directory: `bot/Crossover-Bot`.

Required:

```env
DISCORD_TOKEN=...
UPSTASH_REDIS_REST_URL=https://PRIMARY.upstash.io
UPSTASH_REDIS_REST_TOKEN=...
```

Optional backup:

```env
UPSTASH_REDIS_REST_URL_2=https://BACKUP.upstash.io
UPSTASH_REDIS_REST_TOKEN_2=...
```

Recommended:

```env
ENABLE_LEGACY_DASHBOARD=false
CROSSOVER_VERSION=1.0.0
CROSSOVER_REMOTE_REFRESH_MS=15000
```

Run `npm ci`, then `npm test`, then start with `npm start`. Keep this process running on an always-on Node host. Do not deploy `index.js` as a Vercel Function.

## 4. Vercel dashboard

For the combined bundle, set Vercel Root Directory to:

```text
dashboard/Crossover-Dashboard-Vercel
```

For the standalone dashboard ZIP, use the project root (`./`).

Build settings:

- Framework: Next.js
- Install: `npm install` until a matching dashboard lockfile is generated; then use `npm ci`
- Build: `npm run build`
- Node.js: 24 or newer (Node.js 26 LTS is recommended)

Required environment variables:

```env
DISCORD_CLIENT_ID=...
DISCORD_CLIENT_SECRET=...
DISCORD_BOT_TOKEN=...
DASHBOARD_BASE_URL=https://YOUR_DOMAIN
SESSION_SECRET=...at-least-32-random-characters...
PLAYER_DIRECTORY_ID_SECRET=...different-random-secret...
UPSTASH_REDIS_REST_URL=https://PRIMARY.upstash.io
UPSTASH_REDIS_REST_TOKEN=...
```

Optional backup and owner override:

```env
UPSTASH_REDIS_REST_URL_2=https://BACKUP.upstash.io
UPSTASH_REDIS_REST_TOKEN_2=...
OWNER_DISCORD_ID=...
```

Set secrets in Vercel Project Settings → Environment Variables. Never commit `.env` files or tokens. Configure Production and Preview values separately; Discord OAuth callbacks must be explicitly registered for any Preview URL you intend to use.

## 5. First production verification

1. Start the bot and confirm its logs show Primary Redis connected.
2. If backup is enabled, confirm it is reachable and that the bot reports primary-authoritative mirroring.
3. Open `/admin/live`; verify heartbeat age, bot version and both Redis states.
4. Log in as a normal user; verify owner-only actions are unavailable.
5. Check `/players` and public Crossover ID pages with visibility settings disabled; hidden values must not appear in the page/API response.
6. Test casual XO/Connect 4 and cross-server Ludo with 2, 3 and 4 players before Ranked.
7. Test Ranked with two test accounts in two separate Discord servers.
8. Test a low-value purchase and verify points, inventory and `/transactions`.
9. Create a test event, club, tournament and season; verify permission and concurrency behavior.
10. Test a controlled bot restart during an active XO/Connect 4 game in a test server only.
11. Check Vercel Function logs for OAuth, Redis, CSRF, rate-limit and 5xx errors.
12. Only after the test deployment passes, promote to Production.
13. Open `/commands` in Arabic and English; verify the Battleship, Chess and Ranked Chess cards and check that the private challenge examples include Ships and Chess.

## 6. Arabic localization, tournaments and events

- Bot language is set per Discord server with `!setlang ar` or `!setlang en`; only the server owner or an Administrator can change it.
- Website language is selected independently from the website language switcher. Arabic renders RTL. Usernames and user-entered event/tournament names and descriptions are not auto-translated.
- `/tournaments` and `/events` show a server selector containing servers where the signed-in user is a member and the bot is installed. If it is empty, confirm OAuth has the `guilds` scope, sign out/in again, and wait for a fresh bot heartbeat.
- Local tournament creation: one per selected server per rolling 7 days. Local event creation: one per selected server per rolling 7 days. Their cooldowns are independent.
- Local creation requires membership in the selected server and bot installation; Administrator permission is not required just to create. The API rechecks membership and mutual-server status.
- Global tournaments and events are owner-only and have no weekly creation cooldown or creator quota. Technical field-size limits remain: tournaments 64 local / 250 global; events 250 local / 1000 global.
- Tournament creator cannot join their own tournament. The champion receives 10 points once when the final result is recorded. Event attendance does not award tournament points. Tournament results are manually entered by the trusted host in this release.


## Crossover Arena, Social, Community and Core 2.0

- `/arena` provides adaptive Ranked matchmaking, verified tournament results with dispute resolution, and server wars that require matching score confirmation from both server managers.
- `/social` provides public activity, private parties limited to mutual friends, public/private player showcase and persistent notifications.
- `/community` provides server achievements, recurring event sessions, per-session check-in and a transparent community/operations health score (not Discord uptime).
- `/admin/core` is owner-only and provides versioned migrations, Redis monitoring, anti-fraud signals, metrics and SHA-256 verified backup/restore with a safety snapshot before restore.
- Dashboard pins Next.js 16.5.0 and React 19.3.1. The old dashboard lockfile was removed because it targeted Next.js 14 / React 18; run `npm install` inside the dashboard directory to generate the new lockfile before switching CI back to `npm ci`.

## Control Center 2.0 / Anti-Abuse / Setup Wizard

- [ ] Deploy the dashboard repository with `shared/` at the repository root (`Root Directory = .`).
- [ ] Confirm Vercel and Pella use the exact same primary Upstash REST URL/token.
- [ ] Confirm Discord OAuth includes `identify` and `guilds`; `/setup` also requires the signed-in user to have Manage Server on the selected guild.
- [ ] Open `/admin/bot`; configure an accessible text alert channel before enabling operations alerts.
- [ ] Open `/admin/anti-abuse` as the configured bot owner; risk flags are review signals, not automatic bans.
- [ ] Run `/setup` on a test guild and verify the bot's channel and Ranked thread permissions.

## Owner Panel second login

- [ ] In the dashboard hosting environment, set `OWNER_PANEL_USERNAME=ent2am`.
- [ ] Set `OWNER_PANEL_PASSWORD` to the private password you chose (at least 8 characters; do not commit it to the repository).
- [ ] Redeploy the dashboard, sign in using the configured bot-owner Discord account, then use 12 notification-bell clicks within 30 seconds to reach the private login.
- [ ] Confirm the login redirects to `/owner-panel` and direct visits to owner pages/APIs are rejected without the encrypted owner session.

## Security hardening applied

- The dashboard generates a per-request nonce-based Content Security Policy through `proxy.js`; `_document.js` applies the nonce to Next.js scripts.
- Authenticated read-heavy APIs (`experience`, `platform`, `players`) use shared Upstash rate limits and fail closed if Redis cannot enforce them.
- The owner-panel logout endpoint is same-origin checked and rate limited; normal site logout clears both the site and owner-panel cookies.
- The legacy Express dashboard refuses to start without a 32-character `SESSION_SECRET`, uses per-session CSRF tokens on all POST forms, regenerates the session after Discord OAuth, and sends security headers. Keep it disabled unless needed.
- Chat rate counter increment and expiry are one atomic Redis Lua operation.
