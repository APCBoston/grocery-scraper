// content_invoice.js
// Runs on the printable order invoice page.
// Parses all line items and sends them to background.js.
(function () {
  'use strict';
  function waitForItems(callback, attempts = 0) {
    const rows = document.querySelectorAll('.a-row');
    const itemRows = [...rows].filter(r =>
      /^.+\\t\\d+\\t[^\\t]*\\t\\$/.test(r.innerText.trim())
    );
    if (itemRows.length > 0) {
      callback(itemRows);
    } else if (attempts < 20) {
      setTimeout(() => waitForItems(callback, attempts + 1), 300);
    } else {
      // Send empty result
      const orderID = new URLSearchParams(window.location.search).get('orderID');
      chrome.runtime.sendMessage({
        type: 'invoice_result',
        orderID,
        items: [],
        error: 'No items found on invoice page'
      });
    }
  }
  waitForItems((itemRows) => {
    const orderID = new URLSearchParams(window.location.search).get('orderID');
    const seen = new Set();
    const items = [];
    for (const row of itemRows) {
      const text = row.innerText.trim();
      if (seen.has(text)) continue;
      seen.add(text);
      const match = text.match(/^(.+?)\\t(\\d+)\\t([^\\t]*)\\t(\\$[\\d,.]+)$/);
      if (!match) continue;
      const name = match[1].trim();
      const quantity = parseInt(match[2], 10);
      const weightField = match[3].trim();   // e.g. "4.78 lb ($2.99/lb)" or ""
      const totalPrice = match[4].trim();    // e.g. "$14.29"
      // Parse unit price
      let unitPrice = '';
      const weightPriceMatch = weightField.match(/\\(\\$?([\\d.]+)\\/lb\\)/);
      const totalNum = parseFloat(totalPrice.replace(/[$,]/g, ''));
      if (weightPriceMatch) {
        // Per-lb item: unit price is $/lb
        unitPrice = '$' + weightPriceMatch[1] + '/lb';
      } else if (quantity > 0 && totalNum > 0) {
        // Fixed-price item: unit = total / qty
        unitPrice = '$' + (totalNum / quantity).toFixed(2);
      }
      items.push({ name, quantity, unitPrice, totalPrice });
    }
    chrome.runtime.sendMessage({
      type: 'invoice_result',
      orderID,
      items
    });
  });
})();
