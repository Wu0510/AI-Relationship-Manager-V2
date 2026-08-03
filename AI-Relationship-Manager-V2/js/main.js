/**
 * js/main.js —— SPA 主控制器
 * -----------------------------------------------------------------------------
 * 職責：
 *   1. 登入閘門：未登入不載入任何客戶資料、不掛載工作台
 *   2. 分頁路由與側邊欄狀態
 *   3. 資料匯流：Supabase → crmModel → insightEngine → 各 view
 *   4. AI 管線串接：去識別化 → Gemini → 還原姓名（金鑰未設定時走規則式）
 *   5. 事件分派：views 只產生帶 data-action 的 HTML，行為一律在這裡處理
 *
 * 業務邏輯留在 services/、security/、data/，本檔只負責串接與畫面狀態。
 * -----------------------------------------------------------------------------
 */

import { config, isSupabaseConfigured } from './config.js';
import { getCustomers, addCustomer } from './services/supabaseService.js';
import { fetchMarketNews } from './services/newsService.js';
import {
  configureGemini, generateAdvisorInsight, generateCustomerAnalysis, summarizeCallNote,
} from './services/geminiService.js';
import {
  AnonymizationSession, maskCustomerData, unmaskText, verifyNoLeak, scrubFreeText,
} from './security/anonymizer.js';
import { audit } from './security/auditLogger.js';
import { toCrmCustomers, buildTimeline } from './data/crmModel.js';
import { todayISO, formatFullDate, greeting, today } from './data/dateUtils.js';
import {
  scoreCustomers, collectReminders, dashboardStats, dailyBrief,
  analyzeCustomer, summarizeCallNote as ruleSummarizeCallNote,
} from './services/insightEngine.js';
import { buildCalendarEvents } from './services/calendarService.js';
import { createCrmStore } from './services/crmStore.js';
import { getPrefs, setPrefs } from './services/prefsStore.js';
import { currentUser, login, loginAsDemo, logout } from './services/authService.js';

import { createCustomerModal } from './components/customerModal.js';
import { createCallLogModal } from './components/callLogModal.js';
import { createAssistantPanel } from './components/assistantPanel.js';
import { createToaster } from './components/toast.js';
import { initTheme, toggleTheme, resolveDark } from './components/theme.js';
import { html, raw } from './components/domUtils.js';
import { avatarOf, TEXT_HEAD, TEXT_MUTED, TEXT_FAINT } from './components/styles.js';

import { renderLogin } from './views/login.js';
import { renderDashboard } from './views/dashboard.js';
import { renderCustomerDetail } from './views/customerDetail.js';
import { renderCalendar } from './views/calendar.js';
import { renderReminders } from './views/reminders.js';
import { renderAiAssistant } from './views/aiAssistant.js';
import { renderSettings } from './views/settings.js';
import {
  customerListShell, customerCard, addCustomerForm, applyFilter,
  skeletonRows, errorRow, noResultRow,
} from './views/customers.js';

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ============================================================================
 * 狀態
 * ==========================================================================*/

/** 側邊欄分頁 ↔ section id ↔ 標題 */
const PAGES = [
  { view: 'dashboard', id: 'page-dashboard', label: '首頁 Dashboard' },
  { view: 'customers', id: 'page-customers', label: '客戶管理' },
  { view: 'calendar', id: 'page-calendar', label: '行事曆' },
  { view: 'ai', id: 'page-ai-assistant', label: 'AI 助理' },
  { view: 'reminders', id: 'page-reminders', label: '提醒中心' },
  { view: 'settings', id: 'page-settings', label: '設定' },
];

const state = {
  user: currentUser(),
  loginError: '',
  loginSubmitting: false,

  rows: [],            // Supabase 原始資料列
  customers: [],       // toCrmCustomer() 後的視圖模型
  source: null,        // 'supabase' | 'fallback'
  loading: true,
  error: null,
  adding: false,
  revealed: new Set(), // 已揭露電話的客戶 id（僅存活於本次瀏覽）

  view: 'dashboard',
  selectedId: null,
  detailTab: 'basic',
  remindersTab: 'all',
  filter: { keyword: '', risk: '全部', sort: 'assets' },
  calendar: { year: today().getFullYear(), month: today().getMonth(), selectedKey: todayISO() },
  aiConsole: { customerId: null, action: null, status: 'idle', output: '', highlights: [], error: null, source: null, model: null },
  bellOpen: false,
};

