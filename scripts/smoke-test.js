const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const html = fs.readFileSync('app/src/main/assets/index.html', 'utf8');
const match = html.match(/<script>([\s\S]*?)<\/script>/);
assert.ok(match, 'inline application script exists');
const source = match[1];
new vm.Script(source, { filename: 'index.html' });

class Element {
  constructor(id = '') {
    this.id = id;
    this.value = '';
    this.textContent = '';
    this.disabled = false;
    this.style = {};
    this.children = [];
    this.handlers = {};
    this.files = [];
  }
  addEventListener(type, fn) { this.handlers[type] = fn; }
  replaceChildren(...children) { this.children = children; }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); return child; }
  remove() {}
  click() { if (this.handlers.click) this.handlers.click(); }
  focus() {}
}

class LocalStorage {
  constructor(seed = {}) { this.data = new Map(Object.entries(seed)); }
  getItem(key) { return this.data.has(key) ? this.data.get(key) : null; }
  setItem(key, value) { this.data.set(key, String(value)); }
  removeItem(key) { this.data.delete(key); }
}

function boot(storage) {
  const elements = new Map();
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element(id));
    return elements.get(id);
  };
  for (const m of html.matchAll(/<(?:input|select)\b[^>]*\bid="([^"]+)"[^>]*>/g)) {
    const tag = m[0];
    const id = m[1];
    const value = tag.match(/\bvalue="([^"]*)"/);
    if (value) get(id).value = value[1];
  }
  const document = {
    getElementById: get,
    createElement: tag => new Element(tag),
    body: new Element('body')
  };
  const context = {
    document,
    localStorage: storage,
    window: { addEventListener() {}, dispatchEvent() {} },
    navigator: { onLine: true },
    URL: { createObjectURL: () => 'blob:test', revokeObjectURL: () => {} },
    Blob: class Blob { constructor(parts, options) { this.parts = parts; this.options = options; } },
    FileReader: class FileReader {},
    alert: message => { context.lastAlert = String(message); },
    confirm: () => true,
    setTimeout: () => 0,
    console,
    Date,
    Math,
    JSON,
    Number,
    String,
    Array,
    Object,
    Set
  };
  vm.runInNewContext(source, context, { timeout: 2000 });
  return { context, get };
}

const storage = new LocalStorage();
let app = boot(storage);
assert.equal(app.get('storeCount').textContent, '1 / 5 toko');
assert.equal(app.get('balance').value, 300000);

// Saldo nol harus tersimpan sebagai nol dan rekomendasi anggaran tidak boleh positif.
app.get('balance').value = '0';
app.get('balance').handlers.input();
app.get('balance').handlers.change();
app = boot(storage);
assert.equal(app.get('balance').value, 0);
assert.match(app.get('budget').textContent, /Batas maksimum anggaran harian yang disarankan: Rp0/);
assert.doesNotMatch(html, /id="organic"/);

// Tambah toko dan pastikan analisis produk menghitung laba setelah iklan.
app.get('storeName').value = 'Toko Kedua';
app.get('addStore').handlers.click();
assert.equal(app.get('storeCount').textContent, '2 / 5 toko');
app.get('name').value = 'Produk Uji';
app.get('price').value = '60000';
app.get('hpp').value = '37000';
app.get('fee').value = '0';
app.get('spend').value = '10000';
app.get('revenue').value = '120000';
app.get('orders').value = '2';
app.get('saveProduct').handlers.click();
let saved = JSON.parse(storage.getItem('ame_stores'));
assert.equal(saved.length, 2);
assert.equal(saved[1].items.length, 1);
assert.equal(saved[1].budget.balance, 300000);
assert.equal(app.get('profit').textContent, 'Rp36.000');

// Bila catatan kampanye tersedia, dashboard memakai kampanye sebagai sumber utama
// agar biaya dan omzet tidak dihitung dua kali bersama analisis produk.
app.get('campName').value = 'GMV Max Uji';
app.get('campSpend').value = '10000';
app.get('campRevenue').value = '200000';
app.get('campOrders').value = '2';
app.get('campGross').value = '50000';
app.get('saveCampaign').handlers.click();
assert.equal(app.get('rev').textContent, 'Rp200.000');
assert.equal(app.get('profit').textContent, 'Rp40.000');
assert.match(app.get('campaignAdvice').textContent, /target ROAS/);

// Pindah toko harus mengembalikan anggaran masing-masing toko.
app.get('storeSelect').value = 'store-1';
app.get('storeSelect').handlers.change({ target: app.get('storeSelect') });
assert.equal(app.get('balance').value, 0);
assert.equal(app.get('allRev').textContent, 'Rp200.000');

// AI decision history is saved per selected store and can be reloaded.
app.get('recordAIDecision').handlers.click();
saved = JSON.parse(storage.getItem('ame_stores'));
assert.equal(saved[0].aiHistory.length, 1);
assert.equal(saved[0].aiHistory[0].action, 'HOLD');
app = boot(storage);
assert.equal(app.get('aiHistory').children.length, 1);


// Offline-first checks: durable local snapshot store, reconnect sync endpoint, and network UI.
assert.match(html, /ame_offline_v1/);
assert.match(html, /indexedDB\.open\('ame_offline_v1'/);
assert.match(html, /navigator\.onLine/);
assert.match(html, /fetch\('\/api\/sync'/);
assert.match(html, /id="offlinePanel"/);
assert.match(html, /ame_offline_user/);
assert.match(require('node:fs').readFileSync('api/sync.js', 'utf8'), /ame_user_snapshots/);

console.log('Shopee Ads + offline-first smoke tests passed: zero-balance budget, ad-only interface, multi-store isolation, product profit, campaign metrics, store switching, and AI decision history.');
