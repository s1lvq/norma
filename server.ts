import "dotenv/config";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import fs from "node:fs";
import path from "node:path";
import { createServer as createViteServer } from "vite";
import { initDb, promoteToAdmin, refreshStaleComparisons } from "./src/server/db/index.ts";
import { wrapAsyncRoutes } from "./src/server/http/asyncRouter.ts";
import { requireSessionForApi } from "./src/server/http/session.ts";
import { accountRouter } from "./src/server/routes/account.routes.ts";
import { authRouter } from "./src/server/routes/auth.routes.ts";
import { comparisonsRouter } from "./src/server/routes/comparisons.routes.ts";
import { cronRouter } from "./src/server/routes/cron.routes.ts";
import { devRouter } from "./src/server/routes/dev.routes.ts";
import { documentsRouter } from "./src/server/routes/documents.routes.ts";
import { groupRouter } from "./src/server/routes/group.routes.ts";
import { internalDocumentsRouter } from "./src/server/routes/internalDocuments.routes.ts";
import { metaRouter } from "./src/server/routes/meta.routes.ts";
import { notificationsRouter } from "./src/server/routes/notifications.routes.ts";
import { ensureSeeded } from "./src/server/seed.ts";

const MINUTE_MS = 60 * 1000;

function configureCors(app: express.Express): void {
  const allowedOrigins = (process.env.ALLOWED_ORIGIN ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  if (allowedOrigins.length === 0) return;
  app.use(
    "/api",
    cors({
      origin: allowedOrigins,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowedHeaders: ["Content-Type", "Authorization"],
      maxAge: 600,
    })
  );
}

function configureRateLimits(app: express.Express): void {
  const limiter = (windowMinutes: number, limit: number, message: string) =>
    rateLimit({
      windowMs: windowMinutes * MINUTE_MS,
      limit,
      standardHeaders: "draft-7",
      legacyHeaders: false,
      message: { error: message },
    });
  app.use(
    ["/api/auth/login", "/api/auth/register", "/api/auth/reset-password", "/api/account/password", "/api/dev/login"],
    limiter(15, 20, "Забагато спроб. Спробуйте пізніше.")
  );
  app.use("/api/auth/forgot-password", limiter(60, 5, "Забагато запитів на скидання пароля. Спробуйте пізніше."));
}

async function serveFrontend(app: express.Express): Promise<void> {
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({ server: { middlewareMode: true }, appType: "spa" });
    app.use(vite.middlewares);
    return;
  }
  // On Render only the API runs; the frontend is served by GitHub Pages.
  const distPath = path.resolve(process.cwd(), "dist");
  if (!fs.existsSync(path.join(distPath, "index.html"))) return;
  app.use(express.static(distPath));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(distPath, "index.html"));
  });
}

async function startServer() {
  await initDb();
  await ensureSeeded();
  if (process.env.ADMIN_EMAIL && (await promoteToAdmin(process.env.ADMIN_EMAIL))) {
    console.log("[auth] ADMIN_EMAIL account has the admin role");
  }
  // Saved comparisons made by an older classifier are recalculated in the background.
  refreshStaleComparisons()
    .then((n) => n > 0 && console.log(`Recalculated ${n} saved comparison(s) with the current classifier`))
    .catch((err) => console.error("Refreshing saved comparisons failed:", (err as Error).message));

  const app = wrapAsyncRoutes(express());
  app.set("trust proxy", 1);
  configureCors(app);
  configureRateLimits(app);
  app.use(express.json({ limit: "25mb" }));

  app.use("/api", requireSessionForApi);
  app.use(devRouter, authRouter, accountRouter, groupRouter, documentsRouter, comparisonsRouter, internalDocumentsRouter, notificationsRouter, metaRouter, cronRouter);

  await serveFrontend(app);

  app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    console.error(err);
    if (res.headersSent) return;
    res.status(500).json({ error: "Внутрішня помилка сервера" });
  });

  const PORT = Number(process.env.PORT) || 3000;
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Norma server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