const session = new AnonymizationSession(); // 代號 ⇄ 真名對照表，僅存於記憶體
const store = createCrmStore();

let news = null;
let scriptModal = null;
let callLogModal = null;
let assistant = null;
let toaster = null;
let rowsEl = null;
let formEl = null;

/** 有金鑰（或走 BFF）才算真的接上 LLM；否則全站 AI 走規則式並標示來源 */
const aiMode = () => (config.MODE === 'bff' || config.GEMINI_API_KEY ? 'gemini' : 'rule-based');

/* ============================================================================
 * 視圖脈絡：每次渲染前重算一次，各 view 只讀不寫
 * ==========================================================================*/

function buildContext() {
  const prefs = getPrefs();
  const opts = { staleDays: prefs.staleDays };
  const followUps = store.followUps;
  const todos = store.todos;
  const callLogs = store.callLogs;

  const suggestions = scoreCustomers(state.customers, followUps, opts);
  const reminders = collectReminders(state.customers, followUps, opts);
  const customer = state.customers.find((c) => String(c.id) === String(state.selectedId)) ?? null;

  return {
    ...state,
    prefs,
    followUps,
    todos,
    callLogs,
    store,
    storePersistent: store.persistent,
    news,
    aiMode: aiMode(),
    suggestions,
    reminders,
    stats: dashboardStats(state.customers, followUps, todos, opts),
    brief: dailyBrief(suggestions),
    customer,
    timeline: customer ? buildTimeline(customer, store.callLogsFor(customer.id)) : [],
    phoneRevealed: customer ? state.revealed.has(customer.id) : false,
    calendarEvents: buildCalendarEvents({
      customers: state.customers,
      followUps,
      callLogs,
      year: state.calendar.year,
    }),
  };
}

/* ============================================================================
 * 一、登入閘門
 * ==========================================================================*/

/**
 * 未登入時只渲染登入頁，且**不**發出任何客戶資料請求。
 * 前端登入擋不住有心人（真正的防線是 RLS），但至少不該在未登入狀態就把
 * 整份客戶名單抓進記憶體等著被讀。
 */
function renderAuthGate() {
  const shell = $('#app-shell');
  const gate = $('#auth-gate');
  if (!gate) return true;

  if (state.user) {
    gate.classList.add('hidden');
    gate.innerHTML = '';
    shell?.classList.remove('hidden');
    assistant?.el.classList.remove('hidden');
    return true;
  }

  shell?.classList.add('hidden');
  gate.classList.remove('hidden');
  assistant?.el.classList.add('hidden'); // 登入前不該有可查詢客戶資料的入口
  gate.innerHTML = renderLogin({
    error: state.loginError,
    submitting: state.loginSubmitting,
    dark: resolveDark(),
  });
  $('#login-email', gate)?.focus();
  return false;
}

function onAuthSubmit(event) {
  if (event.target?.id !== 'login-form') return;
  event.preventDefault();

  const result = login({
    email: $('#login-email')?.value,
    password: $('#login-password')?.value,
    remember: $('#login-remember')?.checked ?? true,
  });

  if (!result.ok) {
    state.loginError = result.error;
    return renderAuthGate();
  }

  state.user = result.user;
  state.loginError = '';
  enterApp();
}

function onAuthClick(event) {
  const action = event.target.closest('[data-action]')?.dataset.action;
  if (action === 'demo-login') {
    state.user = loginAsDemo();
    state.loginError = '';
    return enterApp();
  }
  if (action === 'toggle-theme') {
    toggleTheme();
    return renderAuthGate();
  }
  if (action === 'forgot-password') {
    toaster.info('示範原型：忘記密碼流程尚未實作');
  }
}

