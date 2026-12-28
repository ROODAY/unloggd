import { createPublicKey, verify, type JsonWebKey } from "node:crypto";
import type { AddressInfo } from "node:net";
import Fastify, { type FastifyRequest } from "fastify";
import type { PlexUrls } from "../../src/server/plex/client";

/**
 * Stands in for plex.tv and one or more Plex servers. Response shapes follow
 * https://developer.plex.tv/pms/. It checks device signatures and refuses anything but
 * GET on the servers.
 */

export interface FakeMovie {
  ratingKey: string;
  title: string;
  year?: number;
  guid?: string;
  Guid?: { id: string }[];
  viewCount?: number;
  lastViewedAt?: number;
  userRating?: number;
  thumb?: string;
}

export interface FakeServer {
  machineId: string;
  name: string;
  owned: boolean;
  offline?: boolean;
  /** Address answers, but as a different server. */
  impostor?: boolean;
  historyForbidden?: boolean;
  libraries: { key: string; title: string; type?: string; agent?: string; movies: FakeMovie[] }[];
  history: {
    id: number;
    ratingKey?: string;
    title: string;
    type?: string;
    librarySectionID: string;
    viewedAt: number;
    accountID: number;
    originallyAvailableAt?: string;
  }[];
}

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
const encode = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");

