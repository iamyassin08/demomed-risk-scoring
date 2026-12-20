import { resolve } from "node:path";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

/**
 * Serves GET /api/report from the dev server. The DemoMed API key stays on the
 * server; the browser only sees the scored results. Results are cached until
 * the page asks for ?refresh=1. Read-only: nothing is ever submitted from here.
 */
function reportApi(): Plugin {
  let cached: unknown;
  return {
    name: "demomed-report-api",
    configureServer(server) {
      server.middlewares.use("/api/report", async (req, res) => {
        try {
          const refresh = new URL(req.url ?? "", "http://x").searchParams.has("refresh");
          if (!cached || refresh) {
            const mod = await server.ssrLoadModule(resolve(import.meta.dirname, "src/report.ts"));
            cached = await mod.buildReport();
          }
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify(cached));
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("content-type", "application/json");
          res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
        }
      });
    },
  };
}

export default defineConfig({
  root: "web",
  envDir: import.meta.dirname,
  plugins: [react(), reportApi()],
});
