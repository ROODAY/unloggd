import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyRequest } from "fastify";
import { isValidTimeZone } from "../shared/dates";
import { MAX_REVIEW_LENGTH } from "../shared/draft";
import { splitTags } from "../shared/tags";
import type { Bootstrap, Draft, ExportStatus, ItemAction, LetterboxdStatus, Settings } from "../shared/types";
import { StoreError } from "./errors";
import { LetterboxdApiError } from "./letterboxd/apiClient";
import type { LetterboxdApiService } from "./letterboxd/apiService";
import { isMemberName } from "./letterboxd/feed";
import type { LetterboxdService } from "./letterboxd/service";
import { UploadError } from "./letterboxd/zip";
import { PlexError } from "./plex/client";
import type { PlexService } from "./plex/service";
import { newToken } from "./secrets";
import { cookie, readCookie, SESSION_SECONDS, type Sessions } from "./sessions";
import type { Store } from "./store";

const draftSchema = {
  type: "object",
  additionalProperties: false,
  required: ["addToDiary", "watchDate", "rewatch", "rewatchTouched", "rating", "like", "review", "spoilers", "tags"],
  properties: {
    addToDiary: { type: "boolean" },
    watchDate: { type: ["string", "null"], maxLength: 10 },
    rewatch: { type: "boolean" },
    rewatchTouched: { type: "boolean" },
    rating: { type: ["number", "null"], minimum: 0.5, maximum: 5, multipleOf: 0.5 },
    like: { type: "boolean" },
    review: { type: "string", maxLength: MAX_REVIEW_LENGTH },
    spoilers: { type: "boolean" },
    tags: { type: "array", maxItems: 100, items: { type: "string", minLength: 1, maxLength: 200, pattern: "^[^,\\r\\n]+$" } },
  },
} as const;

const idParams = {
  type: "object",
  required: ["id"],
  properties: { id: { type: "string", pattern: "^[1-9][0-9]{0,14}$" } },
} as const;

const idList = { type: "array", maxItems: 20_000, items: { type: "integer", minimum: 1 } } as const;

export interface AppOptions {
  storeFor: (userId: number) => Store;
  /** Fixed user for sample data. When set, there is no sign-in. */
  demoUserId?: number;
  /** `api` is left out unless Letterboxd API access is turned on. */
  auth?: { plex: PlexService; letterboxd: LetterboxdService; sessions: Sessions; api?: LetterboxdApiService };
  /** Address people use to reach the app, needed behind a reverse proxy. */
  publicUrl?: string;
  staticDir?: string;
}

const SESSION_COOKIE = "session";
const SIGN_IN_COOKIE = "plex_sign_in";
const CONNECT_COOKIE = "letterboxd_connect";

