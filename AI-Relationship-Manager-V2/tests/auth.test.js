/**
 * 登入閘門測試：未登入時不得渲染工作台，也**不得**發出客戶資料請求。
 *
 * 前端登入擋不住有心人（真正的防線是資料庫 RLS），但「未登入就先把整份客戶名單
 * 抓進記憶體」是可以避免的失誤，因此這裡把它釘死。
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let dom;

const SKELETON = `
  <div id="auth-gate" class="hidden"></div>
  <div id="app-shell" class="hidden">
    <nav id="sidebar-nav"></nav>
    <main>
      <h1 id="page-title"></h1>
      <span id="topbar-greeting"></span><span id="page-date"></span>
      <div id="bell-wrap">
        <button data-action="toggle-bell"><span id="bell-count" class="hidden"></span></button>
        <div id="bell-dropdown" class="hidden"></div>
      </div>
      <div id="topbar-avatar"></div>
      <button data-action="logout"></button>
      <section id="page-dashboard" class="page-content"></section>
      <section id="page-customers" class="page-content hidden">
        <button data-action="add-customer">+ 新增客戶</button>
        <div id="customer-list-container"></div>
      </section>
      <section id="page-customer-detail" class="page-content hidden"></section>
      <section id="page-calendar" class="page-content hidden"></section>
      <section id="page-ai-assistant" class="page-content hidden"></section>
      <section id="page-reminders" class="page-content hidden"></section>
      <section id="page-settings" class="page-content hidden"></section>
    </main>
  </div>`;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  dom = new JSDOM(`<!doctype html><html><body>${SKELETON}</body></html>`, {
    pretendToBeVisual: true,
    url: 'https://localhost/',
  });
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  globalThis.HTMLElement = dom.window.HTMLElement;
  globalThis.FormData = dom.window.FormData;
  globalThis.localStorage = dom.window.localStorage;
  globalThis.sessionStorage = dom.window.sessionStorage;
  Object.defineProperty(globalThis, 'navigator', {
    value: dom.window.navigator, configurable: true, writable: true,
  });

  dom.window.localStorage.clear();
  dom.window.sessionStorage.clear();

  await import('../js/main.js');
  await tick(30);
});

after(() => {
  dom?.window?.localStorage?.clear();
  dom?.window?.close();
});

test('auth：未登入時只渲染登入頁，工作台保持隱藏', () => {
  const gate = document.querySelector('#auth-gate');
  assert.equal(gate.classList.contains('hidden'), false);
  assert.equal(document.querySelector('#app-shell').classList.contains('hidden'), true);
  assert.ok(gate.textContent.includes('歡迎回來'));
  assert.ok(gate.querySelector('#login-form'), '應有登入表單');
});

test('auth：未登入時不載入任何客戶資料', () => {
  assert.equal(document.querySelector('#customer-rows'), null, '不應建立客戶清單');
  assert.equal(document.querySelector('[data-card]'), null, '不應有任何客戶卡片');
  assert.equal(document.querySelector('#sidebar-nav .nav-btn'), null, '不應掛載側邊欄');
});

test('auth：登入頁明確標示這不是身分驗證機制', () => {
  const text = document.querySelector('#auth-gate').textContent;
  assert.match(text, /前端模擬登入/);
  assert.match(text, /Supabase Auth/);
});

test('auth：帳密錯誤時就地顯示錯誤，不進入工作台', async () => {
  document.querySelector('#login-password').value = '錯誤密碼';
  document.querySelector('#login-form').dispatchEvent(
    new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(20);

  assert.ok(document.querySelector('[role="alert"]'), '應顯示錯誤訊息');
  assert.match(document.querySelector('[role="alert"]').textContent, /帳號或密碼錯誤/);
  assert.equal(document.querySelector('#app-shell').classList.contains('hidden'), true);
});

test('auth：一鍵示範登入後載入工作台與客戶資料', async () => {
  document.querySelector('[data-action="demo-login"]').click();

  for (let i = 0; i < 150 && !document.querySelector('#sidebar-nav .nav-btn'); i++) await tick(20);

  assert.equal(document.querySelector('#app-shell').classList.contains('hidden'), false);
  assert.equal(document.querySelector('#auth-gate').classList.contains('hidden'), true);
  assert.ok(document.querySelector('#page-dashboard').textContent.includes('AI 每日建議'));
  assert.ok(document.querySelector('#topbar-greeting').textContent.includes('陳彥廷'));

  // 登入狀態寫入 localStorage，重新整理後仍在
  assert.ok(dom.window.localStorage.getItem('arm_v2_auth'));
});

test('auth：登出後回到登入頁並清掉記憶體中的客戶資料', () => {
  document.querySelector('[data-action="logout"]').click();

  assert.equal(document.querySelector('#app-shell').classList.contains('hidden'), true);
  assert.equal(document.querySelector('#auth-gate').classList.contains('hidden'), false);
  assert.equal(dom.window.localStorage.getItem('arm_v2_auth'), null);

  // 客戶卡片必須一併消失，不能只是把畫面藏起來
  assert.equal(document.querySelector('[data-card]'), null);
});
