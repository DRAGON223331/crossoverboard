# Crossover Dashboard — Vercel repository (standalone)

This repository contains the website only. Its `shared/` folder is part of the dashboard source and must remain at the repository root beside `pages/`, `lib/`, `components/`, and `package.json`. Do not upload the bot folder to this Vercel repository.

The Discord Gateway bot runs separately on an always-on Node.js host. The bot repository must receive the matching `shared/` files from the same Crossover release, placed according to that bot repository's import paths. Both deployments must use the same primary Upstash Redis REST URL/token.

## Vercel settings

- Framework: Next.js
- Root Directory: `.` (repository root)
- Install Command: `npm install` until a matching lockfile is generated and committed
- Build Command: `npm run build`
- Node.js: 24 or newer (Node.js 26 LTS recommended)

Set the environment variables listed in `.env.example` and `VERCEL_DEPLOYMENT.md`. Never commit real tokens or secrets.

## Required structure

```text
repository-root/
├── components/
├── lib/
├── pages/
├── public/
├── styles/
├── tests/
├── shared/
├── package.json
└── next.config.js
```

See `VERCEL_DEPLOYMENT.md` for Discord OAuth, Upstash, and deployment verification.
