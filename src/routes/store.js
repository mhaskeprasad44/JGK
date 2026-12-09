/**
 * Public storefront & headless catalog API routes.
 * Shared across all domains/frontends via resolveStore.
 */

const express = require("express");
const fs = require("fs");
const path = require("path");
const db = require("../db");
const { resolveStore, safeJsonParse } = require("../middleware/auth");

const router = express.Router();
const IMG_CACHE_DIR = path.join(process.cwd(), "data", "uploads", "products");
const UPSTREAM_IMG_BASE = process.env.UPSTREAM_IMG_BASE || "https://jgkkiranastore.com/api/img/p";

function formatProduct(row) {
  if (!row) return null;
  const images = safeJsonParse(row.images_json, []);
  const variants = safeJsonParse(row.variants_json, []);
  const specifications = safeJsonParse(row.specs_json, {});
  const mrp = row.mrp != null && row.mrp > row.price ? row.mrp : null;
  const discountPct = mrp ? Math.round(((mrp - row.price) / mrp) * 100) : 0;

  return {
    id: row.id,
    slug: row.slug,
    sku: row.sku,
    name: row.name,
    hindi_name: row.hindi_name,
    brand: row.brand,
    category_slug: row.category_slug,
    category: row.category_name,
    category_path: row.category_path,
    price: row.price,
    mrp,
    discount_pct: discountPct,
    currency: row.currency || "INR",
    availability: row.availability || "in stock",
    stock_qty: row.stock_qty,
    pack_size: row.pack_size,
    type: row.type,
    storage: row.storage,
    description: row.description,
    images,
    variants,
    specifications,
    is_featured: !!row.is_featured,
    is_deal: !!row.is_deal,
    lastmod: row.lastmod,
  };
}

// Product image cache/proxy so all 1,230+ product images work locally & on Hostinger
router.get("/img/p/:filename", async (req, res) => {
  const filename = path.basename(req.params.filename || "");
  if (!filename || !/^[a-zA-Z0-9._-]+$/.test(filename)) {
    return res.status(400).send("Invalid filename");
  }

  const localPath = path.join(IMG_CACHE_DIR, filename);
  if (fs.existsSync(localPath)) {
    res.setHeader("Cache-Control", "public, max-age=2592000");
    return res.sendFile(localPath);
  }

  try {
    const resp = await fetch(`${UPSTREAM_IMG_BASE}/${filename}`);
    if (resp.ok) {
      const arrayBuf = await resp.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (!fs.existsSync(IMG_CACHE_DIR)) fs.mkdirSync(IMG_CACHE_DIR, { recursive: true });
      fs.writeFileSync(localPath, buf);
      res.setHeader("Content-Type", resp.headers.get("content-type") || "image/webp");
      res.setHeader("Cache-Control", "public, max-age=2592000");
      return res.send(buf);
    }
  } catch {
    // Fall through to SVG placeholder
  }

  res.setHeader("Content-Type", "image/svg+xml");
  res.send(
    `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320"><rect width="320" height="320" fill="#f3f6f4"/><text x="50%" y="50%" dominant-baseline="middle" text-anchor="middle" fill="#6b756f" font-family="sans-serif" font-size="16">Product Image</text></svg>`
  );
});

router.use(resolveStore);

// Full store bootstrap payload (for SPA + external frontends)
router.get("/store", (req, res) => {
  const storeId = req.store.id;
  const categories = db
    .all(
      `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.store_id = c.store_id AND p.category_slug = c.slug AND p.is_active = 1) AS product_count
       FROM categories c WHERE c.store_id = ? AND c.is_active = 1 ORDER BY c.sort_order ASC, c.id ASC`,
      [storeId]
    )
    .map((c) => ({
      id: c.id,
      slug: c.slug,
      name: c.name,
      description: c.description,
      image: c.image,
      product_count: c.product_count,
    }));

  const banners = db.all(
    "SELECT id, title, subtitle, cta_text, cta_link, bg_color, image, sort_order FROM banners WHERE store_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC",
    [storeId]
  );

  const combos = db
    .all("SELECT * FROM combos WHERE store_id = ? AND is_active = 1 ORDER BY id ASC", [storeId])
    .map((c) => ({
      ...c,
      items: safeJsonParse(c.items_json, []),
    }));

  const coupons = db.all(
    "SELECT code, title, discount_type, discount_value, min_order, max_discount FROM coupons WHERE store_id = ? AND is_active = 1",
    [storeId]
  );

  const products = db
    .all("SELECT * FROM products WHERE store_id = ? AND is_active = 1 ORDER BY id ASC", [storeId])
    .map(formatProduct);

  res.json({
    store: {
      id: req.store.id,
      slug: req.store.slug,
      name: req.store.name,
      tagline: req.store.tagline,
      domain: req.store.domain,
      theme: req.store.theme,
      config: req.store.config,
    },
    categories,
    banners,
    combos,
    coupons,
    products,
  });
});

