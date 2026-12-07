# Crossover Platform Update — RC1 Hotfix 2

## Changes

### Public Commands Catalogue
- Updated the website `/commands` page in both Arabic and English to include `!ships` (Battleship) and `!chess` with their real setup, time-control and play descriptions.
- Added `!ranked chess` to the Competitive & Seasonal command cards; Chess keeps a separate ELO/MMR and match history.
- Updated the private-challenge examples to include `!play @friend ships` and `!play @friend chess`.
- Corrected the game-room introduction: most games are 1v1, while Mafia and Musical Chairs are group games; Chess profile/history/help work outside the game room.
- Added regression tests tying the website command cards to the bot's registered handlers, private-play routing and Ranked game registry.

### Crossover Arena
- Added adaptive Ranked matchmaking with a progressively widening MMR range and stale queue expiry.
- Added the automated tournament referee flow: participant result submission, opponent confirmation, dispute and organizer resolution. The tournament creator or authorized server manager can resolve local disputes; global disputes remain owner-only. Confirmed results use the existing one-time bracket award logic.
- Added server wars with manager acceptance and matching inverse score submissions before completion.

### Crossover Social
- Added a public activity feed, private parties with mutual-friend invite checks, public/private player showcase fields, and persistent notifications with read states.

### Crossover Community
- Added server achievements, per-session event check-in, weekly/monthly recurring event sessions, and an explainable 0–100 community/operations health score with a visible 40/30/20/10 factor breakdown based on live bot heartbeat and authenticated Redis health.

### Crossover Core 2.0
- Added versioned, idempotent Core data migrations, rolling 24-hour anti-fraud risk signals, owner-only Redis diagnostics/metrics, and SHA-256 verified backup/restore with a pre-restore safety snapshot. Ranked queue data is excluded from backups to avoid reviving stale matches.
- Updated dashboard framework pins to Next.js 16.5.0 and React/React DOM 19.3.1. The old incompatible dashboard lockfile is omitted; run `npm install` in the dashboard directory to generate a matching lockfile before CI deployment.
- New page and API labels, dynamic activity/notification text and error messages were added to the Arabic/English localization layer.

- Expanded Arabic localization across bot replies, embeds, buttons, select menus, modal titles and text inputs, including fallback messages for blocked users, expired Ranked invitations, Mafia night phase and the default season title.
- Expanded and regression-tested website Arabic localization across pages, components, API/server errors and dynamic event/status labels.
- Kept usernames, player-entered names/descriptions, Discord command syntax, IDs and technical values as user data rather than automatically translating them. Product/brand names such as Crossover and technical labels such as MMR remain recognizable.
- Bot language remains server-specific (`!setlang ar` / `!setlang en`); website language is independently selected per browser session and switches the layout to RTL for Arabic.
- Fixed the Discord guild selector flow: the bot publishes its installed-guild roster in the Redis heartbeat; Vercel intersects it with the signed-in user's OAuth guild list.
- Local tournaments and local events are each limited to one creation per selected Discord server every rolling 7 days. Their cooldowns are separate and are stored atomically.
- Local creators select a server where they are a member and Crossover is installed; Administrator permission is not required merely to create a local tournament/event. The server is revalidated by the API.
- Global cross-server tournaments and events can be created only by the configured Crossover bot owner and have no weekly creation cooldown or creator quota. Technical participant/attendee capacity limits remain in place (see `LOCALIZATION-TOURNAMENTS-AND-EVENTS-AR.md`).
- Tournament organizers cannot join their own tournaments. The first-place champion receives exactly 10 Crossover Points once after the final result is recorded; events do not award this tournament prize.
- Fixed a missing `MessageFlags` import in the settings permission-denial path.
- Fixed the malformed `try/catch` syntax in `pages/clubs.js` discovered by a full dashboard source parse.
- Retained the Help Embed 25-field limit fix and Discord.js `MessageFlags.Ephemeral` migration.

## Validation

- Dashboard automated tests: 38/38 passed, including command catalog parity and Arabic localization coverage.

- Bot automated tests: 18/18 passed.
- Dashboard automated tests: 38/38 passed.
- Bot JavaScript syntax and ranked matchmaking tests passed. Dashboard server modules and API syntax checks passed; all dashboard localization coverage tests passed.
- Production Next.js build and live Discord/Upstash/Vercel integration tests were not run in this environment. Complete these in Vercel Preview and a test Discord server before production rollout.

A production Next.js build and live Discord/Upstash/Vercel integration tests were not available in this environment. Generate the upgraded dashboard lockfile with `npm install`, then validate a Vercel Preview and test server before production. See `LOCALIZATION-TOURNAMENTS-AND-EVENTS-AR.md` for detailed rules and deployment steps.

## Experience connection diagnostics hotfix

- Replaced the generic Arena / Social / Community load error with staged checks for Vercel Redis health, Discord OAuth guild access, the live bot heartbeat and the shared platform datasets.
- Added safe response codes and Arabic / English translations for each expected failure mode.
- Preserved HTTP status details from Discord OAuth guild-list calls so expired authorization can be distinguished from transient rate limits.
- Added automated coverage for Redis configuration, OAuth expiry, bot heartbeat freshness, missing guild roster and platform-data access failures.
