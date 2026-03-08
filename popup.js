// popup.js
const CURRENT_YEAR = new Date().getFullYear();
// Populate year dropdown
const yearSelect = document.getElementById('year-select');
for (let y = CURRENT_YEAR; y >= 2017; y--) {
  const opt = document.createElement('option');
  opt.value = y;
  opt.textContent = y;
  yearSelect.appendChild(opt);
}
function setStatus(msg, type = '') {
  const el = document.getElementById('status');
  el.textContent = msg;
  el.className = 'status' + (type ? ' ' + type : '');
}
function setProgress(pct) {
  const wrap = document.getElementById('progress-wrap');
  const bar = document.getElementById('progress-bar');
  if (pct === null) { wrap.style.display = 'none'; return; }
  wrap.style.display = 'block';
  bar.style.width = Math.round(pct) + '%';
}
async function updateStats() {
  const data = await chrome.storage.local.get(null);
  const rows = data.grocery_rows || [];
  const scraped = data.scraped_orders || {};
  const nOrders = Object.keys(scraped).length;
  document.getElementById('stats').textContent =
    `Stored: ${rows.length} line items across ${nOrders} orders`;
}
updateStats();
// Listen for progress messages from background
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === 'progress') {
    setStatus(msg.text);
    if (msg.pct !== undefined) setProgress(msg.pct);
  } else if (msg.type === 'done') {
    setStatus(msg.text, 'success');
    setProgress(null);
    document.getElementById('btn-scrape').disabled = false;
    updateStats();
  } else if (msg.type === 'error') {
    setStatus(msg.text, 'error');
    setProgress(null);
    document.getElementById('btn-scrape').disabled = false;
  }
});
document.getElementById('btn-scrape').addEventListener('click', async () => {
  const year = yearSelect.value;
  const storeTypes = [];
  if (document.getElementById('cb-wfm-delivery').checked) storeTypes.push('WFM_delivery');
  if (document.getElementById('cb-wfm-instore').checked) storeTypes.push('WFM_instore');
  if (document.getElementById('cb-amazon-fresh').checked) storeTypes.push('Amazon_Fresh');
  const incremental = document.getElementById('cb-incremental').checked;
  if (storeTypes.length === 0) {
    setStatus('Please select at least one store type.', 'error');
    return;
  }
  document.getElementById('btn-scrape').disabled = true;
  setStatus('Starting…');
  setProgress(0);
  chrome.runtime.sendMessage({
    type: 'start_scrape',
    year,
    storeTypes,
    incremental
  });
});
document.getElementById('btn-export-csv').addEventListener('click', async () => {
  const data = await chrome.storage.local.get('grocery_rows');
  const rows = data.grocery_rows || [];
  if (rows.length === 0) {
    setStatus('No data to export yet. Run scraper first.', 'error');
    return;
  }
  const header = ['order_date', 'order_id', 'store', 'item_name', 'quantity', 'unit_price', 'total_price'];
  const csvRows = [header.join(',')];
  for (const row of rows) {
    csvRows.push([
      csvEscape(row.order_date),
      csvEscape(row.order_id),
      csvEscape(row.store),
      csvEscape(row.item_name),
      row.quantity,
      csvEscape(row.unit_price),
      csvEscape(row.total_price)
    ].join(','));
  }
  const csvContent = csvRows.join('\\n');
  const blob = new Blob([csvContent], { type: 'text/csv' });
  const url = URL.createObjectURL(blob);
  const ts = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  chrome.downloads.download({ url, filename: `grocery_receipts_${ts}.csv` });
  setStatus(`Exported ${rows.length} rows to CSV.`, 'success');
});
document.getElementById('btn-clear').addEventListener('click', async () => {
  if (!confirm('Delete all stored grocery data? This cannot be undone.')) return;
  await chrome.storage.local.clear();
  setStatus('All data cleared.', 'success');
  updateStats();
});
function csvEscape(val) {
  if (val === null || val === undefined) return '';
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\\n')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}
