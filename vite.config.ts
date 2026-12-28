import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { APP } from "./src/config/app.ts";

const appName: Plugin = {
  name: "app-name",
  transformIndexHtml: (html) => html.replaceAll("%APP_NAME%", APP.name),
};

export default defineConfig({
  root: "src/web",
  plugins: [react(), appName],
  build: { outDir: "../../dist", emptyOutDir: true },
});
