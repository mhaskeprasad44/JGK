/**
 * Server-rendered SEO pages (/p/:slug, /c/:slug, /privacy, /terms, /delete-account, /sitemap.xml).
 */

const express = require("express");
const fs = require("fs");
const path = require("path");
const db = require("./db");
const { resolveStore, safeJsonParse } = require("./middleware/auth");

const router = express.Router();
router.use(resolveStore);

function esc(str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getIndexTemplate() {
  const indexPath = path.join(process.cwd(), "public", "index.html");
  if (fs.existsSync(indexPath)) {
    return fs.readFileSync(indexPath, "utf-8");
  }
  return "<!doctype html><html><head><title>Store</title></head><body><main id='app'></main></body></html>";
}

function injectSeo(template, { title, description, canonical, extraHead = "", mainContent = "" }) {
  let html = template;
  html = html.replace(/<title>.*?<\/title>/is, `<title>${esc(title)}</title>`);
  if (/<meta name="description"/i.test(html)) {
    html = html.replace(/<meta name="description"[^>]*>/i, `<meta name="description" content="${esc(description)}">`);
  }
  const headInsert = `<link rel="canonical" href="${esc(canonical)}">\n${extraHead}\n<meta name="jgk-seo" content="1">\n</head>`;
  html = html.replace(/<\/head>/i, headInsert);
  if (mainContent) {
    html = html.replace(/<main id="app"[^>]*>[\s\S]*?<\/main>/i, `<main id="app" class="wrap">${mainContent}</main>`);
  }
  return html;
}

router.get("/sitemap.xml", (req, res) => {
  const origin = `${req.protocol}://${req.get("host")}`;
  const cats = db.all("SELECT slug FROM categories WHERE store_id = ? AND is_active = 1", [req.store.id]);
  const prods = db.all("SELECT slug, lastmod FROM products WHERE store_id = ? AND is_active = 1", [req.store.id]);

  const urls = [
    `<url><loc>${esc(origin)}/</loc></url>`,
    `<url><loc>${esc(origin)}/login</loc></url>`,
    `<url><loc>${esc(origin)}/privacy</loc></url>`,
    `<url><loc>${esc(origin)}/returns</loc></url>`,
    `<url><loc>${esc(origin)}/terms</loc></url>`,
    `<url><loc>${esc(origin)}/about</loc></url>`,
    `<url><loc>${esc(origin)}/contact</loc></url>`,
    `<url><loc>${esc(origin)}/delete-account</loc></url>`,
    ...cats.map((c) => `<url><loc>${esc(origin)}/c/${esc(c.slug)}</loc></url>`),
    ...prods.map(
      (p) =>
        `<url><loc>${esc(origin)}/p/${esc(p.slug)}</loc>${p.lastmod ? `<lastmod>${esc(p.lastmod)}</lastmod>` : ""}</url>`
    ),
  ];

  res.setHeader("Content-Type", "application/xml; charset=utf-8");
  res.send(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.join("\n")}\n</urlset>`);
});

router.get("/p/:slug", (req, res) => {
  const prod = db.get("SELECT * FROM products WHERE store_id = ? AND slug = ? AND is_active = 1", [
    req.store.id,
    req.params.slug,
  ]);
  if (!prod) return res.status(404).send("Product not found");

  const origin = `${req.protocol}://${req.get("host")}`;
  const canonical = `${origin}/p/${prod.slug}`;
  const images = safeJsonParse(prod.images_json, []).map((u) => (u.startsWith("http") ? u : `${origin}${u}`));
  const variants = safeJsonParse(prod.variants_json, []);
  const specs = safeJsonParse(prod.specs_json, {});

  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: prod.name,
    description: prod.description || `${prod.name} online at ${req.store.name}`,
    sku: prod.sku || prod.slug,
    url: canonical,
    image: images,
    brand: prod.brand ? { "@type": "Brand", name: prod.brand } : undefined,
    category: prod.category_name,
    offers: {
      "@type": "Offer",
      price: String(prod.price),
      priceCurrency: prod.currency || "INR",
      availability: "https://schema.org/InStock",
      url: canonical,
    },
  };

  const extraHead = `
    <meta property="og:type" content="product">
    <meta property="og:title" content="${esc(prod.name)} – ₹${prod.price}">
    <meta property="og:description" content="${esc(prod.description || prod.name)}">
    <meta property="og:url" content="${esc(canonical)}">
    ${images[0] ? `<meta property="og:image" content="${esc(images[0])}">` : ""}
    <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
  `;

  const specsHtml = Object.entries(specs)
    .map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`)
    .join("");
  const variantsHtml = variants.map((v) => `<li>${esc(v.label)} - ₹${v.price}</li>`).join("");

  const mainContent = `
    <article class="seo-plain" style="padding:16px;max-width:720px;margin:0 auto">
      <nav><a href="/">Home</a> › <a href="/c/${esc(prod.category_slug)}">${esc(prod.category_name)}</a></nav>
      <h1>${esc(prod.name)} ${prod.hindi_name ? `<small>${esc(prod.hindi_name)}</small>` : ""}</h1>
      ${images[0] ? `<p><img src="${esc(images[0])}" alt="${esc(prod.name)}" width="320"></p>` : ""}
      <p><b>₹${prod.price}</b> ${prod.mrp && prod.mrp > prod.price ? `<s>MRP ₹${prod.mrp}</s>` : ""}</p>
      ${variantsHtml ? `<ul>${variantsHtml}</ul>` : ""}
      <p>${esc(prod.description)}</p>
      ${specsHtml ? `<h2>Specifications</h2><dl>${specsHtml}</dl>` : ""}
    </article>
  `;

  res.send(
    injectSeo(getIndexTemplate(), {
      title: `${prod.name} | ${req.store.name}`,
      description: prod.description || `Buy ${prod.name} online at ${req.store.name}.`,
      canonical,
      extraHead,
      mainContent,
    })
  );
});

router.get("/c/:slug", (req, res) => {
  const cat = db.get("SELECT * FROM categories WHERE store_id = ? AND slug = ? AND is_active = 1", [
    req.store.id,
    req.params.slug,
  ]);
  if (!cat) return res.status(404).send("Category not found");

  const prods = db.all(
    "SELECT slug, name, price FROM products WHERE store_id = ? AND category_slug = ? AND is_active = 1 ORDER BY id ASC",
    [req.store.id, cat.slug]
  );
  const origin = `${req.protocol}://${req.get("host")}`;
  const canonical = `${origin}/c/${cat.slug}`;
  const listHtml = prods.map((p) => `<li><a href="/p/${esc(p.slug)}">${esc(p.name)}</a> - ₹${p.price}</li>`).join("");

  const mainContent = `
    <section class="seo-plain" style="padding:16px;max-width:720px;margin:0 auto">
      <nav><a href="/">Home</a></nav>
      <h1>${esc(cat.name)}</h1>
      <ul>${listHtml}</ul>
    </section>
  `;

  res.send(
    injectSeo(getIndexTemplate(), {
      title: `${cat.name} | ${req.store.name}`,
      description: cat.description || `Shop ${cat.name} online at ${req.store.name}.`,
      canonical,
      mainContent,
    })
  );
});

