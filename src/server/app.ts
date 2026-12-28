import { existsSync } from "node:fs";
import fastifyStatic from "@fastify/static";
import Fastify from "fastify";
import { isValidTimeZone } from "../shared/dates";
import { MAX_REVIEW_LENGTH } from "../shared/draft";
import { splitTags } from "../shared/tags";
import type { Bootstrap, Draft, ItemAction, Settings } from "../shared/types";
import { StoreError, type Store } from "./store";
import { csvFieldNotes } from "./submit";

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

export function buildApp(store: Store, options: { staticDir?: string } = {}) {
  // Reject wrong types and unknown fields rather than quietly converting or dropping them.
  const app = Fastify({ ajv: { customOptions: { coerceTypes: false, removeAdditional: false } } });

  app.addHook("onSend", async (_request, reply) => {
    reply.header(
      "Content-Security-Policy",
      "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    );
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("Referrer-Policy", "no-referrer");
  });

  app.setErrorHandler((error: Error & { statusCode?: number; validation?: unknown }, _request, reply) => {
    if (error instanceof StoreError) return reply.code(error.statusCode).send({ error: error.message });
    if (error.validation) return reply.code(400).send({ error: "That change has an invalid value." });
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error(error);
    return reply.code(status).send({ error: status >= 500 ? "Something went wrong on the server." : error.message });
  });

  app.get("/api/bootstrap", async (): Promise<Bootstrap> => ({
    settings: store.getSettings(),
    knownTags: store.knownTags(),
    fieldNotes: csvFieldNotes,
  }));

  app.get("/api/queue", async () => store.getQueue());
  app.post("/api/queue/restore-skipped", async () => store.restoreSkipped());

  app.get<{ Params: { id: string } }>("/api/items/:id", { schema: { params: idParams } }, async (request) =>
    store.getItem(Number(request.params.id)),
  );

  app.put<{ Params: { id: string }; Body: Draft }>(
    "/api/items/:id/draft",
    { schema: { params: idParams, body: draftSchema } },
    async (request) => store.saveDraft(Number(request.params.id), request.body),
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
    async (request) => store.act(Number(request.params.id), request.body.action, request.body.draft),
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
      return store.updateSettings(patch);
    },
  );

  if (options.staticDir && existsSync(options.staticDir)) {
    app.register(fastifyStatic, { root: options.staticDir });
  }
  return app;
}
