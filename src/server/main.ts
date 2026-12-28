import path from "node:path";
import { fileURLToPath } from "node:url";
import { APP } from "../config/app";
import { buildApp } from "./app";
import { openDb } from "./db";
import { DEMO_USER_ID, seedDemoIfEmpty } from "./demo";
import { createStore } from "./store";

export const demoDbPath = () => path.join(process.env.DATA_DIR ?? "data", "demo.db");

/** There is no sign-in yet, so this only ever listens on this computer. */
export async function startServer(port: number) {
  const db = openDb(demoDbPath());
  seedDemoIfEmpty(db);
  const app = buildApp(createStore(db, DEMO_USER_ID), {
    staticDir: fileURLToPath(new URL("../../dist", import.meta.url)),
  });
  await app.listen({ port, host: "127.0.0.1" });
  return app;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 3414);
  await startServer(port);
  console.log(`${APP.name} (sample data) is running at http://127.0.0.1:${port}`);
}
