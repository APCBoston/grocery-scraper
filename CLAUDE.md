# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What This Is

A Chrome extension (Manifest V3) that scrapes Amazon grocery order history (Whole Foods Market delivery/in-store, Amazon Fresh) and exports itemized receipts as CSV.

## Loading the Extension for Testing

1. Open `chrome://extensions/`
2. Enable "Developer mode"
3. Click "Load unpacked" and select this directory
4. Navigate to `https://www.amazon.com/your-orders/orders` before clicking "Start Scraping"

After editing any JS file, click the reload button on the extension card in `chrome://extensions/` to pick up changes.

## Architecture

**Message-passing flow** (no shared state across files — everything goes through `chrome.runtime.sendMessage`):

```
popup.js  →  background.js  →  (opens tab)  →  content_orders.js
                ↑                                      ↓ orders_page_result
                └──────────────────────────────────────┘
                ↓ (opens invoice tab)
          content_invoice.js
                ↓ invoice_result
          background.js  →  chrome.storage.local
```

**Files:**
- `manifest.json` — MV3 manifest; content scripts injected by URL match pattern
- `background.js` — Service worker; owns `scrapeState` singleton; orchestrates the two-phase scrape (order list → invoices)
- `content_orders.js` — Injected on order list pages; polls for `.order-card.js-order-card` elements, detects store type, handles pagination via `startIndex` param
- `content_invoice.js` — Injected on printable invoice URLs; parses `.a-row` elements with tab-delimited text (name, qty, weight/unit, price)
- `popup.js` / `popup.html` — Extension popup UI; reads/writes nothing directly except triggering scrape and reading `chrome.storage.local` for stats/export

**Storage schema** (`chrome.storage.local`):
- `grocery_rows`: `Array<{order_date, order_id, store, item_name, quantity, unit_price, total_price}>`
- `scraped_orders`: `Record<orderID, true>` — used for incremental mode deduplication

**Store type values:** `"WFM_delivery"`, `"WFM_instore"`, `"Amazon_Fresh"`

## Key Implementation Details

- The service worker holds a single `scrapeState` object in memory; if the service worker is killed mid-scrape (browser idle), state is lost and the scrape must be restarted.
- Content scripts are re-injected on every tab navigation; they run once and message back their result.
- Invoice parsing relies on tab-delimited `innerText` of `.a-row` elements — fragile against Amazon DOM changes.
- Store detection in `content_orders.js` uses a combination of text content (`"Purchased at Whole Foods Market"`), `PICKUP AT` keyword, brand `<img>` alt text, and base64-decoded `almBrandId` query param.
- For the current year, the filter param is `months-3` (not `year-YYYY`) due to Amazon's URL scheme.
