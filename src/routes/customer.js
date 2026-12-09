/**
 * Customer auth, addresses, wishlist, and order routes.
 */

const express = require("express");
const bcrypt = require("bcryptjs");
const db = require("../db");
const { resolveStore, signToken, requireAuth, optionalAuth, safeJsonParse } = require("../middleware/auth");

const router = express.Router();
router.use(resolveStore);

function sanitizeUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, phone: u.phone, email: u.email, role: u.role };
}

router.post("/auth/register", (req, res) => {
  const name = (req.body.name || "").toString().trim();
  const phone = (req.body.phone || "").toString().trim();
  const email = (req.body.email || "").toString().trim().toLowerCase();
  const password = (req.body.password || "").toString();

  if (!name || (!phone && !email) || password.length < 4) {
    return res.status(400).json({ error: "Name, phone/email, and password (min 4 chars) are required" });
  }

  const existing = db.get(
    "SELECT id FROM users WHERE store_id = ? AND ((phone != '' AND phone = ?) OR (email != '' AND email = ?))",
    [req.store.id, phone, email]
  );
  if (existing) {
    return res.status(409).json({ error: "Account already exists with this phone or email" });
  }

  const hash = bcrypt.hashSync(password, 10);
  const info = db.run(
    "INSERT INTO users (store_id, name, phone, email, password_hash, role) VALUES (?, ?, ?, ?, ?, 'customer')",
    [req.store.id, name, phone, email, hash]
  );
  const user = db.get("SELECT * FROM users WHERE id = ?", [info.lastInsertRowid]);
  const token = signToken({ userId: user.id, storeId: req.store.id, role: user.role });
  res.status(201).json({ token, user: sanitizeUser(user) });
});

router.post("/auth/login", (req, res) => {
  const identifier = (req.body.identifier || req.body.phone || req.body.email || "").toString().trim().toLowerCase();
  const password = (req.body.password || "").toString();

  if (!identifier || !password) {
    return res.status(400).json({ error: "Phone/email and password are required" });
  }

  const user = db.get(
    "SELECT * FROM users WHERE store_id = ? AND (lower(phone) = ? OR lower(email) = ?)",
    [req.store.id, identifier, identifier]
  );
  if (!user || !user.password_hash || !bcrypt.compareSync(password, user.password_hash)) {
    return res.status(401).json({ error: "Invalid credentials" });
  }

  const token = signToken({ userId: user.id, storeId: req.store.id, role: user.role });
  res.json({ token, user: sanitizeUser(user) });
});

// Firebase Web Config (reads env vars first, falls back to store.config.firebase)
function getFirebaseConfig(store) {
  const sc = store?.config?.firebase || {};
  const apiKey = process.env.FIREBASE_API_KEY || sc.apiKey || "";
  const authDomain = process.env.FIREBASE_AUTH_DOMAIN || sc.authDomain || "";
  const projectId = process.env.FIREBASE_PROJECT_ID || sc.projectId || "";
  const appId = process.env.FIREBASE_APP_ID || sc.appId || "";
  return {
    enabled: Boolean(apiKey && authDomain && projectId && appId),
    config: { apiKey, authDomain, projectId, appId },
  };
}

router.get("/auth/firebase-config", (req, res) => {
  res.json(getFirebaseConfig(req.store));
});

router.post("/auth/firebase-phone", async (req, res) => {
  const idToken = (req.body.idToken || "").toString().trim();
  const name = (req.body.name || "").toString().trim();
  if (!idToken) return res.status(400).json({ error: "Firebase idToken is required" });

  const fb = getFirebaseConfig(req.store);
  if (!fb.enabled) {
    return res.status(503).json({ error: "Firebase Phone Auth is not configured yet" });
  }

  try {
    const lookupRes = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(fb.config.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ idToken }),
      }
    );
    const lookupData = await lookupRes.json();
    if (!lookupRes.ok || !Array.isArray(lookupData.users) || !lookupData.users[0]?.phoneNumber) {
      return res.status(401).json({ error: "Invalid or expired Firebase phone token" });
    }

    const rawPhone = lookupData.users[0].phoneNumber; // e.g. +919876543210
    const phone10 = rawPhone.replace(/^\+91/, "").replace(/\D/g, "").slice(-10);

    let user = db.get("SELECT * FROM users WHERE store_id = ? AND (phone = ? OR phone = ?)", [
      req.store.id,
      phone10,
      rawPhone,
    ]);
    if (!user) {
      const info = db.run(
        "INSERT INTO users (store_id, name, phone, role) VALUES (?, ?, ?, 'customer')",
        [req.store.id, name || `Customer ${phone10.slice(-4)}`, phone10]
      );
      user = db.get("SELECT * FROM users WHERE id = ?", [info.lastInsertRowid]);
    }
    const token = signToken({ userId: user.id, storeId: req.store.id, role: user.role });
    res.json({ token, user: sanitizeUser(user) });
  } catch {
    res.status(502).json({ error: "Failed to verify Firebase token with Google" });
  }
});