export function buildApp(options: AppOptions) {
  const { auth, storeFor } = options;
  const secure = options.publicUrl?.startsWith("https:") ?? false;
  const publicHost = options.publicUrl ? new URL(options.publicUrl).host : null;

  // Reject wrong types and unknown fields rather than quietly converting or dropping them.
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } });

  const sessionToken = (request: FastifyRequest) => readCookie(request.headers.cookie, SESSION_COOKIE);

  function userId(request: FastifyRequest): number {
    const id = options.demoUserId ?? auth?.sessions.userId(sessionToken(request)) ?? null;
    if (id === null) throw new StoreError(401, "Sign in to continue.");
    return id;
  }
  const storeOf = (request: FastifyRequest) => storeFor(userId(request));

  // Browsers send Origin with every request that changes something, so other sites are refused.
  app.addHook("onRequest", async (request) => {
    const { origin, host } = request.headers;
    if (request.method === "GET" || request.method === "HEAD" || !origin) return;
    const from = URL.canParse(origin) ? new URL(origin).host : null;
    if (from === null || (from !== host && from !== publicHost)) throw new StoreError(403, "Request refused.");
  });

  app.addHook("onSend", async (request, reply) => {
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
    if (!reply.hasHeader("Cache-Control") && request.url.startsWith("/api/")) reply.header("Cache-Control", "no-store");
  });

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, _request, reply) => {
    if (error instanceof StoreError) return reply.code(error.statusCode).send({ error: error.message });
    if (error instanceof UploadError) return reply.code(422).send({ error: error.message });
    if (error instanceof LetterboxdApiError) return reply.code(502).send({ error: error.message });
    if (error instanceof PlexError) return reply.code(502).send({ error: error.message });
    if (error.validation) return reply.code(400).send({ error: "That change has an invalid value." });
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error(error);
    return reply.code(status).send({ error: status >= 500 ? "Something went wrong on the server." : error.message });
  });

  app.get("/api/health", async () => ({ ok: true }));

  app.get("/api/bootstrap", async (request): Promise<Bootstrap> => {
    const store = storeOf(request);
    return {
      userName: store.userName(),
      demo: options.demoUserId !== undefined,
      settings: store.getSettings(),
      knownTags: store.knownTags(),
      fieldNotes: store.fieldNotes,
    };
  });

  if (auth) registerAuth(auth);

  function exportStatus(request: FastifyRequest): ExportStatus {
    return { ...storeOf(request).batches.status(), ...auth?.api?.sendStatus(userId(request)) };
  }

  function registerAuth({ plex, letterboxd, sessions, api }: NonNullable<AppOptions["auth"]>) {
    const address = (request: FastifyRequest, path: string) =>
      new URL(path, options.publicUrl ?? `http://${request.headers.host}`).href;
    const letterboxdStatus = (id: number): LetterboxdStatus => ({ ...letterboxd.status(id), api: api?.status(id) ?? null });
    if (api) registerApi(api);

    function registerApi(api: LetterboxdApiService) {
      const RETURN_PATH = "/api/letterboxd/connect/return";

      app.post("/api/letterboxd/connect", async (request, reply) => {
        api.requireIdle(userId(request));
        const state = newToken();
        reply.header("Set-Cookie", cookie(CONNECT_COOKIE, state, 15 * 60, secure));
        return { url: api.connectUrl(state, address(request, RETURN_PATH)) };
      });

      // Letterboxd sends the browser back here. The cookie proves this browser asked for it.
      app.get<{ Querystring: Record<string, unknown> }>(RETURN_PATH, async (request, reply) => {
        const id = userId(request);
        const { code, state } = request.query;
        reply.header("Set-Cookie", cookie(CONNECT_COOKIE, "", 0, secure));
        const asked = readCookie(request.headers.cookie, CONNECT_COOKIE);
        if (!asked || state !== asked || typeof code !== "string") return reply.redirect("/#/letterboxd/failed");
        try {
          await api.connect(id, code, address(request, RETURN_PATH));
        } catch (error) {
          if (!(error instanceof LetterboxdApiError)) throw error;
          return reply.redirect("/#/letterboxd/failed");
        }
        return reply.redirect("/#/letterboxd");
      });

      app.post("/api/letterboxd/disconnect", async (request) => {
        const id = userId(request);
        api.disconnect(id);
        return letterboxdStatus(id);
      });

      app.post("/api/letterboxd/read", async (request) => {
        const id = userId(request);
        await api.read(id);
        return letterboxdStatus(id);
      });

      app.post<{ Params: { id: string } }>("/api/exports/:id/continue", { schema: { params: idParams } }, async (request) => {
        void api.send(userId(request), storeOf(request).batches, Number(request.params.id));
        return exportStatus(request);
      });
    }

    app.post("/api/auth/plex", async (request, reply) => {
      const started = await plex.startSignIn(address(request, "/api/auth/plex/return"));
      if (!started) throw new StoreError(429, "Too many people are signing in right now. Try again in a few minutes.");
      reply.header("Set-Cookie", cookie(SIGN_IN_COOKIE, started.secret, 15 * 60, secure));
      return { url: started.url };
    });

    // Plex sends the browser back here once the user has approved or cancelled.
    app.get("/api/auth/plex/return", async (request, reply) => {
      const secret = readCookie(request.headers.cookie, SIGN_IN_COOKIE);
      let id: number | null = null;
      try {
        id = secret ? await plex.finishSignIn(secret) : null;
      } catch (error) {
        if (!(error instanceof PlexError)) throw error;
      }
      if (id === null) return reply.redirect("/#/sign-in-failed");
      sessions.end(sessionToken(request));
      reply.header("Set-Cookie", [
        cookie(SESSION_COOKIE, sessions.create(id), SESSION_SECONDS, secure),
        cookie(SIGN_IN_COOKIE, "", 0, secure),
      ]);
      return reply.redirect("/");
    });

    app.post("/api/auth/sign-out", async (request, reply) => {
      sessions.end(sessionToken(request));
      reply.header("Set-Cookie", cookie(SESSION_COOKIE, "", 0, secure));
      return { ok: true };
    });

    app.addContentTypeParser("application/zip", { parseAs: "buffer", bodyLimit: 20 * 1024 * 1024 }, (_request, body, done) =>
      done(null, body),
    );
    app.get("/api/letterboxd", async (request) => letterboxdStatus(userId(request)));
    app.post<{ Body: Buffer }>("/api/letterboxd/export", { bodyLimit: 20 * 1024 * 1024 }, async (request) => {
      const id = userId(request);
      if (!Buffer.isBuffer(request.body)) throw new StoreError(415, "Upload the zip file from Letterboxd.");
      letterboxd.importExport(id, request.body);
      return letterboxdStatus(id);
    });
    app.post("/api/letterboxd/feed", async (request) => {
      const id = userId(request);
      await letterboxd.refreshFeed(id);
      return letterboxdStatus(id);
    });
    app.get("/api/sync", async (request) => plex.status(userId(request)));
    app.post("/api/sync", async (request) => {
      const id = userId(request);
      void plex.sync(id);
      return plex.status(id);
    });

    app.patch<{ Params: { id: string }; Body: { included: boolean } }>(
      "/api/libraries/:id",
      {
        schema: {
          params: idParams,
          body: {
            type: "object",
            additionalProperties: false,
            required: ["included"],
            properties: { included: { type: "boolean" } },
          },
        },
      },
      async (request) => {
        const id = userId(request);
        if (!plex.setLibrary(id, Number(request.params.id), request.body.included)) {
          throw new StoreError(404, "That library isn't yours.");
        }
        return plex.status(id);
      },
    );

    app.get<{ Params: { id: string } }>("/api/items/:id/poster", { schema: { params: idParams } }, async (request, reply) => {
      const id = userId(request);
      const source = storeFor(id).posterSource(Number(request.params.id));
      const image = source ? await plex.poster(id, source).catch(() => null) : null;
      const type = image?.headers.get("content-type")?.split(";")[0] ?? "";
      if (!image || !/^image\/(jpeg|png|webp)$/.test(type)) {
        await image?.body?.cancel();
        throw new StoreError(404, "No poster.");
      }
      reply.header("Cache-Control", "private, max-age=604800");
      return reply.type(type).send(Buffer.from(await image.arrayBuffer()));
    });
  }

  app.get("/api/queue", async (request) => storeOf(request).getQueue());
  app.post("/api/queue/restore-skipped", async (request) => storeOf(request).restoreSkipped());

  app.get("/api/exports", async (request) => exportStatus(request));

  app.post<{ Body: { ids: number[]; includeSpoilers: boolean } }>(
    "/api/exports",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          required: ["ids", "includeSpoilers"],
          properties: { ids: idList, includeSpoilers: { type: "boolean" } },
        },
      },
    },
    async (request) => {
      const { batches } = storeOf(request);
      const created = batches.create(request.body.ids, request.body.includeSpoilers);
      if (created.method === "api") void auth?.api?.send(userId(request), batches, created.batches[0]!.id);
      return exportStatus(request);
    },
  );

  app.get<{ Params: { id: string; file: string } }>(
    "/api/exports/:id/files/:file",
    { schema: { params: { ...idParams, properties: { ...idParams.properties, file: idParams.properties.id } } } },
    async (request, reply) => {
      const file = storeOf(request).batches.files(Number(request.params.id))[Number(request.params.file) - 1];
      if (!file) throw new StoreError(404, "That file doesn't exist.");
      reply.header("Content-Disposition", `attachment; filename="${file.name}"`);
      return reply.type("text/csv; charset=utf-8").send(file.content);
    },
  );

  app.post<{ Params: { id: string }; Body: { failed: number[] } }>(
    "/api/exports/:id/confirm",
    {
      schema: {
        params: idParams,
        body: { type: "object", additionalProperties: false, required: ["failed"], properties: { failed: idList } },
      },
    },
    async (request) => {
      const { batches } = storeOf(request);
      batches.confirm(Number(request.params.id), request.body.failed);
      auth?.letterboxd.rebuild(userId(request));
      return exportStatus(request);
    },
  );

  app.post<{ Params: { id: string } }>("/api/exports/:id/return", { schema: { params: idParams } }, async (request) => {
    auth?.api?.requireIdle(userId(request));
    storeOf(request).batches.giveBack(Number(request.params.id));
    return exportStatus(request);
  });

  app.get<{ Params: { id: string } }>("/api/items/:id", { schema: { params: idParams } }, async (request) =>
    storeOf(request).getItem(Number(request.params.id)),
  );

  app.put<{ Params: { id: string }; Body: Draft }>(
    "/api/items/:id/draft",
    { schema: { params: idParams, body: draftSchema } },
    async (request) => storeOf(request).saveDraft(Number(request.params.id), request.body),
  );

  app.post<{ Params: { id: string }; Body: { action: ItemAction; draft?: Draft } }>(
    "/api/items/:id/action",
    {
      schema: {
        params: idParams,
        body: {
          type: "object",
          additionalProperties: false,
          required: ["action"],
          properties: { action: { enum: ["save", "skip", "ignore", "restore"] }, draft: draftSchema },
        },
      },
    },
    async (request) => storeOf(request).act(Number(request.params.id), request.body.action, request.body.draft),
  );

  app.patch<{ Body: Partial<Settings> }>(
    "/api/settings",
    {
      schema: {
        body: {
          type: "object",
          additionalProperties: false,
          properties: {
            timeZone: { type: "string", maxLength: 100 },
            tagEnabled: { type: "boolean" },
            tagName: { type: "string", maxLength: 200 },
            rewatchOffers: { type: "boolean" },
            letterboxdUser: { type: ["string", "null"], maxLength: 40 },
          },
        },
      },
    },
    async (request) => {
      const patch = { ...request.body };
      if (patch.timeZone != null && !isValidTimeZone(patch.timeZone)) {
        throw new StoreError(422, "That time zone isn't recognised.");
      }
      if (patch.tagName !== undefined) {
        const names = splitTags(patch.tagName);
        if (names.length !== 1) throw new StoreError(422, "Enter one tag, without commas.");
        patch.tagName = names[0]!;
      }
      if (patch.letterboxdUser !== undefined) {
        patch.letterboxdUser = patch.letterboxdUser?.trim() || null;
        if (patch.letterboxdUser && !isMemberName(patch.letterboxdUser)) {
          throw new StoreError(422, "Letterboxd usernames only have letters, numbers and underscores.");
        }
      }
      const saved = storeOf(request).updateSettings(patch);
      // Both of these change which films belong in the queue.
      if (patch.timeZone !== undefined || patch.rewatchOffers !== undefined) auth?.letterboxd.rebuild(userId(request));
      return saved;
    },
  );

  if (options.staticDir && existsSync(options.staticDir)) {
    app.register(fastifyStatic, { root: options.staticDir });
  }
  return app;
}
