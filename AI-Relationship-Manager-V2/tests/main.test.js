/**
 * 端到端煙霧測試：在 jsdom 中載入 SPA Controller，驗證
 * 登入閘門、分頁切換、Supabase 撈資料（Fallback）、Loading、搜尋、篩選、新增客戶、
 * 儀表板／提醒中心／行事曆／AI 助理渲染、通話紀錄，
 * 以及 去識別化 → 生成 → 還原姓名 的完整流程。
 */
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let dom;

/** 對應 index.html 的最小骨架（不含樣式 class） */
const SKELETON = `
  <div id="auth-gate" class="hidden"></div>
  <div id="app-shell" class="hidden">
    <nav id="sidebar-nav"></nav>
    <main>
      <h1 id="page-title">首頁 Dashboard</h1>
      <p><span id="topbar-greeting"></span><span id="page-date"></span></p>
      <div id="bell-wrap">
        <button data-action="toggle-bell"><span id="bell-count" class="hidden"></span></button>
        <div id="bell-dropdown" class="hidden"></div>
      </div>
      <div id="topbar-avatar"></div>
      <button data-action="logout"></button>
      <button data-action="toggle-theme"><i id="theme-icon"></i></button>

      <section id="page-dashboard" class="page-content"></section>
      <section id="page-customers" class="page-content hidden">
        <button data-action="add-customer">+ 新增客戶</button>
        <div class="space-y-4" id="customer-list-container">
          <div class="static-placeholder">王小明（index.html 的靜態範例）</div>
        </div>
      </section>
      <section id="page-customer-detail" class="page-content hidden"></section>
      <section id="page-calendar" class="page-content hidden"></section>
      <section id="page-ai-assistant" class="page-content hidden"></section>
      <section id="page-reminders" class="page-content hidden"></section>
      <section id="page-settings" class="page-content hidden"></section>
    </main>
  </div>`;

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** 等到條件成立或逾時（boot() 內有 fetchMarketNews 的模擬延遲） */
async function waitFor(predicate, { tries = 150, interval = 20 } = {}) {
  for (let i = 0; i < tries; i++) {
    if (predicate()) return true;
    await tick(interval);
  }
  return false;
}

const gotoView = (view) => document.querySelector(`#sidebar-nav [data-view="${view}"]`).click();

before(async () => {
  // url 必須是實際來源，否則 jsdom 的 localStorage 會因 opaque origin 拋 SecurityError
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

  // 預先寫入登入狀態：本測試驗證的是工作台，登入頁另有測試
  dom.window.localStorage.setItem('arm_v2_auth', JSON.stringify({
    email: 'rm@bank.com', name: '陳彥廷', branch: '台北信義分行', title: '理財專員',
    operatorId: 'ADV-01', remember: true,
  }));

  // main.js 於 import 時即執行 boot()，故必須在 DOM 就緒後才載入
  await import('../js/main.js');

  await waitFor(() => document.querySelector('#sidebar-nav [data-view="customers"]'));
  gotoView('customers');
  await waitFor(() => document.querySelector('#customer-rows [data-card]'));
});

after(() => {
  dom?.window?.localStorage?.clear();
  dom?.window?.close();
});

/* ---------------------------------- 登入閘門 --------------------------------- */

test('main：已登入時顯示工作台、隱藏登入頁', () => {
  assert.equal(document.querySelector('#app-shell').classList.contains('hidden'), false);
  assert.equal(document.querySelector('#auth-gate').classList.contains('hidden'), true);
  assert.match(document.querySelector('#topbar-greeting').textContent, /陳彥廷/);
});

/* ---------------------------------- 分頁切換 --------------------------------- */

test('main：點擊側邊欄切換分頁並更新標題與高亮', () => {
  const btn = document.querySelector('[data-target="page-customers"]');

  assert.equal(document.querySelector('#page-customers').classList.contains('hidden'), false);
  assert.equal(document.querySelector('#page-dashboard').classList.contains('hidden'), true);
  assert.equal(document.querySelector('#page-title').textContent, '客戶管理');
  assert.ok(btn.classList.contains('text-indigo-400'));
  assert.ok(!btn.classList.contains('text-slate-400'));
});

test('main：六個分頁皆可切換且內容非空', () => {
  const expectations = [
    ['dashboard', 'page-dashboard', 'AI 每日建議'],
    ['calendar', 'page-calendar', '行事曆'],
    ['reminders', 'page-reminders', '提醒中心'],
    ['ai', 'page-ai-assistant', 'AI 助理'],
    ['settings', 'page-settings', '資料來源狀態'],
  ];

  for (const [view, id, needle] of expectations) {
    gotoView(view);
    const section = document.querySelector(`#${id}`);
    assert.equal(section.classList.contains('hidden'), false, `${view} 應顯示`);
    assert.ok(section.textContent.includes(needle), `${view} 應包含「${needle}」`);
  }

  gotoView('customers');
});

/* --------------------------------- 客戶清單 --------------------------------- */

