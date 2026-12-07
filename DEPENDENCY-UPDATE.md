# Dashboard dependency update

The dashboard now pins Next.js 16.5.0, React 19.3.1 and React DOM 19.3.1. The previously supplied `package-lock.json` targeted Next.js 14.2.35 and React 18.3.1, so it was removed to avoid an inconsistent install.

From this directory, run:

```bash
npm install
npm test
npm run build
```

Commit the generated `package-lock.json` after verifying it. CI/Vercel can then use `npm ci`. Use Node.js 24 or newer; Node.js 26 LTS is recommended. The current patch environment could not access the npm registry, so a new lockfile and production build could not be generated/verified here.
