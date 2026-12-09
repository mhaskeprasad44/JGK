/* ApkaKirana Multi-Store Admin Dashboard */
"use strict";

(function () {
  let TOKEN = localStorage.getItem("ak_adm_token") || "";
  let ACTIVE_STORE = localStorage.getItem("ak_adm_store") || "jetgrocerykart";
  let ACTIVE_TAB = "overview";
  let STORES = [];
  let STATS = null;

  let prodState = { q: "", category: "", page: 1 };
  let orderState = { q: "", status: "" };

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

  function openModal(html) {
    document.getElementById("admModalBody").innerHTML = html;
    document.getElementById("admModalBg").classList.add("open");
  }
  function closeModal() {
    document.getElementById("admModalBg").classList.remove("open");
  }

  async function api(path, opts = {}) {
    const headers = {
      "Content-Type": "application/json",
      "X-Store-Slug": ACTIVE_STORE,
      ...(opts.headers || {}),
    };
    if (TOKEN) headers["Authorization"] = `Bearer ${TOKEN}`;
    const res = await fetch(path, { ...opts, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
    return data;
  }

  async function init() {
    if (!TOKEN) {
      document.getElementById("loginScreen").style.display = "grid";
      document.getElementById("admShell").style.display = "none";
      return;
    }
    try {
      const storesRes = await api("/api/admin/stores");
      STORES = storesRes.stores || [];
      const sel = document.getElementById("storeSwitch");
      sel.innerHTML = STORES.map(
        (s) => `<option value="${esc(s.slug)}" ${s.slug === ACTIVE_STORE ? "selected" : ""}>${esc(s.name)} (${esc(s.domain || s.slug)})</option>`
      ).join("");

      document.getElementById("loginScreen").style.display = "none";
      document.getElementById("admShell").style.display = "flex";
      await renderTab();
    } catch {
      TOKEN = "";
      localStorage.removeItem("ak_adm_token");
      init();
    }
  }

  const TAB_TITLES = {
    overview: "Dashboard Overview",
    orders: "Orders Management",
    products: "Products & Inventory",
    categories: "Store Categories",
    marketing: "Hero Banners & Ration Kits",
    coupons: "Discount Coupons",
    customers: "Customers Directory",
    settings: "Store Settings & Delivery",
  };

  function downloadCsv(filename, headers, rows) {
    const csvCell = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const lines = [headers.map(csvCell).join(","), ...rows.map((r) => r.map(csvCell).join(","))];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
  }

  async function renderTab() {
    document.querySelectorAll("#sbNav .sb-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === ACTIVE_TAB);
    });
    document.getElementById("pageTitle").textContent = TAB_TITLES[ACTIVE_TAB] || "Dashboard";
    const box = document.getElementById("tabContent");
    box.innerHTML = `<div class="card">Loading...</div>`;

    if (ACTIVE_TAB === "overview") await renderOverview(box);
    else if (ACTIVE_TAB === "orders") await renderOrders(box);
    else if (ACTIVE_TAB === "products") await renderProducts(box);
    else if (ACTIVE_TAB === "categories") await renderCategories(box);
    else if (ACTIVE_TAB === "marketing") await renderMarketing(box);
    else if (ACTIVE_TAB === "coupons") await renderCoupons(box);
    else if (ACTIVE_TAB === "customers") await renderCustomers(box);
    else if (ACTIVE_TAB === "settings") await renderSettings(box);
  }

  /* ============ OVERVIEW ============ */
  async function renderOverview(box) {
    STATS = await api("/api/admin/stats");
    const sb = STATS.status_breakdown || {};
    const statuses = ["placed", "confirmed", "packed", "out_for_delivery", "delivered", "cancelled"];

    box.innerHTML = `
      <div class="stat-grid">
        <div class="stat-card"><small>Total Revenue</small><strong>₹${STATS.revenue}</strong></div>
        <div class="stat-card"><small>Total Orders</small><strong>${STATS.orders}</strong></div>
        <div class="stat-card"><small>Active Products</small><strong>${STATS.products}</strong></div>
        <div class="stat-card"><small>Categories</small><strong>${STATS.categories}</strong></div>
        <div class="stat-card"><small>Customers</small><strong>${STATS.customers}</strong></div>
        <div class="stat-card"><small>Low Stock Alerts</small><strong style="color:${STATS.low_stock_count ? "#dc2626" : "var(--primary)"}">${STATS.low_stock_count || 0}</strong></div>
      </div>

      <div class="card">
        <h3>Order Status Pipeline</h3>
        <div style="display:flex;flex-wrap:wrap;gap:10px">
          ${statuses
            .map(
              (s) => `
            <div style="background:#f8faf9;border:1px solid var(--border);border-radius:10px;padding:10px 16px;min-width:130px">
              <div style="font-size:11.5px;text-transform:uppercase;color:var(--muted);font-weight:700">${esc(s.replace(/_/g, " "))}</div>
              <div style="font-size:20px;font-weight:800;margin-top:4px">${sb[s] || 0}</div>
            </div>
          `
            )
            .join("")}
        </div>
      </div>

      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h3 style="margin:0">Recent Orders</h3>
          <button class="btn sm" type="button" onclick="window.__goTab('orders')">View All Orders →</button>
        </div>
        ${
          STATS.recent_orders && STATS.recent_orders.length
            ? `<div class="tbl-wrap"><table>
                <thead><tr><th>Order #</th><th>Customer</th><th>Total</th><th>Payment</th><th>Status</th><th>Date</th></tr></thead>
                <tbody>
                  ${STATS.recent_orders
                    .map(
                      (o) => `<tr>
                        <td><b>${esc(o.order_number)}</b></td>
                        <td>${esc(o.customer_name)}<br><small>${esc(o.customer_phone)}</small></td>
                        <td><b>₹${o.total}</b></td>
                        <td>${esc(o.payment_method)}</td>
                        <td><span class="badge">${esc(o.order_status)}</span></td>
                        <td><small>${esc(o.created_at)}</small></td>
                      </tr>`
                    )
                    .join("")}
                </tbody>
              </table></div>`
            : `<p style="color:var(--muted);margin:0">No orders placed yet for this store.</p>`
        }
      <div class="card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h3 style="margin:0">Low Stock Alerts (≤ 10 qty)</h3>
          <button class="btn sm" type="button" onclick="window.__goTab('products')">Manage Inventory →</button>
        </div>
        ${
          STATS.low_stock_products && STATS.low_stock_products.length
            ? `<div class="tbl-wrap"><table>
                <thead><tr><th>Product</th><th>Pack</th><th>Price</th><th>Stock Left</th></tr></thead>
                <tbody>
                  ${STATS.low_stock_products
                    .map((lp) => `<tr><td><b>${esc(lp.name)}</b></td><td>${esc(lp.pack_size || ", ")}</td><td>₹${lp.price}</td><td><span class="badge danger">${lp.stock_qty}</span></td></tr>`)
                    .join("")}
                </tbody>
              </table></div>`
            : `<p style="color:var(--muted);margin:0">All products have healthy stock levels.</p>`
        }
      </div>
    `;
  }

  /* ============ ORDERS ============ */
  async function renderOrders(box) {
    const data = await api("/api/admin/orders");
    let orders = data.orders || [];
    if (orderState.status) orders = orders.filter((o) => o.order_status === orderState.status);
    if (orderState.q) {
      const q = orderState.q.toLowerCase();
      orders = orders.filter(
        (o) =>
          o.order_number.toLowerCase().includes(q) ||
          o.customer_name.toLowerCase().includes(q) ||
          o.customer_phone.toLowerCase().includes(q)
      );
    }
    const statuses = ["placed", "confirmed", "packed", "out_for_delivery", "delivered", "cancelled"];
    const payStatuses = ["pending", "paid", "refunded"];

    box.innerHTML = `
      <div class="toolbar">
        <input id="ordQ" class="inp" value="${esc(orderState.q)}" placeholder="Search order #, customer, phone..." style="min-width:240px;flex:1">
        <select id="ordStatusF" class="inp">
          <option value="">All Statuses</option>
          ${statuses.map((s) => `<option value="${s}" ${orderState.status === s ? "selected" : ""}>${s}</option>`).join("")}
        </select>
        <button class="btn" id="ordFilterBtn" type="button">Filter</button>
        <button class="btn" id="ordCsvBtn" type="button">Export CSV</button>
      </div>
      ${
        orders.length
          ? `<div class="tbl-wrap"><table>
              <thead><tr><th>Order #</th><th>Customer</th><th>Items</th><th>Total</th><th>Payment</th><th>Order Status</th><th>Details</th></tr></thead>
              <tbody>
                ${orders
                  .map(
                    (o) => `<tr>
                      <td><b>${esc(o.order_number)}</b><br><small>${esc(o.created_at)}</small></td>
                      <td>${esc(o.customer_name)}<br><small>${esc(o.customer_phone)}</small></td>
                      <td>${(o.items || []).length} items</td>
                      <td><b>₹${o.total}</b></td>
                      <td>
                        <div>${esc(o.payment_method)}</div>
                        <select class="inp" style="padding:3px 6px;font-size:11.5px;margin-top:3px" onchange="window.__setPayStatus(${o.id}, this.value)">
                          ${payStatuses.map((ps) => `<option value="${ps}" ${o.payment_status === ps ? "selected" : ""}>${ps}</option>`).join("")}
                        </select>
                      </td>
                      <td>
                        <select class="inp" style="padding:5px 8px" onchange="window.__setOrderStatus(${o.id}, this.value)">
                          ${statuses.map((s) => `<option value="${s}" ${o.order_status === s ? "selected" : ""}>${s}</option>`).join("")}
                        </select>
                      </td>
                      <td><button class="btn sm" type="button" onclick='window.__viewOrder(${JSON.stringify(o).replace(/'/g, "&#39;")})'>View</button></td>
                    </tr>`
                  )
                  .join("")}
              </tbody>
            </table></div>`
          : `<div class="card">No matching orders found.</div>`
      }
    `;

    document.getElementById("ordFilterBtn").onclick = () => {
      orderState.q = document.getElementById("ordQ").value.trim();
      orderState.status = document.getElementById("ordStatusF").value;
      renderOrders(box);
    };
    document.getElementById("ordCsvBtn").onclick = () => {
      downloadCsv(
        `orders-${ACTIVE_STORE}.csv`,
        ["Order #", "Customer", "Phone", "City", "Pincode", "Subtotal", "Discount", "Delivery", "Total", "Payment", "Pay Status", "Order Status", "Date"],
        orders.map((o) => [
          o.order_number,
          o.customer_name,
          o.customer_phone,
          o.address?.city || "",
          o.address?.pincode || "",
          o.subtotal,
          o.discount,
          o.delivery_fee,
          o.total,
          o.payment_method,
          o.payment_status,
          o.order_status,
          o.created_at,
        ])
      );
    };
  }

  window.__viewOrder = (o) => {
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px">
        <h3 style="margin:0">Order ${esc(o.order_number)}</h3>
        <div style="display:flex;gap:8px">
          <button class="btn sm" type="button" onclick="window.print()">Print Invoice</button>
          <button class="btn sm" type="button" onclick="window.__closeModal()">Close</button>
        </div>
      </div>
      <p><b>Customer:</b> ${esc(o.customer_name)} (${esc(o.customer_phone)})</p>
      <p><b>Address:</b> ${esc(o.address?.line1 || "")}, ${esc(o.address?.city || "")} - ${esc(o.address?.pincode || "")}</p>
      <p><b>Payment:</b> ${esc(o.payment_method)} &bull; <b>Status:</b> <span class="badge">${esc(o.order_status)}</span></p>
      <div class="tbl-wrap" style="margin:12px 0"><table>
        <thead><tr><th>Item</th><th>Variant</th><th>Qty</th><th>Amount</th></tr></thead>
        <tbody>
          ${(o.items || []).map((it) => `<tr><td>${esc(it.name)}</td><td>${esc(it.variant || "Std")}</td><td>${it.qty}</td><td>₹${it.price * it.qty}</td></tr>`).join("")}
        </tbody>
      </table></div>
      <p style="text-align:right">Subtotal: ₹${o.subtotal} &bull; Discount: -₹${o.discount} &bull; Delivery: ₹${o.delivery_fee}<br><strong style="font-size:17px">Total: ₹${o.total}</strong></p>
    `);
  };

  /* ============ PRODUCTS ============ */
  async function renderProducts(box) {
    const [data, catsRes] = await Promise.all([
      api(`/api/products?limit=30&page=${prodState.page}&q=${encodeURIComponent(prodState.q)}&category=${encodeURIComponent(prodState.category)}`),
      api("/api/admin/categories"),
    ]);
    const cats = catsRes.categories || [];
    const totalPages = Math.max(1, Math.ceil((data.total || 0) / 30));

    box.innerHTML = `
      <div class="toolbar">
        <input id="admProdQ" class="inp" value="${esc(prodState.q)}" placeholder="Search products by name, Hindi name, brand..." style="flex:1;min-width:220px">
        <select id="admProdCat" class="inp">
          <option value="">All Categories</option>
          ${cats.map((c) => `<option value="${esc(c.slug)}" ${prodState.category === c.slug ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
        </select>
        <button class="btn" id="admProdSearchBtn" type="button">Search</button>
        <button class="btn" id="admProdCsvBtn" type="button">Export CSV</button>
        <button class="btn primary" id="openNewProdBtn" type="button">+ Add Product</button>
      </div>

      <div class="tbl-wrap"><table>
        <thead><tr><th>Product</th><th>Category</th><th>Price</th><th>MRP</th><th>Stock</th><th>Actions</th></tr></thead>
        <tbody>
          ${data.products
            .map(
              (p) => `<tr>
                <td>
                  <div style="display:flex;align-items:center;gap:10px">
                    <img src="${esc((p.images && p.images[0]) || "")}" alt="" style="width:38px;height:38px;object-fit:contain;border-radius:6px;background:#f8faf9">
                    <div><b>${esc(p.name)}</b><br><small style="color:var(--muted)">${esc(p.brand || ", ")} &bull; ${esc(p.pack_size || "Std")}</small></div>
                  </div>
                </td>
                <td>${esc(p.category)}</td>
                <td><b>₹${p.price}</b></td>
                <td>${p.mrp ? `₹${p.mrp}` : ", "}</td>
                <td>${p.stock_qty ?? 100}</td>
                <td>
                  <div style="display:flex;gap:6px">
                    <button class="btn sm" type="button" onclick='window.__editProd(${JSON.stringify(p).replace(/'/g, "&#39;")})'>Edit</button>
                    <button class="btn sm danger" type="button" onclick="window.__delProd(${p.id})">Delete</button>
                  </div>
                </td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table></div>

      <div class="toolbar" style="margin-top:14px;justify-content:space-between">
        <span style="font-size:13px;color:var(--muted)">Showing page ${prodState.page} of ${totalPages} (${data.total} products)</span>
        <div style="display:flex;gap:8px">
          <button class="btn sm" ${prodState.page <= 1 ? "disabled" : ""} id="prevProdPg">← Prev</button>
          <button class="btn sm" ${prodState.page >= totalPages ? "disabled" : ""} id="nextProdPg">Next →</button>
        </div>
      </div>
    `;

    document.getElementById("admProdSearchBtn").onclick = () => {
      prodState.q = document.getElementById("admProdQ").value.trim();
      prodState.category = document.getElementById("admProdCat").value;
      prodState.page = 1;
      renderProducts(box);
    };
    document.getElementById("prevProdPg").onclick = () => {
      if (prodState.page > 1) { prodState.page--; renderProducts(box); }
    };
    document.getElementById("nextProdPg").onclick = () => {
      if (prodState.page < totalPages) { prodState.page++; renderProducts(box); }
    };
    document.getElementById("openNewProdBtn").onclick = () => openProductEditor(null, cats);
    document.getElementById("admProdCsvBtn").onclick = () => {
      downloadCsv(
        `products-${ACTIVE_STORE}-p${prodState.page}.csv`,
        ["ID", "Slug", "Name", "Brand", "Category", "Price", "MRP", "Pack Size", "Stock"],
        data.products.map((p) => [p.id, p.slug, p.name, p.brand, p.category, p.price, p.mrp || "", p.pack_size, p.stock_qty])
      );
    };
    window.__editProd = (p) => openProductEditor(p, cats);
  }

  function openProductEditor(p, cats) {
    const isEdit = !!p;
    openModal(`
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
        <h3 style="margin:0">${isEdit ? "Edit Product" : "Add New Product"}</h3>
        <button class="btn sm" type="button" onclick="window.__closeModal()">Close</button>
      </div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
        <div class="fgroup"><label>Product Name *</label><input id="peName" value="${esc(p?.name || "")}"></div>
        <div class="fgroup"><label>Hindi Name</label><input id="peHindi" value="${esc(p?.hindi_name || "")}"></div>
        <div class="fgroup"><label>Brand</label><input id="peBrand" value="${esc(p?.brand || "")}"></div>
        <div class="fgroup"><label>Category</label>
          <select id="peCat">
            ${cats.map((c) => `<option value="${esc(c.slug)}" ${p?.category_slug === c.slug ? "selected" : ""}>${esc(c.name)}</option>`).join("")}
          </select>
        </div>
        <div class="fgroup"><label>Selling Price (₹) *</label><input id="pePrice" type="number" value="${p?.price ?? ""}"></div>
        <div class="fgroup"><label>MRP (₹)</label><input id="peMrp" type="number" value="${p?.mrp ?? ""}"></div>
        <div class="fgroup"><label>Pack Size</label><input id="pePack" value="${esc(p?.pack_size || "")}"></div>
        <div class="fgroup"><label>Stock Qty</label><input id="peStock" type="number" value="${p?.stock_qty ?? 100}"></div>
      </div>
      <div class="fgroup"><label>Description</label><textarea id="peDesc" rows="3">${esc(p?.description || "")}</textarea></div>
      <div style="display:flex;gap:16px;margin-bottom:14px;font-size:13px">
        <label><input type="checkbox" id="peFeat" ${p?.is_featured ? "checked" : ""}> Featured on Home</label>
        <label><input type="checkbox" id="peDeal" ${p?.is_deal ? "checked" : ""}> Highlight as Deal</label>
      </div>
      <button class="btn primary" id="saveProdModalBtn" type="button" style="width:100%;justify-content:center">
        ${isEdit ? "Save Changes" : "Create Product"}
      </button>
    `);

    document.getElementById("saveProdModalBtn").onclick = async () => {
      const catSel = document.getElementById("peCat");
      const payload = {
        name: document.getElementById("peName").value.trim(),
        hindi_name: document.getElementById("peHindi").value.trim(),
        brand: document.getElementById("peBrand").value.trim(),
        category_slug: catSel.value,
        category: catSel.options[catSel.selectedIndex].text,
        price: Number(document.getElementById("pePrice").value),
        mrp: document.getElementById("peMrp").value ? Number(document.getElementById("peMrp").value) : null,
        pack_size: document.getElementById("pePack").value.trim(),
        stock_qty: Number(document.getElementById("peStock").value || 100),
        description: document.getElementById("peDesc").value.trim(),
        is_featured: document.getElementById("peFeat").checked,
        is_deal: document.getElementById("peDeal").checked,
      };
      try {
        if (isEdit) await api(`/api/admin/products/${p.id}`, { method: "PUT", body: JSON.stringify(payload) });
        else await api("/api/admin/products", { method: "POST", body: JSON.stringify(payload) });
        closeModal();
        toast(isEdit ? "Product updated" : "Product created");
        renderTab();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* ============ CATEGORIES ============ */
  async function renderCategories(box) {
    const data = await api("/api/admin/categories");
    const cats = data.categories || [];
    box.innerHTML = `
      <div class="card">
        <h3>Add Category</h3>
        <div class="toolbar" style="margin-bottom:0">
          <input id="ncName" class="inp" placeholder="Category Name *">
          <input id="ncDesc" class="inp" placeholder="Short description" style="flex:1">
          <button class="btn primary" id="addCatBtn" type="button">+ Add Category</button>
        </div>
      </div>
      <div class="tbl-wrap"><table>
        <thead><tr><th>Slug</th><th>Name</th><th>Products</th><th>Description</th></tr></thead>
        <tbody>
          ${cats.map((c) => `<tr><td><code>${esc(c.slug)}</code></td><td><b>${esc(c.name)}</b></td><td><span class="badge">${c.product_count}</span></td><td><small>${esc(c.description)}</small></td></tr>`).join("")}
        </tbody>
      </table></div>
    `;
    document.getElementById("addCatBtn").onclick = async () => {
      try {
        await api("/api/admin/categories", {
          method: "POST",
          body: JSON.stringify({ name: document.getElementById("ncName").value, description: document.getElementById("ncDesc").value }),
        });
        toast("Category added");
        renderTab();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* ============ BANNERS & KITS ============ */
  async function renderMarketing(box) {
    const [bRes, cRes] = await Promise.all([api("/api/admin/banners"), api("/api/admin/combos")]);
    box.innerHTML = `
      <div class="card">
        <h3>Hero Banners</h3>
        <div class="toolbar">
          <input id="nbTitle" class="inp" placeholder="Banner Title *">
          <input id="nbSub" class="inp" placeholder="Subtitle" style="flex:1">
          <input id="nbImg" class="inp" placeholder="Image URL (/images/banner-1.webp)">
          <button class="btn primary" id="addBanBtn" type="button">+ Add Banner</button>
        </div>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Preview</th><th>Title</th><th>CTA</th><th>Action</th></tr></thead>
          <tbody>
            ${(bRes.banners || [])
              .map(
                (b) => `<tr>
                  <td>${b.image ? `<img src="${esc(b.image)}" style="width:90px;height:48px;object-fit:cover;border-radius:6px">` : `<span class="badge">${esc(b.bg_color)}</span>`}</td>
                  <td><b>${esc(b.title)}</b><br><small>${esc(b.subtitle)}</small></td>
                  <td>${esc(b.cta_text)}</td>
                  <td><button class="btn sm danger" type="button" onclick="window.__delBanner(${b.id})">Delete</button></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>
      </div>

      <div class="card">
        <h3>Monthly Ration Kits &amp; Combos</h3>
        <div class="tbl-wrap"><table>
          <thead><tr><th>Kit Name</th><th>Price</th><th>MRP</th><th>Items</th><th>Action</th></tr></thead>
          <tbody>
            ${(cRes.combos || [])
              .map(
                (cb) => `<tr>
                  <td><b>${esc(cb.name)}</b><br><small>${esc(cb.tagline)}</small></td>
                  <td><b>₹${cb.price}</b></td>
                  <td>${cb.mrp ? `₹${cb.mrp}` : ", "}</td>
                  <td>${(cb.items || []).length} items</td>
                  <td><button class="btn sm danger" type="button" onclick="window.__delCombo(${cb.id})">Delete</button></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>
      </div>
    `;

    document.getElementById("addBanBtn").onclick = async () => {
      try {
        await api("/api/admin/banners", {
          method: "POST",
          body: JSON.stringify({
            title: document.getElementById("nbTitle").value,
            subtitle: document.getElementById("nbSub").value,
            image: document.getElementById("nbImg").value,
          }),
        });
        toast("Banner added");
        renderTab();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* ============ COUPONS ============ */
  async function renderCoupons(box) {
    const data = await api("/api/admin/coupons");
    box.innerHTML = `
      <div class="card">
        <h3>Create Discount Coupon</h3>
        <div class="toolbar" style="margin-bottom:0">
          <input id="cpCode" class="inp" placeholder="CODE (e.g. PUNE50)">
          <input id="cpTitle" class="inp" placeholder="Description" style="flex:1">
          <select id="cpType" class="inp"><option value="flat">Flat ₹</option><option value="percent">Percent %</option></select>
          <input id="cpVal" class="inp" type="number" placeholder="Value" style="width:90px">
          <input id="cpMin" class="inp" type="number" placeholder="Min Order" style="width:110px">
          <button class="btn primary" id="addCpBtn" type="button">+ Add Coupon</button>
        </div>
      </div>
      <div class="tbl-wrap"><table>
        <thead><tr><th>Code</th><th>Title</th><th>Discount</th><th>Min Order</th><th>Action</th></tr></thead>
        <tbody>
          ${(data.coupons || [])
            .map(
              (c) => `<tr>
                <td><b>${esc(c.code)}</b></td>
                <td>${esc(c.title)}</td>
                <td><span class="badge">${c.discount_type === "percent" ? `${c.discount_value}%` : `₹${c.discount_value}`}</span></td>
                <td>₹${c.min_order}</td>
                <td><button class="btn sm danger" type="button" onclick="window.__delCoupon(${c.id})">Delete</button></td>
              </tr>`
            )
            .join("")}
        </tbody>
      </table></div>
    `;
    document.getElementById("addCpBtn").onclick = async () => {
      try {
        await api("/api/admin/coupons", {
          method: "POST",
          body: JSON.stringify({
            code: document.getElementById("cpCode").value,
            title: document.getElementById("cpTitle").value,
            discount_type: document.getElementById("cpType").value,
            discount_value: Number(document.getElementById("cpVal").value),
            min_order: Number(document.getElementById("cpMin").value || 0),
          }),
        });
        toast("Coupon created");
        renderTab();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* ============ CUSTOMERS ============ */
  async function renderCustomers(box) {
    const data = await api("/api/admin/customers");
    const customers = data.customers || [];
    box.innerHTML = customers.length
      ? `<div class="tbl-wrap"><table>
          <thead><tr><th>Customer</th><th>Phone</th><th>Email</th><th>Type</th><th>Orders</th><th>Total Spent</th><th>Last Activity</th></tr></thead>
          <tbody>
            ${customers
              .map(
                (c) => `<tr>
                  <td><b>${esc(c.name)}</b></td>
                  <td>${esc(c.phone || ", ")}</td>
                  <td>${esc(c.email || ", ")}</td>
                  <td><span class="badge">${c.registered ? "Registered" : "Guest"}</span></td>
                  <td>${c.order_count}</td>
                  <td><b>₹${c.total_spent}</b></td>
                  <td><small>${esc(c.last_order_at || c.created_at)}</small></td>
                </tr>`
              )
              .join("")}
          </tbody>
        </table></div>`
      : `<div class="card">No customers yet. Customers appear here automatically after sign-up or placing an order.</div>`;
  }

  /* ============ STORE SETTINGS ============ */
  async function renderSettings(box) {
    const active = STORES.find((s) => s.slug === ACTIVE_STORE) || STORES[0];
    const cfg = active?.config || {};
    const thm = active?.theme || {};

    box.innerHTML = `
      <div class="card" style="max-width:760px">
        <h3>Storefront &amp; Delivery Configuration (${esc(active?.slug || ACTIVE_STORE)})</h3>
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
          <div class="fgroup"><label>Store Name</label><input id="stName" value="${esc(active?.name || "")}"></div>
          <div class="fgroup"><label>Domain</label><input id="stDomain" value="${esc(active?.domain || "")}" placeholder="e.g. apkakirana.com"></div>
          <div class="fgroup" style="grid-column:1/-1"><label>Tagline</label><input id="stTag" value="${esc(active?.tagline || "")}"></div>
          <div class="fgroup"><label>Primary Theme Color</label><input id="stColor" type="color" value="${esc(thm.primary || "#0B5D3B")}" style="height:40px;padding:4px"></div>
          <div class="fgroup"><label>Free Delivery Above (₹)</label><input id="stFree" type="number" value="${cfg.free_delivery_above ?? 499}"></div>
          <div class="fgroup"><label>Base Delivery Fee (₹)</label><input id="stFee" type="number" value="${cfg.delivery_fee ?? 25}"></div>
          <div class="fgroup"><label>Support Phone</label><input id="stPhone" value="${esc(cfg.support_phone || "")}"></div>
          <div class="fgroup" style="grid-column:1/-1"><label>Support Email</label><input id="stEmail" value="${esc(cfg.support_email || "")}"></div>
          <div class="fgroup" style="grid-column:1/-1"><label>Delivery Cities / Areas (comma-separated)</label><input id="stCities" value="${esc((cfg.cities || []).join(", "))}"></div>
          <div style="grid-column:1/-1;border-top:1px solid var(--border);padding-top:12px;margin-top:4px">
            <strong style="font-size:13.5px">Firebase Phone Auth (Free 10 SMS/day, No DLT)</strong>
          </div>
          <div class="fgroup"><label>Firebase API Key</label><input id="fbApiKey" value="${esc(cfg.firebase?.apiKey || "")}" placeholder="AIzaSy..."></div>
          <div class="fgroup"><label>Firebase Auth Domain</label><input id="fbAuthDom" value="${esc(cfg.firebase?.authDomain || "")}" placeholder="your-app.firebaseapp.com"></div>
          <div class="fgroup"><label>Firebase Project ID</label><input id="fbProjId" value="${esc(cfg.firebase?.projectId || "")}" placeholder="your-app-id"></div>
          <div class="fgroup"><label>Firebase App ID</label><input id="fbAppId" value="${esc(cfg.firebase?.appId || "")}" placeholder="1:123456:web:abc"></div>
        </div>
        <button class="btn primary" id="saveSettingsBtn" type="button">Save Store Settings</button>
      </div>
    `;

    document.getElementById("saveSettingsBtn").onclick = async () => {
      try {
        await api("/api/admin/settings", {
          method: "PUT",
          body: JSON.stringify({
            name: document.getElementById("stName").value.trim(),
            domain: document.getElementById("stDomain").value.trim(),
            tagline: document.getElementById("stTag").value.trim(),
            theme: { primary: document.getElementById("stColor").value },
            config: {
              free_delivery_above: Number(document.getElementById("stFree").value || 0),
              delivery_fee: Number(document.getElementById("stFee").value || 0),
              support_phone: document.getElementById("stPhone").value.trim(),
              support_email: document.getElementById("stEmail").value.trim(),
              cities: document.getElementById("stCities").value.split(",").map((s) => s.trim()).filter(Boolean),
              firebase: {
                apiKey: document.getElementById("fbApiKey").value.trim(),
                authDomain: document.getElementById("fbAuthDom").value.trim(),
                projectId: document.getElementById("fbProjId").value.trim(),
                appId: document.getElementById("fbAppId").value.trim(),
              },
            },
          }),
        });
        toast("Store settings saved!");
        init();
      } catch (err) {
        toast(err.message);
      }
    };
  }

  /* ============ ACTIONS & EVENTS ============ */
  window.__goTab = (t) => { ACTIVE_TAB = t; renderTab(); };
  window.__closeModal = closeModal;
  window.__setOrderStatus = async (id, order_status) => {
    await api(`/api/admin/orders/${id}/status`, { method: "PUT", body: JSON.stringify({ order_status }) });
    toast("Order status updated");
  };
  window.__setPayStatus = async (id, payment_status) => {
    await api(`/api/admin/orders/${id}/status`, { method: "PUT", body: JSON.stringify({ payment_status }) });
    toast("Payment status updated");
  };
  window.__delProd = async (id) => {
    await api(`/api/admin/products/${id}`, { method: "DELETE" });
    toast("Product removed");
    renderTab();
  };
  window.__delBanner = async (id) => {
    await api(`/api/admin/banners/${id}`, { method: "DELETE" });
    toast("Banner deleted");
    renderTab();
  };
  window.__delCombo = async (id) => {
    await api(`/api/admin/combos/${id}`, { method: "DELETE" });
    toast("Combo deleted");
    renderTab();
  };
  window.__delCoupon = async (id) => {
    await api(`/api/admin/coupons/${id}`, { method: "DELETE" });
    toast("Coupon deleted");
    renderTab();
  };
  window.__cloneToStore = async (targetId) => {
    await api(`/api/admin/stores/${targetId}/clone`, { method: "POST", body: JSON.stringify({ source_store_id: 1 }) });
    toast("Cloned 1,230 products & categories!");
  };

  document.getElementById("loginForm").onsubmit = async (e) => {
    e.preventDefault();
    document.getElementById("admErr").textContent = "";
    try {
      const email = document.getElementById("admEmail").value.trim();
      const password = document.getElementById("admPass").value;
      const res = await api("/api/admin/login", { method: "POST", body: JSON.stringify({ email, password }) });
      TOKEN = res.token;
      localStorage.setItem("ak_adm_token", TOKEN);
      document.getElementById("admPass").value = "";
      init();
    } catch (err) {
      document.getElementById("admErr").textContent = err.message;
    }
  };

  document.getElementById("admLogoutBtn").onclick = () => {
    TOKEN = "";
    localStorage.removeItem("ak_adm_token");
    init();
  };

  document.getElementById("storeSwitch").onchange = (e) => {
    ACTIVE_STORE = e.target.value;
    localStorage.setItem("ak_adm_store", ACTIVE_STORE);
    renderTab();
  };

  document.querySelectorAll("#sbNav .sb-btn").forEach((btn) => {
    btn.onclick = () => {
      ACTIVE_TAB = btn.dataset.tab;
      renderTab();
    };
  });

  document.getElementById("admModalBg").onclick = (e) => {
    if (e.target.id === "admModalBg") closeModal();
  };

  init();
})();