// In-memory OTP store (5 min expiry) when SMS gateway is configured
const otpStore = new Map();

router.post("/auth/otp-request", async (req, res) => {
  const phone = (req.body.phone || "").toString().trim();
  if (!/^\d{10}$/.test(phone)) {
    return res.status(400).json({ error: "Enter a valid 10-digit mobile number" });
  }

  const fast2smsKey = process.env.FAST2SMS_API_KEY || "";
  const webhookUrl = process.env.OTP_WEBHOOK_URL || "";
  if (!fast2smsKey && !webhookUrl) {
    return res.status(503).json({
      error: "SMS OTP service is not configured yet. Please sign in with Password or Create Account.",
    });
  }

  const code = String(Math.floor(100000 + Math.random() * 900000));
  otpStore.set(`${req.store.id}:${phone}`, { code, expiresAt: Date.now() + 5 * 60 * 1000 });

  try {
    if (webhookUrl) {
      await fetch(webhookUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone, otp: code, store: req.store.name }),
      });
    } else if (fast2smsKey) {
      await fetch("https://www.fast2sms.com/dev/bulkV2", {
        method: "POST",
        headers: { authorization: fast2smsKey, "Content-Type": "application/json" },
        body: JSON.stringify({ route: "otp", variables_values: code, numbers: phone }),
      });
    }
    res.json({ sent: true, message: "OTP sent to your mobile number" });
  } catch {
    res.status(502).json({ error: "Failed to send OTP via SMS gateway" });
  }
});

router.post("/auth/otp-verify", (req, res) => {
  const phone = (req.body.phone || "").toString().trim();
  const otp = (req.body.otp || "").toString().trim();
  const name = (req.body.name || "").toString().trim();

  if (!/^\d{10}$/.test(phone)) return res.status(400).json({ error: "Invalid mobile number" });
  const key = `${req.store.id}:${phone}`;
  const entry = otpStore.get(key);
  if (!entry || Date.now() > entry.expiresAt || entry.code !== otp) {
    return res.status(401).json({ error: "Invalid or expired OTP" });
  }
  otpStore.delete(key);

  let user = db.get("SELECT * FROM users WHERE store_id = ? AND phone = ?", [req.store.id, phone]);
  if (!user) {
    const info = db.run(
      "INSERT INTO users (store_id, name, phone, role) VALUES (?, ?, ?, 'customer')",
      [req.store.id, name || `Customer ${phone.slice(-4)}`, phone]
    );
    user = db.get("SELECT * FROM users WHERE id = ?", [info.lastInsertRowid]);
  }
  const token = signToken({ userId: user.id, storeId: req.store.id, role: user.role });
  res.json({ token, user: sanitizeUser(user) });
});

router.get("/auth/me", requireAuth, (req, res) => {
  const user = db.get("SELECT * FROM users WHERE id = ? AND store_id = ?", [req.user.userId, req.store.id]);
  if (!user) return res.status(404).json({ error: "User not found" });
  res.json({ user: sanitizeUser(user) });
});

