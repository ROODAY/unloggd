import { createServer } from "vite";

/** Vite with live reload, passing API calls to the app server at `apiUrl`. */
export async function startWebDevServer(port: number, apiUrl: string) {
  const vite = await createServer({
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      // The trailing slash matters: "/api" would also catch the source file /api.ts.
      // Keep the browser's Host header, which the server compares with Origin.
      proxy: { "/api/": { target: apiUrl, changeOrigin: false } },
    },
  });
  return vite.listen();
}
