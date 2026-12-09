"""Async scraper for all pages, categories, and products in jgkkiranastore.com sitemap."""

import asyncio
import csv
import json
import re
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from bs4 import BeautifulSoup

BASE_URL = "https://jgkkiranastore.com"
SITEMAP_URL = f"{BASE_URL}/sitemap.xml"
OUT_DIR = Path("scraped_data")
CONCURRENCY = 24
MAX_RETRIES = 5
TIMEOUT = 25.0


def parse_sitemap(xml_text: str) -> list[dict[str, str]]:
    """Parse sitemap XML into a list of {loc, lastmod} dicts."""
    root = ET.fromstring(xml_text)
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    items: list[dict[str, str]] = []
    for url_el in root.findall("s:url", ns):
        loc_el = url_el.find("s:loc", ns)
        lastmod_el = url_el.find("s:lastmod", ns)
        if loc_el is not None and loc_el.text:
            items.append(
                {
                    "loc": loc_el.text.strip(),
                    "lastmod": lastmod_el.text.strip() if lastmod_el is not None and lastmod_el.text else "",
                }
            )
    return items


async def fetch_with_retry(
    client: httpx.AsyncClient,
    sem: asyncio.Semaphore,
    url: str,
) -> tuple[str, int, str]:
    """Fetch a URL with semaphore concurrency control and exponential backoff."""
    last_err: Exception | None = None
    for attempt in range(1, MAX_RETRIES + 1):
        async with sem:
            try:
                resp = await client.get(url)
                if resp.status_code == 200:
                    return url, resp.status_code, resp.text
                if resp.status_code in (429, 500, 502, 503, 504):
                    await asyncio.sleep(min(2.0**attempt, 16.0))
                    continue
                return url, resp.status_code, resp.text
            except Exception as exc:
                last_err = exc
                await asyncio.sleep(min(1.5**attempt, 12.0))
    raise RuntimeError(f"Failed to fetch {url} after {MAX_RETRIES} attempts: {last_err}")


def extract_meta(soup: BeautifulSoup) -> dict[str, str]:
    """Extract standard, OpenGraph, and Twitter meta tags."""
    meta: dict[str, str] = {}
    for tag in soup.find_all("meta"):
        key = tag.get("name") or tag.get("property")
        val = tag.get("content")
        if key and val is not None:
            meta[str(key)] = str(val).strip()
    return meta


def parse_price_num(text: str) -> float | None:
    """Extract numeric price from strings like '₹120' or 'MRP ₹130'."""
    m = re.search(r"₹\s*([0-9]+(?:\.[0-9]+)?)", text)
    if m:
        val = float(m.group(1))
        return int(val) if val.is_integer() else val
    return None


