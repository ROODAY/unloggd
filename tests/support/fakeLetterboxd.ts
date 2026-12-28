import type { AddressInfo } from "node:net";
import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import type { ApiConfig } from "../../src/server/letterboxd/apiClient";

/**
 * Stands in for Letterboxd's API. Shapes and rules follow https://api-docs.letterboxd.com/
 * (read 2026-12-28), and anything undocumented is refused. The token exchange follows the
 * OAuth 2.0 standard, because the docs don't spell out its fields. Passing against this
 * doesn't prove the real API behaves the same.
 */

interface Film {
  id: string;
  name: string;
  releaseYear: number;
  tmdb?: string;
  imdb?: string;
  tmdbUrl?: string;
}

interface Entry {
  id: string;
  filmId: string;
  diaryDetails?: { diaryDate: string; rewatch?: boolean };
  review?: { text: string; containsSpoilers?: boolean };
  tags?: string[];
  rating?: number;
  like?: boolean;
}

const ENTRY_FIELDS = ["filmId", "diaryDetails", "review", "tags", "rating", "like"];
const validRating = (value: unknown) => typeof value === "number" && value >= 0.5 && value <= 5 && value % 0.5 === 0;

export async function startFakeLetterboxd(films: Film[]) {
  const app = Fastify();
  const state = {
    films,
    entries: [] as Entry[],
    /** Film-level state, by film ID. */
    watched: new Map<string, { rating?: number; liked?: boolean }>(),
    requests: [] as string[],
    refreshes: 0,
    refuseRefresh: false,
    expiresIn: 3600,
    tokens: new Set<string>(),
    member: { id: "mem1", username: "filmfan" },
    /** Answers for coming requests to a path, used up in order. `lost` saves the entry but drops the reply. */
    faults: [] as { path: string; status: number | "lost" | "dropped"; retryAfter?: number }[],
  };
  let count = 0;
  let refreshToken = "";

  app.addContentTypeParser("application/x-www-form-urlencoded", { parseAs: "string" }, (_request, body, done) =>
    done(null, Object.fromEntries(new URLSearchParams(body as string))),
  );
  const refuse = (reply: FastifyReply, status: number, message: string) => reply.code(status).send({ error: true, message });

  app.addHook("preHandler", async (request, reply) => {
    const path = request.url.split("?")[0]!;
    state.requests.push(`${request.method} ${request.url}`);
    if (!path.startsWith("/auth/") && !state.tokens.has(String(request.headers.authorization).replace("Bearer ", ""))) {
      return refuse(reply, 401, "Unauthorised");
    }
    const at = state.faults.findIndex((f) => `${request.method} ${path}` === f.path);
    if (at < 0) return;
    const fault = state.faults[at]!;
    if (fault.status === "lost") return;
    state.faults.splice(at, 1);
    if (fault.status === "dropped") {
      request.raw.socket.destroy();
      return reply.hijack();
    }
    if (fault.retryAfter) reply.header("Retry-After", String(fault.retryAfter));
    return refuse(reply, fault.status, `Fault ${fault.status}`);
  });

  function issue() {
    const token = `access-${++count}`;
    state.tokens = new Set([token]);
    refreshToken = `refresh-${count}`;
    return { access_token: token, token_type: "Bearer", expires_in: state.expiresIn, refresh_token: refreshToken };
  }

  // Stands in for Letterboxd's own approval page.
  app.get<{ Querystring: Record<string, string> }>("/auth/authorize", async (request, reply) => {
    const { redirect_uri, state: value, client_id, response_type, scope } = request.query;
    if (client_id !== "client" || response_type !== "code" || scope !== "content:modify oauth:refresh") return refuse(reply, 400, "Bad request");
    const back = new URL(redirect_uri!);
    back.search = new URLSearchParams({ code: "good-code", state: value! }).toString();
    return reply.type("text/html").send(`<a href="${back.href.replaceAll("&", "&amp;")}">Allow</a>`);
  });
  app.post<{ Body: Record<string, string> }>("/auth/token", async (request, reply) => {
    const { grant_type, client_id, client_secret, code, refresh_token } = request.body;
    if (client_id !== "client" || client_secret !== "secret-value") return refuse(reply, 401, "Unknown client");
    if (grant_type === "authorization_code" && code === "good-code") return issue();
    if (grant_type === "refresh_token" && !state.refuseRefresh && refresh_token === refreshToken) {
      state.refreshes++;
      return issue();
    }
    return refuse(reply, 400, "invalid_grant");
  });

  app.get("/me", async () => ({ emailAddress: "private@example.com", member: { ...state.member, displayName: "Film Fan" } }));

  const summary = (film: Film) => ({
    id: film.id,
    name: film.name,
    releaseYear: film.releaseYear,
    link: `https://letterboxd.com/film/${film.id}/`,
    links: film.tmdb ? [{ type: "tmdb", id: film.tmdb, url: film.tmdbUrl ?? `https://www.themoviedb.org/movie/${film.tmdb}/` }] : [],
    relationships: [{ member: state.member, relationship: { rating: state.watched.get(film.id)?.rating } }],
  });
  /** Pages of two, so callers have to follow cursors. */
  const page = (request: FastifyRequest, rows: object[]) => {
    const start = Number((request.query as Record<string, string>).cursor ?? 0);
    return { items: rows.slice(start, start + 2), ...(rows.length > start + 2 && { next: String(start + 2) }) };
  };

  app.get<{ Querystring: Record<string, string> }>("/films", async (request) => {
    const { filmId, member } = request.query;
    if (filmId) return page(request, state.films.filter((f) => [f.id, `tmdb:${f.tmdb}`, `imdb:${f.imdb}`].includes(filmId)).map(summary));
    const seen = new Set([...state.watched.keys(), ...state.entries.map((e) => e.filmId)]);
    return page(request, member === state.member.id ? state.films.filter((f) => seen.has(f.id)).map(summary) : []);
  });

  app.get<{ Querystring: Record<string, string> }>("/log-entries", async (request, reply) => {
    const { member, memberRelationship, film, where, year, month, day } = request.query;
    if (member !== state.member.id || memberRelationship !== "Owner") return refuse(reply, 400, "Bad request");
    const date = year && [year, month!.padStart(2, "0"), day!.padStart(2, "0")].join("-");
    const rows = state.entries
      .filter((e) => (!film || e.filmId === film) && (!date || e.diaryDetails?.diaryDate === date))
      .filter((e) => (where === "HasDiaryDate" ? e.diaryDetails : where === "HasReview" ? e.review : true));
    return page(request, rows.map((e) => ({ ...e, film: summary(state.films.find((f) => f.id === e.filmId)!) })));
  });

  app.post<{ Body: Omit<Entry, "id"> }>("/log-entries", async (request, reply) => {
    const { body } = request;
    if (!state.films.some((f) => f.id === body.filmId)) return refuse(reply, 404, "The film was not found");
    if (Object.keys(body).some((k) => !ENTRY_FIELDS.includes(k))) return refuse(reply, 400, "Unknown field");
    if (!body.diaryDetails && !body.review?.text) return refuse(reply, 400, "Needs a date or a review");
    if (body.rating !== undefined && !validRating(body.rating)) return refuse(reply, 400, "Invalid rating");
    const entry = { id: `log${++count}`, ...body };
    state.entries.push(entry);
    const lost = state.faults.findIndex((f) => f.path === "POST /log-entries" && f.status === "lost");
    if (lost >= 0) {
      state.faults.splice(lost, 1);
      request.raw.socket.destroy();
      return reply.hijack();
    }
    return entry;
  });

  app.patch<{ Params: { what: string; id: string }; Body: Record<string, unknown> }>("/me/:what/:id", async (request, reply) => {
    const { what, id } = request.params;
    if (!state.films.some((f) => f.id === id)) return refuse(reply, 404, "No such film");
    const film = state.watched.get(id) ?? {};
    if (what === "watch" && request.body.watched === true) state.watched.set(id, film);
    else if (what === "rate" && validRating(request.body.rating)) state.watched.set(id, { ...film, rating: request.body.rating as number });
    else if (what === "like" && request.body.liked === true) state.watched.set(id, { ...film, liked: true });
    else return refuse(reply, 403, "Bad value");
    return reply.code(204).send();
  });

  await app.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const config: ApiConfig = {
    clientId: "client",
    clientSecret: "secret-value",
    apiUrl: url,
    authorizeUrl: `${url}/auth/authorize`,
    tokenUrl: `${url}/auth/token`,
  };
  return { state, config, close: () => {
    app.server.closeAllConnections();
    return app.close();
  } };
}

export type FakeLetterboxd = Awaited<ReturnType<typeof startFakeLetterboxd>>;
