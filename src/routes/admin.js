/**
 * Multi-store Admin API routes.
 */

const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { resolveStore, signToken, requireAdmin, safeJsonParse } = require("../middleware/auth");
const { formatProduct } = require("./store");

const router = express.Router();

const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "admin@jetgrocerykart.com").toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "Admin@1234";

router.post("/login", (req, res) => {
  const email = (req.body.email || "").toString().trim().toLowerCase();
  const password = (req.body.password || "").toString();

  if (email === ADMIN_EMAIL && password === ADMIN_PASSWORD) {
    const token = signToken({ userId: 0, email, role: "admin" }, "7d");
    return res.json({ token, admin: { email, name: "Store Admin" } });
  }

  const user = db.get("SELECT * FROM users WHERE lower(email) = ? AND role = 'admin'", [email]);
  if (user && user.password_hash && bcrypt.compareSync(password, user.password_hash)) {
    const token = signToken({ userId: user.id, email: user.email, role: "admin" }, "7d");
    return res.json({ token, admin: { email: user.email, name: user.name } });
  }

  return res.status(401).json({ error: "Invalid admin credentials" });
});

router.use(requireAdmin);
router.use(resolveStore);

router.get("/stats", (req, res) => {
  const storeId = req.store.id;
  const prodCount = db.get("SELECT COUNT(*) AS cnt FROM products WHERE store_id = ? AND is_active = 1", [storeId])?.cnt || 0;
  const catCount = db.get("SELECT COUNT(*) AS cnt FROM categories WHERE store_id = ? AND is_active = 1", [storeId])?.cnt || 0;
  const orderStats = db.get(
    "SELECT COUNT(*) AS cnt, COALESCE(SUM(total), 0) AS revenue FROM orders WHERE store_id = ?",
    [storeId]
  );
  const custCount = db.get("SELECT COUNT(*) AS cnt FROM users WHERE store_id = ? AND role = 'customer'", [storeId])?.cnt || 0;
  const statusRows = db.all("SELECT order_status, COUNT(*) AS cnt FROM orders WHERE store_id = ? GROUP BY order_status", [storeId]);
  const status_breakdown = {};
  for (const r of statusRows) status_breakdown[r.order_status] = r.cnt;
  const recent_orders = db
    .all("SELECT id, order_number, customer_name, customer_phone, total, order_status, payment_method, created_at FROM orders WHERE store_id = ? ORDER BY id DESC LIMIT 5", [storeId]);
  const low_stock_count = db.get("SELECT COUNT(*) AS cnt FROM products WHERE store_id = ? AND is_active = 1 AND stock_qty <= 10", [storeId])?.cnt || 0;
  const low_stock_products = db.all(
    "SELECT id, name, pack_size, stock_qty, price FROM products WHERE store_id = ? AND is_active = 1 AND stock_qty <= 10 ORDER BY stock_qty ASC LIMIT 8",
    [storeId]
  );

  res.json({
    store: { id: req.store.id, slug: req.store.slug, name: req.store.name, domain: req.store.domain },
    products: prodCount,
    categories: catCount,
    orders: orderStats?.cnt || 0,
    revenue: orderStats?.revenue || 0,
    customers: custCount,
    low_stock_count,
    low_stock_products,
    status_breakdown,
    recent_orders,
  });
});

// Multi-store management (for the 5 additional e-commerce domains)
router.get("/stores", (req, res) => {
  const stores = db.all("SELECT * FROM stores ORDER BY id ASC").map((s) => ({
    ...s,
    theme: safeJsonParse(s.theme_json, {}),
    config: safeJsonParse(s.config_json, {}),
  }));
  res.json({ stores });
});

router.post("/stores", (req, res) => {
  const { slug, name, tagline = "", domain = "", theme = {}, config = {} } = req.body;
  if (!slug || !name) return res.status(400).json({ error: "Store slug and name are required" });

  const cleanSlug = slug.toString().trim().toLowerCase().replace(/[^a-z0-9-]/g, "-");
  const existing = db.get("SELECT id FROM stores WHERE slug = ?", [cleanSlug]);
  if (existing) return res.status(409).json({ error: "Store slug already exists" });

  const info = db.run(
    "INSERT INTO stores (slug, name, tagline, domain, theme_json, config_json) VALUES (?, ?, ?, ?, ?, ?)",
    [cleanSlug, name, tagline, domain, JSON.stringify(theme), JSON.stringify(config)]
  );
  const store = db.get("SELECT * FROM stores WHERE id = ?", [info.lastInsertRowid]);
  res.status(201).json({ store });
});