def parse_product_page(url: str, lastmod: str, html: str) -> dict[str, Any]:
    """Parse structured and HTML details from a product page."""
    soup = BeautifulSoup(html, "lxml")
    meta = extract_meta(soup)
    canonical_el = soup.find("link", rel="canonical")
    canonical = canonical_el["href"].strip() if canonical_el and canonical_el.get("href") else url

    json_ld: dict[str, Any] | None = None
    for script in soup.find_all("script", type="application/ld+json"):
        raw = script.string or script.get_text()
        if raw:
            try:
                parsed = json.loads(raw)
                if isinstance(parsed, dict) and parsed.get("@type") == "Product":
                    json_ld = parsed
                    break
            except json.JSONDecodeError:
                pass

    article = soup.find("article", class_="seo-plain")
    name = ""
    hindi_name = ""
    breadcrumb_category = None
    price: float | None = None
    mrp: float | None = None
    variants: list[dict[str, Any]] = []
    description = ""
    specs: dict[str, str] = {}
    images: list[str] = []

    if article:
        nav = article.find("nav")
        if nav:
            links = nav.find_all("a")
            if len(links) >= 2:
                cat_link = links[-1]
                href = cat_link.get("href", "")
                breadcrumb_category = {
                    "name": cat_link.get_text(strip=True),
                    "href": href,
                    "slug": href.rstrip("/").split("/")[-1] if href else "",
                }

        h1 = article.find("h1")
        if h1:
            small = h1.find("small")
            if small:
                hindi_name = small.get_text(strip=True)
                small.extract()
            name = h1.get_text(" ", strip=True)

        for img in article.find_all("img"):
            src = img.get("src")
            if src:
                full_src = src if src.startswith("http") else f"{BASE_URL}{src}"
                if full_src not in images:
                    images.append(full_src)

        for p in article.find_all("p", recursive=False):
            b_tag = p.find("b")
            s_tag = p.find("s")
            if b_tag and "₹" in b_tag.get_text():
                price = parse_price_num(b_tag.get_text())
                if s_tag:
                    mrp = parse_price_num(s_tag.get_text())
            elif not p.find("img") and "same-day delivery, cash on delivery" not in p.get_text():
                txt = p.get_text(" ", strip=True)
                if txt:
                    description = txt

        ul = article.find("ul", recursive=False)
        if ul:
            for li in ul.find_all("li"):
                li_txt = li.get_text(" ", strip=True)
                parts = [x.strip() for x in li_txt.split("—", 1)]
                v_label = parts[0] if parts else li_txt
                v_price = parse_price_num(parts[1]) if len(parts) > 1 else parse_price_num(li_txt)
                variants.append({"label": v_label, "price": v_price, "raw": li_txt})

        dl = article.find("dl")
        if dl:
            dts = dl.find_all("dt")
            dds = dl.find_all("dd")
            for dt, dd in zip(dts, dds):
                specs[dt.get_text(strip=True)] = dd.get_text(" ", strip=True)

    if json_ld:
        if not name:
            name = str(json_ld.get("name", ""))
        if not description:
            description = str(json_ld.get("description", ""))
        for img_url in json_ld.get("image") or []:
            if img_url not in images:
                images.append(img_url)
        if price is None and json_ld.get("offers"):
            first_offer = json_ld["offers"][0] if isinstance(json_ld["offers"], list) else json_ld["offers"]
            if isinstance(first_offer, dict) and first_offer.get("price") is not None:
                try:
                    val = float(first_offer["price"])
                    price = int(val) if val.is_integer() else val
                except (TypeError, ValueError):
                    pass

    if price is None and meta.get("product:price:amount"):
        try:
            val = float(meta["product:price:amount"])
            price = int(val) if val.is_integer() else val
        except ValueError:
            pass

    brand_name = specs.get("Brand", "")
    if not brand_name and json_ld and isinstance(json_ld.get("brand"), dict):
        brand_name = str(json_ld["brand"].get("name", ""))

    return {
        "url": url,
        "slug": url.rstrip("/").split("/")[-1],
        "lastmod": lastmod,
        "title": soup.title.get_text(strip=True) if soup.title else "",
        "meta_description": meta.get("description", ""),
        "canonical": canonical,
        "name": name,
        "hindi_name": hindi_name,
        "brand": brand_name,
        "sku": json_ld.get("sku", "") if json_ld else url.rstrip("/").split("/")[-1],
        "category": json_ld.get("category", "") if json_ld else "",
        "category_path": specs.get("Category", ""),
        "breadcrumb_category": breadcrumb_category,
        "price": price,
        "mrp": mrp,
        "currency": meta.get("product:price:currency", "INR"),
        "availability": meta.get("product:availability", ""),
        "pack_size": specs.get("Pack size", ""),
        "type": specs.get("Type", ""),
        "storage": specs.get("Storage", ""),
        "variants": variants,
        "specifications": specs,
        "description": description,
        "images": images,
        "og_title": meta.get("og:title", ""),
        "og_description": meta.get("og:description", ""),
        "json_ld": json_ld,
    }


def parse_category_page(url: str, lastmod: str, html: str) -> dict[str, Any]:
    """Parse category page metadata and listed products."""
    soup = BeautifulSoup(html, "lxml")
    meta = extract_meta(soup)
    canonical_el = soup.find("link", rel="canonical")
    canonical = canonical_el["href"].strip() if canonical_el and canonical_el.get("href") else url

    section = soup.find("section", class_="seo-plain")
    category_name = ""
    products_listed: list[dict[str, Any]] = []

    if section:
        h1 = section.find("h1")
        if h1:
            category_name = h1.get_text(" ", strip=True)
        ul = section.find("ul")
        if ul:
            for li in ul.find_all("li"):
                a = li.find("a")
                if not a:
                    continue
                href = a.get("href", "")
                full_url = href if href.startswith("http") else f"{BASE_URL}{href}"
                li_txt = li.get_text(" ", strip=True)
                products_listed.append(
                    {
                        "name": a.get_text(strip=True),
                        "url": full_url,
                        "slug": href.rstrip("/").split("/")[-1],
                        "price": parse_price_num(li_txt),
                        "raw": li_txt,
                    }
                )

    return {
        "url": url,
        "slug": url.rstrip("/").split("/")[-1],
        "lastmod": lastmod,
        "title": soup.title.get_text(strip=True) if soup.title else "",
        "meta_description": meta.get("description", ""),
        "canonical": canonical,
        "category_name": category_name,
        "product_count": len(products_listed),
        "products": products_listed,
    }


