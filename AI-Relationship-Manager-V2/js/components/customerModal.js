/**
 * js/components/customerModal.js
 * -----------------------------------------------------------------------------
 * 客戶詳情彈窗 —— 基本資料 + 每日財經快報 + AI 銷售劇本生成
 *
 * 使用方式：
 *   const modal = createCustomerModal({
 *     onGenerate: async (customer) => {
 *       // 呼叫自家 BFF，由後端完成 mask → Gemini → unmask
 *       const res = await fetch('/api/insight', {
 *         method: 'POST',
 *         headers: { 'Content-Type': 'application/json' },
 *         body: JSON.stringify({ customerId: customer.id }),
 *       });
 *       if (!res.ok) throw new Error('生成失敗，請稍後再試');
 *       return res.json();   // { talkPoint, recommendedProduct, script[3] }
 *     },
 *   });
 *   document.body.append(modal.el);
 *   modal.open(customer, news);
 *
 * 架構界線：
 *  本元件「不」直接呼叫 geminiService —— 該模組讀取 process.env 且持有 API 金鑰，
 *  只能在 BFF 執行。前端一律透過自家後端端點取得已還原的結果。
 *
 * 安全：
 *  onGenerate 回傳的內容來自 LLM，屬不可信輸入，全部經 html`` 跳脫後才進 DOM。
 * -----------------------------------------------------------------------------
 */

import { maskPhone } from '../security/anonymizer.js';
import {
  html, el, raw, avatar, riskBadge, riskMeta, spinner, mockBadge,
  formatAssets, formatPercent, formatSignedPercent, formatPnl,
} from './domUtils.js';

const FOCUSABLE =
  'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

/**
 * @param {object} props
 * @param {(customer:object)=>Promise<{talkPoint:string,recommendedProduct:string,script:string[]}>} props.onGenerate
 * @param {(customer:object)=>void} [props.onClose]
 * @param {(customer:object)=>void} [props.onRevealPhone]
 * @returns {{ el: HTMLElement, open: Function, close: Function, destroy: Function }}
 */
