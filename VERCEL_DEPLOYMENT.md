# Crossover Dashboard — Vercel deployment

## Architecture

- Deploy this `crossoverboard-main` folder as a standalone **Next.js project on Vercel**.
- Run the Discord Gateway bot from `Crossover-Bot` on an always-on Node.js host. Do not run the Gateway process as a Vercel Function.
- Both applications must use the same Upstash primary Redis REST URL/token and, if configured, the same backup URL/token. The primary remains authoritative; the backup is a best-effort mirror, not automatic writable failover.

## Vercel project settings

- Framework preset: Next.js.
- Root directory: this dashboard folder.
- Node.js runtime: 20.9 or newer (Node 22 LTS is a suitable deployment choice).
- Build command: `npm run build`.
- Install command: `npm ci`.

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

Generate independent secrets, for example:

```bash
openssl rand -hex 32
openssl rand -hex 32
```

Do not reuse the same value for `SESSION_SECRET` and `PLAYER_DIRECTORY_ID_SECRET`.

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

## Important framework maintenance note

The supplied app currently pins Next.js 14.2.35 and React 18.3.1. Next.js 14 is outside the vendor's supported release lines. Upgrade to a supported Next.js release and matching React version, then run a clean install, test, and production build before treating the deployment as fully production-ready. The patch environment could not reach the npm registry, so dependencies were not upgraded and a Vercel production build was not verified. See the official [Next.js Support Policy](https://nextjs.org/support-policy) and [Version 16 Upgrade Guide](https://nextjs.org/docs/app/guides/upgrading/version-16).
