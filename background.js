// background.js  — service worker, orchestrates scraping
const ORDERS_URL_BASE = 'https://www.amazon.com/your-orders/orders';
const INVOICE_URL_BASE = 'https://www.amazon.com/uff/your-account/order-details/printable';
let scrapeState = null;
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg.type === 'start_scrape') {
    startScrape(msg);
    return true;
  }
  // Only accept these messages from the tab we opened for scraping
  if (msg.type === 'orders_page_result') {
    if (!scrapeState || sender.tab?.id !== scrapeState.scrapeTabId) return;
    handleOrdersPageResult(msg);
    return true;
  }
  if (msg.type === 'invoice_result') {
    if (!scrapeState || sender.tab?.id !== scrapeState.scrapeTabId) return;
    handleInvoiceResult(msg);
    return true;
  }
});
async function startScrape({ year, storeTypes, incremental }) {
  if (scrapeState) {
    sendError('A scrape is already in progress. Please wait for it to finish.');
    return;
  }
  scrapeState = {
    year,
    storeTypes,
    incremental,
    allGroceryOrders: [],   // {orderID, orderDate, store}
    pendingOrderIDs: [],
    processedCount: 0,
    totalOrders: 0,
    scrapeTabId: null
  };
  sendProgress(`Scanning order history for ${year}…`, 0);
  // Open a background tab on the orders page for year
  const filterParam = `year-${year}`;
  const tab = await chrome.tabs.create({
    url: `${ORDERS_URL_BASE}?orderFilter=${filterParam}&startIndex=0`,
    active: false
  });
  scrapeState.scrapeTabId = tab.id;
}
// ─── Handle orders page result (sent by content_orders.js) ───────────────────
async function handleOrdersPageResult({ orders, nextStartIndex, totalOrderCount, pageStartIndex }) {
  const state = scrapeState;
  if (!state) return;
  try {
    // Accumulate grocery orders from this page
    for (const order of orders) {
      if (state.storeTypes.includes(order.store)) {
        state.allGroceryOrders.push(order);
      }
    }
    const pct = totalOrderCount > 0 ? Math.min(30, (pageStartIndex / totalOrderCount) * 30) : 15;
    sendProgress(`Scanning orders page (found ${state.allGroceryOrders.length} grocery orders so far)…`, pct);
    if (nextStartIndex !== null) {
      // Load next page of orders
      const filterParam = `year-${state.year}`;
      await chrome.tabs.update(state.scrapeTabId, {
        url: `${ORDERS_URL_BASE}?orderFilter=${filterParam}&startIndex=${nextStartIndex}`
      });
    } else {
      // Done scanning all pages - now fetch invoices
      await beginInvoiceScraping();
    }
  } catch (err) {
    console.error('Error in handleOrdersPageResult:', err);
    sendError(`Scrape failed: ${err.message}`);
    await chrome.tabs.remove(state.scrapeTabId).catch(() => {});
    scrapeState = null;
  }
}
async function beginInvoiceScraping() {
  const state = scrapeState;
  // Apply incremental filter: skip orders we've already scraped
  let pending = [...state.allGroceryOrders];
  if (state.incremental) {
    const stored = await chrome.storage.local.get('scraped_orders');
    const alreadyScraped = stored.scraped_orders || {};
    pending = pending.filter(o => !alreadyScraped[o.orderID]);
  }
  state.pendingOrderIDs = pending;
  state.totalOrders = pending.length;
  state.processedCount = 0;
  if (pending.length === 0) {
    sendDone(`Nothing new to scrape (all ${state.allGroceryOrders.length} matching orders already in database).`);
    await chrome.tabs.remove(state.scrapeTabId);
    scrapeState = null;
    return;
  }
  sendProgress(`Found ${pending.length} new orders to scrape. Fetching invoices…`, 30);
  await loadNextInvoice();
}
async function loadNextInvoice() {
  const state = scrapeState;
  if (!state || state.pendingOrderIDs.length === 0) {
    const pct = 100;
    sendDone(`Done! Scraped ${state.processedCount} new orders.`);
    await chrome.tabs.remove(state.scrapeTabId);
    scrapeState = null;
    return;
  }
  const next = state.pendingOrderIDs[0];
  const pct = 30 + (state.processedCount / state.totalOrders) * 70;
  sendProgress(
    `Scraping ${state.processedCount + 1}/${state.totalOrders}: ${next.orderID} (${next.store})`,
    pct
  );
  const url = `${INVOICE_URL_BASE}?ref_=uff_od_invoice&orderID=${next.orderID}`;
  await chrome.tabs.update(state.scrapeTabId, { url });
}
// ─── Handle invoice result (sent by content_invoice.js) ──────────────────────
async function handleInvoiceResult({ orderID, items, error }) {
  const state = scrapeState;
  if (!state) return;
  try {
    // Find matching order metadata
    const orderMeta = state.allGroceryOrders.find(o => o.orderID === orderID);
    if (!orderMeta) {
      state.pendingOrderIDs.shift();
      await loadNextInvoice();
      return;
    }
    if (error) {
      console.warn(`Error scraping ${orderID}:`, error);
    } else {
      // Build rows to store
      const newRows = items.map(item => ({
        order_date: orderMeta.orderDate,
        order_id: orderID,
        store: orderMeta.store,
        item_name: item.name,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        total_price: item.totalPrice
      }));
      // Append to storage
      const stored = await chrome.storage.local.get(['grocery_rows', 'scraped_orders']);
      const existingRows = stored.grocery_rows || [];
      const scrapedOrders = stored.scraped_orders || {};
      await chrome.storage.local.set({
        grocery_rows: [...existingRows, ...newRows],
        scraped_orders: { ...scrapedOrders, [orderID]: true }
      });
    }
    state.processedCount++;
    state.pendingOrderIDs.shift();
    await loadNextInvoice();
  } catch (err) {
    console.error('Error in handleInvoiceResult:', err);
    sendError(`Scrape failed on order ${orderID}: ${err.message}`);
    await chrome.tabs.remove(state.scrapeTabId).catch(() => {});
    scrapeState = null;
  }
}
// ─── Helpers ─────────────────────────────────────────────────────────────────
function sendProgress(text, pct) {
  chrome.runtime.sendMessage({ type: 'progress', text, pct }).catch(() => {});
}
function sendDone(text) {
  chrome.runtime.sendMessage({ type: 'done', text }).catch(() => {});
}
function sendError(text) {
  chrome.runtime.sendMessage({ type: 'error', text }).catch(() => {});
}
