# Hostinger Deployment & Multi-Domain Guide

## 1. Deploy to Hostinger (Node.js Web App or VPS)
1. Upload the project folder (excluding `node_modules`, `.venv`, and `scraped_data` if already seeded—keep `data/store.sqlite`!).
2. In Hostinger hPanel → **Websites → Node.js** (or VPS PM2):
   - **Node version:** 18+ (20 or 22 LTS recommended)
   - **Entry file:** `server.js`
   - **Build / Install command:** `npm install --omit=dev`
   - **Start command:** `npm start`
3. Set environment variables from `.env.example` (especially `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`).
4. Verify `https://yourdomain.com/api/health` returns `{"ok": true}`.

## 2. Connecting Your Next 5 E-Commerce Websites (Frontend-Only)
Because this backend is multi-tenant and CORS-enabled:
1. Open `https://yourdomain.com/admin` → **Multi-Store Domains (5+ Sites)**.
2. Create a new store tenant (e.g., slug `store2`, domain `store2.com`) and click **Clone Catalog from ApkaKirana** to copy all 1,230 products & categories instantly.
3. On your new domain (`store2.com`), host **only** static frontend files (`index.html`, `styles.css`, `app.js`, etc.) and set at the top of `index.html`:
   ```html
   <script>
     window.API_BASE = "https://your-backend-domain.com";
     window.STORE_SLUG = "store2";
   </script>
   ```
   (Even without `X-Store-Slug`, the backend automatically matches the `Origin` hostname against `stores.domain`.)