function doLogout() {
  logout();
  state.user = null;
  // 清掉記憶體中的客戶資料與對照表，避免登出後仍留在 heap 裡
  state.rows = [];
  state.customers = [];
  state.selectedId = null;
  state.revealed.clear();
  session.clear();
  assistant?.close();
  renderAuthGate();
  toaster.success('已登出');
}

/* ============================================================================
 * 二、外框：側邊欄 / 頂欄
 * ==========================================================================*/

const NAV_ACTIVE = ['bg-indigo-600/20', 'text-indigo-400', 'font-medium'];
const NAV_IDLE = ['text-slate-400', 'hover:bg-slate-800', 'hover:text-white'];

/**
 * 側邊欄只建一次，之後僅切換 active class。
 * 每次重繪都重建 innerHTML 會換掉 DOM 節點，導致焦點消失、CSS transition 中斷。
 */
function renderSidebar() {
  const nav = $('#sidebar-nav');
  if (!nav) return;

  if (!nav.querySelector('.nav-btn')) {
    nav.innerHTML = PAGES.map((p) => html`
      <button type="button" data-target="${p.id}" data-view="${p.view}" title="${p.label}"
              class="nav-btn flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm transition
                     text-slate-400 hover:bg-slate-800 hover:text-white">
        <i class="${raw(NAV_ICONS[p.view])} w-5 shrink-0 text-center" aria-hidden="true"></i>
        <span class="nav-label hidden truncate md:inline">${p.label}</span>
      </button>`).join('');
  }

  // 客戶詳情視為「客戶管理」的子頁，維持該項目為 active
  const activeView = state.view === 'customerDetail' ? 'customers' : state.view;
  for (const btn of nav.querySelectorAll('.nav-btn')) {
    const on = btn.dataset.view === activeView;
    btn.classList.remove(...(on ? NAV_IDLE : NAV_ACTIVE));
    btn.classList.add(...(on ? NAV_ACTIVE : NAV_IDLE));
  }
}

const NAV_ICONS = {
  dashboard: 'fa-solid fa-chart-pie',
  customers: 'fa-solid fa-users',
  calendar: 'fa-regular fa-calendar-days',
  ai: 'fa-solid fa-wand-magic-sparkles',
  reminders: 'fa-regular fa-bell',
  settings: 'fa-solid fa-gear',
};

function renderTopbar(ctx) {
  const title = $('#page-title');
  const page = PAGES.find((p) => p.view === state.view);
  if (title) {
    title.textContent = state.view === 'customerDetail'
      ? (ctx.customer?.name ?? '客戶詳情')
      : (page?.label ?? '');
  }

  const date = $('#page-date');
  if (date) date.textContent = formatFullDate();

  const hello = $('#topbar-greeting');
  if (hello) hello.textContent = `${greeting()}，${state.user?.name ?? ''}`;

  renderBell(ctx);

  const avatar = $('#topbar-avatar');
  if (avatar) avatar.innerHTML = html`${avatarOf(state.user?.name ?? '?', 'sm')}`;

  const themeIcon = $('#theme-icon');
  if (themeIcon) themeIcon.className = resolveDark() ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
}