router.post("/stores/:id/clone", (req, res) => {
  const targetId = parseInt(req.params.id, 10);
  const sourceStoreId = parseInt(req.body.source_store_id || req.store.id, 10);
  if (!targetId || targetId === sourceStoreId) {
    return res.status(400).json({ error: "Valid target store id (different from source) required" });
  }
  const target = db.get("SELECT * FROM stores WHERE id = ?", [targetId]);
  if (!target) return res.status(404).json({ error: "Target store not found" });

  db.execTransaction(() => {
    const cats = db.all("SELECT * FROM categories WHERE store_id = ?", [sourceStoreId]);
    for (const c of cats) {
      db.run(
        "INSERT OR IGNORE INTO categories (store_id, slug, name, description, image, sort_order, is_active) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [targetId, c.slug, c.name, c.description, c.image, c.sort_order, c.is_active],
        { persist: false }
      );
    }
    const prods = db.all("SELECT * FROM products WHERE store_id = ?", [sourceStoreId]);
    for (const p of prods) {
      db.run(
        `INSERT OR IGNORE INTO products (store_id, slug, sku, name, hindi_name, brand, category_slug, category_name, category_path, price, mrp, currency, availability, stock_qty, pack_size, type, storage, description, images_json, variants_json, specs_json, is_featured, is_deal, is_active, lastmod)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          targetId, p.slug, p.sku, p.name, p.hindi_name, p.brand, p.category_slug, p.category_name, p.category_path,
          p.price, p.mrp, p.currency, p.availability, p.stock_qty, p.pack_size, p.type, p.storage, p.description,
          p.images_json, p.variants_json, p.specs_json, p.is_featured, p.is_deal, p.is_active, p.lastmod,
        ],
        { persist: false }
      );
    }
    const combos = db.all("SELECT * FROM combos WHERE store_id = ?", [sourceStoreId]);
    for (const cb of combos) {
      db.run(
        "INSERT OR IGNORE INTO combos (store_id, slug, name, tagline, description, price, mrp, image, items_json, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [targetId, cb.slug, cb.name, cb.tagline, cb.description, cb.price, cb.mrp, cb.image, cb.items_json, cb.is_active],
        { persist: false }
      );
    }
    const coupons = db.all("SELECT * FROM coupons WHERE store_id = ?", [sourceStoreId]);
    for (const cp of coupons) {
      db.run(
        "INSERT OR IGNORE INTO coupons (store_id, code, title, discount_type, discount_value, min_order, max_discount, is_active) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [targetId, cp.code, cp.title, cp.discount_type, cp.discount_value, cp.min_order, cp.max_discount, cp.is_active],
        { persist: false }
      );
    }
  });

  res.json({ cloned: true, from_store_id: sourceStoreId, to_store_id: targetId });
});

// Products CRUD
router.post("/products", (req, res) => {
  const {
    name,
    slug,
    hindi_name = "",
    brand = "",
    category_slug = "grocery",
    category = "Grocery & Staples",
    price,
    mrp = null,
    pack_size = "",
    description = "",
    images = [],
    variants = [],
    is_featured = 0,
    is_deal = 0,
  } = req.body;

  if (!name || price == null) return res.status(400).json({ error: "Product name and price are required" });
  const finalSlug = (slug || name).toString().trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  const info = db.run(
    `INSERT INTO products (store_id, slug, sku, name, hindi_name, brand, category_slug, category_name, category_path, price, mrp, pack_size, description, images_json, variants_json, is_featured, is_deal)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      req.store.id,
      finalSlug,
      finalSlug,
      name,
      hindi_name,
      brand,
      category_slug,
      category,
      category,
      Number(price),
      mrp != null ? Number(mrp) : null,
      pack_size,
      description,
      JSON.stringify(images),
      JSON.stringify(variants),
      is_featured ? 1 : 0,
      is_deal ? 1 : 0,
    ]
  );
  const created = db.get("SELECT * FROM products WHERE id = ?", [info.lastInsertRowid]);
  res.status(201).json({ product: formatProduct(created) });
});

router.put("/products/:id", (req, res) => {
  const existing = db.get("SELECT * FROM products WHERE id = ? AND store_id = ?", [req.params.id, req.store.id]);
  if (!existing) return res.status(404).json({ error: "Product not found" });

  const b = req.body;
  db.run(
    `UPDATE products SET
       name = ?, hindi_name = ?, brand = ?, category_slug = ?, category_name = ?,
       price = ?, mrp = ?, stock_qty = ?, pack_size = ?, description = ?,
       is_featured = ?, is_deal = ?, is_active = ?
     WHERE id = ? AND store_id = ?`,
    [
      b.name ?? existing.name,
      b.hindi_name ?? existing.hindi_name,
      b.brand ?? existing.brand,
      b.category_slug ?? existing.category_slug,
      b.category ?? existing.category_name,
      b.price != null ? Number(b.price) : existing.price,
      b.mrp !== undefined ? (b.mrp === null ? null : Number(b.mrp)) : existing.mrp,
      b.stock_qty != null ? Number(b.stock_qty) : existing.stock_qty,
      b.pack_size ?? existing.pack_size,
      b.description ?? existing.description,
      b.is_featured !== undefined ? (b.is_featured ? 1 : 0) : existing.is_featured,
      b.is_deal !== undefined ? (b.is_deal ? 1 : 0) : existing.is_deal,
      b.is_active !== undefined ? (b.is_active ? 1 : 0) : existing.is_active,
      req.params.id,
      req.store.id,
    ]
  );
  const updated = db.get("SELECT * FROM products WHERE id = ?", [req.params.id]);
  res.json({ product: formatProduct(updated) });
});

router.delete("/products/:id", (req, res) => {
  db.run("UPDATE products SET is_active = 0 WHERE id = ? AND store_id = ?", [req.params.id, req.store.id]);
  res.json({ deleted: true });
});

// Orders management
router.get("/orders", (req, res) => {
  const rows = db.all("SELECT * FROM orders WHERE store_id = ? ORDER BY id DESC LIMIT 200", [req.store.id]);
  res.json({
    orders: rows.map((o) => ({
      ...o,
      address: safeJsonParse(o.address_json, {}),
      items: safeJsonParse(o.items_json, []),
    })),
  });
});

router.put("/orders/:id/status", (req, res) => {
  const existing = db.get("SELECT * FROM orders WHERE id = ? AND store_id = ?", [req.params.id, req.store.id]);
  if (!existing) return res.status(404).json({ error: "Order not found" });

  const order_status = (req.body.order_status || existing.order_status).toString().trim();
  const payment_status = (req.body.payment_status || existing.payment_status).toString().trim();
  const allowedOrder = ["placed", "confirmed", "packed", "out_for_delivery", "delivered", "cancelled"];
  const allowedPay = ["pending", "paid", "refunded"];

  if (!allowedOrder.includes(order_status)) {
    return res.status(400).json({ error: `Invalid order status. Allowed: ${allowedOrder.join(", ")}` });
  }
  if (!allowedPay.includes(payment_status)) {
    return res.status(400).json({ error: `Invalid payment status. Allowed: ${allowedPay.join(", ")}` });
  }

  db.run("UPDATE orders SET order_status = ?, payment_status = ? WHERE id = ? AND store_id = ?", [
    order_status,
    payment_status,
    req.params.id,
    req.store.id,
  ]);
  res.json({ updated: true, order_status, payment_status });
});

// Customers summary (registered + guest order customers)
router.get("/customers", (req, res) => {
  const storeId = req.store.id;
  const users = db.all("SELECT id, name, phone, email, created_at FROM users WHERE store_id = ? AND role = 'customer' ORDER BY id DESC", [storeId]);
  const orders = db.all("SELECT customer_name, customer_phone, customer_email, total, created_at FROM orders WHERE store_id = ? ORDER BY id DESC", [storeId]);

  const byPhone = new Map();
  for (const u of users) {
    const key = u.phone || u.email || `user-${u.id}`;
    byPhone.set(key, {
      name: u.name,
      phone: u.phone,
      email: u.email,
      registered: true,
      order_count: 0,
      total_spent: 0,
      last_order_at: "",
      created_at: u.created_at,
    });
  }
  for (const o of orders) {
    const key = o.customer_phone || o.customer_email || o.customer_name;
    const cur = byPhone.get(key) || {
      name: o.customer_name,
      phone: o.customer_phone,
      email: o.customer_email || "",
      registered: false,
      order_count: 0,
      total_spent: 0,
      last_order_at: o.created_at,
      created_at: o.created_at,
    };
    cur.order_count += 1;
    cur.total_spent += Number(o.total || 0);
    if (!cur.last_order_at) cur.last_order_at = o.created_at;
    byPhone.set(key, cur);
  }
  res.json({ customers: Array.from(byPhone.values()) });
});

// Store settings update
router.put("/settings", (req, res) => {
  const { name, tagline, domain, theme, config } = req.body;
  const nextTheme = { ...(req.store.theme || {}), ...(theme || {}) };
  const nextConfig = { ...(req.store.config || {}), ...(config || {}) };
  db.run(
    "UPDATE stores SET name = ?, tagline = ?, domain = ?, theme_json = ?, config_json = ? WHERE id = ?",
    [
      name ?? req.store.name,
      tagline ?? req.store.tagline,
      domain ?? req.store.domain,
      JSON.stringify(nextTheme),
      JSON.stringify(nextConfig),
      req.store.id,
    ]
  );
  const updated = db.get("SELECT * FROM stores WHERE id = ?", [req.store.id]);
  res.json({
    store: {
      ...updated,
      theme: safeJsonParse(updated.theme_json, {}),
      config: safeJsonParse(updated.config_json, {}),
    },
  });
});

// Coupons CRUD
router.get("/coupons", (req, res) => {
  res.json({ coupons: db.all("SELECT * FROM coupons WHERE store_id = ? ORDER BY id DESC", [req.store.id]) });
});

router.post("/coupons", (req, res) => {
  const { code, title = "", discount_type = "flat", discount_value, min_order = 0, max_discount = null } = req.body;
  if (!code || discount_value == null) return res.status(400).json({ error: "Code and discount_value required" });
  const info = db.run(
    "INSERT INTO coupons (store_id, code, title, discount_type, discount_value, min_order, max_discount) VALUES (?, ?, ?, ?, ?, ?, ?)",
    [req.store.id, code.toString().trim().toUpperCase(), title, discount_type, Number(discount_value), Number(min_order), max_discount]
  );
  res.status(201).json({ coupon: db.get("SELECT * FROM coupons WHERE id = ?", [info.lastInsertRowid]) });
});

router.delete("/coupons/:id", (req, res) => {
  db.run("DELETE FROM coupons WHERE id = ? AND store_id = ?", [req.params.id, req.store.id]);
  res.json({ deleted: true });
});

// Categories CRUD
router.get("/categories", (req, res) => {
  const rows = db.all(
    `SELECT c.*, (SELECT COUNT(*) FROM products p WHERE p.store_id = c.store_id AND p.category_slug = c.slug AND p.is_active = 1) AS product_count
     FROM categories c WHERE c.store_id = ? ORDER BY c.sort_order ASC, c.id ASC`,
    [req.store.id]
  );
  res.json({ categories: rows });
});

router.post("/categories", (req, res) => {
  const { name, slug, description = "", image = "" } = req.body;
  if (!name) return res.status(400).json({ error: "Category name is required" });
  const finalSlug = (slug || name).toString().trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const info = db.run(
    "INSERT INTO categories (store_id, slug, name, description, image, sort_order) VALUES (?, ?, ?, ?, ?, 99)",
    [req.store.id, finalSlug, name, description, image]
  );
  res.status(201).json({ category: db.get("SELECT * FROM categories WHERE id = ?", [info.lastInsertRowid]) });
});

// Banners CRUD
router.get("/banners", (req, res) => {
  res.json({ banners: db.all("SELECT * FROM banners WHERE store_id = ? ORDER BY sort_order ASC, id ASC", [req.store.id]) });
});

router.post("/banners", (req, res) => {
  const { title, subtitle = "", cta_text = "Shop Now", cta_link = "#categories", bg_color = "#0B5D3B", image = "" } = req.body;
  if (!title) return res.status(400).json({ error: "Banner title is required" });
  const info = db.run(
    "INSERT INTO banners (store_id, title, subtitle, cta_text, cta_link, bg_color, image, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, 10)",
    [req.store.id, title, subtitle, cta_text, cta_link, bg_color, image]
  );
  res.status(201).json({ banner: db.get("SELECT * FROM banners WHERE id = ?", [info.lastInsertRowid]) });
});

router.delete("/banners/:id", (req, res) => {
  db.run("DELETE FROM banners WHERE id = ? AND store_id = ?", [req.params.id, req.store.id]);
  res.json({ deleted: true });
});

// Combos CRUD
router.get("/combos", (req, res) => {
  const combos = db.all("SELECT * FROM combos WHERE store_id = ? ORDER BY id ASC", [req.store.id]).map((c) => ({
    ...c,
    items: safeJsonParse(c.items_json, []),
  }));
  res.json({ combos });
});

router.post("/combos", (req, res) => {
  const { name, tagline = "", description = "", price, mrp = null, items = [] } = req.body;
  if (!name || price == null) return res.status(400).json({ error: "Combo name and price required" });
  const slug = name.toString().trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const info = db.run(
    "INSERT INTO combos (store_id, slug, name, tagline, description, price, mrp, items_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    [req.store.id, slug, name, tagline, description, Number(price), mrp != null ? Number(mrp) : null, JSON.stringify(items)]
  );
  res.status(201).json({ combo: db.get("SELECT * FROM combos WHERE id = ?", [info.lastInsertRowid]) });
});

router.delete("/combos/:id", (req, res) => {
  db.run("DELETE FROM combos WHERE id = ? AND store_id = ?", [req.params.id, req.store.id]);
  res.json({ deleted: true });
});

module.exports = router;
