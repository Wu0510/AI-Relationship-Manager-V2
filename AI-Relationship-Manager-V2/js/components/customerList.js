/**
 * js/components/customerList.js
 * -----------------------------------------------------------------------------
 * 客戶清單表格
 *
 * 使用方式：
 *   const list = createCustomerList({
 *     customers,
 *     onGenerateScript: (customer) => modal.open(customer, news),
 *     onRevealPhone:    (customer) => auditAndReveal(customer),   // 選用
 *   });
 *   document.querySelector('#app').append(list.el);
 *   list.update(nextCustomers);
 *
 * 合規設計：
 *  - 電話預設以遮蔽形式顯示，需點擊「顯示」才揭露完整號碼，
 *    且會觸發 onRevealPhone callback 供上層寫入稽核軌跡。
 *    理專有正當業務需要看到客戶電話，但「預設全表攤開」在螢幕側錄、
 *    截圖外流的情境下風險過高，改為 need-to-know 揭露。
 *  - 所有欄位皆經 html`` 跳脫，備註等自由文字不會造成 XSS。
 * -----------------------------------------------------------------------------
 */

import { maskPhone } from '../security/anonymizer.js';
import {
  html, el, raw, avatar, riskBadge, formatAssets, mockBadge,
} from './domUtils.js';

const SORTABLE = { name: '姓名', total_assets: '預估資產', risk_level: '風險屬性' };

/**
 * @param {object} props
 * @param {object[]} [props.customers=[]]
 * @param {(customer:object)=>void} props.onGenerateScript  點擊「AI 話術劇本」
 * @param {(customer:object)=>void} [props.onRevealPhone]   點擊「顯示完整號碼」
 * @param {(customer:object)=>void} [props.onSelect]        點擊整列
 * @param {string} [props.source]  'supabase' | 'fallback'，用於顯示資料來源浮水印
 * @returns {{ el: HTMLElement, update: Function, destroy: Function }}
 */