/** 鈴鐺：只放最緊急的前 5 筆，其餘導向提醒中心 */
function renderBell(ctx) {
  const items = [
    ...ctx.reminders.followUps.filter((r) => r.customer).map((r) => ({
      customer: r.customer, text: r.followUp.content, days: r.days,
    })),
    ...ctx.reminders.cdMaturity.map((r) => ({
      customer: r.customer, text: `定存到期：${r.product.name}`, days: r.days,
    })),
    ...ctx.reminders.birthdays.map((r) => ({ customer: r.customer, text: '生日提醒', days: r.days })),
  ].sort((a, b) => a.days - b.days);

  const count = items.length;
  const dot = $('#bell-count');
  if (dot) {
    dot.textContent = count > 9 ? '9+' : String(count);
    dot.classList.toggle('hidden', count === 0);
  }

  const dropdown = $('#bell-dropdown');
  if (!dropdown) return;
  dropdown.classList.toggle('hidden', !state.bellOpen);
  if (!state.bellOpen) return;

  dropdown.innerHTML = html`
    <p class="border-b border-slate-200 px-4 py-2.5 text-xs font-semibold ${raw(TEXT_MUTED)} dark:border-slate-800">
      近期提醒
    </p>
    <div class="max-h-64 overflow-y-auto p-1">
      ${count === 0
        ? raw(html`<p class="px-3 py-6 text-center text-xs ${raw(TEXT_FAINT)}">目前沒有待處理提醒</p>`)
        : raw(items.slice(0, 5).map((r) => html`
          <button type="button" data-action="open-customer" data-id="${r.customer.id}"
                  class="w-full rounded-lg px-3 py-2 text-left text-xs transition hover:bg-slate-50 dark:hover:bg-slate-800">
            <span class="font-medium ${raw(TEXT_HEAD)}">${r.customer.name}</span>
            <span class="${raw(TEXT_MUTED)}"> · ${r.text}</span>
          </button>`).join(''))}
    </div>
    <button type="button" data-action="goto" data-view="reminders"
            class="w-full border-t border-slate-200 px-4 py-2.5 text-xs font-medium text-indigo-600
                   hover:bg-slate-50 dark:border-slate-800 dark:text-indigo-400 dark:hover:bg-slate-800">
      查看全部提醒 →
    </button>`;
}

/* ============================================================================
 * 三、路由與渲染
 * ==========================================================================*/

function showPage(view) {
  const target = view === 'customerDetail'
    ? 'page-customer-detail'
    : PAGES.find((p) => p.view === view)?.id;
  $$('.page-content').forEach((sec) => sec.classList.toggle('hidden', sec.id !== target));
}

/** 全站重繪。客戶清單另走 renderRows()，避免每次都重建搜尋框而丟失焦點 */
function render() {
  if (!renderAuthGate()) return;

  const ctx = buildContext();
  renderSidebar();
  renderTopbar(ctx);
  showPage(state.view);

  if (state.view === 'dashboard') mount('#page-dashboard', renderDashboard(ctx));
  else if (state.view === 'calendar') mount('#page-calendar', renderCalendar(ctx));
  else if (state.view === 'reminders') mount('#page-reminders', renderReminders(ctx));
  else if (state.view === 'settings') mount('#page-settings', renderSettings(ctx));
  else if (state.view === 'ai') mount('#page-ai-assistant', renderAiAssistant(ctx));
  else if (state.view === 'customerDetail') mount('#page-customer-detail', renderCustomerDetail(ctx));
  else if (state.view === 'customers') mountCustomerList();
}

function mount(selector, markup) {
  const el = $(selector);
  if (el) el.innerHTML = markup;
}

/* ============================================================================
 * 四、客戶清單
 * ==========================================================================*/

/**
 * 客戶列表沿用 V2 既有 DOM 合約（#customer-search / #customer-rows / [data-card]）。
 * 骨架只建一次 —— 詳情頁有自己的容器，不會覆寫這裡，因此搜尋字串與焦點都能保留。
 */
function mountCustomerList() {
  const container = $('#customer-list-container');
  if (!container) return;

  if (!$('#customer-rows', container)) {
    container.innerHTML = customerListShell(state.filter);
    rowsEl = $('#customer-rows', container);
    formEl = $('#customer-form', container);
  }
  renderRows();
}

function renderRows() {
  if (!rowsEl?.isConnected) {
    rowsEl = $('#customer-rows');
    formEl = $('#customer-form');
  }
  if (!rowsEl) return;

  if (state.loading) {
    rowsEl.innerHTML = skeletonRows();
    return;
  }
  if (state.error) {
    rowsEl.innerHTML = errorRow(state.error);
    return;
  }

  const { staleDays } = getPrefs();
  const rows = applyFilter(state.customers, state.filter);
  rowsEl.innerHTML = rows.length
    ? rows.map((c) => customerCard(c, { revealed: state.revealed.has(c.id), staleDays })).join('')
    : noResultRow(Boolean(state.filter.keyword));

  renderMeta(rows.length);
}

