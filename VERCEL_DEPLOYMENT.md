# Crossover Dashboard — Vercel deployment

## Architecture

- Deploy this repository root as a standalone **Next.js project on Vercel**. The `shared/` folder must stay beside `pages/`, `lib/`, and `package.json`.
- Run the Discord Gateway bot from `Crossover-Bot` on an always-on Node.js host. Do not run the Gateway process as a Vercel Function.
- Both applications must use the same Upstash primary Redis REST URL/token and, if configured, the same backup URL/token. The primary remains authoritative; the backup is a best-effort mirror, not automatic writable failover.

## Vercel project settings

- Framework preset: Next.js.
- Root directory: `.` (repository root).
- Node.js runtime: 20.9 or newer (Node 22 LTS is a suitable deployment choice).
- Build command: `npm run build`.
- Install command: `npm install` until a matching lockfile is generated after the framework upgrade; after running `npm install` locally, commit the generated lockfile and switch back to `npm ci`.

Set these variables for the Production environment (and Preview too, only if you intend to test OAuth on Preview):

| Variable | Required | Value |
|---|---:|---|
| `DISCORD_CLIENT_ID` | Yes | Discord application's client ID |
| `DISCORD_CLIENT_SECRET` | Yes | Discord application's client secret |
| `DISCORD_BOT_TOKEN` | Yes | Same token used as `DISCORD_TOKEN` by the bot |
| `DASHBOARD_BASE_URL` | Yes | Canonical HTTPS dashboard URL, without trailing slash |
| `SESSION_SECRET` | Yes | Unique random secret, at least 32 characters |
| `PLAYER_DIRECTORY_ID_SECRET` | Recommended | Different random secret for public player-directory identifiers |
| `UPSTASH_REDIS_REST_URL` | Yes | Primary database URL shared with the bot |
| `UPSTASH_REDIS_REST_TOKEN` | Yes | Primary database token shared with the bot |
| `UPSTASH_REDIS_REST_URL_2` | No | Optional backup database URL |
| `UPSTASH_REDIS_REST_TOKEN_2` | No | Optional backup database token |
| `OWNER_DISCORD_ID` | No | Override the configured bot-owner Discord ID |
| `OWNER_PANEL_USERNAME` | Yes for Owner Panel | Username for the additional private website login (server-side only) |
| `OWNER_PANEL_PASSWORD` | Yes for Owner Panel | Password for the additional private website login; use at least 8 characters and keep it out of source control |

Generate independent secrets, for example:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Do not reuse the same value for `SESSION_SECRET` and `PLAYER_DIRECTORY_ID_SECRET`.

## Additional Owner Panel login

The hidden Owner Panel entry opens only after 12 notification-bell clicks within 30 seconds. The route then requires both the configured bot-owner Discord account and a separate website username/password. Set these two values in the dashboard project's Vercel Environment Variables (Production, and Preview only if you use Preview):

- `OWNER_PANEL_USERNAME` — the requested username is `ent2am`.
- `OWNER_PANEL_PASSWORD` — set this to the password you chose for the private owner login (use a unique value of at least 8 characters).

These are server-only environment variables, not values stored in the browser bundle. Do not add the real password to a committed `.env` file or source code. After saving the variables, redeploy the dashboard. The owner login session is encrypted, HttpOnly, SameSite=Strict, and expires after two hours; login attempts are rate-limited. Changing either credential invalidates existing owner-panel sessions.

## Discord OAuth2

In Discord Developer Portal → Application → OAuth2 → Redirects, add this exact URL:

```text
https://YOUR-DASHBOARD-DOMAIN/api/auth/callback
```

The domain must match `DASHBOARD_BASE_URL`. Redeploy after changing Vercel environment variables. Preview deployments use their exact `VERCEL_URL`; Discord OAuth will only complete on a Preview hostname if that exact callback URL is registered in Discord.

## Bot host settings