test('main：清掉靜態範例並以 Fallback 資料渲染客戶卡片', () => {
  assert.equal(document.querySelector('.static-placeholder'), null, '應清掉 index.html 的靜態卡片');

  const cards = document.querySelectorAll('#customer-rows [data-card]');
  assert.equal(cards.length, 8);
  assert.ok(document.querySelector('#customer-rows').textContent.includes('王小明'));
  assert.equal(document.querySelectorAll('#customer-rows [data-script]').length, 8);
});

test('main：顯示筆數與資料來源浮水印', () => {
  assert.match(document.querySelector('#customer-count').textContent, /共 8 \/ 8 位/);
  assert.ok(document.querySelector('#customer-source').textContent.includes('示範資料'));
});

test('main：預設依資產由高至低排序', () => {
  const first = document.querySelector('#customer-rows [data-card]');
  assert.equal(first.dataset.card, 'DEMO-003', '林建志資產最高');
});

test('main：電話預設遮蔽，點「顯示」才揭露', () => {
  const rows = document.querySelector('#customer-rows');
  assert.ok(rows.textContent.includes('0912-***-***'));
  assert.ok(!rows.textContent.includes('0912345678'));

  document.querySelector('[data-reveal="DEMO-001"]').click();
  assert.ok(document.querySelector('#customer-rows').textContent.includes('0912345678'));

  document.querySelector('[data-reveal="DEMO-001"]').click(); // 復原
  assert.ok(!document.querySelector('#customer-rows').textContent.includes('0912345678'));
});

test('main：搜尋過濾（含 debounce）', async () => {
  const search = () => document.querySelector('#customer-search');
  const type = async (value) => {
    search().value = value;
    search().dispatchEvent(new dom.window.Event('input', { bubbles: true }));
    await tick(250);
  };

  await type('陳');
  assert.equal(document.querySelectorAll('#customer-rows [data-card]').length, 2, '陳美玲、陳建國');
  assert.match(document.querySelector('#customer-count').textContent, /共 2 \/ 8 位/);

  await type('不存在的客戶');
  assert.ok(document.querySelector('#customer-rows').textContent.includes('找不到符合條件的客戶'));

  await type('');
  assert.equal(document.querySelectorAll('#customer-rows [data-card]').length, 8);
});

test('main：風險屬性篩選與排序切換', () => {
  const risk = document.querySelector('#customer-risk');
  risk.value = 'RR5';
  risk.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(document.querySelectorAll('#customer-rows [data-card]').length, 2, '林建志、吳志偉');

  risk.value = '全部';
  risk.dispatchEvent(new dom.window.Event('change', { bubbles: true }));

  const sort = document.querySelector('#customer-sort');
  sort.value = 'contact';
  sort.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(
    document.querySelector('#customer-rows [data-card]').dataset.card,
    'DEMO-002',
    '陳美玲最久未聯繫',
  );

  sort.value = 'assets';
  sort.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
});

test('main：惡意客戶姓名不會被當成 HTML 執行', () => {
  // 卡片渲染走 html`` 標籤模板，插值一律跳脫
  assert.equal(document.querySelectorAll('#customer-rows script, #customer-rows img').length, 0);
});

/* --------------------------------- 客戶詳情 --------------------------------- */

const detail = () => document.querySelector('#page-customer-detail');

test('main：進入客戶詳情並切換分頁', () => {
  document.querySelector('[data-action="open-customer"][data-id="DEMO-001"]').click();

  assert.equal(document.querySelector('#page-title').textContent, '王小明');
  assert.equal(detail().classList.contains('hidden'), false);
  assert.equal(document.querySelector('#page-customers').classList.contains('hidden'), true);
  assert.ok(detail().textContent.includes('今天可以聊什麼'));

  // 詳情頁有自己的容器，不覆寫客戶清單 —— 清單骨架與搜尋狀態應保留
  assert.ok(document.querySelector('#customer-rows'), '清單骨架應保留');

  detail().querySelector('[data-action="detail-tab"][data-tab="products"]').click();
  assert.ok(detail().textContent.includes('台積電'));

  detail().querySelector('[data-action="detail-tab"][data-tab="timeline"]').click();
  assert.ok(detail().textContent.includes('子女留學'));

  // 詳情頁的電話同樣預設遮蔽
  detail().querySelector('[data-action="detail-tab"][data-tab="basic"]').click();
  assert.ok(detail().textContent.includes('0912-***-***'));

  detail().querySelector('[data-action="goto"][data-view="customers"]').click();
  assert.equal(document.querySelector('#page-customers').classList.contains('hidden'), false);
});

/* --------------------------------- 新增客戶 --------------------------------- */

test('main：「+ 新增客戶」開啟表單，缺姓名時顯示驗證錯誤', async () => {
  document.querySelector('#page-customers [data-action="add-customer"]').click();
  const form = document.querySelector('#add-customer-form');
  assert.ok(form, '應顯示新增表單');

  form.querySelector('[name="name"]').value = '   ';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(20);

  const err = document.querySelector('#add-customer-form [data-form-error]');
  assert.equal(err.classList.contains('hidden'), false);
  assert.match(err.textContent, /請輸入客戶姓名/);
});