function renderMeta(visible) {
  const count = $('#customer-count');
  if (count) count.textContent = `共 ${visible ?? state.customers.length} / ${state.customers.length} 位`;

  const badgeEl = $('#customer-source');
  if (!badgeEl || !state.source) return;
  badgeEl.innerHTML = state.source === 'fallback'
    ? html`<span class="rounded bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-200
                        dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900">⚠ 示範資料（未連線 Supabase）</span>`
    : html`<span class="rounded bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200
                        dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900">✓ Supabase 已連線</span>`;
}

/* ============================================================================
 * 五、新增客戶
 * ==========================================================================*/

function toggleAddForm(show) {
  state.adding = show ?? !state.adding;
  if (!formEl) return;
  formEl.innerHTML = state.adding ? addCustomerForm() : '';
  if (state.adding) $('#add-customer-form input[name="name"]')?.focus();
}

async function onFormSubmit(event) {
  if (event.target.id !== 'add-customer-form') return;
  event.preventDefault();

  const form = event.target;
  const submitBtn = form.querySelector('button[type="submit"]');
  const errorEl = form.querySelector('[data-form-error]');
  const showFormError = (msg) => {
    errorEl.textContent = msg;
    errorEl.classList.remove('hidden');
  };

  submitBtn.disabled = true;
  submitBtn.textContent = '儲存中…';
  errorEl.classList.add('hidden');

  const fd = new FormData(form);
  const { data, source, error } = await addCustomer({
    name: fd.get('name'),
    phone: fd.get('phone'),
    occupation: fd.get('occupation'),
    birthday: fd.get('birthday'),
    risk_level: fd.get('risk_level'),
    total_assets: fd.get('total_assets'),
  });

  submitBtn.disabled = false;
  submitBtn.textContent = '儲存';

  if (!data) return showFormError(error ?? '新增失敗');
  if (source === 'fallback') showFormError('⚠ 未連線 Supabase，此筆資料僅存於記憶體，重新整理後即消失');
  else toggleAddForm(false);

  await logAudit('MASK', data, { op: 'insert' });
  state.rows = [data, ...state.rows];
  refreshCustomers();
  renderRows();
}

/** 原始資料列 → CRM 視圖模型。門檻改變或資料變動時都要重算 */
function refreshCustomers() {
  state.customers = toCrmCustomers(state.rows, { staleDays: getPrefs().staleDays });
}

/* ============================================================================
 * 六、AI 管線
 * ==========================================================================*/

const logAudit = (action, customer, detail) =>
  audit(
    { action, operatorId: config.OPERATOR_ID, customerKey: customer?.id, detail },
    { salt: config.AUDIT_SALT },
  );

/** 取得原始資料列（送 LLM 前一律用原始列，不用含推導欄位的視圖模型） */
const rowOf = (customer) => state.rows.find((r) => String(r.id) === String(customer.id)) ?? customer;

/**
 * 去識別化 → 送 Gemini → 還原真實姓名。
 * MODE='bff' 時整段改由後端執行，前端不接觸 API 金鑰，也拿不到對照表。
 */
async function generateInsight(customer) {
  if (config.MODE === 'bff') {
    const res = await fetch(config.BFF_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ customerId: customer.id }),
    });
    if (!res.ok) throw new Error(`後端回應 ${res.status}，請稍後再試`);
    return res.json();
  }

  const masked = maskCustomerData(rowOf(customer), { session });
  await logAudit('MASK', customer, { code_name: masked.code_name });

  // 送出前最後防線：確認 payload 內確實不含真實 PII
  const { safe, violations } = verifyNoLeak(masked, customer);
  if (!safe) throw new Error(`偵測到個資殘留，已中止送出：${violations.join('；')}`);

  const insight = await generateAdvisorInsight(masked, news, { operatorId: config.OPERATOR_ID });

  await logAudit('UNMASK', customer, { code_name: masked.code_name });
  const reveal = (text) => unmaskText(text, customer, { session });
  return {
    ...insight,
    talkPoint: reveal(insight.talkPoint),
    recommendedProduct: reveal(insight.recommendedProduct),
    script: insight.script.map(reveal),
  };
}

