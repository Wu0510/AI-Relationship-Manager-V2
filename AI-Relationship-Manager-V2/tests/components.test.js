import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let dom;

before(async () => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  // Node 20+ 的 globalThis.navigator 只有 getter，需以 defineProperty 覆寫
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
    writable: true,
  });
});

after(() => dom?.window?.close());

// 元件依賴 document，必須在 JSDOM 就緒後才 import
const load = async () => ({
  ...(await import('../js/components/customerList.js')),
  ...(await import('../js/components/customerModal.js')),
  ...(await import('../js/components/domUtils.js')),
  ...(await import('../js/services/supabaseService.js')),
  ...(await import('../js/services/newsService.js')),
});

const flush = () => new Promise((r) => setTimeout(r, 0));

/* --------------------------------- domUtils --------------------------------- */

test('html`` 會跳脫插值，阻擋儲存型 XSS', async () => {
  const { html } = await load();
  const out = html`<p>${'<img src=x onerror=alert(1)>'}</p>`;
  assert.ok(!out.includes('<img'));
  assert.ok(out.includes('&lt;img'));
});

test('formatAssets：萬 / 億 分級', async () => {
  const { formatAssets } = await load();
  assert.equal(formatAssets(18_500_000), '1,850 萬');
  assert.equal(formatAssets(620_000_000), '6.20 億');
  assert.equal(formatAssets(null), '—');
});

/* ------------------------------- customerList ------------------------------- */

test('customerList：渲染五個欄位與每列的 AI 話術按鈕', async () => {
  const { createCustomerList, getFallbackCustomers } = await load();
  const customers = getFallbackCustomers();
  const list = createCustomerList({ customers, onGenerateScript() {} });

  const headers = [...list.el.querySelectorAll('thead th')].map((th) => th.textContent.trim());
  assert.equal(headers.length, 5);
  assert.ok(headers[0].includes('姓名'));
  assert.ok(headers[1].includes('電話'));
  assert.ok(headers[2].includes('風險屬性'));
  assert.ok(headers[3].includes('預估資產'));
  assert.ok(headers[4].includes('操作'));

  assert.equal(list.el.querySelectorAll('[data-script]').length, customers.length);
  assert.ok(list.el.textContent.includes('AI 話術劇本'));
  list.destroy();
});

test('customerList：電話預設遮蔽，點「顯示」才揭露並觸發稽核 callback', async () => {
  const { createCustomerList, getFallbackCustomers } = await load();
  const customers = getFallbackCustomers();
  const audited = [];
  const list = createCustomerList({
    customers,
    onGenerateScript() {},
    onRevealPhone: (c) => audited.push(c.id),
  });

  assert.ok(list.el.textContent.includes('0912-***-***'));
  assert.ok(!list.el.textContent.includes('0912345678'));

  list.el.querySelector('[data-reveal="DEMO-001"]').click();
  assert.ok(list.el.textContent.includes('0912345678'));
  assert.deepEqual(audited, ['DEMO-001']);
  list.destroy();
});

test('customerList：點擊按鈕回傳正確的客戶物件', async () => {
  const { createCustomerList, getFallbackCustomers } = await load();
  let picked = null;
  const list = createCustomerList({
    customers: getFallbackCustomers(),
    onGenerateScript: (c) => { picked = c; },
  });
  list.el.querySelector('[data-script="DEMO-003"]').click();
  assert.equal(picked.id, 'DEMO-003');
  list.destroy();
});

test('customerList：資產欄可切換排序方向', async () => {
  const { createCustomerList, getFallbackCustomers } = await load();
  const list = createCustomerList({ customers: getFallbackCustomers(), onGenerateScript() {} });

  const firstRow = () => list.el.querySelector('tbody tr').dataset.row;
  assert.equal(firstRow(), 'DEMO-003', '預設依資產由高至低');

  list.el.querySelector('[data-sort="total_assets"]').click();
  assert.equal(firstRow(), 'DEMO-002', '切換後由低至高');
  list.destroy();
});

test('customerList：空清單顯示空狀態', async () => {
  const { createCustomerList } = await load();
  const list = createCustomerList({ customers: [], onGenerateScript() {} });
  assert.ok(list.el.textContent.includes('尚無客戶資料'));
  list.destroy();
});

test('customerList：惡意客戶姓名不會被當成 HTML 執行', async () => {
  const { createCustomerList } = await load();
  const list = createCustomerList({
    customers: [{ id: 'X', name: '<script>alert(1)</script>', phone: '', risk_level: 'RR1', total_assets: 1 }],
    onGenerateScript() {},
  });
  assert.equal(list.el.querySelectorAll('script').length, 0);
  assert.ok(list.el.textContent.includes('<script>alert(1)</script>'));
  list.destroy();
});

/* ------------------------------- customerModal ------------------------------ */

