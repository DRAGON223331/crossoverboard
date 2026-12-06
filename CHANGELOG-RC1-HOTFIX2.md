# Crossover Platform Update — RC1 Hotfix 2

## Changes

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

- Bot automated tests: 16/16 passed.
- Dashboard automated tests: 29/29 passed.
- Bot JavaScript syntax: 55 files checked, no syntax errors.
- Dashboard JS/JSX syntax: 72 files parsed, zero parse diagnostics.
- Production Next.js build and live Discord/Upstash/Vercel integration tests were not run in this environment. Complete these in Vercel Preview and a test Discord server before production rollout.

See `LOCALIZATION-TOURNAMENTS-AND-EVENTS-AR.md` for detailed rules and deployment steps.
