/**
 * Multi-store tenant resolver and JWT authentication middleware.
 */

const jwt = require("jsonwebtoken");
const db = require("../db");

const JWT_SECRET = process.env.JWT_SECRET || "jetgrocerykart-dev-secret-change-in-prod";
const DEFAULT_STORE = process.env.DEFAULT_STORE || "jetgrocerykart";

function extractHostname(raw) {
  if (!raw) return "";
  try {
    if (raw.includes("://")) return new URL(raw).hostname.toLowerCase();
    return raw.split(":")[0].toLowerCase();
  } catch {
    return "";
  }
}

function resolveStore(req, res, next) {
  const slugParam = (req.headers["x-store-slug"] || req.query.store || "").toString().trim().toLowerCase();
  let store = null;

  if (slugParam) {
    store = db.get("SELECT * FROM stores WHERE slug = ? AND is_active = 1", [slugParam]);
  }

  if (!store) {
    const originHost = extractHostname(req.headers.origin || req.headers.host || "");
    if (originHost && originHost !== "localhost" && originHost !== "127.0.0.1") {
      store = db.get("SELECT * FROM stores WHERE lower(domain) = ? AND is_active = 1", [originHost]);
    }
  }

  if (!store) {
    store = db.get("SELECT * FROM stores WHERE slug = ? AND is_active = 1", [DEFAULT_STORE]);
  }

  if (!store) {
    store = db.get("SELECT * FROM stores WHERE is_active = 1 ORDER BY id ASC LIMIT 1");
  }

  if (!store) {
    return res.status(503).json({ error: "No active store configured. Run seed script first." });
  }

  req.store = {
    ...store,
    theme: safeJsonParse(store.theme_json, {}),
    config: safeJsonParse(store.config_json, {}),
  };
  next();
}

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str || "");
  } catch {
    return fallback;
  }
}

function signToken(payload, expiresIn = "30d") {
  return jwt.sign(payload, JWT_SECRET, { expiresIn });
}

function verifyToken(token) {
  return jwt.verify(token, JWT_SECRET);
}

function getTokenFromReq(req) {
  const auth = req.headers.authorization || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7).trim();
  return null;
}

function optionalAuth(req, res, next) {
  const token = getTokenFromReq(req);
  if (token) {
    try {
      req.user = verifyToken(token);
    } catch {
      req.user = null;
    }
  } else {
    req.user = null;
  }
  next();
}

function requireAuth(req, res, next) {
  const token = getTokenFromReq(req);
  if (!token) {
    return res.status(401).json({ error: "Authentication required" });
  }
  try {
    req.user = verifyToken(token);
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }
}

function requireAdmin(req, res, next) {
  const token = getTokenFromReq(req);
  if (!token) {
    return res.status(401).json({ error: "Admin authentication required" });
  }
  try {
    const decoded = verifyToken(token);
    if (decoded.role !== "admin") {
      return res.status(403).json({ error: "Admin privileges required" });
    }
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: "Invalid or expired admin token" });
  }
}

module.exports = {
  resolveStore,
  signToken,
  verifyToken,
  optionalAuth,
  requireAuth,
  requireAdmin,
  safeJsonParse,
};
