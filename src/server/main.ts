import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP } from "../config/app";
import { buildApp } from "./app";
import { openDb } from "./db";
import { DEMO_USER_ID, seedDemoIfEmpty } from "./demo";
import { LetterboxdApiClient, readApiConfig } from "./letterboxd/apiClient";
import { LetterboxdApiService } from "./letterboxd/apiService";
import { LetterboxdService } from "./letterboxd/service";
import { PlexAccountClient } from "./plex/client";
import { PlexService } from "./plex/service";
import { createVault, loadKey } from "./secrets";
import { createSessions } from "./sessions";
import { createStore } from "./store";

const dataDir = () => process.env.DATA_DIR ?? "data";
export const demoDbPath = () => path.join(dataDir(), "demo.db");
const staticDir = fileURLToPath(new URL("../../dist", import.meta.url));

/** Sample data has no sign-in, so it only ever listens on this computer. */
async function startDemo(port: number) {
  const db = openDb(demoDbPath());
  seedDemoIfEmpty(db);
  const app = buildApp({ storeFor: (id) => createStore(db, id), demoUserId: DEMO_USER_ID, staticDir });
  await app.listen({ port, host: "127.0.0.1" });
}

async function startReal(port: number) {
  const db = openDb(path.join(dataDir(), "unlogged.db"));
  const vault = createVault(loadKey(dataDir(), process.env.ENCRYPTION_KEY));
  const letterboxd = new LetterboxdService(db);
  const plex = new PlexService(db, vault, new PlexAccountClient(), (id) => letterboxd.rebuild(id), { allowHttp: process.env.PLEX_ALLOW_HTTP === "1" });
  const apiConfig = readApiConfig(process.env);
  const api = apiConfig && new LetterboxdApiService(db, vault, new LetterboxdApiClient(apiConfig), letterboxd);
  const app = buildApp({
    storeFor: (id) => createStore(db, id, Date.now, api?.methodFor(id)),
    auth: { plex, letterboxd, sessions: createSessions(db), ...(api && { api }) },
    ...(process.env.PUBLIC_URL && { publicUrl: process.env.PUBLIC_URL }),
    staticDir,
  });
  await app.listen({ port, host: process.env.HOST ?? "127.0.0.1" });

  const minutes = Math.max(5, Number(process.env.SYNC_MINUTES) || 30);
  const syncEveryone = async () => {
    await plex.syncAll();
    await letterboxd.refreshAll();
    await api?.readAll();
  };
  const run = () => void syncEveryone().catch((error: unknown) => console.error("Scheduled sync failed:", error));
  setInterval(run, minutes * 60_000);
  run();
}

export const startServer = (port: number) => (process.env.DEMO === "1" ? startDemo(port) : startReal(port));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3414);
  // In a container nothing else handles these, and stopping would wait to be killed.
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => process.exit(0));
  await startServer(port);
  console.log(`${APP.name} is running at http://127.0.0.1:${port}`);
}
