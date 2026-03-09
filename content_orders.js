// content_orders.js
// Runs on the order history list page.
// Extracts grocery orders from the current page and signals background.js.
(function () {
  'use strict';
  // Wait for DOM to settle
  function waitForOrders(callback, attempts = 0) {
    const cards = document.querySelectorAll('.order-card.js-order-card');
    if (cards.length > 0) {
      callback(cards);
    } else if (attempts < 20) {
      setTimeout(() => waitForOrders(callback, attempts + 1), 300);
    } else {
      // Nothing loaded - send empty result
      chrome.runtime.sendMessage({
        type: 'orders_page_result',
        orders: [],
        nextStartIndex: null,
        totalOrderCount: 0,
        pageStartIndex: 0
      });
    }
  }
  waitForOrders((cards) => {
    const orders = [];
    cards.forEach((card) => {
      // Extract order ID - prefer the dedicated display element (present on all order
      // types including cancelled orders); fall back to scanning href attributes.
      const orderIdEl = card.querySelector('.yohtmlc-order-id [dir="ltr"]');
      let orderID = orderIdEl?.textContent?.trim();
      if (!orderID) {
        const orderIDMatch = card.innerHTML.match(/orderID=([A-Z0-9-]+)/i);
        orderID = orderIDMatch?.[1];
      }
      if (!orderID) return;
      // Extract order date
      const infoText = card.querySelector('.a-fixed-right-grid-col.a-col-left')?.innerText || '';
      const dateMatch = infoText.match(
        /(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+\d+,\s+\d{4}/
      );
      const orderDate = dateMatch?.[0] || '';
      // Detect store type
      const hasPurchasedAtWFM = card.innerText.includes('Purchased at Whole Foods Market');
      const isPickupAt = infoText.includes('PICKUP AT');
      const brandImgEl = card.querySelector('img[alt*="brand"]');
      const brandAlt = brandImgEl?.alt || '';
      // Decode almBrandId from first product link
      let almBrand = '';
      const almLink = card.querySelector('a[href*="almBrandId"]');
      if (almLink) {
        const m = almLink.getAttribute('href')?.match(/almBrandId=([^&]+)/);
        if (m) {
          try { almBrand = atob(m[1]); } catch (e) { almBrand = m[1]; }
        }
      }
      let store = null;
      if (hasPurchasedAtWFM || isPickupAt) {
        store = 'WFM_instore';
      } else if (
        brandAlt.toLowerCase().includes('whole foods') ||
        almBrand.toLowerCase().includes('whole foods')
      ) {
        store = 'WFM_delivery';
      } else if (
        brandAlt.toLowerCase().includes('fresh') ||
        almBrand.toLowerCase().includes('fresh')
      ) {
        store = 'Amazon_Fresh';
      }
      if (store) {
        orders.push({ orderID, orderDate, store });
      }
    });
    // Pagination: find next page's startIndex
    let nextStartIndex = null;
    let pageStartIndex = 0;
    let totalOrderCount = 0;
    // Current startIndex from URL
    const urlParams = new URLSearchParams(window.location.search);
    pageStartIndex = parseInt(urlParams.get('startIndex') || '0', 10);
    // Total order count from page text
    const totalMatch = document.body.innerText.match(/(\d+)\s+orders\s+placed\s+in/);
    if (totalMatch) totalOrderCount = parseInt(totalMatch[1], 10);
    // Find "Next→" link
    const nextLink = document.querySelector('.a-pagination .a-last:not(.a-disabled) a');
    if (nextLink) {
      const m = (nextLink.getAttribute('href') || '').match(/startIndex=(\d+)/);
      if (m) nextStartIndex = parseInt(m[1], 10);
    }
    chrome.runtime.sendMessage({
      type: 'orders_page_result',
      orders,
      nextStartIndex,
      totalOrderCount,
      pageStartIndex
    });
  });
})();
