import { createServer } from "vite";

/** Vite with live reload, passing API calls to the app server at `apiUrl`. */
export async function startWebDevServer(port: number, apiUrl: string) {
  const vite = await createServer({
    // The trailing slash matters: "/api" would also catch the source file /api.ts.
    server: { host: "127.0.0.1", port, strictPort: true, proxy: { "/api/": apiUrl } },
  });
  return vite.listen();
}