// Paginated & filterable products endpoint
router.get("/products", (req, res) => {
  const storeId = req.store.id;
  const q = (req.query.q || "").toString().trim().toLowerCase();
  const category = (req.query.category || "").toString().trim();
  const brand = (req.query.brand || "").toString().trim();
  const sort = (req.query.sort || "default").toString();
  const deal = req.query.deal === "1" || req.query.deal === "true";
  const featured = req.query.featured === "1" || req.query.featured === "true";
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, parseInt(req.query.limit, 10) || 40));
  const offset = (page - 1) * limit;

  const where = ["store_id = ?", "is_active = 1"];
  const params = [storeId];

  if (category) {
    where.push("category_slug = ?");
    params.push(category);
  }
  if (brand) {
    where.push("lower(brand) = ?");
    params.push(brand.toLowerCase());
  }
  if (deal) where.push("is_deal = 1");
  if (featured) where.push("is_featured = 1");
  if (q) {
    where.push("(lower(name) LIKE ? OR lower(hindi_name) LIKE ? OR lower(brand) LIKE ? OR lower(category_path) LIKE ?)");
    const like = `%${q}%`;
    params.push(like, like, like, like);
  }

  let orderBy = "id ASC";
  if (sort === "price_asc") orderBy = "price ASC, id ASC";
  else if (sort === "price_desc") orderBy = "price DESC, id ASC";
  else if (sort === "name_asc") orderBy = "name ASC";
  else if (sort === "discount") orderBy = "CASE WHEN mrp > price THEN (mrp - price) * 1.0 / mrp ELSE 0 END DESC, id ASC";

  const whereSql = where.join(" AND ");
  const totalRow = db.get(`SELECT COUNT(*) AS cnt FROM products WHERE ${whereSql}`, params);
  const rows = db.all(`SELECT * FROM products WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`, [
    ...params,
    limit,
    offset,
  ]);

  res.json({
    total: totalRow ? totalRow.cnt : 0,
    page,
    limit,
    products: rows.map(formatProduct),
  });
});

router.get("/products/:slug", (req, res) => {
  const row = db.get("SELECT * FROM products WHERE store_id = ? AND slug = ? AND is_active = 1", [
    req.store.id,
    req.params.slug,
  ]);
  if (!row) return res.status(404).json({ error: "Product not found" });
  res.json({ product: formatProduct(row) });
});

router.get("/categories", (req, res) => {
  const categories = db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.store_id = c.store_id AND p.category_slug = c.slug AND p.is_active = 1) AS product_count
     FROM categories c WHERE c.store_id = ? AND c.is_active = 1 ORDER BY c.sort_order ASC, c.id ASC`,
    [req.store.id]
  );
  res.json({ categories });
});

router.get("/combos", (req, res) => {
  const combos = db
    .all("SELECT * FROM combos WHERE store_id = ? AND is_active = 1 ORDER BY id ASC", [req.store.id])
    .map((c) => ({ ...c, items: safeJsonParse(c.items_json, []) }));
  res.json({ combos });
});

router.post("/coupons/validate", (req, res) => {
  const code = (req.body.code || "").toString().trim().toUpperCase();
  const subtotal = Number(req.body.subtotal || 0);
  if (!code) return res.status(400).json({ error: "Coupon code is required" });

  const coupon = db.get("SELECT * FROM coupons WHERE store_id = ? AND upper(code) = ? AND is_active = 1", [
    req.store.id,
    code,
  ]);
  if (!coupon) return res.status(404).json({ error: "Invalid or expired coupon code" });

  if (subtotal < (coupon.min_order || 0)) {
    return res.status(400).json({
      error: `Minimum order of ₹${coupon.min_order} required for ${coupon.code}`,
    });
  }

  let discount = 0;
  if (coupon.discount_type === "percent") {
    discount = Math.round((subtotal * coupon.discount_value) / 100);
    if (coupon.max_discount && discount > coupon.max_discount) {
      discount = coupon.max_discount;
    }
  } else {
    discount = coupon.discount_value;
  }
  discount = Math.min(discount, subtotal);

  res.json({
    valid: true,
    code: coupon.code,
    title: coupon.title,
    discount,
  });
});

module.exports = { router, formatProduct };
