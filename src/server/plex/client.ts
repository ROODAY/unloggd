import { createPrivateKey, generateKeyPairSync, randomUUID, sign, type JsonWebKey } from "node:crypto";
import { APP } from "../../config/app";

/** Sign-in and discovery follow https://developer.plex.tv/pms/ ("Authenticating with Plex"). */

export interface PlexUrls {
  clients: string;
  plexTv: string;
  auth: string;
}

export const PLEX_URLS: PlexUrls = {
  clients: "https://clients.plex.tv",
  plexTv: "https://plex.tv",
  auth: "https://app.plex.tv/auth",
};

export class PlexError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

/** The device Plex sees for one sign-in: an ID and the key that proves it. */
export interface DeviceIdentity {
  clientId: string;
  keyId: string;
  privateKey: JsonWebKey;
}

export function createIdentity(): DeviceIdentity {
  const { privateKey } = generateKeyPairSync("ed25519");
  return { clientId: randomUUID(), keyId: randomUUID(), privateKey: privateKey.export({ format: "jwk" }) };
}

const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

function deviceJwt(identity: DeviceIdentity, claims: object = {}): string {
  const now = Math.floor(Date.now() / 1000);
  const content = [
    encode({ kid: identity.keyId, alg: "EdDSA", typ: "JWT" }),
    encode({ aud: "plex.tv", iss: identity.clientId, iat: now, exp: now + 300, ...claims }),
  ].join(".");
  const key = createPrivateKey({ key: identity.privateKey, format: "jwk" });
  return `${content}.${sign(null, Buffer.from(content), key).toString("base64url")}`;
}

/** When a Plex token expires, in Unix seconds. Null for older tokens, which carry no date. */
export function tokenExpiry(token: string): number | null {
  try {
    const { exp } = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString("utf8")) as { exp?: unknown };
    return typeof exp === "number" ? exp : null;
  } catch {
    return null;
  }
}

/** Errors never include the URL, because some Plex URLs carry credentials. */
async function call(url: URL, init: RequestInit & { timeout?: number }, what: string): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(init.timeout ?? 20_000), ...init });
  } catch {
    throw new PlexError(`Couldn't reach Plex to ${what}.`, 0);
  }
  if (!response.ok) {
    await response.body?.cancel();
    throw new PlexError(`Plex answered ${response.status} when asked to ${what}.`, response.status);
  }
  return response;
}

export interface PlexResource {
  machineId: string;
  name: string;
  owned: boolean;
  token: string;
  connections: { uri: string; local: boolean; relay: boolean }[];
}

export class PlexAccountClient {
  constructor(private readonly urls: PlexUrls = PLEX_URLS) {}

  private headers(identity: DeviceIdentity, token?: string) {
    return {
      Accept: "application/json",
      "X-Plex-Product": APP.name,
      "X-Plex-Client-Identifier": identity.clientId,
      ...(token && { "X-Plex-Token": token }),
    };
  }