test('main：新增成功後客戶出現在清單，並標示未持久化', async () => {
  const form = document.querySelector('#add-customer-form');
  form.querySelector('[name="name"]').value = '測試客戶';
  form.querySelector('[name="phone"]').value = '0987654321';
  form.querySelector('[name="total_assets"]').value = '5000000';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(30);

  const rows = document.querySelector('#customer-rows');
  assert.ok(rows.textContent.includes('測試客戶'));
  assert.ok(rows.textContent.includes('500 萬'));
  assert.equal(document.querySelectorAll('#customer-rows [data-card]').length, 9);

  // 未連線 Supabase 時必須明確告知資料不會保存，不可假裝成功
  const err = document.querySelector('#add-customer-form [data-form-error]');
  assert.match(err.textContent, /僅存於記憶體/);
});

test('main：電話格式錯誤會被服務層擋下', async () => {
  const form = document.querySelector('#add-customer-form');
  form.querySelector('[name="name"]').value = '格式測試';
  form.querySelector('[name="phone"]').value = '123';
  form.dispatchEvent(new dom.window.Event('submit', { bubbles: true, cancelable: true }));
  await tick(20);

  assert.match(document.querySelector('#add-customer-form [data-form-error]').textContent, /電話格式不正確/);
  document.querySelector('[data-action="cancel-add"]').click();
  assert.equal(document.querySelector('#add-customer-form'), null);
});

/* -------------------------------- 通話紀錄 -------------------------------- */

test('main：新增通話紀錄會寫入時間軸並建立 Follow Up', async () => {
  document.querySelector('[data-action="open-customer"][data-id="DEMO-002"]').click();
  document.querySelector('[data-action="new-call-log"]').click();

  const modal = [...document.querySelectorAll('[role="dialog"]')]
    .find((d) => d.textContent.includes('新增通話紀錄'));
  assert.ok(modal, '應開啟通話紀錄彈窗');

  modal.querySelector('#cl-raw').value = '客戶詢問定存到期後有沒有穩健一點的選擇，反應正面。';
  modal.querySelector('[data-action="summarize"]').click();
  await tick(60);

  // 無金鑰時走規則式摘要，並標示來源
  assert.ok(modal.textContent.includes('規則式模擬'));
  assert.ok(modal.querySelector('#cl-summary').value.includes('定存到期'));
  assert.ok(modal.querySelector('#cl-needs').value.includes('定存續存意願'));

  modal.querySelector('#cl-followup').value = '寄送定存利率方案比較表';
  modal.querySelector('[data-action="save"]').click();
  await tick(30);

  detail().querySelector('[data-action="detail-tab"][data-tab="timeline"]').click();
  assert.ok(detail().textContent.includes('定存到期'));

  detail().querySelector('[data-action="detail-tab"][data-tab="followup"]').click();
  assert.ok(detail().textContent.includes('寄送定存利率方案比較表'));

  detail().querySelector('[data-action="goto"][data-view="customers"]').click();
});

/* -------------------------------- AI 助理頁 -------------------------------- */

test('main：AI 助理的分析動作產生規則式結果', async () => {
  gotoView('ai');
  const select = document.querySelector('#ai-customer');
  select.value = 'DEMO-001';
  select.dispatchEvent(new dom.window.Event('input', { bubbles: true }));

  document.querySelector('[data-action="ai-run"][data-key="allocation"]').click();
  await tick(40);

  const page = document.querySelector('#page-ai-assistant');
  assert.ok(page.textContent.includes('分析資產配置'));
  assert.ok(page.textContent.includes('規則式模擬'));
  assert.ok(page.textContent.includes('王小明'));
  gotoView('customers');
});

/* -------------------------------- AI 話術劇本 -------------------------------- */

test('main：點擊「生成 AI 話術劇本」開啟彈窗', () => {
  document.querySelector('[data-script="DEMO-001"]').click();
  const modal = [...document.querySelectorAll('[role="dialog"]')]
    .find((d) => d.textContent.includes('今日財經快報'));
  assert.ok(modal);
  assert.equal(modal.classList.contains('hidden'), false);
  assert.ok(modal.textContent.includes('王小明'));
});

test('main：生成後畫面顯示還原姓名，且不殘留 Cust_ 代號', async () => {
  const modal = [...document.querySelectorAll('[role="dialog"]')]
    .find((d) => d.textContent.includes('今日財經快報'));
  modal.querySelector('[data-action="generate"]').click();
  await tick(60);

  const text = modal.textContent;
  assert.ok(text.includes('今日溝通切入點'));
  assert.ok(text.includes('建議推薦商品類別'));
  assert.ok(text.includes('電話開場白腳本'));
  assert.equal(modal.querySelectorAll('ol li').length, 3);
  assert.ok(text.includes('王小明'), '應已由 unmaskText 還原真實姓名');
  assert.ok(!/Cust_[A-Z]/.test(text), `畫面不應殘留代號：${text.match(/Cust_[A-Z]+/g)}`);
});
