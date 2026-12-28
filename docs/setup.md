# Setup guide

You need Docker with Compose 2.24 or later, and a Plex account.

## Install

    git clone https://github.com/ROODAY/unloggd.git
    cd unloggd
    docker compose up -d --build

Open http://localhost:3414 and sign in with Plex. The first check of a large library can take a few minutes.

Next, open the Letterboxd page and upload your account export, so films you've already logged leave the queue. Then work through the queue, and export from the Saved page.

## Settings

Copy `.env.example` to `.env`, edit it, and run `docker compose up -d` again. The [README](../README.md#settings) explains each one. Leave out `PORT`, `HOST` and `DATA_DIR`, which the container sets itself. To use another port, change the first `3414` under `ports` in `compose.yaml`.

## Use it from other devices

By default only the computer running it can connect. Anyone who can open the app can sign in with their own Plex account, and each person only sees their own films.

- **On your home network:** change the port line in `compose.yaml` to `"3414:3414"`, then open `http://<that computer's address>:3414`. This isn't encrypted, so only do it on a network you trust.
- **From anywhere:** put it behind a reverse proxy with HTTPS, such as Caddy, and set `PUBLIC_URL` to its address. The proxy can use the default port line if it runs on the same computer. With Caddy, this is all it needs:

      films.example.com {
          reverse_proxy 127.0.0.1:3414
      }

## Back up

The `data` volume holds the database and `secret.key`, the key that unlocks stored sign-ins. Stop the app first so the copy is complete:

    docker compose stop
    docker compose cp app:/data ./backup
    docker compose start

Anyone with both files can use the stored sign-ins, so keep the backup private.

To restore a backup into a new install:

    docker compose create
    docker compose cp ./backup/. app:/data
    docker compose run --rm --no-deps --user root --cap-add CHOWN --cap-add DAC_OVERRIDE app chown -R node:node /data
    docker compose up -d

## Update

Back up first, because updates can change the database. Then:

    git pull
    docker compose up -d --build

## If something's wrong

- **See what the app says:** `docker compose logs app`
- **A Plex server can't be reached:** the queue page names it. The app only uses encrypted connections unless you set `PLEX_ALLOW_HTTP=1`.
- **"Request refused" when you click something:** the address in your browser doesn't match. Set `PUBLIC_URL` to it.
- **Start again from nothing:** `docker compose down --volumes` permanently deletes the database, including your drafts.
