/**
 * js/views/customers.js
 * -----------------------------------------------------------------------------
 * 客戶管理清單。
 *
 * 保留 V2 既有的 DOM 合約（#customer-search / #customer-rows / [data-card] /
 * [data-reveal] / [data-script]），在其上加入風險屬性篩選、排序、最近聯絡天數
 * 與標籤顯示。
 *
 * 電話預設遮蔽，點「顯示」才揭露並寫入稽核軌跡 —— 理專有正當業務需要看號碼，
 * 但整頁攤開在截圖外流情境下風險過高。
 * -----------------------------------------------------------------------------
 */

import { html, raw, formatAssets, riskMeta } from '../components/domUtils.js';
import {
  INPUT, BTN_XS, TEXT_HEAD, TEXT_MUTED, TEXT_FAINT,
  badge, avatarOf, sourceNote,
} from '../components/styles.js';
import { maskPhone } from '../security/anonymizer.js';

export const RISK_OPTIONS = ['全部', 'RR1', 'RR2', 'RR3', 'RR4', 'RR5'];
export const SORT_OPTIONS = [
  { key: 'assets', label: '資產規模（高→低）' },
  { key: 'contact', label: '最久未聯繫' },
  { key: 'name', label: '姓名' },
];

/** 清單容器的骨架（搜尋列 + 篩選 + 新增表單掛載點 + 資料列） */
export function customerListShell(filter) {
  return html`
    <div class="flex flex-wrap items-center gap-3 pb-1">
      <div class="relative min-w-[220px] flex-1">
        <i class="fa-solid fa-magnifying-glass absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-400"
           aria-hidden="true"></i>
        <input id="customer-search" type="search" autocomplete="off" aria-label="搜尋客戶"
               value="${filter.keyword}"
               placeholder="搜尋姓名、客戶編號、職業或標籤"
               class="${raw(INPUT)} pl-9" />
      </div>

      <label class="sr-only" for="customer-risk">風險屬性篩選</label>
      <select id="customer-risk" class="${raw(INPUT)} w-auto">
        ${raw(RISK_OPTIONS.map((r) => html`
          <option value="${r}" ${raw(filter.risk === r ? 'selected' : '')}>
            ${r === '全部' ? '風險屬性：全部' : r}
          </option>`).join(''))}
      </select>

      <label class="sr-only" for="customer-sort">排序方式</label>
      <select id="customer-sort" class="${raw(INPUT)} w-auto">
        ${raw(SORT_OPTIONS.map((s) => html`
          <option value="${s.key}" ${raw(filter.sort === s.key ? 'selected' : '')}>排序：${s.label}</option>`).join(''))}
      </select>

      <span id="customer-count" class="text-xs ${raw(TEXT_MUTED)}"></span>
      <span id="customer-source"></span>
    </div>
    <div id="customer-form"></div>
    <div id="customer-rows" class="space-y-3"></div>`;
}

/** 單一客戶卡片 */
export function customerCard(customer, { revealed = false, staleDays = 45 } = {}) {
  const meta = riskMeta(customer.risk_level);
  const phone = revealed ? customer.phone : maskPhone(customer.phone);
  const since = customer.daysSinceContact;
  const isStale = since !== null && since >= staleDays;
  const tags = [...(customer.tags ?? []), ...(customer.autoTags ?? [])].slice(0, 3);

  return html`
    <div data-card="${customer.id}"
         class="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4
                transition hover:border-indigo-200 hover:bg-white
                dark:border-slate-800 dark:bg-slate-800/40 dark:hover:border-indigo-800 dark:hover:bg-slate-800">
      <div class="flex min-w-0 flex-1 items-center gap-4">
        ${avatarOf(customer.name, 'md')}
        <div class="min-w-0">
          <h3 class="flex flex-wrap items-center gap-2 truncate font-bold ${raw(TEXT_HEAD)}">
            ${customer.name}
            ${customer.__fallback ? sourceNote('示範') : ''}
          </h3>
          <p class="mt-0.5 truncate text-xs ${raw(TEXT_MUTED)}">
            ${customer.risk_level ?? '未評估'} ${meta.label}
            ｜ ${customer.age ? `${customer.age} 歲・` : ''}${customer.occupation ?? '職業未提供'}
            ｜ 資產 ${formatAssets(customer.total_assets)}
          </p>
          <p class="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs ${raw(TEXT_FAINT)}">
            <span>
              電話：<span class="font-mono">${phone || '—'}</span>
              ${customer.phone
                ? raw(html`<button type="button" data-reveal="${customer.id}"
                           class="ml-1 text-indigo-600 hover:underline dark:text-indigo-400"
                           title="揭露動作將寫入稽核軌跡">${revealed ? '隱藏' : '顯示'}</button>`)
                : ''}
            </span>
            <span class="${raw(isStale ? 'font-medium text-rose-600 dark:text-rose-400' : '')}">
              最近聯絡：${since === null ? '無紀錄' : `${since} 天前`}
            </span>
          </p>
          ${tags.length
            ? raw(html`<div class="mt-2 flex flex-wrap gap-1.5">
                ${tags.map((t) => badge(t, (customer.autoTags ?? []).includes(t) ? 'slate' : 'indigo'))}
              </div>`)
            : ''}
        </div>
      </div>

      <div class="flex shrink-0 items-center gap-2">
        <button type="button" data-action="open-customer" data-id="${customer.id}"
                class="${raw(BTN_XS)} border border-slate-200 bg-white text-slate-600 hover:bg-slate-100
                       dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800">
          查看詳情
        </button>
        <button type="button" data-script="${customer.id}"
                class="${raw(BTN_XS)} bg-indigo-600 text-white hover:bg-indigo-700">
          🤖 生成 AI 話術劇本
        </button>
      </div>
    </div>`;
}