router.put("/auth/me", requireAuth, (req, res) => {
  const name = (req.body.name || "").toString().trim();
  const email = (req.body.email || "").toString().trim().toLowerCase();
  if (!name) return res.status(400).json({ error: "Name is required" });
  db.run("UPDATE users SET name = ?, email = ? WHERE id = ? AND store_id = ?", [
    name,
    email,
    req.user.userId,
    req.store.id,
  ]);
  const user = db.get("SELECT * FROM users WHERE id = ?", [req.user.userId]);
  res.json({ user: sanitizeUser(user) });
});

// Addresses
router.get("/addresses", requireAuth, (req, res) => {
  const addresses = db.all(
    "SELECT * FROM addresses WHERE store_id = ? AND user_id = ? ORDER BY is_default DESC, id DESC",
    [req.store.id, req.user.userId]
  );
  res.json({ addresses });
});

router.post("/addresses", requireAuth, (req, res) => {
  const { tag = "Home", full_name, phone, line1, landmark = "", city = "Pune", pincode, is_default = 0 } = req.body;
  if (!full_name || !phone || !line1 || !pincode) {
    return res.status(400).json({ error: "Full name, phone, address line, and pincode are required" });
  }
  if (is_default) {
    db.run("UPDATE addresses SET is_default = 0 WHERE store_id = ? AND user_id = ?", [req.store.id, req.user.userId]);
  }
  const info = db.run(
    "INSERT INTO addresses (store_id, user_id, tag, full_name, phone, line1, landmark, city, pincode, is_default) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    [req.store.id, req.user.userId, tag, full_name, phone, line1, landmark, city, pincode, is_default ? 1 : 0]
  );
  const address = db.get("SELECT * FROM addresses WHERE id = ?", [info.lastInsertRowid]);
  res.status(201).json({ address });
});

router.delete("/addresses/:id", requireAuth, (req, res) => {
  db.run("DELETE FROM addresses WHERE id = ? AND store_id = ? AND user_id = ?", [
    req.params.id,
    req.store.id,
    req.user.userId,
  ]);
  res.json({ deleted: true });
});

// Wishlist / My List
router.get("/wishlist", requireAuth, (req, res) => {
  const rows = db.all("SELECT product_slug FROM wishlist WHERE store_id = ? AND user_id = ? ORDER BY id DESC", [
    req.store.id,
    req.user.userId,
  ]);
  res.json({ slugs: rows.map((r) => r.product_slug) });
});

router.post("/wishlist/toggle", requireAuth, (req, res) => {
  const slug = (req.body.slug || "").toString().trim();
  if (!slug) return res.status(400).json({ error: "Product slug is required" });
  const existing = db.get("SELECT id FROM wishlist WHERE store_id = ? AND user_id = ? AND product_slug = ?", [
    req.store.id,
    req.user.userId,
    slug,
  ]);
  if (existing) {
    db.run("DELETE FROM wishlist WHERE id = ?", [existing.id]);
    return res.json({ saved: false, slug });
  }
  db.run("INSERT INTO wishlist (store_id, user_id, product_slug) VALUES (?, ?, ?)", [
    req.store.id,
    req.user.userId,
    slug,
  ]);
  res.json({ saved: true, slug });
});

