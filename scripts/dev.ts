if (process.argv.includes("--demo")) process.env.DEMO = "1";

import { startServer } from "../src/server/main";
import { startWebDevServer } from "./web-dev-server";

const apiPort = Number(process.env.API_PORT ?? 3415);
const port = Number(process.env.PORT ?? 3414);

await startServer(apiPort);
const vite = await startWebDevServer(port, `http://127.0.0.1:${apiPort}`);
vite.printUrls();