/**
 * AI 助理頁的分析動作。
 * 未設定金鑰時走 insightEngine 的規則式版本 —— 完全不外送資料，並標示來源。
 */
async function runAnalysis(customer, action) {
  const ctxForRules = {
    followUps: store.followUps,
    timeline: buildTimeline(customer, store.callLogsFor(customer.id)),
  };

  if (aiMode() !== 'gemini') {
    return { ...analyzeCustomer(customer, action, ctxForRules), highlights: [] };
  }

  const masked = maskCustomerData(rowOf(customer), { session });
  const { safe, violations } = verifyNoLeak(masked, customer);
  if (!safe) throw new Error(`偵測到個資殘留，已中止送出：${violations.join('；')}`);
  await logAudit('MASK', customer, { code_name: masked.code_name, task: action });

  const result = await generateCustomerAnalysis(masked, news, {
    action,
    operatorId: config.OPERATOR_ID,
  });

  // 無金鑰時 generateCustomerAnalysis 回空字串，退回規則式而不是顯示空白
  if (!result.text) return { ...analyzeCustomer(customer, action, ctxForRules), highlights: [] };

  await logAudit('UNMASK', customer, { code_name: masked.code_name, task: action });
  const reveal = (text) => unmaskText(text, customer, { session });
  return {
    text: reveal(result.text),
    highlights: result.highlights.map(reveal),
    source: 'gemini',
    model: result._model,
  };
}

/**
 * 通話筆記整理。
 *
 * 這是全站最敏感的一條路徑：原始筆記是自由文字，最可能夾帶客戶與第三人的姓名、
 * 電話。流程為 scrubFreeText（帶入已知姓名變體）→ geminiService 再驗一次 →
 * 送出 → 收回後還原代號。任何一步不通過就整段不送，改用本機規則式摘要。
 */
async function summarizeNote(rawText, customer) {
  if (aiMode() !== 'gemini') return ruleSummarizeCallNote(rawText);

  const masked = maskCustomerData(rowOf(customer), { session });
  const record = session.lookup(rowOf(customer));
  const scrubbed = scrubFreeText(rawText, {
    nameVariants: record?.variants ?? [customer.name],
    codeName: masked.code_name,
    detectPersonTitles: true,
  });

  try {
    const result = await summarizeCallNote(scrubbed, {
      scrubbed: true,
      codeName: masked.code_name,
      operatorId: config.OPERATOR_ID,
    });
    await logAudit('UNMASK', customer, { code_name: masked.code_name, task: 'call-note-summary' });

    const reveal = (text) => unmaskText(text, customer, { session });
    return {
      summary: reveal(result.summary),
      needs: result.needs.map(reveal),
      reaction: result.reaction,
      followUp: reveal(result.followUp),
      source: 'gemini',
    };
  } catch (err) {
    // LLM 不可用時不該讓理專無法記錄通話 —— 降級為本機摘要並照實標示
    console.warn(`[main] AI 摘要失敗，改用規則式：${err.message}`);
    return ruleSummarizeCallNote(rawText);
  }
}

/* ============================================================================
 * 七、事件分派
 * ==========================================================================*/

const byId = (id) => state.customers.find((c) => String(c.id) === String(id));

function openCustomer(id) {
  const customer = byId(id);
  if (!customer) return;
  state.selectedId = customer.id;
  state.view = 'customerDetail';
  state.detailTab = 'basic';
  state.bellOpen = false;
  render();
}

function goto(view) {
  state.view = view;
  state.selectedId = null;
  state.bellOpen = false;
  render();
}

