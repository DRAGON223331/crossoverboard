# Fix: Arena / Social / Community data loading

The old API returned one generic message for failures from several unrelated systems. This update adds staged, safe diagnostics so the dashboard can tell which connection failed.

## Required shared configuration

The Vercel dashboard and the Pella bot must use the **same primary Upstash Redis database**:

- `UPSTASH_REDIS_REST_URL` — Upstash **REST URL** (`https://....upstash.io`), not `redis://` / `rediss://`.
- `UPSTASH_REDIS_REST_TOKEN` — REST token for that exact database.

Set the pair in both places:

1. Vercel → Project → Settings → Environment Variables. Select Production (and Preview if you test previews).
2. Pella → Bot app → Variables / Environment Variables.

After changing Vercel variables, redeploy the dashboard. After changing Pella variables, restart the bot.

## What the new diagnostics mean

- `REDIS_NOT_CONFIGURED`: one or both Redis variables are missing in Vercel.
- `REDIS_UNAVAILABLE`: Vercel cannot PING the primary Upstash database; verify URL/token and database availability.
- `DISCORD_LOGIN_EXPIRED`: sign out of Crossover and authorize Discord again.
- `DISCORD_RATE_LIMITED`: Discord is temporarily rate-limiting; wait and retry.
- `BOT_HEARTBEAT_UNAVAILABLE`: Pella bot is offline, stopped publishing, or is using another Redis database. Check Pella logs and both Redis variable pairs.
- `BOT_GUILD_LIST_MISSING`: update the bot to the matching release that publishes `guildList` in `crossover:bot:heartbeat`, then restart it.
- `REDIS_DATA_ACCESS_FAILED` / `PLATFORM_DATA_UNAVAILABLE`: check Vercel Function Logs. The server log contains the underlying failure stage and error; browser responses never include credentials or raw secret values.

The bot writes `crossover:bot:heartbeat` every 20 seconds. The dashboard requires an online heartbeat no older than 90 seconds and a `guildList` array.

## Verify

1. Confirm the Pella bot reaches Discord's Ready state.
2. Confirm the Pella logs do not report Redis write failures.
3. Confirm the two applications point to the same Upstash database (compare the REST hostname; never paste the token into chat or a screenshot).
4. Redeploy Vercel and refresh `/arena`, `/social`, or `/community`.
5. If it still fails, send the new diagnostic code shown in the response or the Vercel Function Log line beginning `Experience snapshot failed`. Redact IDs or any secret values before sharing logs.
