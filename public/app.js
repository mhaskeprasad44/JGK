/* ApnaKirana Storefront SPA */
"use strict";

(function () {
  const API_BASE = window.API_BASE || "";
  const STORE_SLUG = window.STORE_SLUG || "";

  let STORE = null;
  let CATS = [];
  let PR = [];
  let PM = {};
  let CM = {};
  let COMBOS = [];
  let BANNERS = [];
  let COUPONS = [];

  let CART = loadJson("ak_cart", []); // [{ type, slug, name, variant, price, qty, image }]
  let WISHLIST = new Set(loadJson("ak_wishlist", []));
  let RECENT_SEARCH = loadJson("ak_recent", []);
  let USER_TOKEN = localStorage.getItem("ak_token") || "";
  let USER = loadJson("ak_user", null);
  let SELECTED_CITY = localStorage.getItem("ak_city") || "Detecting...";
  let FIREBASE_CFG = null;
  let APPLIED_COUPON = null; // { code, title, discount }
  let HERO_IDX = 0;
  let HERO_TIMER = null;

  // Pagination & Filter state
  let currentCatPage = 1;
  let currentHomeLimit = 24;
  let currentFilter = { sort: "default", brand: "" };

  function loadJson(key, fallback) {
    try {
      const v = localStorage.getItem(key);
      return v ? JSON.parse(v) : fallback;
    } catch {
      return fallback;
    }
  }
  function saveJson(key, val) {
    localStorage.setItem(key, JSON.stringify(val));
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function toast(msg) {
    const el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toast._t);
    toast._t = setTimeout(() => el.classList.remove("show"), 2600);
  }

  async function api(path, opts = {}) {
    const headers = { "Content-Type": "application/json", ...(opts.headers || {}) };
    if (STORE_SLUG) headers["X-Store-Slug"] = STORE_SLUG;
    if (USER_TOKEN) headers["Authorization"] = `Bearer ${USER_TOKEN}`;
    const res = await fetch(`${API_BASE}${path}`, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  /* ============ BOOT ============ */
  async function boot() {
    try {
      const data = await api("/api/store");
      STORE = data.store;
      CATS = data.categories || [];
      PR = data.products || [];
      COMBOS = data.combos || [];
      BANNERS = data.banners || [];
      COUPONS = data.coupons || [];

      PM = {};
      PR.forEach((p) => (PM[p.slug] = p));
      CM = {};
      CATS.forEach((c) => (CM[c.slug] = c));

      if (STORE) {
        document.getElementById("storeTitle").textContent = STORE.name;
        document.getElementById("footStoreName").textContent = STORE.name;
        if (STORE.config?.address && document.getElementById("footAddress")) {
          document.getElementById("footAddress").textContent = STORE.config.address;
        }
        if (STORE.config?.gst_no && document.getElementById("footGst")) {
          document.getElementById("footGst").textContent = `GST No: ${STORE.config.gst_no}`;
        }
        if (STORE.config?.hours && document.getElementById("footHours")) {
          document.getElementById("footHours").textContent = STORE.config.hours;
        }
        if (STORE.config?.support_phone && document.getElementById("footPhone")) {
          document.getElementById("footPhone").textContent = STORE.config.support_phone;
        }
        if (STORE.theme?.primary) {
          document.documentElement.style.setProperty("--primary", STORE.theme.primary);
        }
      }

      document.getElementById("cityLabel").textContent = SELECTED_CITY;
      detectUserLocation(false);
      api("/api/auth/firebase-config").then((r) => { FIREBASE_CFG = r; }).catch(() => {});
      updateAccountUI();
      updateCartBadge();

      if (USER_TOKEN) {
        api("/api/wishlist")
          .then((r) => {
            WISHLIST = new Set(r.slugs || []);
            saveJson("ak_wishlist", [...WISHLIST]);
          })
          .catch(() => {});
      }

      // Check SEO URL entry (/p/:slug, /c/:slug, or /login)
      const path = window.location.pathname;
      if (!window.location.hash) {
        if (path === "/login") {
          window.location.hash = "#login";
        } else if (path.startsWith("/c/")) {
          window.location.hash = `#cat:${path.slice(3)}`;
        } else if (path.startsWith("/p/")) {
          window.location.hash = `#p:${path.slice(3)}`;
        }
      }
      renderRoute();
    } catch (err) {
      document.getElementById("app").innerHTML = `<div style="padding:40px;text-align:center;color:#dc2626">Failed to load store: ${esc(err.message)}</div>`;
    }
  }

  /* ============ ROUTER ============ */
  function getRoute() {
    const h = (window.location.hash || "#home").replace(/^#/, "");
    return h || "home";
  }

  function renderRoute() {
    const route = getRoute();
    clearInterval(HERO_TIMER);
    document.body.classList.toggle("is-login-page", route === "login");

    document.querySelectorAll(".dnav a, #bnav button").forEach((el) => {
      const r = el.getAttribute("data-route");
      el.classList.toggle("active", r === route || (route.startsWith("cat:") && r === "categories"));
    });

    if (route === "home") renderHome();
    else if (route === "categories") renderCategoriesPage();
    else if (route.startsWith("cat:")) renderCategoryProducts(route.slice(4));
    else if (route.startsWith("p:")) renderProductPage(route.slice(2));
    else if (route === "combos") renderCombosPage();
    else if (route === "deals") renderDealsPage();
    else if (route === "search") renderSearchPage();
    else if (route === "orders") renderOrdersPage();
    else if (route === "wishlist") renderWishlistPage();
    else if (route === "account") renderAccountDashboard();
    else if (route === "login") renderLoginPage();
    else if (route === "about" || route === "faq" || route === "delivery") renderInfoPage(route);
    else renderHome();

    window.scrollTo({ top: 0, behavior: "instant" });
  }

  /* ============ HOME VIEW ============ */
  function renderHome() {
    const app = document.getElementById("app");
    const deals = PR.filter((p) => p.is_deal || p.discount_pct >= 8).slice(0, 12);
    const featured = PR.filter((p) => p.is_featured).slice(0, currentHomeLimit);

    app.innerHTML = `
      ${renderHeroHtml()}

      <div class="sec-head">
        <h2>Shop by Category</h2>
        <button class="sec-link" onclick="location.hash='#categories'">View all ${CATS.length} aisles →</button>
      </div>
      <div class="cat-grid">
        ${CATS.map(
          (c) => `
          <div class="cat-card" onclick="location.hash='#cat:${esc(c.slug)}'">
            <img src="${esc(c.image || "")}" alt="${esc(c.name)}" loading="lazy">
            <strong>${esc(c.name)}</strong>
            <span>${c.product_count} items</span>
          </div>
        `
        ).join("")}
      </div>

      ${
        COMBOS.length
          ? `
        <div class="sec-head">
          <h2>Monthly Ration Kits &amp; Combos</h2>
          <button class="sec-link" onclick="location.hash='#combos'">All Kits →</button>
        </div>
        <div class="combo-grid">
          ${COMBOS.slice(0, 4).map(renderComboCard).join("")}
        </div>
      `
          : ""
      }

      ${
        deals.length
          ? `
        <div class="sec-head">
          <h2>Top Deals &amp; Savings</h2>
          <button class="sec-link" onclick="location.hash='#deals'">See all offers →</button>
        </div>
        <div class="prod-grid">
          ${deals.map(renderProductCard).join("")}
        </div>
      `
          : ""
      }

      <div class="sec-head">
        <h2>Popular Everyday Staples (${PR.length} products)</h2>
        <button class="sec-link" onclick="location.hash='#search'">Browse &amp; Filter All →</button>
      </div>
      <div class="prod-grid" id="homeProdGrid">
        ${featured.map(renderProductCard).join("")}
      </div>
      <div class="load-more-wrap">
        <button class="pill-btn primary" id="loadMoreHomeBtn" type="button">Load More Products</button>
      </div>
    `;

    startHeroSlider();
    const lm = document.getElementById("loadMoreHomeBtn");
    if (lm) {
      lm.onclick = () => {
        currentHomeLimit += 24;
        const slice = PR.slice(0, currentHomeLimit);
        document.getElementById("homeProdGrid").innerHTML = slice.map(renderProductCard).join("");
        if (currentHomeLimit >= PR.length) lm.style.display = "none";
      };
    }
  }

  function renderHeroHtml() {
    if (!BANNERS.length) return "";
    return `
      <div class="hero-wrap">
        <div class="hero-slides" id="heroSlides">
          ${BANNERS.map(
            (b) => {
              const bgStyle = b.image
                ? `background-color:${esc(b.bg_color || "#0B5D3B")};background-image:linear-gradient(90deg, rgba(7,35,21,0.92) 0%, rgba(7,35,21,0.68) 46%, rgba(7,35,21,0.12) 100%), url('${esc(b.image)}')`
                : `background:${esc(b.bg_color || "#0B5D3B")}`;
              return `
            <div class="hero-slide" style="${bgStyle}">
              <h1>${esc(b.title)}</h1>
              <p>${esc(b.subtitle)}</p>
              <button class="hero-cta" onclick="location.hash='${esc(b.cta_link || "#categories")}'">${esc(b.cta_text || "Shop Now")}</button>
            </div>
          `;
            }
          ).join("")}
        </div>
        <div class="hero-dots" id="heroDots">
          ${BANNERS.map((_, i) => `<button type="button" class="${i === 0 ? "active" : ""}" data-slide="${i}"></button>`).join("")}
        </div>
      </div>
    `;
  }

  function startHeroSlider() {
    const slides = document.getElementById("heroSlides");
    const dots = document.querySelectorAll("#heroDots button");
    if (!slides || BANNERS.length <= 1) return;

    const go = (idx) => {
      HERO_IDX = (idx + BANNERS.length) % BANNERS.length;
      slides.style.transform = `translateX(-${HERO_IDX * 100}%)`;
      dots.forEach((d, i) => d.classList.toggle("active", i === HERO_IDX));
    };
    dots.forEach((d) => (d.onclick = () => go(Number(d.dataset.slide))));
    HERO_TIMER = setInterval(() => go(HERO_IDX + 1), 4500);
  }

  /* ============ PRODUCT & COMBO CARDS ============ */
  function renderComboCard(cb) {
    return `
      <div class="combo-card">
        ${cb.image ? `<img class="combo-img" src="${esc(cb.image)}" alt="${esc(cb.name)}" loading="lazy">` : ""}
        <div class="combo-body">
          <h3>${esc(cb.name)}</h3>
          <p>${esc(cb.tagline)}</p>
          <ul class="combo-items">
            ${(cb.items || []).slice(0, 4).map((it) => `<li>${esc(it)}</li>`).join("")}
          </ul>
          <div class="combo-foot">
            <div class="price-box">
              <span class="price-now">₹${cb.price}</span>
              ${cb.mrp ? `<span class="price-mrp">₹${cb.mrp}</span>` : ""}
            </div>
            <button class="add-btn" type="button" onclick="window.__addCombo('${esc(cb.slug)}')">+ Add Kit</button>
          </div>
        </div>
      </div>
    `;
  }

  const ICON_HEART = `<svg class="ico ico-heart" viewBox="0 0 24 24"><path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/></svg>`;
  const ICON_CART = `<svg class="ico" viewBox="0 0 24 24"><circle cx="8" cy="21" r="1"/><circle cx="19" cy="21" r="1"/><path d="M2.05 2.05h2l2.66 12.42a2 2 0 0 0 2 1.58h9.78a2 2 0 0 0 1.95-1.57l1.65-7.43H5.12"/></svg>`;
  const ICON_CHECK = `<svg class="ico" style="width:44px;height:44px;color:var(--primary)" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/></svg>`;
  const ICON_TRUCK = `<svg class="ico" viewBox="0 0 24 24"><path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2"/><path d="M15 18H9"/><path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14"/><circle cx="17" cy="18" r="2"/><circle cx="7" cy="18" r="2"/></svg>`;

  function isOutOfStock(p) {
    return (p.stock_qty != null && p.stock_qty <= 0) || String(p.availability || "").toLowerCase() === "out of stock";
  }

  function renderProductCard(p) {
    const oos = isOutOfStock(p);
    const cartItem = CART.find((c) => c.type === "product" && c.slug === p.slug);
    const saved = WISHLIST.has(p.slug);
    const img = (p.images && p.images[0]) || "/api/img/p/placeholder.webp";

    return `
      <div class="pcard ${oos ? "oos" : ""}">
        ${oos ? `<span class="pcard-oos">Out of Stock</span>` : (p.discount_pct >= 5 ? `<span class="pcard-badge">${p.discount_pct}% OFF</span>` : "")}
        <button class="pcard-wish ${saved ? "saved" : ""}" type="button" onclick="window.__toggleWish('${esc(p.slug)}')" title="Save to My List">${ICON_HEART}</button>
        <div class="pcard-img" onclick="window.__openProduct('${esc(p.slug)}')">
          <img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy">
        </div>
        <div class="pcard-cat">${esc(p.brand || p.category)}</div>
        <div class="pcard-title" onclick="window.__openProduct('${esc(p.slug)}')">${esc(p.name)}</div>
        ${p.hindi_name ? `<div class="pcard-hindi">${esc(p.hindi_name)}</div>` : ""}
        ${p.pack_size ? `<span class="pcard-pack">${esc(p.pack_size)}</span>` : ""}
        <div class="pcard-foot">
          <div class="price-box">
            <span class="price-now">₹${p.price}</span>
            ${p.mrp ? `<span class="price-mrp">₹${p.mrp}</span>` : ""}
          </div>
          ${
            oos
              ? `<button class="add-btn oos" type="button" disabled>Out of Stock</button>`
              : cartItem
              ? `<div class="qty-ctrl">
                   <button type="button" onclick="window.__changeQty('product','${esc(p.slug)}','${esc(cartItem.variant)}',-1)">−</button>
                   <span>${cartItem.qty}</span>
                   <button type="button" onclick="window.__changeQty('product','${esc(p.slug)}','${esc(cartItem.variant)}',1)">+</button>
                 </div>`
              : `<button class="add-btn" type="button" onclick="window.__addProduct('${esc(p.slug)}')">Add</button>`
          }
        </div>
      </div>
    `;
  }

  /* ============ CATEGORY, DEALS, SEARCH, COMBOS ============ */
  function renderCategoriesPage() {
    document.getElementById("app").innerHTML = `
      <div class="sec-head"><h2>All Categories (${CATS.length})</h2></div>
      <div class="cat-grid">
        ${CATS.map(
          (c) => `
          <div class="cat-card" onclick="location.hash='#cat:${esc(c.slug)}'">
            <img src="${esc(c.image || "")}" alt="${esc(c.name)}">
            <strong>${esc(c.name)}</strong>
            <span>${c.product_count} products</span>
          </div>
        `
        ).join("")}
      </div>
    `;
  }

  function renderCategoryProducts(slug) {
    const cat = CM[slug];
    let list = PR.filter((p) => p.category_slug === slug);
    const brands = [...new Set(list.map((p) => p.brand).filter(Boolean))].sort();

    if (currentFilter.brand) list = list.filter((p) => p.brand === currentFilter.brand);
    list = sortProducts(list, currentFilter.sort);

    const perPage = 40;
    const shown = list.slice(0, currentCatPage * perPage);

    document.getElementById("app").innerHTML = `
      <div class="sec-head">
        <h2>${esc(cat ? cat.name : slug)} (${list.length})</h2>
        <button class="sec-link" onclick="location.hash='#categories'">← All Categories</button>
      </div>
      <div class="filter-bar">
        <select id="catBrandSel">
          <option value="">All Brands (${brands.length})</option>
          ${brands.map((b) => `<option value="${esc(b)}" ${currentFilter.brand === b ? "selected" : ""}>${esc(b)}</option>`).join("")}
        </select>
        <select id="catSortSel">
          <option value="default" ${currentFilter.sort === "default" ? "selected" : ""}>Sort: Relevance</option>
          <option value="price_asc" ${currentFilter.sort === "price_asc" ? "selected" : ""}>Price: Low to High</option>
          <option value="price_desc" ${currentFilter.sort === "price_desc" ? "selected" : ""}>Price: High to Low</option>
          <option value="discount" ${currentFilter.sort === "discount" ? "selected" : ""}>Best Discount</option>
        </select>
      </div>
      <div class="prod-grid">
        ${shown.map(renderProductCard).join("")}
      </div>
      ${
        shown.length < list.length
          ? `<div class="load-more-wrap"><button class="pill-btn primary" id="catMoreBtn" type="button">Load More (${list.length - shown.length} left)</button></div>`
          : ""
      }
    `;

    document.getElementById("catBrandSel").onchange = (e) => {
      currentFilter.brand = e.target.value;
      currentCatPage = 1;
      renderCategoryProducts(slug);
    };
    document.getElementById("catSortSel").onchange = (e) => {
      currentFilter.sort = e.target.value;
      currentCatPage = 1;
      renderCategoryProducts(slug);
    };
    const moreBtn = document.getElementById("catMoreBtn");
    if (moreBtn) {
      moreBtn.onclick = () => {
        currentCatPage++;
        renderCategoryProducts(slug);
      };
    }
  }

  function renderCombosPage() {
    document.getElementById("app").innerHTML = `
      <div class="sec-head"><h2>Monthly Ration Kits &amp; Value Combos</h2></div>
      <div class="combo-grid">${COMBOS.map(renderComboCard).join("")}</div>
    `;
  }

  function renderDealsPage() {
    const deals = sortProducts(
      PR.filter((p) => p.mrp && p.mrp > p.price),
      "discount"
    );
    document.getElementById("app").innerHTML = `
      <div class="sec-head"><h2>Offers &amp; Discounted Products (${deals.length})</h2></div>
      ${
        COUPONS.length
          ? `<div class="filter-bar">${COUPONS.map((c) => `<span class="pcard-pack">Code <b>${esc(c.code)}</b>: ${esc(c.title)}</span>`).join("")}</div>`
          : ""
      }
      <div class="prod-grid">${deals.slice(0, 80).map(renderProductCard).join("")}</div>
    `;
  }

  function renderSearchPage() {
    const q = document.getElementById("searchInput").value.trim().toLowerCase();
    let results = PR;
    if (q) {
      results = PR.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.hindi_name || "").toLowerCase().includes(q) ||
          (p.brand || "").toLowerCase().includes(q) ||
          (p.category || "").toLowerCase().includes(q)
      );
      if (!RECENT_SEARCH.includes(q)) {
        RECENT_SEARCH = [q, ...RECENT_SEARCH].slice(0, 8);
        saveJson("ak_recent", RECENT_SEARCH);
      }
    }

    document.getElementById("app").innerHTML = `
      <div class="sec-head">
        <h2>${q ? `Search results for "${esc(q)}" (${results.length})` : `All Products (${PR.length})`}</h2>
      </div>
      ${
        RECENT_SEARCH.length
          ? `<div class="filter-bar">
               <span style="font-size:12px;color:#5d6b63">Recent:</span>
               ${RECENT_SEARCH.map((r) => `<button class="variant-pill" type="button" onclick="window.__doSearch('${esc(r)}')">${esc(r)}</button>`).join("")}
             </div>`
          : ""
      }
      <div class="prod-grid">
        ${results.slice(0, 80).map(renderProductCard).join("") || `<p>No products matched "${esc(q)}".</p>`}
      </div>
    `;
  }

  function renderWishlistPage() {
    const list = [...WISHLIST].map((s) => PM[s]).filter(Boolean);
    document.getElementById("app").innerHTML = `
      <div class="sec-head"><h2>My Saved List (${list.length})</h2></div>
      <div class="prod-grid">
        ${list.length ? list.map(renderProductCard).join("") : "<p>Your saved list is empty. Tap ♡ on any product to save it.</p>"}
      </div>
    `;
  }

  async function renderOrdersPage() {
    const app = document.getElementById("app");
    app.innerHTML = `<div class="sec-head"><h2>My Orders</h2></div><p>Loading orders...</p>`;
    try {
      const lastPhone = localStorage.getItem("ak_last_phone") || "";
      const url = USER_TOKEN ? "/api/orders" : `/api/orders?phone=${encodeURIComponent(lastPhone)}`;
      const data = await api(url);
      const orders = data.orders || [];
      if (!orders.length) {
        app.innerHTML = `
          <div class="sec-head"><h2>My Orders</h2></div>
          <div style="background:#fff;padding:24px;border-radius:14px;border:1px solid var(--border)">
            <p>No orders found yet. Place your first order or login with your mobile number to view past orders.</p>
            <button class="pill-btn primary" type="button" onclick="location.hash='#home'">Start Shopping</button>
          </div>
        `;
        return;
      }
      app.innerHTML = `
        <div class="sec-head"><h2>My Orders (${orders.length})</h2></div>
        <div style="display:flex;flex-direction:column;gap:12px">
          ${orders
            .map(
              (o) => `
            <div style="background:#fff;padding:16px;border-radius:14px;border:1px solid var(--border)">
              <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
                <strong>Order #${esc(o.order_number)}</strong>
                <span class="pcard-pack" style="text-transform:uppercase">${esc(o.order_status)}</span>
              </div>
              <small style="color:#5d6b63">${esc(o.created_at)} &bull; ${esc(o.payment_method)} &bull; Total: <b>₹${o.total}</b></small>
              <ul style="margin:8px 0 0;padding-left:18px;font-size:13px">
                ${(o.items || []).map((it) => `<li>${esc(it.name)} (${esc(it.variant || "Std")}) × ${it.qty} - ₹${it.price * it.qty}</li>`).join("")}
              </ul>
            </div>
          `
            )
            .join("")}
        </div>
      `;
    } catch (err) {
      app.innerHTML = `<p style="color:#dc2626">${esc(err.message)}</p>`;
    }
  }

  function sortProducts(list, sort) {
    const arr = [...list];
    if (sort === "price_asc") arr.sort((a, b) => a.price - b.price);
    else if (sort === "price_desc") arr.sort((a, b) => b.price - a.price);
    else if (sort === "discount") arr.sort((a, b) => (b.discount_pct || 0) - (a.discount_pct || 0));
    return arr;
  }

  /* ============ INDIVIDUAL PRODUCT PAGE ============ */
  let activeProductVariant = {};

  function renderProductPage(slug) {
    const p = PM[slug];
    const app = document.getElementById("app");
    if (!p) {
      app.innerHTML = `<div class="card-box" style="padding:32px;text-align:center"><h2>Product Not Found</h2><button class="pill-btn primary" type="button" onclick="location.hash='#home'">Back to Store</button></div>`;
      return;
    }

    document.title = `${p.name} | ${STORE?.name || "Jet Grocery Kart"}`;
    const oos = isOutOfStock(p);
    const variants = p.variants || [];
    const defaultVar = variants[0] || { label: p.pack_size || "Standard", price: p.price };
    const selectedVar = activeProductVariant[slug] || defaultVar;
    const activePrice = selectedVar.price != null ? selectedVar.price : p.price;
    const varLabel = selectedVar.label || p.pack_size || "Standard";
    const cartItem = CART.find((c) => c.type === "product" && c.slug === p.slug && c.variant === varLabel);
    const saved = WISHLIST.has(p.slug);
    const specsEntries = Object.entries(p.specifications || {});
    const related = PR.filter((x) => x.category_slug === p.category_slug && x.slug !== p.slug).slice(0, 8);

    app.innerHTML = `
      <nav class="breadcrumb">
        <a href="#home">Home</a> ›
        <a href="#cat:${esc(p.category_slug)}">${esc(p.category || "Category")}</a> ›
        <span>${esc(p.name)}</span>
      </nav>

      <div class="prod-page-card">
        <div class="prod-page-img">
          <img src="${esc((p.images && p.images[0]) || "")}" alt="${esc(p.name)}">
        </div>
        <div>
          <div class="pcard-cat">${esc(p.category_path || p.category)}</div>
          <h1 style="margin:6px 0 4px;font-size:24px">${esc(p.name)}</h1>
          ${p.hindi_name ? `<div style="color:#5d6b63;font-size:15px;margin-bottom:10px">${esc(p.hindi_name)}</div>` : ""}

          <div style="display:flex;align-items:baseline;gap:12px;margin:14px 0">
            <span style="font-size:28px;font-weight:800;color:var(--primary-dark)">₹${activePrice}</span>
            ${p.mrp && p.mrp > activePrice ? `<span class="price-mrp" style="font-size:16px">MRP ₹${p.mrp}</span>` : ""}
            ${oos ? `<span class="pcard-oos" style="position:static">Out of Stock</span>` : (p.discount_pct ? `<span class="pcard-badge" style="position:static">${p.discount_pct}% OFF</span>` : "")}
          </div>

          ${
            variants.length
              ? `<div style="margin:14px 0">
                   <strong style="font-size:13px;color:#5d6b63">Select Pack Size:</strong>
                   <div class="variant-pills">
                     ${variants
                       .map(
                         (v, idx) =>
                           `<button type="button" class="variant-pill ${v.label === varLabel ? "active" : ""}" data-pvidx="${idx}">${esc(v.label)} - ₹${v.price}</button>`
                       )
                       .join("")}
                   </div>
                 </div>`
              : ""
          }

          <div style="display:flex;gap:12px;align-items:center;margin:18px 0;flex-wrap:wrap">
            ${
              oos
                ? `<button class="add-btn oos" type="button" disabled style="padding:12px 26px;font-size:15px">Currently Out of Stock</button>`
                : cartItem
                ? `<div class="qty-ctrl" style="padding:4px 6px">
                     <button type="button" onclick="window.__changeQty('product','${esc(p.slug)}','${esc(varLabel)}',-1)">−</button>
                     <span style="min-width:28px">${cartItem.qty}</span>
                     <button type="button" onclick="window.__changeQty('product','${esc(p.slug)}','${esc(varLabel)}',1)">+</button>
                   </div>
                   <button class="pill-btn primary" type="button" onclick="document.getElementById('cartBtn').click()">View Cart →</button>`
                : `<button class="pill-btn primary" id="prodPageAddBtn" type="button" style="padding:12px 26px;font-size:15px">${ICON_CART} Add to Cart - ₹${activePrice}</button>`
            }
            <button class="pill-btn" type="button" onclick="window.__toggleWish('${esc(p.slug)}')">${ICON_HEART} ${saved ? "Saved in List" : "Save to List"}</button>
          </div>

          <p style="font-size:14.5px;line-height:1.6;color:#2f3e35;margin:14px 0">${esc(p.description)}</p>

          ${
            specsEntries.length
              ? `<h3 style="margin:18px 0 8px;font-size:16px">Product Specifications</h3>
                 <dl class="specs-dl">${specsEntries.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>`
              : ""
          }
        </div>
      </div>

      ${
        related.length
          ? `<div class="sec-head" style="margin-top:32px">
               <h2>More in ${esc(p.category)}</h2>
               <button class="sec-link" onclick="location.hash='#cat:${esc(p.category_slug)}'">View all →</button>
             </div>
             <div class="prod-grid">${related.map(renderProductCard).join("")}</div>`
          : ""
      }
    `;

    document.querySelectorAll("[data-pvidx]").forEach((btn) => {
      btn.onclick = () => {
        activeProductVariant[slug] = variants[Number(btn.dataset.pvidx)];
        renderProductPage(slug);
      };
    });

    const addBtn = document.getElementById("prodPageAddBtn");
    if (addBtn) {
      addBtn.onclick = () => {
        addToCart({
          type: "product",
          slug: p.slug,
          name: p.name,
          variant: varLabel,
          price: activePrice,
          image: (p.images && p.images[0]) || "",
        });
      };
    }
  }

  /* ============ CART & CHECKOUT ============ */
  function addToCart(item) {
    const existing = CART.find((c) => c.type === item.type && c.slug === item.slug && c.variant === item.variant);
    if (existing) existing.qty += 1;
    else CART.push({ ...item, qty: 1 });
    persistCart();
    toast(`Added ${item.name}`);
  }

  function changeQty(type, slug, variant, delta) {
    const idx = CART.findIndex((c) => c.type === type && c.slug === slug && c.variant === variant);
    if (idx === -1) return;
    CART[idx].qty += delta;
    if (CART[idx].qty <= 0) CART.splice(idx, 1);
    persistCart();
    if (document.getElementById("cartDrawerBg").classList.contains("open")) renderCartDrawer();
  }

  function persistCart() {
    saveJson("ak_cart", CART);
    updateCartBadge();
    renderRouteKeepScroll();
  }

  function renderRouteKeepScroll() {
    const y = window.scrollY;
    const r = getRoute();
    if (r === "home") renderHome();
    else if (r.startsWith("cat:")) renderCategoryProducts(r.slice(4));
    else if (r.startsWith("p:")) renderProductPage(r.slice(2));
    else if (r === "deals") renderDealsPage();
    else if (r === "search") renderSearchPage();
    else if (r === "wishlist") renderWishlistPage();
    window.scrollTo(0, y);
  }

  function updateCartBadge() {
    const total = CART.reduce((s, c) => s + c.qty, 0);
    document.getElementById("cartCount").textContent = total;
  }

  function openCartDrawer() {
    renderCartDrawer();
    document.getElementById("cartDrawerBg").classList.add("open");
  }

  function closeCartDrawer() {
    document.getElementById("cartDrawerBg").classList.remove("open");
  }

  function renderCartDrawer() {
    document.getElementById("drawerTitle").textContent = `Your Cart (${CART.reduce((s, c) => s + c.qty, 0)})`;
    const body = document.getElementById("drawerBody");
    const foot = document.getElementById("drawerFoot");

    if (!CART.length) {
      body.innerHTML = `<div style="text-align:center;padding:40px 10px;color:#5d6b63">Your cart is empty.<br><br><button class="pill-btn primary" type="button" id="emptyShopBtn">Browse Products</button></div>`;
      foot.innerHTML = "";
      document.getElementById("emptyShopBtn").onclick = closeCartDrawer;
      return;
    }

    const subtotal = CART.reduce((s, c) => s + c.price * c.qty, 0);
    const freeAbove = STORE?.config?.free_delivery_above ?? 499;
    const baseFee = STORE?.config?.delivery_fee ?? 25;
    const discount = APPLIED_COUPON ? Math.min(APPLIED_COUPON.discount, subtotal) : 0;
    const deliveryFee = subtotal - discount >= freeAbove ? 0 : baseFee;
    const total = Math.max(0, subtotal - discount + deliveryFee);

    body.innerHTML = `
      <div class="free-bar">
        ${
          deliveryFee === 0
            ? `${ICON_TRUCK} You unlocked FREE Same-Day Delivery!`
            : `${ICON_TRUCK} Add ₹${freeAbove - (subtotal - discount)} more for FREE delivery`
        }
      </div>
      ${CART.map(
        (c) => `
        <div class="citem">
          <img src="${esc(c.image || "")}" alt="">
          <div class="citem-info">
            <strong>${esc(c.name)}</strong>
            <small>${esc(c.variant)} &bull; ₹${c.price}</small>
          </div>
          <div class="qty-ctrl">
            <button type="button" onclick="window.__changeQty('${esc(c.type)}','${esc(c.slug)}','${esc(c.variant)}',-1)">−</button>
            <span>${c.qty}</span>
            <button type="button" onclick="window.__changeQty('${esc(c.type)}','${esc(c.slug)}','${esc(c.variant)}',1)">+</button>
          </div>
        </div>
      `
      ).join("")}
      <div class="coupon-row">
        <input id="couponInput" type="text" placeholder="Coupon (e.g. FIRST50)" value="${esc(APPLIED_COUPON?.code || "")}">
        <button class="pill-btn" id="applyCouponBtn" type="button">Apply</button>
      </div>
      ${
        COUPONS.length
          ? `<div style="display:flex;flex-wrap:wrap;gap:6px">
               ${COUPONS.map((cp) => `<button class="variant-pill" type="button" onclick="window.__quickCoupon('${esc(cp.code)}')">${esc(cp.code)}</button>`).join("")}
             </div>`
          : ""
      }
    `;

    foot.innerHTML = `
      <div class="bill-row"><span>Subtotal</span><span>₹${subtotal}</span></div>
      ${discount ? `<div class="bill-row" style="color:#0b5d3b"><span>Coupon (${esc(APPLIED_COUPON.code)})</span><span>-₹${discount}</span></div>` : ""}
      <div class="bill-row"><span>Delivery Fee</span><span>${deliveryFee === 0 ? "FREE" : `₹${deliveryFee}`}</span></div>
      <div class="bill-row total"><span>Total</span><span>₹${total}</span></div>
      <button class="pill-btn primary" id="proceedCheckoutBtn" type="button" style="width:100%;justify-content:center;margin-top:10px;padding:12px">Proceed to Checkout →</button>
    `;

    document.getElementById("applyCouponBtn").onclick = () => applyCouponCode(document.getElementById("couponInput").value, subtotal);
    document.getElementById("proceedCheckoutBtn").onclick = renderCheckoutInDrawer;
  }

  async function applyCouponCode(code, subtotal) {
    if (!code.trim()) return;
    try {
      const data = await api("/api/coupons/validate", {
        method: "POST",
        body: JSON.stringify({ code, subtotal }),
      });
      APPLIED_COUPON = data;
      toast(`Applied ${data.code}: ₹${data.discount} off!`);
      renderCartDrawer();
    } catch (err) {
      APPLIED_COUPON = null;
      toast(err.message);
    }
  }

  function renderCheckoutInDrawer() {
    document.getElementById("drawerTitle").textContent = "Checkout";
    const body = document.getElementById("drawerBody");
    const foot = document.getElementById("drawerFoot");

    body.innerHTML = `
      <button class="sec-link" id="backToCartBtn" type="button" style="align-self:flex-start">← Back to Cart</button>
      <div class="fgroup"><label>Full Name *</label><input id="coName" value="${esc(USER?.name || "")}" placeholder="Enter your name"></div>
      <div class="fgroup"><label>Mobile Number *</label><input id="coPhone" value="${esc(USER?.phone || "")}" placeholder="10-digit mobile"></div>
      <div class="fgroup"><label>Delivery Address *</label><textarea id="coLine1" rows="2" placeholder="House no, street, locality"></textarea></div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
        <div class="fgroup"><label>City</label><input id="coCity" value="${esc(SELECTED_CITY)}"></div>
        <div class="fgroup"><label>Pincode *</label><input id="coPin" value="411001" placeholder="Pincode"></div>
      </div>
      <div class="fgroup">
        <label>Payment Method</label>
        <select id="coPay">
          <option value="COD">Cash on Delivery (COD)</option>
          <option value="UPI">UPI on Delivery</option>
          <option value="ONLINE">Online Payment</option>
        </select>
      </div>
      <div class="fgroup"><label>Order Notes (optional)</label><input id="coNotes" placeholder="Call before delivery, etc."></div>
    `;
    foot.innerHTML = `
      <button class="pill-btn primary" id="placeOrderBtn" type="button" style="width:100%;justify-content:center;padding:12px">Place Order</button>
    `;

    document.getElementById("backToCartBtn").onclick = renderCartDrawer;
    document.getElementById("placeOrderBtn").onclick = async () => {
      const name = document.getElementById("coName").value.trim();
      const phone = document.getElementById("coPhone").value.trim();
      const line1 = document.getElementById("coLine1").value.trim();
      const city = document.getElementById("coCity").value.trim();
      const pincode = document.getElementById("coPin").value.trim();
      const payment_method = document.getElementById("coPay").value;
      const notes = document.getElementById("coNotes").value.trim();

      if (!name || !phone || !line1 || !pincode) {
        toast("Please fill all required delivery fields");
        return;
      }

      try {
        const res = await api("/api/orders", {
          method: "POST",
          body: JSON.stringify({
            customer_name: name,
            customer_phone: phone,
            address: { line1, city, pincode },
            items: CART,
            coupon_code: APPLIED_COUPON?.code || "",
            payment_method,
            notes,
          }),
        });
        localStorage.setItem("ak_last_phone", phone);
        CART = [];
        APPLIED_COUPON = null;
        persistCart();
        body.innerHTML = `
          <div style="text-align:center;padding:24px 10px">
            <div>${ICON_CHECK}</div>
            <h3>Order Placed Successfully!</h3>
            <p>Order Number: <b>${esc(res.order.order_number)}</b></p>
            <p>Total Payable: <b>₹${res.order.total}</b> (${esc(res.order.payment_method)})</p>
            <button class="pill-btn primary" type="button" id="viewOrdersAfterBtn">Track My Order</button>
          </div>
        `;
        foot.innerHTML = "";
        document.getElementById("viewOrdersAfterBtn").onclick = () => {
          closeCartDrawer();
          location.hash = "#orders";
        };
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* ============ USER DASHBOARD (#account) ============ */
  let dashTab = "overview";

  async function renderAccountDashboard() {
    const app = document.getElementById("app");
    if (!USER_TOKEN || !USER) {
      app.innerHTML = `
        <div class="dash-card" style="max-width:480px;margin:28px auto;text-align:center">
          <h2>Sign in to Your Account</h2>
          <p style="color:var(--muted)">Track orders, manage Pune delivery addresses, and view your saved list.</p>
          <button class="pill-btn primary" type="button" id="dashLoginBtn">Login / Create Account</button>
        </div>
      `;
      document.getElementById("dashLoginBtn").onclick = openAccountModal;
      return;
    }

    app.innerHTML = `<div class="dash-card">Loading your dashboard...</div>`;
    let orders = [];
    let addresses = [];
    try {
      const [oRes, aRes] = await Promise.all([api("/api/orders"), api("/api/addresses")]);
      orders = oRes.orders || [];
      addresses = aRes.addresses || [];
    } catch {
      // ignore
    }

    const totalSpent = orders.reduce((s, o) => s + Number(o.total || 0), 0);
    const ICON_USER = `<svg class="ico" viewBox="0 0 24 24"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>`;
    const ICON_ORD = `<svg class="ico" viewBox="0 0 24 24"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" x2="8" y1="13" y2="13"/><line x1="16" x2="8" y1="17" y2="17"/></svg>`;
    const ICON_PIN = `<svg class="ico" viewBox="0 0 24 24"><path d="M20 10c0 6-8 12-8 12s-8-6-8-12a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/></svg>`;
    const ICON_OUT = `<svg class="ico" viewBox="0 0 24 24"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" x2="9" y1="12" y2="12"/></svg>`;

    let mainHtml = "";
    if (dashTab === "overview") {
      mainHtml = `
        <div class="dash-kpis">
          <div class="dash-kpi"><small>Total Orders</small><strong>${orders.length}</strong></div>
          <div class="dash-kpi"><small>Total Spent</small><strong>₹${totalSpent}</strong></div>
          <div class="dash-kpi"><small>Saved Items</small><strong>${WISHLIST.size}</strong></div>
          <div class="dash-kpi"><small>Saved Addresses</small><strong>${addresses.length}</strong></div>
        </div>
        <div class="dash-card">
          <h3 style="margin-top:0">Recent Orders</h3>
          ${
            orders.length
              ? orders.slice(0, 4).map((o) => renderOrderSummaryCard(o)).join("")
              : `<p style="color:var(--muted)">No orders yet. <a href="#home" style="color:var(--primary);font-weight:700">Start shopping →</a></p>`
          }
        </div>
      `;
    } else if (dashTab === "orders") {
      mainHtml = `
        <div class="dash-card">
          <h3 style="margin-top:0">My Orders (${orders.length})</h3>
          ${orders.length ? orders.map((o) => renderOrderSummaryCard(o)).join("") : `<p style="color:var(--muted)">You haven't placed any orders yet.</p>`}
        </div>
      `;
    } else if (dashTab === "addresses") {
      mainHtml = `
        <div class="dash-card">
          <h3 style="margin-top:0">Add Delivery Address</h3>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <div class="fgroup"><label>Tag</label><select id="adTag"><option>Home</option><option>Work</option><option>Other</option></select></div>
            <div class="fgroup"><label>Full Name *</label><input id="adName" value="${esc(USER.name)}"></div>
            <div class="fgroup"><label>Phone *</label><input id="adPhone" value="${esc(USER.phone || "")}"></div>
            <div class="fgroup"><label>Pincode *</label><input id="adPin" value="411001"></div>
            <div class="fgroup" style="grid-column:1/-1"><label>Street / Society / Flat No. *</label><input id="adLine1" placeholder="e.g. Flat 302, Baner Road"></div>
            <div class="fgroup"><label>Area / City</label><input id="adCity" value="${esc(SELECTED_CITY)}"></div>
            <div class="fgroup"><label>Landmark</label><input id="adLand" placeholder="Optional"></div>
          </div>
          <button class="pill-btn primary" id="saveAddrBtn" type="button">Save Address</button>
        </div>
        <div class="dash-card">
          <h3 style="margin-top:0">Saved Addresses (${addresses.length})</h3>
          ${
            addresses.length
              ? addresses
                  .map(
                    (a) => `<div style="border:1px solid var(--border);border-radius:10px;padding:12px;margin-bottom:10px;display:flex;justify-content:space-between;align-items:center;gap:10px">
                      <div>
                        <span class="pcard-pack">${esc(a.tag)}</span>
                        <strong style="margin-left:6px">${esc(a.full_name)}</strong> (${esc(a.phone)})
                        <div style="font-size:13px;color:var(--muted);margin-top:4px">${esc(a.line1)}, ${esc(a.city)} - ${esc(a.pincode)}</div>
                      </div>
                      <button class="pill-btn" type="button" style="color:var(--danger)" onclick="window.__delAddr(${a.id})">Delete</button>
                    </div>`
                  )
                  .join("")
              : `<p style="color:var(--muted)">No saved addresses yet.</p>`
          }
        </div>
      `;
    } else if (dashTab === "wishlist") {
      const list = [...WISHLIST].map((s) => PM[s]).filter(Boolean);
      mainHtml = `
        <div class="dash-card">
          <h3 style="margin-top:0">My Saved List (${list.length})</h3>
          <div class="prod-grid">
            ${list.length ? list.map(renderProductCard).join("") : `<p style="color:var(--muted)">No saved items yet.</p>`}
          </div>
        </div>
      `;
    } else if (dashTab === "profile") {
      mainHtml = `
        <div class="dash-card" style="max-width:520px">
          <h3 style="margin-top:0">Profile Settings</h3>
          <div class="fgroup"><label>Full Name *</label><input id="profName" value="${esc(USER.name)}"></div>
          <div class="fgroup"><label>Mobile Number</label><input value="${esc(USER.phone || "")}" disabled></div>
          <div class="fgroup"><label>Email</label><input id="profEmail" type="email" value="${esc(USER.email || "")}" placeholder="you@example.com"></div>
          <button class="pill-btn primary" id="saveProfBtn" type="button">Update Profile</button>
        </div>
      `;
    }

    app.innerHTML = `
      <div class="dash-grid">
        <aside class="dash-side">
          <div class="dash-user">
            <strong>${esc(USER.name)}</strong>
            <small>${esc(USER.phone || USER.email || "")}</small>
          </div>
          <button class="dash-btn ${dashTab === "overview" ? "active" : ""}" data-dtab="overview" type="button">${ICON_USER} Overview</button>
          <button class="dash-btn ${dashTab === "orders" ? "active" : ""}" data-dtab="orders" type="button">${ICON_ORD} My Orders</button>
          <button class="dash-btn ${dashTab === "addresses" ? "active" : ""}" data-dtab="addresses" type="button">${ICON_PIN} Saved Addresses</button>
          <button class="dash-btn ${dashTab === "wishlist" ? "active" : ""}" data-dtab="wishlist" type="button">${ICON_HEART} Saved List (${WISHLIST.size})</button>
          <button class="dash-btn ${dashTab === "profile" ? "active" : ""}" data-dtab="profile" type="button">${ICON_USER} Profile</button>
          <button class="dash-btn" id="dashLogoutBtn" type="button" style="color:var(--danger);margin-top:8px">${ICON_OUT} Sign Out</button>
        </aside>
        <div>${mainHtml}</div>
      </div>
    `;

    document.querySelectorAll("[data-dtab]").forEach((b) => {
      b.onclick = () => {
        dashTab = b.dataset.dtab;
        renderAccountDashboard();
      };
    });

    document.getElementById("dashLogoutBtn").onclick = () => {
      USER_TOKEN = "";
      USER = null;
      localStorage.removeItem("ak_token");
      localStorage.removeItem("ak_user");
      updateAccountUI();
      toast("Signed out");
      location.hash = "#home";
    };

    const saveAddrBtn = document.getElementById("saveAddrBtn");
    if (saveAddrBtn) {
      saveAddrBtn.onclick = async () => {
        try {
          await api("/api/addresses", {
            method: "POST",
            body: JSON.stringify({
              tag: document.getElementById("adTag").value,
              full_name: document.getElementById("adName").value.trim(),
              phone: document.getElementById("adPhone").value.trim(),
              line1: document.getElementById("adLine1").value.trim(),
              city: document.getElementById("adCity").value.trim(),
              landmark: document.getElementById("adLand").value.trim(),
              pincode: document.getElementById("adPin").value.trim(),
            }),
          });
          toast("Address saved!");
          renderAccountDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    }

    const saveProfBtn = document.getElementById("saveProfBtn");
    if (saveProfBtn) {
      saveProfBtn.onclick = async () => {
        try {
          const res = await api("/api/auth/me", {
            method: "PUT",
            body: JSON.stringify({
              name: document.getElementById("profName").value.trim(),
              email: document.getElementById("profEmail").value.trim(),
            }),
          });
          USER = res.user;
          saveJson("ak_user", USER);
          updateAccountUI();
          toast("Profile updated!");
          renderAccountDashboard();
        } catch (err) {
          toast(err.message);
        }
      };
    }
  }

  function renderOrderSummaryCard(o) {
    return `
      <div style="border:1px solid var(--border);border-radius:12px;padding:14px;margin-bottom:10px">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:center">
          <div>
            <strong>Order #${esc(o.order_number)}</strong>
            <span class="pcard-pack" style="margin-left:8px;text-transform:uppercase">${esc(o.order_status)}</span>
          </div>
          <button class="pill-btn" type="button" style="padding:5px 12px;font-size:12px" onclick='window.__reorder(${JSON.stringify(o.items || []).replace(/'/g, "&#39;")})'>Reorder</button>
        </div>
        <small style="color:var(--muted)">${esc(o.created_at)} &bull; ${esc(o.payment_method)} &bull; Total: <b>₹${o.total}</b></small>
        <ul style="margin:8px 0 0;padding-left:18px;font-size:13px">
          ${(o.items || []).map((it) => `<li>${esc(it.name)} (${esc(it.variant || "Std")}) × ${it.qty} - ₹${it.price * it.qty}</li>`).join("")}
        </ul>
      </div>
    `;
  }

  /* ============ ACCOUNT / LOGIN & CITY PICKER ============ */
  function updateAccountUI() {
    document.getElementById("accountLabel").textContent = USER ? USER.name.split(" ")[0] : "Login";
  }

  function openAccountModal() {
    if (USER && USER_TOKEN) {
      location.hash = "#account";
      return;
    }
    location.hash = "#login";
  }

  /* ============ DEDICATED LOGIN PAGE (#login) ============ */
  let loginMode = "login"; // 'login' | 'register' | 'otp'

  const ICON_EYE = `<svg class="ico" viewBox="0 0 24 24"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>`;

  function renderLoginPage() {
    if (USER && USER_TOKEN) {
      location.hash = "#account";
      return;
    }
    const app = document.getElementById("app");
    const storeName = STORE?.name || "Jet Grocery Kart";

    app.innerHTML = `
      <div class="auth-page">
        <div class="auth-shell">
          <div class="auth-brand">
            <div>
              <img src="/images/logo.webp" alt="${esc(storeName)}" style="width:56px;height:56px;border-radius:12px;background:#fff;padding:4px">
              <h1>Welcome to ${esc(storeName)}</h1>
              <p>Fresh groceries, staples, pure oils, spices, dry fruits, and Ayurveda delivered same day.</p>
              <ul class="auth-perks">
                <li>${ICON_CHECK.replace('width:44px;height:44px;color:var(--primary)', 'width:18px;height:18px;color:#fff')} Same-day delivery &amp; Cash on Delivery</li>
                <li>${ICON_TRUCK} Free delivery on orders above ₹499</li>
                <li>${ICON_HEART} Save your monthly kirana list &amp; reorder in 1 click</li>
              </ul>
            </div>
            <div style="font-size:12px;color:rgba(255,255,255,0.75)">
              ${esc(STORE?.config?.address || "AT POST KORADGAON, KORADGAON, PATHARDI, AHMEDNAGAR - 414102")}<br>
              GST No: ${esc(STORE?.config?.gst_no || "27AOOPU0367C1ZQ")}
            </div>
          </div>

          <div class="auth-panel">
            <a href="#home" class="auth-back">← Back to ${esc(storeName)}</a>
            <h2 style="margin:0 0 14px;font-size:22px;font-weight:800">${loginMode === "register" ? "Create Your Account" : "Sign In to Your Account"}</h2>
            <div class="tab-pills">
              <button class="tab-pill ${loginMode === "login" ? "active" : ""}" data-lmode="login" type="button">Password Login</button>
              <button class="tab-pill ${loginMode === "register" ? "active" : ""}" data-lmode="register" type="button">Create Account</button>
              <button class="tab-pill ${loginMode === "otp" ? "active" : ""}" data-lmode="otp" type="button">Mobile OTP</button>
            </div>

            ${
              loginMode === "login"
                ? `
                <form id="pwLoginForm">
                  <div class="fgroup"><label>Mobile Number or Email *</label><input id="pwIdent" placeholder="Enter phone or email" required></div>
                  <div class="fgroup"><label>Password *</label>
                    <div class="pw-wrap">
                      <input id="pwPass" type="password" placeholder="Enter your password" required>
                      <button class="pw-toggle" type="button" onclick="window.__togglePw('pwPass')" title="Show/Hide Password">${ICON_EYE}</button>
                    </div>
                  </div>
                  <button class="pill-btn primary" type="submit" style="width:100%;justify-content:center;padding:12px;margin-top:8px">Sign In</button>
                </form>
              `
                : loginMode === "register"
                  ? `
                <form id="regForm">
                  <div class="fgroup"><label>Full Name *</label><input id="regName" placeholder="Your full name" required></div>
                  <div class="fgroup"><label>10-digit Mobile Number *</label><input id="regPhone" placeholder="e.g. 9876543210" required></div>
                  <div class="fgroup"><label>Email (optional)</label><input id="regEmail" type="email" placeholder="you@example.com"></div>
                  <div class="fgroup"><label>Password (min 4 characters) *</label>
                    <div class="pw-wrap">
                      <input id="regPass" type="password" placeholder="Create password" required>
                      <button class="pw-toggle" type="button" onclick="window.__togglePw('regPass')" title="Show/Hide Password">${ICON_EYE}</button>
                    </div>
                  </div>
                  <button class="pill-btn primary" type="submit" style="width:100%;justify-content:center;padding:12px;margin-top:8px">Create Account</button>
                </form>
              `
                  : `
                <div class="fgroup"><label>10-digit Mobile Number *</label><input id="otpPhone" placeholder="Enter 10-digit mobile number"></div>
                <div class="fgroup"><label>Your Name (for new customers)</label><input id="otpName" placeholder="Your name"></div>
                <div class="fgroup" id="otpCodeWrap" style="display:none"><label>6-digit OTP</label><input id="otpCode" placeholder="Enter OTP received via SMS"></div>
                <div id="recaptcha-container"></div>
                <div style="display:flex;gap:10px;margin-top:12px">
                  <button class="pill-btn primary" id="sendOtpBtn" type="button" style="flex:1;justify-content:center;padding:11px">Send OTP</button>
                  <button class="pill-btn primary" id="verifyOtpBtn" type="button" style="display:none;flex:1;justify-content:center;padding:11px">Verify &amp; Sign In</button>
                </div>
              `
            }
            <p id="authErrMsg" style="color:var(--danger);font-size:13px;margin:12px 0 0"></p>
          </div>
        </div>
      </div>
    `;

    document.querySelectorAll("[data-lmode]").forEach((b) => {
      b.onclick = () => {
        loginMode = b.dataset.lmode;
        renderLoginPage();
      };
    });

    const completeAuth = (res) => {
      USER_TOKEN = res.token;
      USER = res.user;
      localStorage.setItem("ak_token", USER_TOKEN);
      saveJson("ak_user", USER);
      updateAccountUI();
      toast(`Welcome, ${USER.name}!`);
      location.hash = "#account";
    };

    const showErr = (msg) => {
      const el = document.getElementById("authErrMsg");
      if (el) el.textContent = msg;
      toast(msg);
    };

    const pwForm = document.getElementById("pwLoginForm");
    if (pwForm) {
      pwForm.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/auth/login", {
            method: "POST",
            body: JSON.stringify({
              identifier: document.getElementById("pwIdent").value.trim(),
              password: document.getElementById("pwPass").value,
            }),
          });
          completeAuth(res);
        } catch (err) {
          showErr(err.message);
        }
      };
    }

    const regForm = document.getElementById("regForm");
    if (regForm) {
      regForm.onsubmit = async (e) => {
        e.preventDefault();
        try {
          const res = await api("/api/auth/register", {
            method: "POST",
            body: JSON.stringify({
              name: document.getElementById("regName").value.trim(),
              phone: document.getElementById("regPhone").value.trim(),
              email: document.getElementById("regEmail").value.trim(),
              password: document.getElementById("regPass").value,
            }),
          });
          completeAuth(res);
        } catch (err) {
          showErr(err.message);
        }
      };
    }

    const sendOtpBtn = document.getElementById("sendOtpBtn");
    if (sendOtpBtn) {
      let fbConfirmation = null;
      sendOtpBtn.onclick = async () => {
        try {
          const raw = document.getElementById("otpPhone").value.trim();
          const digits = raw.replace(/\D/g, "");
          if (digits.length < 10) throw new Error("Enter a valid 10-digit mobile number");
          const e164 = raw.startsWith("+") ? raw : `+91${digits.slice(-10)}`;

          if (FIREBASE_CFG?.enabled && window.firebase) {
            if (!window.firebase.apps.length) {
              window.firebase.initializeApp(FIREBASE_CFG.config);
            }
            if (!window.__fbVerifier) {
              window.__fbVerifier = new window.firebase.auth.RecaptchaVerifier("recaptcha-container", { size: "invisible" });
            }
            sendOtpBtn.disabled = true;
            sendOtpBtn.textContent = "Sending OTP...";
            fbConfirmation = await window.firebase.auth().signInWithPhoneNumber(e164, window.__fbVerifier);
          } else {
            await api("/api/auth/otp-request", { method: "POST", body: JSON.stringify({ phone: digits.slice(-10) }) });
          }

          document.getElementById("otpCodeWrap").style.display = "flex";
          sendOtpBtn.style.display = "none";
          document.getElementById("verifyOtpBtn").style.display = "inline-flex";
          toast("OTP sent to your mobile number");
        } catch (err) {
          sendOtpBtn.disabled = false;
          sendOtpBtn.textContent = "Send OTP";
          showErr(err.message);
        }
      };
      document.getElementById("verifyOtpBtn").onclick = async () => {
        try {
          const name = document.getElementById("otpName").value.trim();
          const otp = document.getElementById("otpCode").value.trim();
          if (fbConfirmation) {
            const cred = await fbConfirmation.confirm(otp);
            const idToken = await cred.user.getIdToken();
            const res = await api("/api/auth/firebase-phone", { method: "POST", body: JSON.stringify({ idToken, name }) });
            completeAuth(res);
          } else {
            const phone = document.getElementById("otpPhone").value.trim().replace(/\D/g, "").slice(-10);
            const res = await api("/api/auth/otp-verify", { method: "POST", body: JSON.stringify({ phone, name, otp }) });
            completeAuth(res);
          }
        } catch (err) {
          showErr(err.message);
        }
      };
    }
  }

  function renderInfoPage(route) {
    const app = document.getElementById("app");
    const storeName = STORE?.name || "Jet Grocery Kart";
    const addr = STORE?.config?.address || "AT POST KORADGAON, KORADGAON, PATHARDI, AHMEDNAGAR - 414102";
    const gst = STORE?.config?.gst_no || "27AOOPU0367C1ZQ";
    const phone = STORE?.config?.support_phone || "+91 98765 43210";

    if (route === "delivery") {
      app.innerHTML = `
        <div class="dash-card">
          <h1>Delivery &amp; Returns - Pune &amp; Nearby Areas</h1>
          <p>We offer same-day delivery across Pune, Pimpri-Chinchwad, Wakad, Hinjewadi, Baner, Kothrud, Hadapsar, and Viman Nagar.</p>
          <ul>
            <li>Free delivery on orders above ₹499 (₹25 standard fee below ₹499).</li>
            <li>Cash on Delivery (COD) and UPI on Delivery supported.</li>
            <li>Easy doorstep returns/replacements for damaged or expired items within 24 hours.</li>
          </ul>
        </div>
      `;
    } else if (route === "faq") {
      app.innerHTML = `
        <div class="dash-card">
          <h1>Contact &amp; FAQ</h1>
          <p><strong>Store:</strong> ${esc(storeName)}</p>
          <p><strong>Address:</strong> ${esc(addr)}</p>
          <p><strong>GST No:</strong> ${esc(gst)}</p>
          <p><strong>Hours:</strong> 9 AM – 8 PM · all 7 days</p>
          <p><strong>Phone:</strong> ${esc(phone)}</p>
        </div>
      `;
    } else {
      app.innerHTML = `
        <div class="dash-card">
          <h1>About ${esc(storeName)}</h1>
          <p>${esc(storeName)} brings everyday groceries, staples, pure oils &amp; ghee, spices, dry fruits, personal care, and Ayurvedic essentials straight to your home with transparent pricing and same-day dispatch.</p>
          <p><strong>Registered Address:</strong> ${esc(addr)}<br><strong>GSTIN:</strong> ${esc(gst)}</p>
        </div>
      `;
    }
  }

  function detectUserLocation(showFeedback = false) {
    if (!navigator.geolocation) {
      if (showFeedback) toast("Geolocation is not supported by your browser");
      return;
    }
    if (showFeedback) toast("Detecting your location...");
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const { latitude, longitude } = pos.coords;
          const res = await fetch(
            `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${latitude}&longitude=${longitude}&localityLanguage=en`
          );
          const geo = await res.json();
          const detectedCity = geo.city || geo.locality || geo.principalSubdivision || "Location Enabled";
          SELECTED_CITY = detectedCity;
          localStorage.setItem("ak_city", detectedCity);
          document.getElementById("cityLabel").textContent = detectedCity;
          if (showFeedback) toast(`Location updated: ${detectedCity}`);
        } catch {
          if (showFeedback) toast("Could not determine city from location.");
        }
      },
      () => {
        if (SELECTED_CITY === "Detecting...") {
          SELECTED_CITY = "Enable Location";
          document.getElementById("cityLabel").textContent = "Enable Location";
        }
        if (showFeedback) toast("Location is blocked. Please allow Location in browser site settings.");
      },
      { timeout: 10000 }
    );
  }

  function openCityModal() {
    detectUserLocation(true);
  }

  function openModal() {
    document.getElementById("modalBg").classList.add("open");
  }
  function closeModal() {
    document.getElementById("modalBg").classList.remove("open");
  }

  /* ============ VOICE SEARCH ============ */
  function setupVoiceSearch() {
    const micBtn = document.getElementById("micBtn");
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      micBtn.style.display = "none";
      return;
    }
    micBtn.onclick = () => {
      const rec = new SpeechRec();
      rec.lang = "en-IN";
      micBtn.classList.add("listening");
      rec.onresult = (e) => {
        const text = e.results[0][0].transcript;
        document.getElementById("searchInput").value = text;
        location.hash = "#search";
        renderSearchPage();
      };
      rec.onend = () => micBtn.classList.remove("listening");
      rec.onerror = () => micBtn.classList.remove("listening");
      rec.start();
    };
  }

  /* ============ GLOBAL HOOKS & EVENTS ============ */
  window.__openProduct = (slug) => {
    location.hash = `#p:${slug}`;
  };
  window.__addProduct = (slug) => {
    const p = PM[slug];
    if (!p) return;
    addToCart({
      type: "product",
      slug: p.slug,
      name: p.name,
      variant: p.pack_size || "Standard",
      price: p.price,
      image: (p.images && p.images[0]) || "",
    });
  };
  window.__addCombo = (slug) => {
    const cb = COMBOS.find((c) => c.slug === slug);
    if (!cb) return;
    addToCart({
      type: "combo",
      slug: cb.slug,
      name: cb.name,
      variant: "Combo Kit",
      price: cb.price,
      image: cb.image || "",
    });
  };
  window.__changeQty = changeQty;
  window.__toggleWish = async (slug) => {
    if (WISHLIST.has(slug)) WISHLIST.delete(slug);
    else WISHLIST.add(slug);
    saveJson("ak_wishlist", [...WISHLIST]);
    if (USER_TOKEN) {
      api("/api/wishlist/toggle", { method: "POST", body: JSON.stringify({ slug }) }).catch(() => {});
    }
    renderRouteKeepScroll();
  };
  window.__doSearch = (q) => {
    document.getElementById("searchInput").value = q;
    location.hash = "#search";
    renderSearchPage();
  };
  window.__quickCoupon = (code) => {
    const subtotal = CART.reduce((s, c) => s + c.price * c.qty, 0);
    applyCouponCode(code, subtotal);
  };
  window.__pickCity = (c) => {
    SELECTED_CITY = c;
    localStorage.setItem("ak_city", c);
    document.getElementById("cityLabel").textContent = `${c} ▾`;
    closeModal();
    toast(`Delivery city set to ${c}`);
  };
  window.__closeModal = closeModal;
  window.__togglePw = (id) => {
    const el = document.getElementById(id);
    if (el) el.type = el.type === "password" ? "text" : "password";
  };
  window.__delAddr = async (id) => {
    await api(`/api/addresses/${id}`, { method: "DELETE" });
    toast("Address deleted");
    renderAccountDashboard();
  };
  window.__reorder = (items) => {
    (items || []).forEach((it) => {
      for (let i = 0; i < (it.qty || 1); i++) addToCart(it);
    });
    openCartDrawer();
  };

  window.addEventListener("hashchange", renderRoute);
  document.getElementById("cartBtn").onclick = openCartDrawer;
  document.getElementById("bnavCart").onclick = openCartDrawer;
  document.getElementById("closeDrawerBtn").onclick = closeCartDrawer;
  document.getElementById("cartDrawerBg").onclick = (e) => {
    if (e.target.id === "cartDrawerBg") closeCartDrawer();
  };
  document.getElementById("closeModalBtn").onclick = closeModal;
  document.getElementById("modalBg").onclick = (e) => {
    if (e.target.id === "modalBg") closeModal();
  };
  document.getElementById("accountBtn").onclick = openAccountModal;
  document.getElementById("locBtn").onclick = openCityModal;
  document.querySelectorAll("#bnav button[data-route]").forEach((btn) => {
    btn.onclick = () => (location.hash = `#${btn.dataset.route}`);
  });

  let searchDebounce = null;
  document.getElementById("searchInput").addEventListener("input", () => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => {
      if (getRoute() !== "search") location.hash = "#search";
      else renderSearchPage();
    }, 220);
  });

  setupVoiceSearch();
  boot();
})();