// Orders (supports both authenticated and guest checkout)
router.post("/orders", optionalAuth, (req, res) => {
  const { customer_name, customer_phone, customer_email = "", address, items, coupon_code = "", payment_method = "COD", notes = "" } = req.body;

  if (!customer_name || !customer_phone || !address || !Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Customer name, phone, delivery address, and cart items are required" });
  }

  let subtotal = 0;
  const resolvedItems = [];

  for (const item of items) {
    const qty = Math.max(1, parseInt(item.qty, 10) || 1);
    if (item.type === "combo") {
      const combo = db.get("SELECT * FROM combos WHERE store_id = ? AND slug = ? AND is_active = 1", [
        req.store.id,
        item.slug,
      ]);
      if (!combo) continue;
      subtotal += combo.price * qty;
      resolvedItems.push({
        type: "combo",
        slug: combo.slug,
        name: combo.name,
        variant: "Combo Kit",
        price: combo.price,
        qty,
        image: combo.image,
      });
    } else {
      const prod = db.get("SELECT * FROM products WHERE store_id = ? AND slug = ? AND is_active = 1", [
        req.store.id,
        item.slug,
      ]);
      if (!prod || prod.stock_qty <= 0 || prod.availability === "out of stock") continue;
      const variants = safeJsonParse(prod.variants_json, []);
      let unitPrice = prod.price;
      let variantLabel = item.variant || prod.pack_size || "";
      if (variantLabel && variants.length > 0) {
        const matched = variants.find((v) => v.label === variantLabel);
        if (matched && matched.price != null) unitPrice = matched.price;
      }
      const images = safeJsonParse(prod.images_json, []);
      subtotal += unitPrice * qty;
      resolvedItems.push({
        type: "product",
        slug: prod.slug,
        name: prod.name,
        variant: variantLabel,
        price: unitPrice,
        qty,
        image: images[0] || "",
      });
    }
  }

  if (resolvedItems.length === 0) {
    return res.status(400).json({ error: "No valid items found in order" });
  }

  let discount = 0;
  let appliedCoupon = "";
  if (coupon_code) {
    const coupon = db.get("SELECT * FROM coupons WHERE store_id = ? AND upper(code) = ? AND is_active = 1", [
      req.store.id,
      coupon_code.toString().trim().toUpperCase(),
    ]);
    if (coupon && subtotal >= (coupon.min_order || 0)) {
      appliedCoupon = coupon.code;
      if (coupon.discount_type === "percent") {
        discount = Math.round((subtotal * coupon.discount_value) / 100);
        if (coupon.max_discount && discount > coupon.max_discount) discount = coupon.max_discount;
      } else {
        discount = coupon.discount_value;
      }
      discount = Math.min(discount, subtotal);
    }
  }

  const freeAbove = req.store.config?.free_delivery_above ?? 499;
  const baseFee = req.store.config?.delivery_fee ?? 25;
  const delivery_fee = subtotal - discount >= freeAbove ? 0 : baseFee;
  const total = Math.max(0, subtotal - discount + delivery_fee);

  const orderNumber = `AK-${Date.now().toString(36).toUpperCase()}-${Math.floor(100 + Math.random() * 900)}`;

  const info = db.run(
    `INSERT INTO orders (store_id, order_number, user_id, customer_name, customer_phone, customer_email, address_json, items_json, subtotal, discount, delivery_fee, total, coupon_code, payment_method, payment_status, order_status, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'placed', ?)`,
    [
      req.store.id,
      orderNumber,
      req.user ? req.user.userId : null,
      customer_name,
      customer_phone,
      customer_email,
      JSON.stringify(address),
      JSON.stringify(resolvedItems),
      subtotal,
      discount,
      delivery_fee,
      total,
      appliedCoupon,
      payment_method,
      payment_method === "COD" ? "pending" : "paid",
      notes,
    ]
  );

  const order = db.get("SELECT * FROM orders WHERE id = ?", [info.lastInsertRowid]);
  res.status(201).json({
    order: {
      ...order,
      address: safeJsonParse(order.address_json, {}),
      items: safeJsonParse(order.items_json, []),
    },
  });
});

router.get("/orders", optionalAuth, (req, res) => {
  const phone = (req.query.phone || "").toString().trim();
  let rows = [];
  if (req.user) {
    rows = db.all("SELECT * FROM orders WHERE store_id = ? AND user_id = ? ORDER BY id DESC LIMIT 50", [
      req.store.id,
      req.user.userId,
    ]);
  } else if (phone) {
    rows = db.all("SELECT * FROM orders WHERE store_id = ? AND customer_phone = ? ORDER BY id DESC LIMIT 20", [
      req.store.id,
      phone,
    ]);
  }
  res.json({
    orders: rows.map((o) => ({
      ...o,
      address: safeJsonParse(o.address_json, {}),
      items: safeJsonParse(o.items_json, []),
    })),
  });
});

router.get("/orders/:orderNumber", (req, res) => {
  const order = db.get("SELECT * FROM orders WHERE store_id = ? AND order_number = ?", [
    req.store.id,
    req.params.orderNumber,
  ]);
  if (!order) return res.status(404).json({ error: "Order not found" });
  res.json({
    order: {
      ...order,
      address: safeJsonParse(order.address_json, {}),
      items: safeJsonParse(order.items_json, []),
    },
  });
});

module.exports = router;
