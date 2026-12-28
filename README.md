# Unlogged (working name)

Finds films you've watched on Plex but haven't logged on Letterboxd, and lets you log them one at a time.

Not affiliated with or endorsed by Letterboxd or Plex.

**Status:** early development. The queue and form run on made-up sample data. Nothing connects to Plex or Letterboxd yet, and there is no sign-in, so the server only listens on this computer.

## Run it

Needs Node 22.12 or later.

    npm install
    npm run dev

Then open http://127.0.0.1:3414. `npm run demo:reset` restores the sample data.

## Check it

    npm run typecheck
    npm test
    npm run test:e2e

The browser tests use your installed Chrome.

The app name and default tag are set in `src/config/app.ts`.
