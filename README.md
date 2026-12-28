# Unlogged (working name)

Finds films you've watched on Plex but haven't logged on Letterboxd, and lets you log them one at a time.

Not affiliated with or endorsed by Letterboxd or Plex.

**Status:** early development. You can sign in with Plex, leave out what's already on Letterboxd, work through your queue, and export it as a file to import on Letterboxd. Sending through Letterboxd's API is built but off, and untested.

## Run it

With Docker:

    git clone https://github.com/ROODAY/unloggd.git
    cd unloggd
    docker compose up -d --build

Then open http://localhost:3414. The [setup guide](docs/setup.md) covers settings, other devices, backups and updates.

Without Docker, you need Node 22.12 or later:

    npm install
    npm run dev

Then open http://127.0.0.1:3414. That runs it with live reload; for everyday use, run `npm run build` and then `npm start`. To try it on made-up films without signing in, use `npm run demo`; `npm run demo:reset` restores them.

## Plex

You sign in on Plex's own page, so this app never sees your password. It reads your movie libraries, watch history and ratings from every server you can use, then checks again every 30 minutes. It never changes anything on Plex.

Plex tokens are encrypted before they're stored. The key is in `data/secret.key`, unless you set `ENCRYPTION_KEY`. Keep it private: anyone with both the key and the database can use the stored sign-ins.

A film's date is filled in when it's in Plex's play history. If Plex only has a last-viewed date, it's offered but not filled in. Plex sometimes adds history entries for films that were marked watched rather than played, and the app can't tell these apart.

## Letterboxd

On the Letterboxd page, upload the zip from Letterboxd's [data settings](https://letterboxd.com/settings/data/). The app keeps your films, dates, ratings and tags, not the zip or your profile details. You can also give your username, so it checks your public RSS feed for anything newer.

- Films already on Letterboxd leave the queue. A play more than a day after your last diary date comes back as a rewatch, which you can turn off in Settings.
- Films on Letterboxd with no diary date go to "Add dates" when Plex has one.
- Films match by TMDB ID when the feed gives one, or by exact title and year. Near matches are listed on the Letterboxd page and left out of the queue. The API settles them by TMDB ID. To do: ask you about them if Letterboxd doesn't approve access.

## Exporting

Films you save collect on the Saved page. Nothing reaches Letterboxd until you import the file yourself:

1. Choose films and export them. Large exports are split to stay under Letterboxd's limits of 1 MB and 1,900 films a file.
2. Import the file at https://letterboxd.com/import/ and check the list it shows. Letterboxd can't undo an import.
3. Confirm in the app. Only then do films count as logged. Untick any that didn't import, or put the whole export back.

The file can't carry Likes or mark a review as having spoilers. Reviews with spoilers are held back unless you include them, and the app lists what to add by hand. Without a date, tags and "watched before" are left out too. Everything stays saved in the app.

The files follow Letterboxd's [import format](https://letterboxd.com/about/importing-data/), not a spreadsheet's. Avoid opening them in one: text starting with `=` could run as a formula.

## Letterboxd API (off by default, untested)

The app can send films straight to Letterboxd and read what you've already logged. **It has only been tested against a stand-in, never the real API,** because access is still pending. [docs/letterboxd-api.md](docs/letterboxd-api.md) lists what it calls and what Letterboxd's documentation leaves open.

You need your own API key from Letterboxd. Register `<your address>/api/letterboxd/connect/return` as the redirect address, then set:

- `LETTERBOXD_API`: `1` to turn it on.
- `LETTERBOXD_CLIENT_ID` and `LETTERBOXD_CLIENT_SECRET`: your key. The secret stays on the server.
- `LETTERBOXD_TOKEN_URL`: optional. A token service that holds the secret instead, so `LETTERBOXD_CLIENT_SECRET` can be left out.
- `LETTERBOXD_AUTHORIZE_URL`: optional. Replaces the address of Letterboxd's approval page.

Each person then connects their own account on the Letterboxd page. Saved films get a Send button instead of an export, and nothing is sent until you press it. Films go one at a time. If Letterboxd doesn't confirm one, sending stops, and continuing checks your diary first to avoid logging it twice. Disconnect to go back to exporting files.

## Settings

All optional, set as environment variables:

- `PORT`: defaults to 3414.
- `HOST`: defaults to 127.0.0.1, which only accepts connections from this computer.
- `PUBLIC_URL`: the address people use, such as `https://films.example.com`. Needed behind a reverse proxy.
- `DATA_DIR`: where the database and key live. Defaults to `data`.
- `ENCRYPTION_KEY`: 32 random bytes in base64, used instead of the key file.
- `SYNC_MINUTES`: how often to check Plex. Defaults to 30, at least 5.
- `PLEX_ALLOW_HTTP`: set to `1` to allow unencrypted connections to Plex servers. Your Plex token is then sent unencrypted.

## Check it

GitHub Actions runs all of these, and starts the Docker image, for every pull request.

    npm run typecheck
    npm test
    npm run test:e2e

The browser tests use your installed Chrome.

The app name and default tag are set in `src/config/app.ts`.
