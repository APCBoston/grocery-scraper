# Amazon Grocery Receipt Extractor

A Chrome extension that scrapes itemized receipt data from Amazon order history (Whole Foods Market delivery, WFM in-store pickup, and Amazon Fresh) and exports it as a CSV file.

---

## How Chrome Extensions Work (the short version)

A Chrome extension is a collection of JavaScript files that Chrome loads into different sandboxed execution contexts. Understanding those contexts is the key to understanding this codebase:

- **Popup** — A small HTML page that appears when you click the extension's toolbar icon. It has its own JS environment (`popup.js`) and is destroyed when you close it.
- **Service worker** (formerly "background page") — A persistent-ish JS environment (`background.js`) that runs in the background, independent of any tab. It orchestrates long-running work. In Manifest V3, Chrome may terminate it when idle, so it should not rely on in-memory state surviving indefinitely.
- **Content scripts** — JS files injected directly into a web page's DOM context. They can read and manipulate the page, but they run in an isolated scope—they can't access the page's own JS variables, and vice versa. This extension injects two: one into the order-list page and one into the printable invoice page.

These contexts **cannot call each other's functions directly**. They communicate by passing JSON messages via `chrome.runtime.sendMessage` / `chrome.runtime.onMessage`. Chrome storage (`chrome.storage.local`) serves as the shared persistent data store.

---

## What This Extension Does

Amazon doesn't provide a way to export grocery purchase history as structured data. This extension automates what a human would do manually:

1. Navigate to your Amazon order history filtered by year
2. Page through all orders, noting which ones are from WFM or Amazon Fresh
3. Open each grocery order's printable invoice
4. Parse the line items (name, quantity, price) from each invoice
5. Store everything locally, then let you export it as a CSV

---

## Architecture

```
[Popup UI]
    │  user clicks "Start Scraping"
    │  chrome.runtime.sendMessage({type: 'start_scrape', year, storeTypes, incremental})
    ▼
[background.js — service worker]
    │  opens a background tab → amazon.com/your-orders/orders?orderFilter=year-YYYY
    │
    │  ◄── chrome.runtime.sendMessage({type: 'orders_page_result', orders, nextStartIndex})
    │       (sent by content_orders.js after parsing the order list page)
    │
    │  if more pages: updates tab URL to next page → repeat
    │  when all pages done: updates tab URL to each invoice in sequence
    │
    │  ◄── chrome.runtime.sendMessage({type: 'invoice_result', orderID, items})
    │       (sent by content_invoice.js after parsing the invoice page)
    │
    │  writes rows to chrome.storage.local
    │  sends progress/done/error messages back to popup
    ▼
[Popup UI] receives progress messages, updates status bar
```

### File-by-file

| File | Context | Role |
|------|---------|------|
| `manifest.json` | — | Declares permissions, URL matches for content scripts, entry points |
| `background.js` | Service worker | Owns scrape state; drives the tab through order-list pages then invoice pages |
| `content_orders.js` | Injected into order-list pages | Parses order cards, detects store type, reports back with pagination info |
| `content_invoice.js` | Injected into printable invoice pages | Parses line items from tab-delimited DOM text, reports back |
| `popup.html` / `popup.js` | Popup | UI controls; triggers scrape; reads storage for stats; exports CSV |

### Storage schema

Two keys in `chrome.storage.local`:

```js
grocery_rows: [
  {
    order_date: "March 5, 2025",
    order_id: "114-XXXXXXX-XXXXXXX",
    store: "WFM_delivery" | "WFM_instore" | "Amazon_Fresh",
    item_name: "Organic Whole Milk",
    quantity: 2,
    unit_price: "$4.99",
    total_price: "$9.98"
  },
  ...
]

scraped_orders: {
  "114-XXXXXXX-XXXXXXX": true,
  ...
}
```

`scraped_orders` is used for incremental mode: on subsequent runs, already-seen order IDs are skipped. Orders that failed to parse are intentionally *not* added to `scraped_orders` so they will be retried.

### How store type is detected

Amazon doesn't expose store type in a single clean field. `content_orders.js` combines several signals:

- Text `"Purchased at Whole Foods Market"` or `"PICKUP AT"` → `WFM_instore`
- Brand `<img>` alt text containing "whole foods" → `WFM_delivery`
- `almBrandId` query param in product links (base64-encoded brand name) containing "whole foods" → `WFM_delivery`
- Same signals for "fresh" → `Amazon_Fresh`

### How invoice items are parsed

Amazon's printable invoice page renders each line item as a DOM element whose `innerText` is tab-separated in the format:

```
Item Name\tQuantity\tWeight/Unit (optional)\t$Total
```

`content_invoice.js` filters `.a-row` elements by a regex that matches this shape, deduplicates them (the DOM sometimes repeats rows), then parses name, quantity, weight info, and price. Unit price is derived: for by-weight items it extracts the `$/lb` figure from the weight field; for fixed-price items it divides total by quantity.

---

## Installation (Developer Mode)

Chrome extensions must be loaded from a directory during development—there's no build step here.

1. Open `chrome://extensions/`
2. Enable **Developer mode** (toggle, top right)
3. Click **Load unpacked** and select this project directory
4. The extension icon appears in the toolbar

After editing any JS file, go back to `chrome://extensions/` and click the **refresh icon** on the extension card. You do not need to reload Chrome itself.

To debug:
- **Popup JS**: right-click the popup → Inspect
- **Service worker**: on the extension card, click the "service worker" link to open its DevTools
- **Content scripts**: open DevTools on the amazon.com tab; content script logs appear in the Console filtered to the extension

---

## Usage

1. Sign in to Amazon
2. Click the extension icon
3. Select a year and which store types to include
4. Leave **Incremental mode** checked unless you want to re-scrape everything
5. Click **▶ Start Scraping** — a background tab will open and navigate automatically; do not close it
6. When complete, click **⬇ Export CSV**

The scrape tab closes itself when done. If it gets stuck (e.g. the browser killed the service worker mid-run), close the tab manually and click Start again—incremental mode will skip what was already saved.

---

## Permissions Used

| Permission | Why |
|------------|-----|
| `storage` | Save and read scraped rows via `chrome.storage.local` |
| `downloads` | Trigger the CSV file download |
| `tabs` | Open and navigate the background scrape tab |
| `host_permissions: amazon.com` | Allow content scripts to run on Amazon pages and allow the extension to interact with those tabs |