/** Loading 骨架 */
export function skeletonRows(count = 3) {
  return Array.from({ length: count }, () => `
    <div class="flex items-center gap-4 rounded-xl border border-slate-200 bg-slate-50 p-4
                dark:border-slate-800 dark:bg-slate-800/40">
      <div class="h-10 w-10 animate-pulse rounded-full bg-slate-200 dark:bg-slate-700"></div>
      <div class="flex-1 space-y-2">
        <div class="h-3 w-32 animate-pulse rounded bg-slate-200 dark:bg-slate-700"></div>
        <div class="h-2.5 w-56 animate-pulse rounded bg-slate-200 dark:bg-slate-700"></div>
      </div>
    </div>`).join('');
}

export function errorRow(message) {
  return html`
    <div class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800
                dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
      <i class="fa-solid fa-triangle-exclamation mr-1" aria-hidden="true"></i> 客戶資料載入失敗：${message}
    </div>`;
}

export function noResultRow(hasKeyword) {
  return html`
    <div class="py-12 text-center">
      <i class="fa-regular fa-folder-open text-3xl text-slate-300 dark:text-slate-600" aria-hidden="true"></i>
      <p class="mt-2 text-sm font-medium ${raw(TEXT_MUTED)}">
        ${hasKeyword ? '找不到符合條件的客戶' : '尚無客戶資料'}
      </p>
    </div>`;
}

/** 新增客戶表單 */
export function addCustomerForm() {
  return html`
    <form id="add-customer-form"
          class="mb-4 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4 dark:border-indigo-900 dark:bg-indigo-950/30">
      <h3 class="mb-3 text-sm font-bold ${raw(TEXT_HEAD)}">新增客戶</h3>
      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label class="text-xs font-medium ${raw(TEXT_MUTED)}">姓名 *
          <input name="name" required maxlength="50" class="${raw(INPUT)} mt-1" />
        </label>
        <label class="text-xs font-medium ${raw(TEXT_MUTED)}">電話
          <input name="phone" inputmode="tel" placeholder="0912345678" class="${raw(INPUT)} mt-1" />
        </label>
        <label class="text-xs font-medium ${raw(TEXT_MUTED)}">職業
          <input name="occupation" maxlength="100" class="${raw(INPUT)} mt-1" />
        </label>
        <label class="text-xs font-medium ${raw(TEXT_MUTED)}">生日
          <input name="birthday" type="date" class="${raw(INPUT)} mt-1" />
        </label>
        <label class="text-xs font-medium ${raw(TEXT_MUTED)}">風險屬性
          <select name="risk_level" class="${raw(INPUT)} mt-1">
            <option value="">未評估</option>
            <option value="RR1">RR1 極保守</option>
            <option value="RR2">RR2 保守</option>
            <option value="RR3" selected>RR3 穩健</option>
            <option value="RR4">RR4 積極</option>
            <option value="RR5">RR5 極積極</option>
          </select>
        </label>
        <label class="text-xs font-medium ${raw(TEXT_MUTED)}">預估資產（新台幣元）
          <input name="total_assets" inputmode="numeric" placeholder="18500000" class="${raw(INPUT)} mt-1" />
        </label>
      </div>
      <p data-form-error class="mt-2 hidden text-xs text-rose-600 dark:text-rose-400"></p>
      <div class="mt-3 flex items-center gap-2">
        <button type="submit" class="${raw(BTN_XS)} bg-indigo-600 text-white hover:bg-indigo-700">儲存</button>
        <button type="button" data-action="cancel-add"
                class="${raw(BTN_XS)} ${raw(TEXT_MUTED)} hover:bg-slate-100 dark:hover:bg-slate-800">取消</button>
      </div>
    </form>`;
}

/** 依關鍵字 / 風險屬性 / 排序過濾客戶 */
export function applyFilter(customers, filter) {
  const kw = filter.keyword.trim().toLowerCase();
  let list = customers;

  if (kw) {
    list = list.filter((c) =>
      [c.name, c.id, c.risk_level, c.occupation, ...(c.tags ?? []), ...(c.autoTags ?? [])]
        .some((v) => String(v ?? '').toLowerCase().includes(kw)));
  }
  if (filter.risk && filter.risk !== '全部') {
    list = list.filter((c) => c.risk_level === filter.risk);
  }

  const sorted = [...list];
  if (filter.sort === 'assets') sorted.sort((a, b) => (b.total_assets ?? 0) - (a.total_assets ?? 0));
  else if (filter.sort === 'contact') {
    sorted.sort((a, b) => (b.daysSinceContact ?? -1) - (a.daysSinceContact ?? -1));
  } else if (filter.sort === 'name') sorted.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-TW'));

  return sorted;
}