  private async post<T>(path: string, identity: DeviceIdentity, body: object, what: string): Promise<T> {
    const response = await call(
      new URL(path, this.urls.clients),
      {
        method: "POST",
        headers: { ...this.headers(identity), "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
      what,
    );
    return (await response.json()) as T;
  }

  async createPin(identity: DeviceIdentity): Promise<{ id: number; code: string }> {
    const { kty, crv, x } = identity.privateKey;
    const jwk = { kty, crv, x, kid: identity.keyId, alg: "EdDSA" };
    const pin = await this.post<{ id: number; code: string }>("/api/v2/pins", identity, { jwk, strong: true }, "start sign-in");
    return { id: pin.id, code: pin.code };
  }

  signInUrl(identity: DeviceIdentity, code: string, forwardUrl: string): string {
    const params = new URLSearchParams({
      clientID: identity.clientId,
      code,
      "context[device][product]": APP.name,
      forwardUrl,
    });
    // Plex's page reads these from the fragment, where "+" isn't a space.
    return `${this.urls.auth}#?${params.toString().replaceAll("+", "%20")}`;
  }

  /** The account token once the user has approved, or null while they haven't. */
  async claimPin(identity: DeviceIdentity, pinId: number): Promise<string | null> {
    const url = new URL(`/api/v2/pins/${pinId}`, this.urls.clients);
    url.searchParams.set("deviceJWT", deviceJwt(identity));
    const pin = (await (await call(url, { headers: this.headers(identity) }, "finish sign-in")).json()) as { authToken?: string | null };
    return pin.authToken || null;
  }

  async refresh(identity: DeviceIdentity): Promise<string> {
    const nonceUrl = new URL("/api/v2/auth/nonce", this.urls.clients);
    const { nonce } = (await (await call(nonceUrl, { headers: this.headers(identity) }, "renew sign-in")).json()) as { nonce: string };
    const jwt = deviceJwt(identity, { nonce, scope: "username" });
    return (await this.post<{ auth_token: string }>("/api/v2/auth/token", identity, { jwt }, "renew sign-in")).auth_token;
  }

  async user(identity: DeviceIdentity, token: string): Promise<{ id: number; name: string }> {
    const url = new URL("/api/v2/user", this.urls.plexTv);
    const user = (await (await call(url, { headers: this.headers(identity, token) }, "read your account")).json()) as {
      id: number;
      username?: string;
      title?: string;
    };
    if (!Number.isInteger(user.id)) throw new PlexError("Plex didn't say which account signed in.", 0);
    return { id: user.id, name: user.username || user.title || "Plex user" };
  }

  async servers(identity: DeviceIdentity, token: string): Promise<PlexResource[]> {
    const url = new URL("/api/v2/resources?includeHttps=1&includeRelay=1&includeIPv6=1", this.urls.clients);
    const list = (await (await call(url, { headers: this.headers(identity, token) }, "list your servers")).json()) as {
      name: string;
      clientIdentifier: string;
      provides?: string;
      owned?: boolean;
      accessToken?: string | null;
      connections?: { uri: string; local?: boolean; relay?: boolean }[];
    }[];
    return list
      .filter((r) => r.provides?.split(",").includes("server") && r.accessToken)
      .map((r) => ({
        machineId: r.clientIdentifier,
        name: r.name,
        owned: r.owned === true,
        token: r.accessToken!,
        connections: (r.connections ?? []).map((c) => ({ uri: c.uri, local: !!c.local, relay: !!c.relay })),
      }));
  }
}

export interface PlexMovie {
  ratingKey: string;
  title: string;
  year?: number;
  guid?: string;
  Guid?: { id: string }[];
  thumb?: string;
  viewCount?: number;
  lastViewedAt?: number;
  userRating?: number;
  /** Milliseconds. */
  duration?: number;
}

export interface PlexPlay {
  historyKey: string;
  ratingKey?: string;
  librarySectionID?: string | number;
  title: string;
  type: string;
  originallyAvailableAt?: string;
  viewedAt: number;
  accountID?: number;
}

const PAGE = 500;

/** Reads one Plex server. It only ever sends GET requests, so it can't change anything there. */
export class PlexServerClient {
  constructor(
    private readonly uri: string,
    private readonly token: string,
    private readonly clientId: string,
  ) {}

  private get(path: string, what: string, headers: Record<string, string> = {}) {
    return call(
      new URL(this.uri.replace(/\/$/, "") + path),
      {
        headers: { Accept: "application/json", "X-Plex-Client-Identifier": this.clientId, "X-Plex-Token": this.token, ...headers },
        timeout: 60_000,
      },
      what,
    );
  }

  private async pages<T>(path: string, what: string): Promise<T[]> {
    const all: T[] = [];
    for (let page = 0; page < 1000; page++) {
      const response = await this.get(path, what, {
        "X-Plex-Container-Start": String(all.length),
        "X-Plex-Container-Size": String(PAGE),
      });
      const { MediaContainer: body } = (await response.json()) as {
        MediaContainer: { size: number; totalSize?: number; Metadata?: T[] };
      };
      const rows = body.Metadata ?? [];
      all.push(...rows);
      // Servers may ignore paging, leave out the total, or return a different number of rows.
      const total = body.totalSize ?? (rows.length === PAGE ? Infinity : all.length);
      if (rows.length === 0 || all.length >= total) return all;
    }
    throw new PlexError(`Plex kept sending more pages when asked to ${what}.`, 0);
  }

  async movieLibraries(): Promise<{ key: string; title: string; agent: string }[]> {
    const data = (await (await this.get("/library/sections", "list libraries")).json()) as {
      MediaContainer: { Directory?: { key: string; title: string; type: string; agent?: string }[] };
    };
    return (data.MediaContainer.Directory ?? [])
      .filter((d) => d.type === "movie")
      .map((d) => ({ key: String(d.key), title: d.title, agent: d.agent ?? "" }));
  }

  movies(libraryKey: string): Promise<PlexMovie[]> {
    return this.pages(`/library/sections/${encodeURIComponent(libraryKey)}/all?type=1&includeGuids=1`, "read a library");
  }

  /** Plays, newest first. Owners see everyone's history, so theirs is filtered to account 1. */
  history(options: { accountId: number; since: number | null }): Promise<PlexPlay[]> {
    const query = [`sort=viewedAt:desc`, `accountID=${options.accountId}`];
    if (options.since !== null) query.push(`viewedAt%3E=${options.since}`);
    return this.pages(`/status/sessions/history/all?${query.join("&")}`, "read watch history");
  }

  poster(thumb: string): Promise<Response> {
    const query = new URLSearchParams({ width: "300", height: "450", minSize: "1", url: thumb });
    return this.get(`/photo/:/transcode?${query.toString()}`, "fetch a poster");
  }
}

/**
 * Finds an address that works: local first, relay last. The server must prove it is the
 * expected one before it is sent a token.
 */
export async function findConnection(resource: PlexResource, allowHttp: boolean): Promise<string | null> {
  const candidates = resource.connections
    .filter((c) => URL.canParse(c.uri))
    .filter((c) => allowHttp || new URL(c.uri).protocol === "https:")
    .slice(0, 20);
  const checks = candidates.map(async ({ uri }) => {
    const response = await call(
      new URL(uri.replace(/\/$/, "") + "/identity"),
      { headers: { Accept: "application/json" }, timeout: 6000 },
      "check a server",
    );
    const data = (await response.json()) as { MediaContainer?: { machineIdentifier?: string } };
    return data.MediaContainer?.machineIdentifier === resource.machineId;
  });
  const results = await Promise.allSettled(checks);
  const rank = (c: { local: boolean; relay: boolean }) => (c.relay ? 2 : c.local ? 0 : 1);
  return (
    candidates
      .filter((_, i) => {
        const result = results[i]!;
        return result.status === "fulfilled" && result.value;
      })
      .sort((a, b) => rank(a) - rank(b))[0]?.uri ?? null
  );
}

/** TMDB and IMDb IDs from the current `Guid` list or an older agent's `guid`. */
export function externalIds(movie: Pick<PlexMovie, "guid" | "Guid">): { tmdbId: number | null; imdbId: string | null } {
  const guids = [...(movie.Guid ?? []).map((g) => g.id), movie.guid ?? ""];
  const find = (pattern: RegExp) => guids.map((g) => pattern.exec(g)?.[1]).find(Boolean) ?? null;
  const tmdb = find(/^(?:tmdb|com\.plexapp\.agents\.themoviedb):\/\/(\d+)/);
  return { tmdbId: tmdb ? Number(tmdb) : null, imdbId: find(/^(?:imdb|com\.plexapp\.agents\.imdb):\/\/(tt\d+)/) };
}
