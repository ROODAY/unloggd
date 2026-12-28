# Setup guide

You need Docker Engine 25 or later with Compose 2.24 or later, and a Plex account.

## Install

    git clone https://github.com/ROODAY/unloggd.git
    cd unloggd
    docker compose up -d --build

Open http://localhost:3414 and sign in with Plex. The first check of a large library can take a few minutes.

Next, open the Letterboxd page and upload your account export, so films you've already logged leave the queue. Then work through the queue, and export from the Saved page.

## Settings

Copy `.env.example` to `.env`, edit it, and run `docker compose up -d` again. The comments in it and the [README](../README.md#settings) explain each one. Leave out `PORT`, `HOST` and `DATA_DIR`, which the container sets itself. To use another port, set `HOST_PORT`, and use it in place of 3414 in the rest of this guide.

## Use it from other devices

By default only the computer running it can connect. Anyone who can open the app can sign in with their own Plex account, and each person only sees their own films.

- **On your home network:** set `BIND_ADDRESS=0.0.0.0` in `.env`, run `docker compose up -d`, then open `http://<that computer's address>:3414`. This isn't encrypted, so only do it on a network you trust.
- **From anywhere:** put it behind a reverse proxy with HTTPS, such as Caddy, and set `PUBLIC_URL` to its address. If the proxy runs on the same computer, leave `BIND_ADDRESS` out. With Caddy, this is all it needs:

      films.example.com {
          reverse_proxy 127.0.0.1:3414
      }

## Back up

The `data` volume holds the database and `secret.key`, the key that unlocks stored sign-ins. Stop the app first so the copy is complete, and use a new folder name every time:

    docker compose stop
    docker compose cp app:/data ./backup-2026-12-28
    docker compose start

If the folder already exists, Docker puts the new copy inside it, and restoring would bring back the old one. Check that `unlogged.db` is directly inside the new folder. Keep every file in it: recent changes are often in `unlogged.db-wal`, not `unlogged.db`.

Keep a copy of `.env` too, if you have one. If you set `ENCRYPTION_KEY`, it's only in there. Anyone with these files can use the stored sign-ins, so keep them private.

## Restore

**This replaces everything in the app with the backup.** Check that the backup folder has `unlogged.db` directly inside it, and put your `.env` back first if you had one. Then, with your folder's name:

    docker compose down --volumes
    docker compose create
    docker compose cp ./backup-2026-12-28/. app:/data
    docker compose run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_OVERRIDE app chown -R node:node /data
    docker compose up -d

## Update

Back up first, because updates can change the database. Note the version you have, in case you need to go back:

    git rev-parse --short HEAD

Then:

    git pull
    docker compose up -d --build

To undo an update, run `git checkout <the version you noted>` and `docker compose build`, then restore the backup. An older version may not work with a newer database. Run `git checkout main` before you next update.

## If something's wrong

- **See what the app says:** `docker compose logs app`
- **A Plex server can't be reached:** the queue page names it. The app only uses encrypted connections unless you set `PLEX_ALLOW_HTTP=1`.
- **"Request refused" when you click something:** the address in your browser doesn't match. Set `PUBLIC_URL` to it.
- **Start again from nothing:** `docker compose down --volumes` permanently deletes the database, including your drafts.
