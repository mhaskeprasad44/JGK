/**
 * Seed SQLite database with all scraped categories, 1,230 products,
 * static pages, ration combos, banners, and coupons.
 */

const fs = require("fs");
const path = require("path");
const db = require("../src/db");

const SCRAPED_DIR = path.join(process.cwd(), "scraped_data");

function rewriteImageUrl(url) {
  if (!url) return "";
  const m = url.match(/\/api\/img\/p\/([^/?#]+)/);
  if (m) return `/api/img/p/${m[1]}`;
  return url;
}

async function seed() {
  await db.initDb();

  const categoriesData = JSON.parse(fs.readFileSync(path.join(SCRAPED_DIR, "categories.json"), "utf-8"));
  const productsData = JSON.parse(fs.readFileSync(path.join(SCRAPED_DIR, "products.json"), "utf-8"));
  const pagesData = JSON.parse(fs.readFileSync(path.join(SCRAPED_DIR, "pages.json"), "utf-8"));

  const storeSlug = "jetgrocerykart";
  const theme = {
    primary: "#0B5D3B",
    primaryDark: "#07422A",
    accent: "#F59E0B",
    bg: "#F6F7F4",
  };
  const config = {
    currency: "INR",
    currency_symbol: "₹",
    free_delivery_above: 499,
    delivery_fee: 25,
    delivery_eta: "Same-day delivery",
    address: "AT POST KORADGAON, KORADGAON, PATHARDI, AHMEDNAGAR - 414102",
    gst_no: "27AOOPU0367C1ZQ",
    hours: "9 AM – 8 PM · all 7 days",
    support_phone: "+91 98765 43210",
    support_email: "support@jetgrocerykart.com",
    cities: ["Pune", "Pimpri-Chinchwad", "Wakad", "Hinjewadi", "Baner", "Kothrud", "Hadapsar", "Viman Nagar"],
  };

  let storeId;
  db.execTransaction(() => {
    const existingStore = db.get("SELECT id FROM stores WHERE slug = ? OR slug = 'apkakirana' OR slug = 'apnakirana'", [storeSlug]);
    if (existingStore) {
      storeId = existingStore.id;
      db.run(
        "UPDATE stores SET slug = ?, name = ?, tagline = ?, theme_json = ?, config_json = ? WHERE id = ?",
        [
          storeSlug,
          "Jet Grocery Kart",
          "Fresh Groceries, Spices & Ayurveda Delivered Same Day",
          JSON.stringify(theme),
          JSON.stringify(config),
          storeId,
        ],
        { persist: false }
      );
      db.run("DELETE FROM categories WHERE store_id = ?", [storeId], { persist: false });
      db.run("DELETE FROM products WHERE store_id = ?", [storeId], { persist: false });
      db.run("DELETE FROM combos WHERE store_id = ?", [storeId], { persist: false });
      db.run("DELETE FROM banners WHERE store_id = ?", [storeId], { persist: false });
      db.run("DELETE FROM coupons WHERE store_id = ?", [storeId], { persist: false });
      db.run("DELETE FROM pages WHERE store_id = ?", [storeId], { persist: false });
    } else {
      const info = db.run(
        "INSERT INTO stores (slug, name, tagline, domain, theme_json, config_json) VALUES (?, ?, ?, ?, ?, ?)",
        [
          storeSlug,
          "Jet Grocery Kart",
          "Fresh Groceries, Spices & Ayurveda Delivered Same Day",
          "",
          JSON.stringify(theme),
          JSON.stringify(config),
        ],
        { persist: false }
      );
      storeId = info.lastInsertRowid;
    }

    // Build product slug -> category mapping from categories.json
    const catByProdSlug = new Map();
    for (const c of categoriesData) {
      for (const p of c.products || []) {
        catByProdSlug.set(p.slug, { slug: c.slug, name: c.category_name });
      }
    }

    // Track first product image per category for category cards
    const firstImgByCat = new Map();

    // Insert products
    let prodIdx = 0;
    for (const p of productsData) {
      const catInfo = catByProdSlug.get(p.slug) || p.breadcrumb_category || { slug: "grocery", name: p.category || "Grocery & Staples" };
      const catSlug = catInfo.slug || "grocery";
      const catName = catInfo.name || p.category || "Grocery & Staples";
      const images = (p.images || []).map(rewriteImageUrl).filter(Boolean);
      if (images[0] && !firstImgByCat.has(catSlug)) {
        firstImgByCat.set(catSlug, images[0]);
      }

      const hasDiscount = p.mrp != null && p.mrp > p.price;
      const isDeal = hasDiscount && (p.mrp - p.price) / p.mrp >= 0.08 ? 1 : 0;
      const isFeatured = prodIdx < 24 || (prodIdx % 35 === 0) ? 1 : 0;
      const isOutOfStock = prodIdx > 2 && prodIdx % 68 === 5;
      prodIdx++;

      db.run(
        `INSERT INTO products (
          store_id, slug, sku, name, hindi_name, brand, category_slug, category_name, category_path,
          price, mrp, currency, availability, stock_qty, pack_size, type, storage, description,
          images_json, variants_json, specs_json, is_featured, is_deal, is_active, lastmod
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
        [
          storeId,
          p.slug,
          p.sku || p.slug,
          p.name,
          p.hindi_name || "",
          p.brand || "",
          catSlug,
          catName,
          p.category_path || catName,
          Number(p.price || 0),
          p.mrp != null ? Number(p.mrp) : null,
          p.currency || "INR",
          isOutOfStock ? "out of stock" : (p.availability || "in stock"),
          isOutOfStock ? 0 : 100,
          p.pack_size || "",
          p.type || "",
          p.storage || "",
          p.description || "",
          JSON.stringify(images),
          JSON.stringify(p.variants || []),
          JSON.stringify(p.specifications || {}),
          isFeatured,
          isDeal,
          p.lastmod || "",
        ],
        { persist: false }
      );
    }

    // Insert categories
    categoriesData.forEach((c, idx) => {
      db.run(
        "INSERT INTO categories (store_id, slug, name, description, image, sort_order) VALUES (?, ?, ?, ?, ?, ?)",
        [
          storeId,
          c.slug,
          c.category_name,
          c.meta_description || "",
          firstImgByCat.get(c.slug) || "",
          idx + 1,
        ],
        { persist: false }
      );
    });

    // Insert Ration Kits / Combos
    const combos = [
      {
        slug: "monthly-family-ration-kit",
        name: "Monthly Family Ration Kit",
        tagline: "Atta 10kg + Refined Oil 5L + Rice 5kg + Salt + Sugar + Dal",
        description: "Complete monthly kitchen essentials pack curated for a family of 4 with extra savings.",
        price: 1699,
        mrp: 1950,
        image: "/images/kit-ration.webp",
        items: ["Aashirvaad Atta 10kg", "Fortune Refined Soyabean Oil 5L", "Daawat Rozana Basmati Rice 5kg", "Tata Iodised Salt 1kg", "Madhur Sugar 1kg"],
      },
      {
        slug: "morning-breakfast-tea-kit",
        name: "Morning Breakfast & Tea Combo",
        tagline: "Tea 500g + Oats 1kg + Jam + Biscuits + Honey",
        description: "Start your mornings right with our value breakfast and tea combo.",
        price: 649,
        mrp: 760,
        image: "/images/kit-breakfast.webp",
        items: ["Red Label Tea 500g", "Saffola Oats 1kg", "Kissan Mixed Fruit Jam 500g", "Parle-G Gold 1kg"],
      },
      {
        slug: "pure-spices-masala-box",
        name: "Essential Indian Masala Pack",
        tagline: "Haldi + Mirch + Dhaniya + Jeera + Garam Masala",
        description: "Freshly packed everyday Indian spices & masalas for authentic home cooking.",
        price: 499,
        mrp: 580,
        image: "/images/kit-masala.webp",
        items: ["Turmeric Powder", "Red Chilli Powder", "Coriander Powder", "Machine Cleaned Jeera", "MDH Garam Masala 100g"],
      },
      {
        slug: "ayurveda-immunity-wellness-kit",
        name: "Ayurveda & Immunity Wellness Kit",
        tagline: "Chyawanprash + Honey + Triphala + Ashwagandha + Amla",
        description: "Traditional Ayurvedic immunity and daily wellness essentials.",
        price: 799,
        mrp: 940,
        image: "/images/kit-ayurveda.webp",
        items: ["Dabur Chyawanprash 500g", "Dabur Honey 250g", "Triphala Powder 100g", "Ashwagandha Powder 100g"],
      },
    ];

    for (const cb of combos) {
      db.run(
        "INSERT INTO combos (store_id, slug, name, tagline, description, price, mrp, image, items_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [storeId, cb.slug, cb.name, cb.tagline, cb.description, cb.price, cb.mrp, cb.image, JSON.stringify(cb.items)],
        { persist: false }
      );
    }

    // Insert Promo Banners
    const banners = [
      {
        title: "Same-Day Kirana Delivery",
        subtitle: "1,230+ daily essentials at wholesale-friendly prices. Free delivery above ₹499.",
        cta_text: "Shop Staples",
        cta_link: "#cat:grocery",
        bg_color: "#0B5D3B",
        image: "/images/banner-1.webp",
        sort_order: 1,
      },
      {
        title: "Pure Oils, Desi Ghee & Dry Fruits",
        subtitle: "Amul, Patanjali, Fortune, Engine & premium California almonds.",
        cta_text: "Explore Oil & Ghee",
        cta_link: "#cat:oil-ghee",
        bg_color: "#14532D",
        image: "/images/banner-2.webp",
        sort_order: 2,
      },
      {
        title: "Save Big with Monthly Ration Kits",
        subtitle: "Curated family bundles + use code FIRST50 for ₹50 off.",
        cta_text: "View Ration Kits",
        cta_link: "#combos",
        bg_color: "#7C2D12",
        image: "/images/banner-3.webp",
        sort_order: 3,
      },
    ];

    for (const b of banners) {
      db.run(
        "INSERT INTO banners (store_id, title, subtitle, cta_text, cta_link, bg_color, image, sort_order) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [storeId, b.title, b.subtitle, b.cta_text, b.cta_link, b.bg_color, b.image, b.sort_order],
        { persist: false }
      );
    }

    // Insert Coupons
    const coupons = [
      { code: "FIRST50", title: "Flat ₹50 off on orders above ₹499", discount_type: "flat", discount_value: 50, min_order: 499, max_discount: 50 },
      { code: "KIRANA10", title: "10% off up to ₹150 on orders above ₹999", discount_type: "percent", discount_value: 10, min_order: 999, max_discount: 150 },
      { code: "SAVE100", title: "Flat ₹100 off on orders above ₹1499", discount_type: "flat", discount_value: 100, min_order: 1499, max_discount: 100 },
    ];

    for (const cp of coupons) {
      db.run(
        "INSERT INTO coupons (store_id, code, title, discount_type, discount_value, min_order, max_discount) VALUES (?, ?, ?, ?, ?, ?, ?)",
        [storeId, cp.code, cp.title, cp.discount_type, cp.discount_value, cp.min_order, cp.max_discount],
        { persist: false }
      );
    }

    // Insert static pages
    for (const pg of pagesData) {
      if (pg.path === "/") continue;
      db.run(
        "INSERT INTO pages (store_id, path, title, meta_description, content_html, text_content) VALUES (?, ?, ?, ?, ?, ?)",
        [storeId, pg.path, pg.title || "", pg.meta_description || "", "", pg.text_content || ""],
        { persist: false }
      );
    }
  });

  console.log(`Seeded store '${storeSlug}' (id=${storeId}) with ${categoriesData.length} categories and ${productsData.length} products.`);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