On the always-on host that runs the bot:

- Keep `DISCORD_TOKEN` set to the bot token.
- Set the same `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` as Vercel.
- If using a backup, set the matching `_2` pair on both applications.
- Primary writes commit first and are then mirrored best-effort to the backup. When primary is unavailable, reads may be served from the backup, but all writes fail closed until primary returns. This avoids split-brain; it is not transparent high-availability failover. If you must promote the backup, stop both apps, reconcile/restore data deliberately, then update the primary variables on both apps together.
- Set `ENABLE_LEGACY_DASHBOARD=false` (the standalone dashboard runs on Vercel).
- Optional: `CROSSOVER_REMOTE_REFRESH_MS=15000` (minimum supported interval is 15 seconds).
- Restart the bot after updating its environment variables.

Do not deploy the bot's `index.js` as a Vercel Function. The Discord Gateway connection requires a continuously running process.

## Deployment verification

1. Confirm the bot process logs show the primary Redis connection (and backup if configured).
2. Open the Vercel dashboard and sign in with Discord.
3. Change a test guild's prefix or game room and confirm the bot observes it after its Redis refresh interval.
4. Test a low-value store action using a test account; confirm points and inventory stay consistent in both dashboard and bot.
5. Check Vercel Function logs for missing environment variables, OAuth callback errors, HTTP 429 rate limits, or HTTP 503 when Redis cannot enforce the shared rate limit.

## Framework version and lockfile

The dashboard package pins Next.js `16.5.0`, React `19.3.1` and React DOM `19.3.1`, with Node.js `20.9+`. The original lockfile targeted Next.js 14 / React 18 and would conflict with the upgraded `package.json`, so it has been removed rather than shipping a misleading lockfile.

Run `npm install` in this directory once to create a matching `package-lock.json`. Commit that generated file, then use `npm ci` in CI/Vercel for reproducible deployments. The patch environment could not reach the npm registry, so it could not regenerate the lockfile or run `next build`; verify both in a connected environment before production. See the official [Next.js Support Policy](https://nextjs.org/support-policy) and [Version 16 Upgrade Guide](https://nextjs.org/docs/app/guides/upgrading/version-16).

## Added platform modules

- `/arena`: smart Ranked matching, tournament referee/appeals, and two-server score-confirmed wars.
- `/social`: activity, mutual-friend parties, player showcase, and notification center.
- `/community`: server achievements, recurring events and per-session check-in, plus an engagement/operations health score.
- `/admin/core`: owner-only migrations, Redis monitoring, anti-fraud signals, metrics, and verified backup/recovery.

The site and API messages for these modules are included in the Arabic/English language system. User-generated text, usernames and server names remain as entered rather than being machine-translated.

## Arena / Social / Community connection checks

The `/api/experience` endpoint requires all three paths to work:

1. The logged-in user's Discord OAuth token must still be valid (`identify guilds`). If the dashboard reports an expired Discord login, sign out of Crossover and authorize Discord again.
2. Vercel must have `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for the **same primary Upstash database** used by the bot on Pella.
3. Pella must have those exact same primary Upstash credentials and the current bot must stay online. It publishes `crossover:bot:heartbeat` (including `guildList`) every 20 seconds. The dashboard treats a missing, offline, or older-than-90-seconds heartbeat as unavailable.

After changing Vercel Environment Variables, redeploy the project. After changing Pella variables, restart the bot. Do not use the Redis TCP URL (`redis://` / `rediss://`); use the Upstash REST URL (`https://...upstash.io`).

The experience API now returns a safe diagnostic `code` alongside its localized message, such as `REDIS_NOT_CONFIGURED`, `DISCORD_LOGIN_EXPIRED`, `BOT_HEARTBEAT_UNAVAILABLE`, or `PLATFORM_DATA_UNAVAILABLE`. Detailed server-side errors remain in Vercel Function Logs; credentials and tokens are never returned to the browser.
