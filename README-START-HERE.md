# Crossover RC1 Hotfix 2 — Start Here

This package contains two independent deployments:

- `bot/Crossover-Bot/`: Discord Gateway bot. Run it on your persistent Node host, not Vercel.
- `dashboard/Crossover-Dashboard-Vercel/`: Next.js website. Deploy this directory as the Vercel project Root Directory.

## Important rules included

- The bot language is configured per Discord server with `!setlang ar` or `!setlang en` (server owner/Administrator).
- The website language is separate and selected from the website language switcher. Arabic uses RTL layout.
- Local tournaments and events each have a separate, atomic rolling 7-day creation cooldown per selected Discord server.
- A local creator chooses a server they belong to where Crossover is installed. Administrator permission is not required just to create it.
- Global tournaments and events are restricted to the configured bot owner and have no weekly creation limit. Technical participant/attendee caps still apply.
- Tournament creator cannot join their own tournament. The tournament champion receives 10 points once. Events do not award the tournament prize.

## Deploy order

1. Back up your current bot files and Redis data.
2. Deploy `bot/Crossover-Bot/` to your persistent Node host and restart it.
3. Make sure bot host and Vercel use the same Primary Upstash REST URL/token pair (and matching backup pair if configured).
4. Deploy `dashboard/Crossover-Dashboard-Vercel/` to Vercel. Set its Root Directory to `dashboard/Crossover-Dashboard-Vercel`.
5. Set environment variables from each project's `.env.example` and the detailed localization/deployment guide. Never commit real tokens or secrets.
6. Sign out and back into Discord on the site if the OAuth session predates the `guilds` scope.
7. Verify the server dropdown, a local event, a local tournament, global owner-only creation, 7-day cooldowns, and the champion 10-point award in a test server.

## Build verification

Automated unit tests and source parsing passed for this package. A production `next build` and live Discord/Upstash calls were not run here. Do not consider the website production-ready until Vercel Preview completes the actual build and smoke tests.

See `LOCALIZATION-TOURNAMENTS-AND-EVENTS-AR.md`, `CHANGELOG-RC1-HOTFIX2.md`, and the dashboard's `VERCEL_DEPLOYMENT.md`.
