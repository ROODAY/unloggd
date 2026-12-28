import { APP } from "../../config/app";
import type { Draft } from "../../shared/types";

/**
 * Letterboxd's API, limited to calls documented at https://api-docs.letterboxd.com/.
 * NOT TESTED against the real API: access hasn't been approved, so this has only run
 * against a stand-in. `docs/letterboxd-api.md` lists what the documentation leaves open.
 */

export interface ApiConfig {
  clientId: string;
  /** Null when a separate token service holds it. */
  clientSecret: string | null;
  apiUrl: string;
  authorizeUrl: string;
  tokenUrl: string;
}

const API_URL = "https://api.letterboxd.com/api/v0";
const TOKEN_URL = `${API_URL}/auth/token`;
const SCOPES = "content:modify oauth:refresh";

function secureUrl(name: string, value: string): string {
  const url = URL.canParse(value) ? new URL(value) : null;
  const local = url !== null && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (!url || !(url.protocol === "https:" || (local && url.protocol === "http:"))) {
    throw new Error(`${name} must be an https address.`);
  }
  return value;
}

/** Null unless LETTERBOXD_API=1, so the API is off by default. */
export function readApiConfig(env: Record<string, string | undefined>): ApiConfig | null {
  if (env.LETTERBOXD_API !== "1") return null;
  const tokenUrl = secureUrl("LETTERBOXD_TOKEN_URL", env.LETTERBOXD_TOKEN_URL || TOKEN_URL);
  const clientSecret = env.LETTERBOXD_CLIENT_SECRET || null;
  if (!env.LETTERBOXD_CLIENT_ID) throw new Error("LETTERBOXD_API is on, but LETTERBOXD_CLIENT_ID isn't set.");
  if (!clientSecret && tokenUrl === TOKEN_URL) throw new Error("LETTERBOXD_API is on, but LETTERBOXD_CLIENT_SECRET isn't set.");
  return {
    clientId: env.LETTERBOXD_CLIENT_ID,
    clientSecret,
    apiUrl: API_URL,
    authorizeUrl: secureUrl("LETTERBOXD_AUTHORIZE_URL", env.LETTERBOXD_AUTHORIZE_URL || `${API_URL}/auth/authorize`),
    tokenUrl,
  };
}

/**
 * - `refused`: Letterboxd understood the request and said no.
 * - `auth`: the user's token isn't accepted.
 * - `busy`: too many requests. This one wasn't processed.
 * - `unclear`: no usable answer, so the request may or may not have been processed.
 */
export class LetterboxdApiError extends Error {
  constructor(message: string, readonly kind: "refused" | "auth" | "busy" | "unclear") {
    super(message);
  }
}

export interface Tokens {
  accessToken: string;
  refreshToken: string | null;
  /** Seconds. */
  expiresIn: number | null;
}

export interface ApiFilm {
  id: string;
  name: string;
  releaseYear?: number;
  link: string;
  links: { type: string; id: string; url: string }[];
  relationships?: { member: { id: string }; relationship: { rating?: number } }[];
}

export interface ApiLogEntry {
  id: string;
  film: ApiFilm;
  diaryDetails?: { diaryDate: string; rewatch: boolean };
  rating?: number;
}

interface Page<T> {
  next?: string;
  items: T[];
}

type Query = [string, string][];

const RETRIES = 3;
const MAX_WAIT_SECONDS = 60;