async function onAppClick(event) {
  // --- 相容既有 DOM 合約：[data-reveal] / [data-script] ---
  const revealBtn = event.target.closest('[data-reveal]');
  if (revealBtn) {
    const customer = byId(revealBtn.dataset.reveal);
    if (!customer) return;
    if (state.revealed.has(customer.id)) state.revealed.delete(customer.id);
    else {
      state.revealed.add(customer.id);
      logAudit('UNMASK', customer, { field: 'phone' }); // need-to-know 揭露須留軌跡
    }
    return state.view === 'customerDetail' ? render() : renderRows();
  }

  const scriptBtn = event.target.closest('[data-script]');
  if (scriptBtn) {
    const customer = byId(scriptBtn.dataset.script);
    if (customer) scriptModal.open(rowOf(customer), news);
    return;
  }

  // --- 側邊欄 ---
  const navBtn = event.target.closest('#sidebar-nav .nav-btn');
  if (navBtn?.dataset.view) return goto(navBtn.dataset.view);

  const el = event.target.closest('[data-action]');
  if (!el) return;
  const { action, id, view, tab, key, delta, value } = el.dataset;

  switch (action) {
    case 'goto': return goto(view);
    case 'open-customer': return openCustomer(id);
    case 'detail-tab':
      state.detailTab = tab;
      return render();

    case 'add-customer': return toggleAddForm();
    case 'cancel-add': return toggleAddForm(false);

    case 'toggle-todo':
      store.toggleTodo(id);
      return render();

    case 'complete-followup': {
      const done = store.completeFollowUp(id);
      if (done) toaster.success('Follow Up 已標記完成');
      return render();
    }

    case 'reminders-tab':
      state.remindersTab = tab;
      return render();

    case 'cal-shift': {
      const next = state.calendar.month + Number(delta);
      state.calendar.month = ((next % 12) + 12) % 12;
      state.calendar.year += Math.floor(next / 12);
      return render();
    }
    case 'cal-today':
      state.calendar = { year: today().getFullYear(), month: today().getMonth(), selectedKey: todayISO() };
      return render();
    case 'cal-day':
      state.calendar.selectedKey = key;
      return render();

    case 'ai-select':
      state.aiConsole = { ...state.aiConsole, customerId: id, action: null, output: '', highlights: [], status: 'idle' };
      return render();
    case 'ai-analyze':
      state.aiConsole = { ...state.aiConsole, customerId: id, action: null, output: '', highlights: [], status: 'idle' };
      return goto('ai');
    case 'ai-run': return runAiConsole(key);

    case 'new-call-log': {
      const customer = byId(id);
      if (customer) callLogModal.open(customer);
      return;
    }
    case 'call-customer': {
      const customer = byId(id);
      // 原型不實際撥號；真實系統應接 CTI 並在此寫入通聯稽核紀錄
      return toaster.info(`示範原型：撥打 ${customer?.name ?? ''} 需接 CTI 系統`);
    }

    case 'toggle-bell':
      state.bellOpen = !state.bellOpen;
      return render();

    case 'toggle-theme':
      toggleTheme();
      return render();
    case 'set-theme':
      setPrefs({ theme: value });
      return render();

    case 'logout': return doLogout();

    case 'clear-local':
      store.clear();
      toaster.success('已清除本機工作資料');
      return render();

    default:
  }
}

async function runAiConsole(action) {
  const ctx = buildContext();
  const customer = ctx.customers.find((c) => String(c.id) === String(state.aiConsole.customerId))
    ?? ctx.customers[0];
  if (!customer) return;

  state.aiConsole = {
    ...state.aiConsole, customerId: customer.id, action, status: 'loading', error: null,
  };
  render();

  try {
    const result = await runAnalysis(customer, action);
    // 期間使用者可能已切換動作或客戶，晚到的結果不覆蓋畫面
    if (state.aiConsole.action !== action || String(state.aiConsole.customerId) !== String(customer.id)) return;
    state.aiConsole = {
      ...state.aiConsole,
      status: 'ready',
      output: result.text,
      highlights: result.highlights ?? [],
      source: result.source,
      model: result.model ?? null,
    };
  } catch (err) {
    if (state.aiConsole.action !== action) return;
    state.aiConsole = { ...state.aiConsole, status: 'error', error: err.message };
  }
  render();
}

/** 搜尋框與篩選 */
let searchTimer;
function onAppInput(event) {
  const target = event.target;

  if (target.id === 'customer-search') {
    const value = target.value;
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.filter.keyword = value;
      renderRows();
    }, 180);
    return;
  }

  if (target.id === 'stale-days') {
    const label = $('#stale-days-label');
    if (label) label.textContent = `${target.value} 天`;
    return;
  }

  if (target.id === 'ai-customer') {
    state.aiConsole = { ...state.aiConsole, customerId: target.value, action: null, output: '', status: 'idle' };
    render();
  }
}