def parse_static_page(url: str, lastmod: str, html: str) -> dict[str, Any]:
    """Parse general/static page content."""
    soup = BeautifulSoup(html, "lxml")
    meta = extract_meta(soup)
    canonical_el = soup.find("link", rel="canonical")
    canonical = canonical_el["href"].strip() if canonical_el and canonical_el.get("href") else url

    article = soup.find("article")
    main_el = soup.find("main")
    content_root = article or main_el or soup.body

    headings = []
    text_content = ""
    if content_root:
        for h in content_root.find_all(["h1", "h2", "h3"]):
            headings.append({"tag": h.name, "text": h.get_text(" ", strip=True)})
        text_content = content_root.get_text("\n", strip=True)

    return {
        "url": url,
        "path": "/" + url[len(BASE_URL):].lstrip("/"),
        "lastmod": lastmod,
        "title": soup.title.get_text(strip=True) if soup.title else "",
        "meta_description": meta.get("description", ""),
        "canonical": canonical,
        "headings": headings,
        "text_content": text_content,
        "html": html,
    }


async def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    limits = httpx.Limits(max_connections=CONCURRENCY, max_keepalive_connections=CONCURRENCY)
    headers = {"User-Agent": "Mozilla/5.0 (compatible; JGKScraper/1.0)"}

    async with httpx.AsyncClient(headers=headers, timeout=TIMEOUT, limits=limits, follow_redirects=True) as client:
        resp = await client.get(SITEMAP_URL)
        resp.raise_for_status()
        sitemap_entries = parse_sitemap(resp.text)
        print(f"Found {len(sitemap_entries)} URLs in sitemap.")

        sem = asyncio.Semaphore(CONCURRENCY)
        tasks = [fetch_with_retry(client, sem, entry["loc"]) for entry in sitemap_entries]
        results = await asyncio.gather(*tasks, return_exceptions=True)

    lastmod_by_url = {e["loc"]: e["lastmod"] for e in sitemap_entries}
    pages: list[dict[str, Any]] = []
    categories: list[dict[str, Any]] = []
    products: list[dict[str, Any]] = []
    errors: list[dict[str, Any]] = []

    for entry, res in zip(sitemap_entries, results):
        url = entry["loc"]
        lastmod = lastmod_by_url.get(url, "")
        if isinstance(res, Exception):
            errors.append({"url": url, "error": str(res)})
            continue
        _, status, html = res
        if status != 200:
            errors.append({"url": url, "status": status})
            continue

        if "/p/" in url:
            products.append(parse_product_page(url, lastmod, html))
        elif "/c/" in url:
            categories.append(parse_category_page(url, lastmod, html))
        else:
            pages.append(parse_static_page(url, lastmod, html))

    (OUT_DIR / "pages.json").write_text(json.dumps(pages, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT_DIR / "categories.json").write_text(json.dumps(categories, ensure_ascii=False, indent=2), encoding="utf-8")
    (OUT_DIR / "products.json").write_text(json.dumps(products, ensure_ascii=False, indent=2), encoding="utf-8")

    csv_fields = [
        "slug",
        "url",
        "name",
        "hindi_name",
        "brand",
        "category",
        "category_path",
        "price",
        "mrp",
        "currency",
        "availability",
        "pack_size",
        "type",
        "storage",
        "description",
        "images",
        "variants",
        "specifications",
        "lastmod",
    ]
    with (OUT_DIR / "products.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=csv_fields)
        writer.writeheader()
        for p in products:
            row = {k: p.get(k, "") for k in csv_fields}
            row["images"] = json.dumps(p.get("images", []), ensure_ascii=False)
            row["variants"] = json.dumps(p.get("variants", []), ensure_ascii=False)
            row["specifications"] = json.dumps(p.get("specifications", {}), ensure_ascii=False)
            writer.writerow(row)

    summary = {
        "scraped_at": datetime.now(timezone.utc).isoformat(),
        "sitemap_total": len(sitemap_entries),
        "pages_scraped": len(pages),
        "categories_scraped": len(categories),
        "products_scraped": len(products),
        "errors_count": len(errors),
        "errors": errors,
    }
    (OUT_DIR / "summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    asyncio.run(main())
