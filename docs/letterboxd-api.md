# Letterboxd API

**Untested against the real API.** Access is pending, so the code has only run against `tests/support/fakeLetterboxd.ts`, which was written from the documentation.

Sources, read on 2026-12-28: [the API docs](https://api-docs.letterboxd.com/) and [the OpenID configuration](https://letterboxd.com/.well-known/openid-configuration).

## What the app calls

| Call | Why |
| --- | --- |
| `GET /auth/authorize`, `POST /auth/token` | Connect an account and refresh its token. Scopes: `content:modify oauth:refresh` |
| `GET /me` | The member's ID and username. Nothing else in the answer is kept |
| `GET /films?member=…&memberRelationship=Watched` | Films already watched, with TMDB IDs and ratings |
| `GET /log-entries?member=…&memberRelationship=Owner` | Diary dates, and whether an entry is already there before sending it |
| `GET /films?filmId=tmdb:…` or `imdb:…` | Find a film by ID. Titles are never used to guess |
| `POST /log-entries` | Films with a date or a review |
| `PATCH /me/watch/{id}`, `/me/rate/{id}`, `/me/like/{id}` | Films with neither, because a log entry needs one of them |

## What the documentation leaves open

Check these before turning the API on for real use.

1. **Approval page address.** The docs say `api.letterboxd.com`; the OpenID configuration says `letterboxd.com`. The app uses the first. `LETTERBOXD_AUTHORIZE_URL` changes it.
2. **How the app proves itself when asking for a token.** The docs show `client_id` and `client_secret` as form fields, but only for client credentials. The OpenID configuration lists only `private_key_jwt`. The app sends form fields. If Letterboxd needs `private_key_jwt`, that still has to be built.
3. **Field names for sign-in.** The docs refer to standard OAuth 2.0 without listing them, so the app uses the standard's names. PKCE isn't mentioned, so it isn't used.
4. **Signing out.** The docs say tokens should be revoked, but give no address for it. Disconnecting only deletes them from the app.
5. **Review text.** The format is called LBML, and allows a few HTML tags. How it treats line breaks, `&` and `<` isn't stated. The app sends text exactly as typed.
6. **`like` on a log entry.** It's described as liking the review in one place and as liking that viewing in another. Check that it sets the film's Like.
7. **Limits.** No rate limits are given. The app sends one request at a time for each person, and obeys `Retry-After` if a 429 has one.
8. **Duplicates.** There's no protection against sending an entry twice, and no word on how soon a new entry shows up in `GET /log-entries`. The app never resends by itself; see below.
9. **TMDB IDs on films.** They come from `links`, which is marked deprecated with no replacement named.

## When an answer doesn't arrive

The app records that it's about to send an entry, then sends it. If the answer is lost, it looks for the entry three times over 17 seconds. If it's there, it counts as logged. If not, sending stops and the user is told. Pressing Continue looks once more before sending again.

A small risk remains: if an entry takes longer to appear than the user takes to press Continue, it could be logged twice.
