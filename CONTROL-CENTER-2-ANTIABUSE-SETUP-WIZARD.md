# Crossover — Control Center 2.0, Ranked Anti-Abuse & Server Setup Wizard

This release adds owner operations controls, human-reviewed Ranked integrity tools, and a guided per-server onboarding flow.

## Deployment layout

The bot and dashboard are deployed separately:

- Upload the contents of the bot archive to the Pella app root (`/app`). Keep `index.js`, `handlers/`, and `shared/` as siblings.
- Upload the dashboard archive contents to the root of the Vercel GitHub repository. Keep `pages/`, `lib/`, `components/`, `shared/`, and `package.json` together. Vercel Root Directory remains `.`.
- Both applications must use the same primary Upstash REST URL/token. Do not use the Redis TCP URL.
- Keep the same `shared/` files in both deployments. This includes `botControl.js`, `commandRegistry.js`, `command-registry.json`, and `backup-manifest.json`.

## Control Center 2.0

Owner-only page: `/admin/bot`

- Live bot/Redis preflight and heartbeat information.
- Global feature switches, maintenance mode, default prefix, presence, and per-command switches.
- Operations alerts to a selected Discord text channel when Redis degrades or the configured runtime-error threshold is crossed. Alerts are transition-based, so one continuing incident does not produce one message for every metric increment.
- Up to 20 global-control snapshots, retained for 90 days. A snapshot is created before each global save/rollback; rollback validates the stored configuration before applying it.
- Global control changes are recorded in the owner audit log.

A stopped bot cannot send a Discord message about its own shutdown. Use the dashboard's last-heartbeat status for that case. Operations alert configuration must point to a text channel the bot can view and send messages in.

## Ranked Anti-Abuse

Owner-only page: `/admin/anti-abuse`

Signals currently include:

- Challenge spam / repeated challenge attempts.
- Invalid or unverifiable Ranked result context (wrong match ID, game, participants, stale context, or unsupported outcome).
- Repeated Ranked pairings: 9 matches for the same pair in 24 hours, or 6 matches with a 5-of-6 win skew by one player. The flag is rate-limited to once per six hours for that pair.

Risk signals are evidence for review, not proof of cheating. The detector does not automatically ban or punish Discord accounts. The owner may:

- Mark a case reviewed or dismiss it.
- Temporarily prevent an account from entering Ranked (1–720 hours).
- Freeze rating settlement while an investigation is open. Matches still finish normally; their ELO result is held for review.
- Release a held result after review, or void it. The running bot polls owner review actions every 15 seconds and applies them idempotently.

Unrestricting a player removes the temporary Ranked restriction. A rating freeze and a queue restriction are separate switches in the stored restriction record; the owner review UI exposes them together when creating a case restriction.

## Server Setup Wizard

Signed-in server managers can open `/setup` or the **New server setup wizard** link from `/servers`.

The wizard configures:

1. Server, language (`ar` / `en`), and command prefix.
2. Game room, Ranked room, and optional moderation-log room. It can reuse a selected existing text channel or create/reuse a named default channel. It never deletes or renames channels.
3. Enabled games, Ranked, cross-server play, and existing staff roles.

The wizard checks the user's Discord `Manage Server` permission and checks the bot's access to every selected channel before saving. The Ranked channel additionally requires `Create Public Threads` and `Send Messages in Threads`. Staff roles are selected from existing server roles; this wizard does not create or reorder Discord roles.

If Ranked is disabled, the saved Ranked room mapping is removed so an old channel is not accidentally reused later.

## Required permissions and configuration

- Vercel: `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `DASHBOARD_BASE_URL`, `SESSION_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`.
- Pella: `DISCORD_TOKEN`, the same `UPSTASH_REDIS_REST_URL`, and the same `UPSTASH_REDIS_REST_TOKEN`.
- The bot must be installed in a server and have `Manage Channels` to create wizard channels. For game rooms it also needs `View Channel` and `Send Messages`. For Ranked rooms it additionally needs `Create Public Threads` and `Send Messages in Threads`.
- The person using `/setup` must have Discord `Manage Server` in that guild.
- Global control and Anti-Abuse routes require the configured Crossover bot owner account.

## First-run verification

1. Deploy the dashboard and bot archives separately.
2. Verify the bot's Pella logs show it connected to Discord and primary Redis.
3. Sign into the dashboard with the configured owner account and open `/admin/bot`.
4. Pick an existing operations-alert text channel, enable an alert threshold, save, and verify that the bot can post there.
5. Open `/setup`, choose a test server, configure channels and features, then confirm the bot observes the language/prefix/room settings from shared Redis.
6. Open `/admin/anti-abuse`. It will be empty until the bot records risk signals. Do not test restrictions against a live competitive account; use a test account.
7. Test a temporary Ranked restriction, verify new matchmaking is denied, then remove the restriction. Test a held-result release/void only with a test match.

Automated tests use isolated/local fakes. A live Discord Gateway, Pella process, and Upstash account are still required for end-to-end deployment verification.
