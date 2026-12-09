/**
 * Shared Multi-Store E-Commerce Backend & Storefront Server
 * Hostinger-ready Node.js + Express + SQLite (sql.js)
 */

const express = require("express");
const cors = require("cors");
const compression = require("compression");
const helmet = require("helmet");
const path = require("path");
const db = require("./src/db");
const { router: storeRoutes } = require("./src/routes/store");
const customerRoutes = require("./src/routes/customer");
const adminRoutes = require("./src/routes/admin");
const seoRoutes = require("./src/seo");

const PORT = parseInt(process.env.PORT, 10) || 3000;
const ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || "*";

async function startServer() {
  await db.initDb();

  const app = express();
  app.set("trust proxy", 1);

  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginResourcePolicy: { policy: "cross-origin" },
    })
  );

  app.use(
    cors({
      origin: ALLOWED_ORIGINS === "*" ? "*" : ALLOWED_ORIGINS.split(",").map((s) => s.trim()),
      methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization", "X-Store-Slug"],
    })
  );

  app.use(compression());
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/health", (req, res) => {
    res.json({ ok: true, service: "jetgrocerykart-multi-store-api", timestamp: new Date().toISOString() });
  });

  // Public & Customer APIs (mounted at both /api and /api/v1 for headless frontends)
  app.use("/api", storeRoutes);
  app.use("/api/v1", storeRoutes);
  app.use("/api", customerRoutes);
  app.use("/api/v1", customerRoutes);

  // Admin API
  app.use("/api/admin", adminRoutes);
  app.use("/api/v1/admin", adminRoutes);

  // Server-rendered SEO routes & sitemap
  app.use("/", seoRoutes);

  // Admin SPA page
  app.get("/admin", (req, res) => {
    res.sendFile(path.join(__dirname, "public", "admin.html"));
  });

  // Static storefront assets (images cached, HTML/CSS/JS revalidated)
  app.use("/images", express.static(path.join(__dirname, "public", "images"), { maxAge: "7d" }));
  app.use("/icons", express.static(path.join(__dirname, "public", "icons"), { maxAge: "7d" }));
  app.use(express.static(path.join(__dirname, "public"), { maxAge: 0 }));

  // SPA fallback
  app.use((req, res) => {
    if (req.path.startsWith("/api/")) {
      return res.status(404).json({ error: "API endpoint not found" });
    }
    res.sendFile(path.join(__dirname, "public", "index.html"));
  });

  const server = app.listen(PORT, () => {
    console.log(`ApnaKirana Multi-Store Server running on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    db.saveToDiskImmediate();
    server.close(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