const POLICY_PAGES = {
  "/privacy": (store) => ({
    title: `Privacy Policy | ${store.name}`,
    body: `
      <h1>Privacy Policy</h1>
      <p><small>Last updated: December 2026</small></p>
      <p>This Privacy Policy explains how <strong>${esc(store.name)}</strong> (${esc(store.config?.address || "AT POST KORADGAON, KORADGAON, PATHARDI, AHMEDNAGAR - 414102")}, GST No: ${esc(store.config?.gst_no || "27AOOPU0367C1ZQ")}) collects, uses, and protects your information when you use our website.</p>
      <h2>1. Information We Collect</h2>
      <ul>
        <li><strong>Account &amp; Order Details:</strong> Your name, mobile number, email address, delivery address, and order history.</li>
        <li><strong>Location Information:</strong> With your explicit browser permission, we detect your city/locality to show delivery availability.</li>
        <li><strong>Technical Data:</strong> Essential session tokens and cart preferences stored locally in your browser.</li>
      </ul>
      <h2>2. How We Use Information</h2>
      <ul>
        <li>To process, pack, and deliver your grocery orders on time.</li>
        <li>To provide customer support, order updates, and invoice records.</li>
        <li>We never sell or rent your personal data to third parties.</li>
      </ul>
      <h2>3. Data Deletion &amp; Contact</h2>
      <p>You can request account or data deletion anytime via our <a href="/delete-account">Delete Account</a> page or by calling ${esc(store.config?.support_phone || "+91 98765 43210")}.</p>
    `,
  }),
  "/returns": (store) => ({
    title: `Returns & Refunds Policy | ${store.name}`,
    body: `
      <h1>Returns &amp; Refunds Policy</h1>
      <p><small>Last updated: December 2026</small></p>
      <p>At <strong>${esc(store.name)}</strong>, we stand behind the freshness and quality of every grocery item we deliver.</p>
      <h2>1. Eligible Returns</h2>
      <ul>
        <li>Damaged, leaked, or torn packaging at the time of delivery.</li>
        <li>Wrong item delivered or missing items from your order.</li>
        <li>Expired or spoiled food products (reported within 24 hours of delivery).</li>
      </ul>
      <h2>2. Non-Returnable Items</h2>
      <p>Opened personal care, hygiene, or perishable items are not eligible for return unless defective or expired upon arrival.</p>
      <h2>3. Refund Timeline</h2>
      <ul>
        <li><strong>COD / UPI on Delivery:</strong> Instant replacement on next dispatch or UPI refund within 24–48 hours.</li>
        <li><strong>Online Payments:</strong> Refunded to original payment method within 3–5 business days.</li>
      </ul>
      <h2>4. How to Request a Return</h2>
      <p>Call us at <strong>${esc(store.config?.support_phone || "+91 98765 43210")}</strong> (9 AM – 8 PM, all 7 days) with your Order Number.</p>
    `,
  }),
  "/terms": (store) => ({
    title: `Terms & Conditions | ${store.name}`,
    body: `
      <h1>Terms &amp; Conditions</h1>
      <p><small>Last updated: December 2026</small></p>
      <p>By accessing and ordering from <strong>${esc(store.name)}</strong> (GST No: ${esc(store.config?.gst_no || "27AOOPU0367C1ZQ")}), you agree to the following terms:</p>
      <h2>1. Pricing &amp; Availability</h2>
      <ul>
        <li>All prices are listed in Indian Rupees (₹) inclusive of applicable GST unless stated otherwise.</li>
        <li>Product availability is subject to stock; items marked <em>Out of Stock</em> cannot be ordered until restocked.</li>
      </ul>
      <h2>2. Delivery</h2>
      <ul>
        <li>Same-day delivery is available for orders placed before 6:00 PM in serviceable areas.</li>
        <li>Free delivery applies on orders above ₹${store.config?.free_delivery_above ?? 499}; a ₹${store.config?.delivery_fee ?? 25} fee applies below that threshold.</li>
      </ul>
      <h2>3. Payments &amp; Cancellations</h2>
      <p>Orders may be cancelled before they are marked <em>Out for Delivery</em>. We accept Cash on Delivery (COD), UPI on Delivery, and Online Payment.</p>
    `,
  }),
  "/about": (store) => ({
    title: `About Us | ${store.name}`,
    body: `
      <h1>About ${esc(store.name)}</h1>
      <p><strong>${esc(store.name)}</strong> is your trusted neighbourhood kirana store online, delivering 1,230+ daily groceries, staples, pure oils &amp; desi ghee, spices, dry fruits, personal care, and Ayurvedic essentials.</p>
      <h2>Store Details</h2>
      <ul>
        <li><strong>Registered Name:</strong> ${esc(store.name)}</li>
        <li><strong>Address:</strong> ${esc(store.config?.address || "AT POST KORADGAON, KORADGAON, PATHARDI, AHMEDNAGAR - 414102")}</li>
        <li><strong>GSTIN:</strong> ${esc(store.config?.gst_no || "27AOOPU0367C1ZQ")}</li>
        <li><strong>Hours:</strong> ${esc(store.config?.hours || "9 AM – 8 PM · all 7 days")}</li>
      </ul>
    `,
  }),
  "/contact": (store) => ({
    title: `Contact & FAQ | ${store.name}`,
    body: `
      <h1>Contact &amp; FAQ</h1>
      <p>Have a question about an order, bulk ration kits, or delivery in your area? Reach out to us:</p>
      <ul>
        <li><strong>Phone:</strong> ${esc(store.config?.support_phone || "+91 98765 43210")}</li>
        <li><strong>Email:</strong> ${esc(store.config?.support_email || "support@jetgrocerykart.com")}</li>
        <li><strong>Address:</strong> ${esc(store.config?.address || "AT POST KORADGAON, KORADGAON, PATHARDI, AHMEDNAGAR - 414102")}</li>
        <li><strong>Timings:</strong> ${esc(store.config?.hours || "9 AM – 8 PM · all 7 days")}</li>
      </ul>
      <h2>Frequently Asked Questions</h2>
      <p><strong>How fast do you deliver?</strong> Orders placed before 6 PM are delivered the same day.</p>
      <p><strong>Do you accept Cash on Delivery?</strong> Yes, COD and UPI on Delivery are available on all orders.</p>
    `,
  }),
  "/delete-account": (store) => ({
    title: `Delete Account | ${store.name}`,
    body: `
      <h1>Delete Your Account</h1>
      <p>If you wish to permanently delete your <strong>${esc(store.name)}</strong> account and associated personal data (saved addresses, wishlist, and profile), please contact our support team:</p>
      <ul>
        <li><strong>Email:</strong> ${esc(store.config?.support_email || "support@jetgrocerykart.com")} (from your registered email or with your registered phone number)</li>
        <li><strong>Phone:</strong> ${esc(store.config?.support_phone || "+91 98765 43210")}</li>
      </ul>
      <p>Requests are processed within 7 business days. Order invoices required for GST compliance (${esc(store.config?.gst_no || "27AOOPU0367C1ZQ")}) are retained as required by Indian law.</p>
    `,
  }),
};

for (const pagePath of Object.keys(POLICY_PAGES)) {
  router.get(pagePath, (req, res) => {
    const content = POLICY_PAGES[pagePath](req.store);
    res.send(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>${esc(content.title)}</title>
      <link rel="icon" href="/icons/favicon.png" type="image/png">
      <style>body{margin:0;font:15px/1.65 'Plus Jakarta Sans',system-ui,sans-serif;color:#16221b;background:#f5f7f4}header{background:#0B5D3B;color:#fff;padding:14px 20px;display:flex;align-items:center;justify-content:space-between}header a{color:#fff;text-decoration:none;font-weight:700}main{max-width:820px;margin:24px auto;padding:0 16px}article{background:#fff;border-radius:16px;padding:28px;border:1px solid #e1e6e2;box-shadow:0 2px 10px rgba(0,0,0,.04)}h1{margin:0 0 6px;font-size:26px}h2{margin:22px 0 8px;font-size:18px;color:#0B5D3B}ul{padding-left:20px}a{color:#0B5D3B}</style>
      </head><body><header><a href="/">← Back to ${esc(req.store.name)}</a><span>${esc(req.store.name)}</span></header><main><article>${content.body}</article></main></body></html>`);
  });
}

module.exports = router;