export async function startFakePlex(servers: FakeServer[], user = { id: 4242, username: "filmfan" }) {
  const app = Fastify();
  const devices = new Map<string, JsonWebKey & { kid: string }>();
  const pins = new Map<number, { clientId: string; approved: boolean }>();
  const state = {
    user,
    servers,
    refreshes: 0,
    refuseRefresh: false,
    tokenLifetime: 7 * 86400,
    /** Account tokens accepted at the moment. */
    tokens: new Set<string>(),
    approve: () => pins.forEach((pin) => (pin.approved = true)),
    serverRequests: [] as string[],
    tokensSentTo: [] as string[],
  };
  let count = 0;

  function issue() {
    const token = `${encode({ alg: "EdDSA" })}.${encode({ exp: Math.floor(Date.now() / 1000) + state.tokenLifetime, n: ++count })}.sig`;
    state.tokens.add(token);
    return token;
  }
  function checkDevice(jwt: string, clientId: string) {
    const [head, body, signature] = jwt.split(".") as [string, string, string];
    const jwk = devices.get(clientId)!;
    const claims = decode(body);
    const valid = verify(null, Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: "jwk" }), Buffer.from(signature, "base64url"));
    if (!valid || decode(head).kid !== jwk.kid || claims.aud !== "plex.tv" || claims.iss !== clientId) throw new Error("bad signature");
    return claims;
  }
  const client = (request: FastifyRequest) => String(request.headers["x-plex-client-identifier"]);
  const refused = (request: FastifyRequest) => !state.tokens.has(String(request.headers["x-plex-token"]));

  app.post<{ Body: { jwk: JsonWebKey & { kid: string }; strong: boolean } }>("/api/v2/pins", async (request, reply) => {
    if ("d" in request.body.jwk) throw new Error("The private key must never leave the app.");
    devices.set(client(request), request.body.jwk);
    const id = ++count;
    pins.set(id, { clientId: client(request), approved: false });
    return reply.code(201).send({ id, code: `code-${id}` });
  });
  app.get<{ Params: { id: string }; Querystring: { deviceJWT: string } }>("/api/v2/pins/:id", async (request) => {
    checkDevice(request.query.deviceJWT, client(request));
    return { id: Number(request.params.id), authToken: pins.get(Number(request.params.id))!.approved ? issue() : null };
  });
  app.get("/api/v2/auth/nonce", async () => ({ nonce: "nonce-1" }));
  app.post<{ Body: { jwt: string } }>("/api/v2/auth/token", async (request, reply) => {
    if (state.refuseRefresh) return reply.code(422).send({});
    if (checkDevice(request.body.jwt, client(request)).nonce !== "nonce-1") throw new Error("bad nonce");
    state.refreshes++;
    return { auth_token: issue() };
  });
  app.get("/api/v2/user", async (request, reply) => (refused(request) ? reply.code(401).send({}) : state.user));
  app.get("/api/v2/resources", async (request, reply) => {
    if (refused(request)) return reply.code(498).send({});
    return [
      { name: "Phone", clientIdentifier: "phone", provides: "player", accessToken: null, connections: [] },
      ...state.servers.map((s) => ({
        name: s.name,
        clientIdentifier: s.machineId,
        provides: "server",
        owned: s.owned,
        accessToken: `server-token-${s.machineId}`,
        connections: [
          { uri: "http://127.0.0.1:1", local: true, relay: false },
          { uri: `${url}/pms/${s.machineId}`, local: false, relay: false },
        ],
      })),
    ];
  });

  // Stands in for Plex's own approval page, which reads its details from the fragment.
  app.get("/auth", async (_request, reply) =>
    reply.type("text/html").send(`<button>Approve</button><script>
      document.querySelector("button").onclick = async () => {
        await fetch("/approve", { method: "POST" });
        location.href = new URLSearchParams(location.hash.slice(2)).get("forwardUrl");
      };
    </script>`),
  );
  app.post("/approve", async () => {
    state.approve();
    return {};
  });

  type ServerRequest = FastifyRequest<{ Params: { machineId: string; key: string }; Querystring: Record<string, string> }>;
  const page = (request: ServerRequest, rows: object[]) => {
    const start = Number(request.headers["x-plex-container-start"] ?? 0);
    const size = Number(request.headers["x-plex-container-size"] ?? rows.length);
    // Smaller pages than asked for, which real servers are allowed to send.
    const part = rows.slice(start, start + Math.min(size, 2));
    return { MediaContainer: { size: part.length, totalSize: rows.length, offset: start, Metadata: part } };
  };
  app.register(
    async (pms) => {
      const find = (request: ServerRequest) => state.servers.find((s) => s.machineId === request.params.machineId)!;
      pms.addHook("onRequest", async (request, reply) => {
        const server = find(request as ServerRequest);
        state.serverRequests.push(`${request.method} ${request.url}`);
        if (request.headers["x-plex-token"]) state.tokensSentTo.push(server.machineId);
        if (server.offline) return reply.code(503).send({});
        if (!request.url.endsWith("/identity") && request.headers["x-plex-token"] !== `server-token-${server.machineId}`) {
          return reply.code(401).send({});
        }
      });
      pms.get("/identity", async (request: ServerRequest) => {
        const server = find(request);
        return { MediaContainer: { machineIdentifier: server.impostor ? "someone-else" : server.machineId } };
      });
      pms.get("/library/sections", async (request: ServerRequest) => ({
        MediaContainer: {
          Directory: find(request).libraries.map((l) => ({
            key: l.key,
            title: l.title,
            type: l.type ?? "movie",
            agent: l.agent ?? "tv.plex.agents.movie",
          })),
        },
      }));
      pms.get("/library/sections/:key/all", async (request: ServerRequest) =>
        page(request, find(request).libraries.find((l) => l.key === request.params.key)!.movies),
      );
      pms.get("/status/sessions/history/all", async (request: ServerRequest, reply) => {
        const server = find(request);
        if (server.historyForbidden) return reply.code(403).send({});
        const since = Number(request.query["viewedAt>"] ?? 0);
        // Deliberately ignores accountID, to prove the app checks it as well.
        const rows = server.history
          .filter((h) => h.viewedAt >= since)
          .sort((a, b) => b.viewedAt - a.viewedAt)
          .map(({ id, ...h }) => ({ historyKey: `/status/sessions/history/${id}`, type: "movie", ...h }));
        return page(request, rows);
      });
      pms.get("/photo/:/transcode", async (_request, reply) => reply.type("image/png").send(Buffer.from("fake-png")));
    },
    { prefix: "/pms/:machineId" },
  );

  await app.listen({ port: 0, host: "127.0.0.1" });
  const url = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  const urls: PlexUrls = { clients: url, plexTv: url, auth: `${url}/auth` };
  return { state, urls, close: () => {
    app.server.closeAllConnections();
    return app.close();
  } };
}

export type FakePlex = Awaited<ReturnType<typeof startFakePlex>>;