const openModal = async (mod, overrides = {}) => {
  const { createCustomerModal, getFallbackCustomers, fetchMarketNews } = mod;
  const customer = getFallbackCustomers()[0];
  const news = await fetchMarketNews();
  const modal = createCustomerModal({ onGenerate: async () => ({}), ...overrides });
  document.body.append(modal.el);
  modal.open(customer, news);
  return { modal, customer, news };
};

test('customerModal：開啟後顯示基本資料卡與財經快報卡', async () => {
  const mod = await load();
  const { modal } = await openModal(mod);

  const text = modal.el.textContent;
  assert.ok(text.includes('客戶基本資料'));
  assert.ok(text.includes('今日財經快報'));
  assert.ok(text.includes('聯準會政策利率'));
  assert.ok(text.includes('熱門 ETF 趨勢'));
  assert.ok(text.includes('台積電'), '應列出投資組合');
  assert.ok(text.includes('生成今日 AI 銷售劇本'));
  assert.equal(modal.el.classList.contains('hidden'), false);
  modal.destroy();
});

test('customerModal：生成流程 loading → success，並展示三段結果', async () => {
  const mod = await load();
  let resolveFn;
  const { modal } = await openModal(mod, {
    onGenerate: () => new Promise((res) => { resolveFn = res; }),
  });

  modal.el.querySelector('[data-action="generate"]').click();
  await flush();

  const btn = modal.el.querySelector('[data-action="generate"]');
  assert.equal(btn.disabled, true, 'loading 期間按鈕須停用');
  assert.equal(btn.getAttribute('aria-busy'), 'true');
  assert.ok(modal.el.textContent.includes('生成中'));
  assert.ok(modal.el.querySelector('[aria-label="AI 劇本生成中"]'), '應顯示 skeleton');

  resolveFn({
    talkPoint: '降息預期升溫，可從債券部位切入',
    recommendedProduct: '中短天期投資級債券基金',
    script: ['第一句開場', '第二句市場觀察', '第三句邀約'],
  });
  await flush();

  const text = modal.el.textContent;
  assert.ok(text.includes('今日溝通切入點'));
  assert.ok(text.includes('建議推薦商品類別'));
  assert.ok(text.includes('電話開場白腳本'));
  assert.equal(modal.el.querySelectorAll('ol li').length, 3);
  assert.ok(text.includes('重新生成劇本'));
  assert.ok(text.includes('不構成投資建議'), '應有免責聲明');
  modal.destroy();
});

test('customerModal：生成失敗顯示錯誤卡與重試按鈕', async () => {
  const mod = await load();
  const { modal } = await openModal(mod, {
    onGenerate: async () => { throw new Error('Gemini API 429'); },
  });

  modal.el.querySelector('[data-action="generate"]').click();
  await flush();

  assert.ok(modal.el.querySelector('[role="alert"]'));
  assert.ok(modal.el.textContent.includes('Gemini API 429'));
  assert.ok(modal.el.textContent.includes('重試'));
  modal.destroy();
});

test('customerModal：LLM 回傳的 HTML 不會被執行', async () => {
  const mod = await load();
  const { modal } = await openModal(mod, {
    onGenerate: async () => ({
      talkPoint: '<img src=x onerror="alert(1)">',
      recommendedProduct: '<b>粗體</b>',
      script: ['<script>alert(2)</script>', 'b', 'c'],
    }),
  });

  modal.el.querySelector('[data-action="generate"]').click();
  await flush();

  assert.equal(modal.el.querySelectorAll('script, img').length, 0);
  assert.ok(modal.el.textContent.includes('<img src=x'));
  modal.destroy();
});

test('customerModal：ESC 與背景點擊皆可關閉', async () => {
  const mod = await load();
  const { modal } = await openModal(mod);

  document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal(modal.el.classList.contains('hidden'), true);
  assert.equal(document.body.style.overflow, '');

  modal.open((await load()).getFallbackCustomers()[1], null);
  modal.el.querySelector('[data-backdrop]').click();
  assert.equal(modal.el.classList.contains('hidden'), true);
  modal.destroy();
});

test('customerModal：切換客戶時，前一次的慢回應不會覆蓋畫面', async () => {
  const mod = await load();
  const customers = mod.getFallbackCustomers();
  let slowResolve;
  const modal = mod.createCustomerModal({
    onGenerate: () => new Promise((res) => { slowResolve = res; }),
  });
  document.body.append(modal.el);

  modal.open(customers[0], await mod.fetchMarketNews());
  modal.el.querySelector('[data-action="generate"]').click();
  await flush();

  modal.open(customers[1], null); // 切換到另一位客戶
  slowResolve({ talkPoint: '過期結果', recommendedProduct: 'X', script: ['a', 'b', 'c'] });
  await flush();

  assert.ok(!modal.el.textContent.includes('過期結果'));
  assert.ok(modal.el.textContent.includes(customers[1].name));
  modal.destroy();
});
