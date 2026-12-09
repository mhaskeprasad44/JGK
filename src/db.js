/**
 * SQLite database layer using sql.js (pure JS/WASM, zero native compilation).
 * Persists automatically to data/store.sqlite on writes.
 */

const fs = require("fs");
const path = require("path");
const initSqlJs = require("sql.js");

const DATA_DIR = path.join(process.cwd(), "data");
const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, "store.sqlite");

let SQL = null;
let db = null;
let saveTimer = null;

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function saveToDiskImmediate() {
  if (!db) return;
  ensureDir(path.dirname(DB_PATH));
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

function scheduleSave() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveToDiskImmediate();
    saveTimer = null;
  }, 150);
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS stores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT DEFAULT '',
  domain TEXT DEFAULT '',
  theme_json TEXT DEFAULT '{}',
  config_json TEXT DEFAULT '{}',
  is_active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  image TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  UNIQUE(store_id, slug)
);

CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  slug TEXT NOT NULL,
  sku TEXT DEFAULT '',
  name TEXT NOT NULL,
  hindi_name TEXT DEFAULT '',
  brand TEXT DEFAULT '',
  category_slug TEXT DEFAULT '',
  category_name TEXT DEFAULT '',
  category_path TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  mrp REAL DEFAULT NULL,
  currency TEXT DEFAULT 'INR',
  availability TEXT DEFAULT 'in stock',
  stock_qty INTEGER DEFAULT 100,
  pack_size TEXT DEFAULT '',
  type TEXT DEFAULT '',
  storage TEXT DEFAULT '',
  description TEXT DEFAULT '',
  images_json TEXT DEFAULT '[]',
  variants_json TEXT DEFAULT '[]',
  specs_json TEXT DEFAULT '{}',
  is_featured INTEGER DEFAULT 0,
  is_deal INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1,
  lastmod TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(store_id, slug)
);

CREATE INDEX IF NOT EXISTS idx_products_store_cat ON products(store_id, category_slug);
CREATE INDEX IF NOT EXISTS idx_products_store_name ON products(store_id, name);

CREATE TABLE IF NOT EXISTS combos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  tagline TEXT DEFAULT '',
  description TEXT DEFAULT '',
  price REAL NOT NULL DEFAULT 0,
  mrp REAL DEFAULT NULL,
  image TEXT DEFAULT '',
  items_json TEXT DEFAULT '[]',
  is_active INTEGER DEFAULT 1,
  UNIQUE(store_id, slug)
);

CREATE TABLE IF NOT EXISTS banners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  subtitle TEXT DEFAULT '',
  cta_text TEXT DEFAULT 'Shop Now',
  cta_link TEXT DEFAULT '#categories',
  bg_color TEXT DEFAULT '#0B5D3B',
  image TEXT DEFAULT '',
  sort_order INTEGER DEFAULT 0,
  is_active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS coupons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  code TEXT NOT NULL,
  title TEXT DEFAULT '',
  discount_type TEXT DEFAULT 'flat',
  discount_value REAL NOT NULL DEFAULT 0,
  min_order REAL DEFAULT 0,
  max_discount REAL DEFAULT NULL,
  is_active INTEGER DEFAULT 1,
  UNIQUE(store_id, code)
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  phone TEXT DEFAULT '',
  email TEXT DEFAULT '',
  password_hash TEXT DEFAULT '',
  role TEXT DEFAULT 'customer',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS addresses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  tag TEXT DEFAULT 'Home',
  full_name TEXT NOT NULL,
  phone TEXT NOT NULL,
  line1 TEXT NOT NULL,
  landmark TEXT DEFAULT '',
  city TEXT DEFAULT 'Jodhpur',
  pincode TEXT NOT NULL,
  is_default INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS wishlist (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  product_slug TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(store_id, user_id, product_slug)
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  order_number TEXT UNIQUE NOT NULL,
  user_id INTEGER DEFAULT NULL,
  customer_name TEXT NOT NULL,
  customer_phone TEXT NOT NULL,
  customer_email TEXT DEFAULT '',
  address_json TEXT NOT NULL,
  items_json TEXT NOT NULL,
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  delivery_fee REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  coupon_code TEXT DEFAULT '',
  payment_method TEXT DEFAULT 'COD',
  payment_status TEXT DEFAULT 'pending',
  order_status TEXT DEFAULT 'placed',
  notes TEXT DEFAULT '',
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  store_id INTEGER NOT NULL,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  meta_description TEXT DEFAULT '',
  content_html TEXT DEFAULT '',
  text_content TEXT DEFAULT '',
  UNIQUE(store_id, path)
);
`;

async function initDb() {
  if (db) return db;
  ensureDir(DATA_DIR);
  SQL = await initSqlJs();
  if (fs.existsSync(DB_PATH)) {
    const fileBuf = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuf);
  } else {
    db = new SQL.Database();
  }
  db.run(SCHEMA_SQL);
  saveToDiskImmediate();
  return db;
}

function all(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

function get(sql, params = []) {
  const rows = all(sql, params);
  return rows.length ? rows[0] : null;
}

function run(sql, params = [], { persist = true } = {}) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  stmt.step();
  stmt.free();
  const lastIdRow = get("SELECT last_insert_rowid() AS id");
  const changesRow = get("SELECT changes() AS changes");
  if (persist) scheduleSave();
  return {
    lastInsertRowid: lastIdRow ? lastIdRow.id : 0,
    changes: changesRow ? changesRow.changes : 0,
  };
}

function execTransaction(fn) {
  db.run("BEGIN TRANSACTION");
  try {
    const result = fn();
    db.run("COMMIT");
    saveToDiskImmediate();
    return result;
  } catch (err) {
    db.run("ROLLBACK");
    throw err;
  }
}

module.exports = {
  initDb,
  all,
  get,
  run,
  execTransaction,
  saveToDiskImmediate,
  DB_PATH,
};