export function createCustomerList(props = {}) {
  const state = {
    customers: props.customers ?? [],
    source: props.source ?? 'supabase',
    keyword: '',
    sortKey: 'total_assets',
    sortDir: 'desc',
    revealed: new Set(), // 已揭露電話的客戶 id（僅存在本次瀏覽階段）
  };

  const root = el(html`<section class="w-full rounded-xl border border-slate-200 bg-white shadow-sm"></section>`);

  /* ------------------------------ 資料處理 ------------------------------ */

  function visibleRows() {
    const kw = state.keyword.trim().toLowerCase();
    const rows = state.customers.filter((c) => {
      if (!kw) return true;
      return [c.name, c.id, c.risk_level].some((v) => String(v ?? '').toLowerCase().includes(kw));
    });

    const dir = state.sortDir === 'asc' ? 1 : -1;
    return rows.sort((a, b) => {
      const x = a[state.sortKey];
      const y = b[state.sortKey];
      if (typeof x === 'number' && typeof y === 'number') return (x - y) * dir;
      return String(x ?? '').localeCompare(String(y ?? ''), 'zh-TW') * dir;
    });
  }

  /* -------------------------------- 渲染 -------------------------------- */

  function headerCell(key) {
    const active = state.sortKey === key;
    const arrow = active ? (state.sortDir === 'asc' ? '↑' : '↓') : '';
    return html`
      <button type="button" data-sort="${key}"
              class="inline-flex items-center gap-1 hover:text-slate-900 ${active ? 'text-slate-900' : ''}">
        ${SORTABLE[key]}<span class="text-[10px] text-sky-600">${arrow}</span>
      </button>`;
  }

  function phoneCell(customer) {
    const revealed = state.revealed.has(customer.id);
    const value = revealed ? customer.phone : maskPhone(customer.phone);
    return html`
      <div class="flex items-center gap-2">
        <span class="font-mono text-[13px] ${revealed ? 'text-slate-900' : 'text-slate-500'}">${value || '—'}</span>
        ${customer.phone
          ? raw(html`<button type="button" data-reveal="${customer.id}"
                     class="rounded px-1.5 py-0.5 text-[11px] text-sky-600 ring-1 ring-inset ring-sky-200 hover:bg-sky-50"
                     title="揭露動作將寫入稽核軌跡">${revealed ? '隱藏' : '顯示'}</button>`)
          : ''}
      </div>`;
  }

  function row(customer) {
    return html`
      <tr data-row="${customer.id}"
          class="group border-t border-slate-100 transition-colors hover:bg-slate-50/80">
        <td class="px-4 py-3">
          <div class="flex items-center gap-3">
            ${avatar(customer.name)}
            <div class="min-w-0">
              <div class="truncate text-sm font-medium text-slate-900">${customer.name}</div>
              <div class="truncate font-mono text-[11px] text-slate-400">${customer.id}</div>
            </div>
          </div>
        </td>
        <td class="hidden px-4 py-3 sm:table-cell">${raw(phoneCell(customer))}</td>
        <td class="px-4 py-3">${riskBadge(customer.risk_level)}</td>
        <td class="px-4 py-3 text-right">
          <div class="text-sm font-semibold tabular-nums text-slate-900">${formatAssets(customer.total_assets)}</div>
          <div class="text-[11px] text-slate-400">新台幣</div>
        </td>
        <td class="px-4 py-3 text-right">
          <button type="button" data-script="${customer.id}"
                  class="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white
                         shadow-sm transition hover:bg-slate-700 focus:outline-none focus-visible:ring-2
                         focus-visible:ring-sky-500 focus-visible:ring-offset-2 active:scale-[0.98]">
            <span aria-hidden="true">🤖</span> AI 話術劇本
          </button>
        </td>
      </tr>`;
  }

  function emptyState() {
    return html`
      <tr>
        <td colspan="5" class="px-4 py-16 text-center">
          <div class="text-3xl">🗂️</div>
          <p class="mt-2 text-sm font-medium text-slate-600">
            ${state.keyword ? '找不到符合條件的客戶' : '尚無客戶資料'}
          </p>
          <p class="mt-1 text-xs text-slate-400">
            ${state.keyword ? '請調整搜尋關鍵字' : '請確認 Supabase 連線設定'}
          </p>
        </td>
      </tr>`;
  }

  function render() {
    const rows = visibleRows();

    root.innerHTML = html`
      <header class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div class="flex items-center gap-2">
          <h2 class="text-sm font-semibold text-slate-900">客戶清單</h2>
          <span class="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">${rows.length}</span>
          ${state.source === 'fallback' ? mockBadge('示範資料（未連線 Supabase）') : ''}
        </div>
        <div class="relative">
          <span class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true">🔍</span>
          <input type="search" data-search value="${state.keyword}" placeholder="搜尋姓名、編號或風險等級"
                 aria-label="搜尋客戶"
                 class="w-56 rounded-lg border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-sm
                        placeholder:text-slate-400 focus:border-sky-400 focus:bg-white focus:outline-none
                        focus:ring-2 focus:ring-sky-100" />
        </div>
      </header>

      <div class="overflow-x-auto">
        <table class="w-full min-w-[640px] border-collapse text-left">
          <thead>
            <tr class="bg-slate-50/80 text-xs font-medium uppercase tracking-wide text-slate-500">
              <th scope="col" class="px-4 py-2.5">${raw(headerCell('name'))}</th>
              <th scope="col" class="hidden px-4 py-2.5 sm:table-cell">電話</th>
              <th scope="col" class="px-4 py-2.5">${raw(headerCell('risk_level'))}</th>
              <th scope="col" class="px-4 py-2.5 text-right">${raw(headerCell('total_assets'))}</th>
              <th scope="col" class="px-4 py-2.5 text-right">操作</th>
            </tr>
          </thead>
          <tbody>
            ${rows.length ? raw(rows.map(row).join('')) : raw(emptyState())}
          </tbody>
        </table>
      </div>

      <footer class="border-t border-slate-100 px-4 py-2 text-[11px] text-slate-400">
        電話預設遮蔽，揭露動作將寫入稽核軌跡。本頁資料含個人資料，請勿截圖外傳。
      </footer>`;
  }

  /* ------------------------------ 事件處理 ------------------------------ */

  const byId = (id) => state.customers.find((c) => String(c.id) === String(id));

  function onClick(event) {
    const sortBtn = event.target.closest('[data-sort]');
    if (sortBtn) {
      const key = sortBtn.dataset.sort;
      state.sortDir = state.sortKey === key && state.sortDir === 'desc' ? 'asc' : 'desc';
      state.sortKey = key;
      return render();
    }

    const revealBtn = event.target.closest('[data-reveal]');
    if (revealBtn) {
      const customer = byId(revealBtn.dataset.reveal);
      if (!customer) return;
      if (state.revealed.has(customer.id)) state.revealed.delete(customer.id);
      else {
        state.revealed.add(customer.id);
        props.onRevealPhone?.(customer); // 上層負責寫稽核 log
      }
      return render();
    }

    const scriptBtn = event.target.closest('[data-script]');
    if (scriptBtn) {
      const customer = byId(scriptBtn.dataset.script);
      if (customer) props.onGenerateScript?.(customer);
      return;
    }

    const tr = event.target.closest('[data-row]');
    if (tr && props.onSelect) props.onSelect(byId(tr.dataset.row));
  }

  let searchTimer;
  function onInput(event) {
    if (!event.target.matches('[data-search]')) return;
    clearTimeout(searchTimer);
    const value = event.target.value;
    searchTimer = setTimeout(() => {
      state.keyword = value;
      render();
      // 重繪後把游標還給搜尋框，避免每次輸入都失焦
      const input = root.querySelector('[data-search]');
      if (input) {
        input.focus();
        input.setSelectionRange(value.length, value.length);
      }
    }, 180);
  }

  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  render();

  return {
    el: root,

    /** @param {object[]} customers @param {{source?:string}} [meta] */
    update(customers, meta = {}) {
      state.customers = customers ?? [];
      if (meta.source) state.source = meta.source;
      state.revealed.clear(); // 資料換頁即收回已揭露的號碼
      render();
    },

    destroy() {
      clearTimeout(searchTimer);
      root.removeEventListener('click', onClick);
      root.removeEventListener('input', onInput);
      state.revealed.clear();
      root.remove();
    },
  };
}