export function createCustomerModal(props = {}) {
  const state = {
    customer: null,
    news: null,
    status: 'idle', // idle | loading | success | error
    insight: null,
    error: null,
    phoneRevealed: false,
    requestId: 0, // 防止前一次的慢回應覆蓋後一次的結果
  };

  const root = el(html`
    <div class="fixed inset-0 z-50 hidden" role="dialog" aria-modal="true" aria-labelledby="cm-title">
      <div data-backdrop class="absolute inset-0 bg-slate-900/50 backdrop-blur-sm transition-opacity"></div>
      <div class="absolute inset-0 flex items-end justify-center p-0 sm:items-center sm:p-6">
        <div data-panel
             class="flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-t-2xl bg-slate-50
                    shadow-2xl ring-1 ring-slate-900/10 sm:rounded-2xl"></div>
      </div>
    </div>`);

  const panel = root.querySelector('[data-panel]');
  let lastFocused = null;

  /* ============================ 區塊：客戶基本資料 ============================ */

  function profileCard() {
    const c = state.customer;
    const phone = state.phoneRevealed ? c.phone : maskPhone(c.phone);
    const portfolio = Array.isArray(c.portfolio) ? c.portfolio : [];

    return html`
      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <h3 class="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
          <span aria-hidden="true">👤</span> 客戶基本資料
        </h3>

        <dl class="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
          <div>
            <dt class="text-xs text-slate-400">客戶編號</dt>
            <dd class="mt-0.5 font-mono text-[13px] text-slate-700">${c.id}</dd>
          </div>
          <div>
            <dt class="text-xs text-slate-400">風險屬性</dt>
            <dd class="mt-0.5">${riskBadge(c.risk_level)}</dd>
          </div>
          <div>
            <dt class="text-xs text-slate-400">聯絡電話</dt>
            <dd class="mt-0.5 flex items-center gap-2">
              <span class="font-mono text-[13px] ${state.phoneRevealed ? 'text-slate-900' : 'text-slate-500'}">${phone || '—'}</span>
              ${c.phone
                ? raw(html`<button type="button" data-action="reveal-phone"
                           class="rounded px-1.5 py-0.5 text-[11px] text-sky-600 ring-1 ring-inset ring-sky-200 hover:bg-sky-50"
                           title="揭露動作將寫入稽核軌跡">${state.phoneRevealed ? '隱藏' : '顯示'}</button>`)
                : ''}
            </dd>
          </div>
          <div>
            <dt class="text-xs text-slate-400">預估資產</dt>
            <dd class="mt-0.5 text-base font-semibold tabular-nums text-slate-900">
              ${formatAssets(c.total_assets)} <span class="text-xs font-normal text-slate-400">TWD</span>
            </dd>
          </div>
        </dl>

        ${portfolio.length
          ? raw(html`
            <div class="mt-4 border-t border-slate-100 pt-3">
              <h4 class="mb-2 text-xs font-semibold text-slate-500">投資組合</h4>
              <ul class="space-y-2">
                ${raw(portfolio.map(holdingRow).join(''))}
              </ul>
            </div>`)
          : ''}
      </section>`;
  }

  function holdingRow(item) {
    const pnl = formatPnl(item.unrealized_pnl);
    const ratio = Math.max(0, Math.min(1, Number(item.ratio) || 0));
    return html`
      <li>
        <div class="flex items-baseline justify-between gap-2 text-[13px]">
          <span class="truncate text-slate-700">${item.name}</span>
          <span class="shrink-0 tabular-nums text-slate-500">${formatPercent(item.ratio)}</span>
        </div>
        <div class="mt-1 flex items-center gap-2">
          <div class="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
            <div class="h-full rounded-full bg-sky-500" style="width: ${(ratio * 100).toFixed(1)}%"></div>
          </div>
          <span class="w-24 shrink-0 text-right text-[11px] tabular-nums ${raw(pnl.cls)}">${pnl.text}</span>
        </div>
      </li>`;
  }

  /* ============================ 區塊：財經新聞快報 ============================ */

  function newsCard() {
    const n = state.news;
    if (!n) {
      return html`
        <section class="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-400 shadow-sm">
          無市場資料
        </section>`;
    }

    const keyIndices = n.indices.slice(0, 4);
    const topEtfs = n.etfTrends.slice(0, 3);

    return html`
      <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
        <div class="mb-3 flex items-center justify-between gap-2">
          <h3 class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
            <span aria-hidden="true">📈</span> 今日財經快報
          </h3>
          <div class="flex items-center gap-1.5">
            ${n.isMock ? mockBadge('模擬行情') : ''}
            <time class="text-[11px] text-slate-400">${String(n.asOf).slice(0, 16).replace('T', ' ')}</time>
          </div>
        </div>

        <div class="rounded-lg bg-gradient-to-br from-sky-50 to-indigo-50 p-3 ring-1 ring-inset ring-sky-100">
          <div class="flex items-center justify-between">
            <span class="text-[11px] font-medium text-sky-900/70">聯準會政策利率</span>
            <span class="font-mono text-sm font-semibold text-sky-900">${n.fed.currentRate}</span>
          </div>
          <p class="mt-1.5 text-[12px] leading-relaxed text-slate-600">${n.fed.marketExpectation}</p>
          <p class="mt-1 text-[11px] text-slate-400">下次會議 ${n.fed.nextMeeting}</p>
        </div>

        <div class="mt-3 grid grid-cols-2 gap-2">
          ${raw(keyIndices.map(indexTile).join(''))}
        </div>

        <div class="mt-4 border-t border-slate-100 pt-3">
          <h4 class="mb-2 text-xs font-semibold text-slate-500">熱門 ETF 趨勢</h4>
          <ul class="space-y-1.5">${raw(topEtfs.map(etfRow).join(''))}</ul>
        </div>

        <details class="mt-3 border-t border-slate-100 pt-3">
          <summary class="cursor-pointer list-none text-xs font-semibold text-slate-500 hover:text-slate-700">
            今日焦點（${n.headlines.length}）<span class="ml-1 text-slate-400">▾</span>
          </summary>
          <ul class="mt-2 space-y-1.5">
            ${raw(n.headlines.map((h) => html`
              <li class="flex gap-2 text-[12px] leading-snug">
                <span class="mt-0.5 shrink-0 rounded bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">${h.category}</span>
                <span class="text-slate-600">${h.title}</span>
              </li>`).join(''))}
          </ul>
        </details>
      </section>`;
  }

  function indexTile(i) {
    const up = Number(i.changePct) >= 0;
    return html`
      <div class="rounded-lg border border-slate-100 bg-slate-50/60 px-2.5 py-2">
        <div class="truncate text-[11px] text-slate-500">${i.name}</div>
        <div class="mt-0.5 flex items-baseline justify-between gap-1">
          <span class="font-mono text-[13px] font-semibold tabular-nums text-slate-900">
            ${Number(i.close).toLocaleString('zh-TW')}${i.unit ?? ''}
          </span>
          <span class="text-[11px] font-medium tabular-nums ${up ? 'text-rose-600' : 'text-emerald-600'}">
            ${formatSignedPercent(i.changePct)}
          </span>
        </div>
      </div>`;
  }

  function etfRow(e) {
    const icon = e.trend === 'up' ? '▲' : e.trend === 'down' ? '▼' : '—';
    const cls = e.trend === 'up' ? 'text-rose-600' : e.trend === 'down' ? 'text-emerald-600' : 'text-slate-400';
    return html`
      <li class="flex items-center gap-2 text-[12px]">
        <span class="w-3 shrink-0 text-[10px] ${raw(cls)}">${icon}</span>
        <span class="font-mono text-slate-500">${e.symbol}</span>
        <span class="truncate text-slate-700">${e.name}</span>
        <span class="ml-auto shrink-0 tabular-nums ${raw(cls)}">${formatSignedPercent(e.changePct)}</span>
      </li>`;
  }

  /* ============================ 區塊：AI 劇本 ============================ */

  function generateButton() {
    const loading = state.status === 'loading';
    const label = state.status === 'success' ? '重新生成劇本' : '生成今日 AI 銷售劇本';

    return html`
      <button type="button" data-action="generate" ${loading ? raw('disabled aria-busy="true"') : ''}
              class="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-indigo-600 to-sky-600
                     px-4 py-3 text-sm font-semibold text-white shadow-sm transition
                     hover:from-indigo-500 hover:to-sky-500 focus:outline-none focus-visible:ring-2
                     focus-visible:ring-sky-400 focus-visible:ring-offset-2 active:scale-[0.99]
                     disabled:cursor-not-allowed disabled:opacity-70 disabled:active:scale-100">
        ${loading ? spinner('h-4 w-4') : raw('<span aria-hidden="true">🤖</span>')}
        ${loading ? '生成中，請稍候…' : label}
      </button>`;
  }

  function skeleton() {
    const bar = (w) => `<div class="h-3 ${w} animate-pulse rounded bg-slate-200"></div>`;
    return html`
      <div class="mt-4 space-y-3" aria-live="polite" aria-label="AI 劇本生成中">
        <div class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div class="mb-3 h-2.5 w-24 animate-pulse rounded bg-slate-200"></div>
          ${raw(bar('w-full'))}<div class="h-2"></div>${raw(bar('w-4/5'))}
        </div>
        <div class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div class="mb-3 h-2.5 w-20 animate-pulse rounded bg-slate-200"></div>
          ${raw(bar('w-3/5'))}
        </div>
        <div class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div class="mb-3 h-2.5 w-28 animate-pulse rounded bg-slate-200"></div>
          ${raw(bar('w-full'))}<div class="h-2"></div>${raw(bar('w-11/12'))}<div class="h-2"></div>${raw(bar('w-3/4'))}
        </div>
      </div>`;
  }

  function errorCard() {
    return html`
      <div role="alert" class="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-4">
        <div class="flex items-start gap-3">
          <span class="text-lg" aria-hidden="true">⚠️</span>
          <div class="min-w-0 flex-1">
            <p class="text-sm font-medium text-rose-900">劇本生成失敗</p>
            <p class="mt-1 break-words text-[12px] text-rose-700">${state.error}</p>
            <button type="button" data-action="generate"
                    class="mt-3 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-500">
              重試
            </button>
          </div>
        </div>
      </div>`;
  }

  function insightCards() {
    const { talkPoint, recommendedProduct, script, _source } = state.insight;
    const meta = riskMeta(state.customer.risk_level);

    return html`
      <div class="mt-4 space-y-3" aria-live="polite">
        ${_source === 'mock' ? raw(html`<div class="text-right">${mockBadge('模擬生成結果（未設定 API 金鑰）')}</div>`) : ''}

        <section class="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4">
          <h3 class="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-indigo-700">
            <span aria-hidden="true">💡</span> 今日溝通切入點
          </h3>
          <p class="text-sm leading-relaxed text-slate-800">${talkPoint}</p>
        </section>

        <section class="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4">
          <h3 class="mb-1.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-emerald-700">
            <span aria-hidden="true">🎯</span> 建議推薦商品類別
          </h3>
          <p class="text-sm font-medium leading-relaxed text-slate-800">${recommendedProduct}</p>
          <p class="mt-2 text-[11px] text-emerald-800/70">
            已依客戶風險屬性 ${state.customer.risk_level}（${meta.label}）產生，仍須由理專進行適合度確認。
          </p>
        </section>

        <section class="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div class="mb-3 flex items-center justify-between gap-2">
            <h3 class="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500">
              <span aria-hidden="true">📞</span> 電話開場白腳本
            </h3>
            <button type="button" data-action="copy"
                    class="rounded-lg px-2 py-1 text-[11px] font-medium text-slate-500 ring-1 ring-inset ring-slate-200 hover:bg-slate-50">
              複製全文
            </button>
          </div>
          <ol class="space-y-2.5">
            ${raw(script.map((line, i) => html`
              <li class="flex gap-3">
                <span class="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-slate-900 text-[11px] font-semibold text-white">
                  ${i + 1}
                </span>
                <p class="pt-0.5 text-sm leading-relaxed text-slate-700">${line}</p>
              </li>`).join(''))}
          </ol>
        </section>

        <p class="px-1 text-[11px] leading-relaxed text-slate-400">
          本內容由 AI 生成，僅供理專溝通參考，不構成投資建議亦不代表本公司立場。
          實際銷售仍須完成 KYC 適合度評估與商品風險告知程序。
        </p>
      </div>`;
  }

  /* ================================ 主渲染 ================================ */

  function render() {
    const c = state.customer;
    if (!c) return;

    panel.innerHTML = html`
      <header class="flex items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
        <div class="flex min-w-0 items-center gap-3">
          ${avatar(c.name)}
          <div class="min-w-0">
            <h2 id="cm-title" class="truncate text-base font-semibold text-slate-900">${c.name}</h2>
            <p class="truncate font-mono text-[11px] text-slate-400">${c.id}</p>
          </div>
        </div>
        <button type="button" data-action="close" aria-label="關閉"
                class="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600
                       focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400">
          <svg class="h-5 w-5" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
            <path d="M6.28 5.22a.75.75 0 00-1.06 1.06L8.94 10l-3.72 3.72a.75.75 0 101.06 1.06L10 11.06l3.72 3.72a.75.75 0 101.06-1.06L11.06 10l3.72-3.72a.75.75 0 00-1.06-1.06L10 8.94 6.28 5.22z"/>
          </svg>
        </button>
      </header>

      <div class="flex-1 overflow-y-auto px-5 py-4">
        <div class="grid gap-3 md:grid-cols-2">
          ${raw(profileCard())}
          ${raw(newsCard())}
        </div>

        <div class="mt-4">${raw(generateButton())}</div>

        ${state.status === 'loading' ? raw(skeleton()) : ''}
        ${state.status === 'error' ? raw(errorCard()) : ''}
        ${state.status === 'success' && state.insight ? raw(insightCards()) : ''}
      </div>`;
  }

  /* ================================ 行為 ================================ */

  async function generate() {
    if (state.status === 'loading') return;
    const reqId = ++state.requestId;
    const customer = state.customer;

    state.status = 'loading';
    state.error = null;
    render();

    try {
      const insight = await props.onGenerate?.(customer);
      if (reqId !== state.requestId) return; // 已被更新的請求取代，丟棄結果

      if (!insight || !Array.isArray(insight.script)) {
        throw new Error('回應格式不正確，缺少 script 欄位');
      }
      state.insight = insight;
      state.status = 'success';
    } catch (err) {
      if (reqId !== state.requestId) return;
      state.error = err?.message ?? '未知錯誤';
      state.status = 'error';
    }
    render();
  }

  async function copyScript(button) {
    const text = state.insight?.script?.join('\n') ?? '';
    try {
      await navigator.clipboard.writeText(text);
      button.textContent = '已複製 ✓';
    } catch {
      button.textContent = '複製失敗';
    }
    setTimeout(() => { button.textContent = '複製全文'; }, 1600);
  }

  function trapFocus(event) {
    if (event.key !== 'Tab') return;
    const nodes = [...panel.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (nodes.length === 0) return;
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function onKeydown(event) {
    if (event.key === 'Escape') return close();
    trapFocus(event);
  }

  function onClick(event) {
    if (event.target.closest('[data-backdrop]')) return close();

    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'close') return close();
    if (action === 'generate') return generate();
    if (action === 'copy') return copyScript(event.target.closest('[data-action]'));
    if (action === 'reveal-phone') {
      state.phoneRevealed = !state.phoneRevealed;
      if (state.phoneRevealed) props.onRevealPhone?.(state.customer);
      return render();
    }
  }

  function open(customer, news) {
    if (!customer) return;
    lastFocused = document.activeElement;

    Object.assign(state, {
      customer,
      news: news ?? state.news,
      status: 'idle',
      insight: null,
      error: null,
      phoneRevealed: false,
    });
    state.requestId++; // 讓上一位客戶的未完成請求失效

    render();
    root.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeydown);
    panel.querySelector('[data-action="generate"]')?.focus();
  }

  function close() {
    if (root.classList.contains('hidden')) return;
    root.classList.add('hidden');
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKeydown);
    state.requestId++; // 關閉即作廢進行中的請求
    props.onClose?.(state.customer);
    lastFocused?.focus?.();
  }

  root.addEventListener('click', onClick);

  return {
    el: root,
    open,
    close,
    /** 更新市場資料（不影響開啟狀態） */
    setNews(news) {
      state.news = news;
      if (!root.classList.contains('hidden')) render();
    },
    destroy() {
      document.removeEventListener('keydown', onKeydown);
      root.removeEventListener('click', onClick);
      document.body.style.overflow = '';
      root.remove();
    },
  };
}