export class LetterboxdApiClient {
  constructor(
    readonly config: ApiConfig,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  authorizeUrl(state: string, redirectUri: string): string {
    const url = new URL(this.config.authorizeUrl);
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: this.config.clientId,
      redirect_uri: redirectUri,
      scope: SCOPES,
      state,
    }).toString();
    return url.href;
  }

  exchangeCode(code: string, redirectUri: string): Promise<Tokens> {
    return this.tokens({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
  }

  refresh(refreshToken: string): Promise<Tokens> {
    return this.tokens({ grant_type: "refresh_token", refresh_token: refreshToken });
  }

  /** Field names follow the OAuth 2.0 standard, which Letterboxd's docs refer to. */
  private async tokens(grant: Record<string, string>): Promise<Tokens> {
    const { clientId, clientSecret, tokenUrl } = this.config;
    const response = await this.fetch(tokenUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({ ...grant, client_id: clientId, ...(clientSecret && { client_secret: clientSecret }) }).toString(),
    });
    const data = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    // The body can hold tokens, so it never goes into an error.
    if (response.status === 400 || response.status === 401) {
      throw new LetterboxdApiError("Letterboxd didn't accept the sign-in.", "auth");
    }
    if (!response.ok || typeof data?.access_token !== "string") {
      throw new LetterboxdApiError(`Letterboxd couldn't complete the sign-in (${response.status}).`, "unclear");
    }
    return {
      accessToken: data.access_token,
      refreshToken: typeof data.refresh_token === "string" ? data.refresh_token : null,
      expiresIn: typeof data.expires_in === "number" ? data.expires_in : null,
    };
  }

  async me(token: string): Promise<{ id: string; username: string }> {
    const { member } = await this.get<{ member: { id: string; username: string } }>(token, "/me");
    return { id: member.id, username: member.username };
  }

  /** Looks a film up by ID only. Letterboxd accepts `tmdb:` and `imdb:` prefixes. */
  async findFilm(token: string, ids: { tmdbId: number | null; imdbId: string | null }): Promise<ApiFilm | null> {
    const wanted = [ids.tmdbId === null ? null : `tmdb:${ids.tmdbId}`, ids.imdbId === null ? null : `imdb:${ids.imdbId}`];
    for (const filmId of wanted) {
      if (filmId === null) continue;
      const { items } = await this.get<Page<ApiFilm>>(token, "/films", [["filmId", filmId]]);
      if (items.length === 1) return items[0]!;
    }
    return null;
  }

  watchedFilms(token: string, memberId: string): Promise<ApiFilm[]> {
    return this.all(token, "/films", [["member", memberId], ["memberRelationship", "Watched"]]);
  }

  diary(token: string, memberId: string): Promise<ApiLogEntry[]> {
    return this.all(token, "/log-entries", [["member", memberId], ["memberRelationship", "Owner"], ["where", "HasDiaryDate"]]);
  }

  /** The member's entry for this film on this date, or their undated review when `date` is null. */
  async findEntry(token: string, memberId: string, filmId: string, date: string | null): Promise<ApiLogEntry | null> {
    const query: Query = [["member", memberId], ["memberRelationship", "Owner"], ["film", filmId]];
    if (date === null) query.push(["where", "HasReview"]);
    else {
      const [year, month, day] = date.split("-").map(Number);
      query.push(["year", String(year)], ["month", String(month)], ["day", String(day)]);
    }
    const entries = await this.all<ApiLogEntry>(token, "/log-entries", query);
    return entries.find((e) => (e.diaryDetails?.diaryDate ?? null) === date) ?? null;
  }

  /** Never retried here once it may have arrived, because the API has no duplicate protection. */
  async createEntry(token: string, filmId: string, draft: Draft) {
    await this.call(token, "POST", "/log-entries", {
      filmId,
      ...(draft.addToDiary && draft.watchDate && { diaryDetails: { diaryDate: draft.watchDate, rewatch: draft.rewatch } }),
      ...(draft.review.trim() && { review: { text: draft.review, containsSpoilers: draft.spoilers } }),
      tags: draft.tags,
      ...(draft.rating !== null && { rating: draft.rating }),
      like: draft.like,
    });
  }

  /** For films with no date or review, which can't be log entries. Safe to repeat. */
  async markWatched(token: string, filmId: string, draft: Draft) {
    const id = encodeURIComponent(filmId);
    await this.call(token, "PATCH", `/me/watch/${id}`, { watched: true });
    if (draft.rating !== null) await this.call(token, "PATCH", `/me/rate/${id}`, { rating: draft.rating });
    if (draft.like) await this.call(token, "PATCH", `/me/like/${id}`, { liked: true });
  }

  private async all<T>(token: string, path: string, query: Query): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | undefined;
    do {
      const page: Page<T> = await this.get(token, path, [...query, ["perPage", "100"], ...(cursor ? [["cursor", cursor] as [string, string]] : [])]);
      items.push(...page.items);
      if (page.next && page.next === cursor) throw new LetterboxdApiError("Letterboxd sent the same page twice.", "unclear");
      cursor = page.next;
    } while (cursor);
    return items;
  }

  private async get<T>(token: string, path: string, query: Query = []): Promise<T> {
    const response = await this.call(token, "GET", `${path}${query.length > 0 ? `?${new URLSearchParams(query)}` : ""}`);
    try {
      return (await response.json()) as T;
    } catch {
      throw new LetterboxdApiError("Letterboxd sent an answer the app couldn't read.", "unclear");
    }
  }

  private async call(token: string, method: "GET" | "POST" | "PATCH", path: string, body?: object): Promise<Response> {
    for (let attempt = 0; ; attempt++) {
      let retryAfter = 0;
      try {
        const response = await this.fetch(`${this.config.apiUrl}${path}`, {
          method,
          headers: {
            Accept: "application/json",
            Authorization: `Bearer ${token}`,
            ...(body && { "Content-Type": "application/json" }),
          },
          ...(body && { body: JSON.stringify(body) }),
        });
        if (response.ok) return response;
        retryAfter = Number(response.headers.get("retry-after")) || 0;
        throw await failure(response);
      } catch (error) {
        if (!(error instanceof LetterboxdApiError)) throw error;
        const canRetry = error.kind === "busy" || (error.kind === "unclear" && method !== "POST");
        if (!canRetry || attempt >= RETRIES || retryAfter > MAX_WAIT_SECONDS) throw error;
        await this.wait(Math.max(retryAfter * 1000, 1000 * 2 ** attempt));
      }
    }
  }

  private async fetch(url: string, init: RequestInit): Promise<Response> {
    try {
      // Refusing redirects keeps tokens and the client secret from being sent elsewhere.
      return await fetch(url, {
        ...init,
        headers: { "User-Agent": APP.name, ...init.headers },
        redirect: "error",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new LetterboxdApiError("Couldn't get an answer from Letterboxd.", "unclear");
    }
  }
}

async function failure(response: Response): Promise<LetterboxdApiError> {
  const { status } = response;
  const data = (await response.json().catch(() => null)) as { message?: unknown } | null;
  if (status === 401) return new LetterboxdApiError("Letterboxd no longer accepts this connection.", "auth");
  if (status === 429) return new LetterboxdApiError("Letterboxd asked the app to slow down. Try again later.", "busy");
  if (status >= 400 && status < 500 && status !== 408) {
    const reason = typeof data?.message === "string" && data.message ? data.message.slice(0, 300) : `error ${status}`;
    return new LetterboxdApiError(`Letterboxd refused it: ${reason}`, "refused");
  }
  return new LetterboxdApiError(`Letterboxd had a problem (${status}).`, "unclear");
}