function onAppChange(event) {
  const target = event.target;

  if (target.id === 'customer-risk') {
    state.filter.risk = target.value;
    return renderRows();
  }
  if (target.id === 'customer-sort') {
    state.filter.sort = target.value;
    return renderRows();
  }
  if (target.id === 'stale-days') {
    setPrefs({ staleDays: Number(target.value) });
    refreshCustomers(); // 門檻影響自動標籤，需重算視圖模型
    return render();
  }
}

/* ============================================================================
 * 八、啟動
 * ==========================================================================*/

/** 登入後才載入資料並掛載工作台 */
async function enterApp() {
  render();
  await loadData();
}

async function loadData() {
  state.loading = true;
  renderRows();

  const [result, marketNews] = await Promise.all([
    getCustomers({ advisorId: config.OPERATOR_ID }),
    news ? Promise.resolve(news) : fetchMarketNews(),
  ]);

  news = marketNews;
  scriptModal?.setNews(news);

  state.rows = result.data;
  state.source = result.source;
  state.loading = false;
  // 已設定 Supabase 卻仍退回 Fallback，代表是真的連線異常，需讓使用者看到
  state.error = result.error && isSupabaseConfigured ? result.error : null;

  refreshCustomers();

  // 首次使用時給一份示範 Follow Up 與今日待辦，讓畫面一開就有東西可看
  store.seed(state.customers, (customers) =>
    scoreCustomers(customers, store.followUps, { staleDays: getPrefs().staleDays })
      .slice(0, 5)
      .map((s) => ({ customerId: s.customer.id, reason: s.reasons[0] })));

  if (!state.aiConsole.customerId) state.aiConsole.customerId = state.customers[0]?.id ?? null;

  render();
}

function boot() {
  initTheme();
  configureGemini({ apiKey: config.GEMINI_API_KEY, model: config.GEMINI_MODEL });

  toaster = createToaster();
  document.body.append(toaster.el);

  scriptModal = createCustomerModal({
    onGenerate: generateInsight,
    onRevealPhone: (c) => logAudit('UNMASK', c, { field: 'phone' }),
  });
  document.body.append(scriptModal.el);

  callLogModal = createCallLogModal({
    onSummarize: summarizeNote,
    onSave: (entry) => {
      const { followUp } = store.addCallLog(entry);
      // 通話後最近聯絡日應更新；資料列尚未寫回 DB，先更新記憶體副本
      const row = state.rows.find((r) => String(r.id) === String(entry.customerId));
      if (row) row.last_contact = entry.date;
      refreshCustomers();
      toaster.success(followUp ? '已儲存通話紀錄，並建立 Follow Up' : '已儲存通話紀錄');
      render();
    },
    persistent: store.persistent,
  });
  document.body.append(callLogModal.el);

  assistant = createAssistantPanel({
    getContext: buildContext,
    onOpenCustomer: openCustomer,
  });
  document.body.append(assistant.el);

  // 事件一律掛在 document：views 每次重繪都會換掉 DOM 節點
  document.addEventListener('click', onAppClick);
  document.addEventListener('click', onAuthClick);
  document.addEventListener('input', onAppInput);
  document.addEventListener('change', onAppChange);
  document.addEventListener('submit', onFormSubmit);
  document.addEventListener('submit', onAuthSubmit);

  // 點畫面其他地方收起鈴鐺選單
  document.addEventListener('click', (event) => {
    if (state.bellOpen && !event.target.closest('#bell-wrap')) {
      state.bellOpen = false;
      render();
    }
  });

  store.subscribe(() => {
    if (state.view === 'dashboard' || state.view === 'reminders') render();
  });

  if (!state.user) {
    renderAuthGate();
    return Promise.resolve();
  }
  return enterApp();
}

boot().catch((err) => {
  console.error(err);
  state.loading = false;
  state.error = err.message;
  renderRows();
});
