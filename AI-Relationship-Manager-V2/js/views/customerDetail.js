/**
 * js/views/customerDetail.js
 * -----------------------------------------------------------------------------
 * 客戶詳情 —— 基本資料 / 持有商品 / 互動紀錄 / AI 洞察 / Follow Up 五個分頁。
 *
 * 頁首固定放「今天可以聊什麼」：理專打電話前最需要的就是這三五句話，
 * 不該讓它藏在某個分頁裡。
 *
 * 電話仍走 need-to-know 揭露，與清單頁同一套規則。
 * -----------------------------------------------------------------------------
 */

import { html, raw, formatAssets, formatPercent, formatPnl } from '../components/domUtils.js';
import {
  CARD, CARD_PAD, HERO, BTN_OUTLINE, BTN_PRIMARY, BTN_GHOST, TAB, TAB_ACTIVE,
  TEXT_HEAD, TEXT_MUTED, TEXT_FAINT, badge, avatarOf, emptyRow, sourceNote,
} from '../components/styles.js';
import { maskPhone } from '../security/anonymizer.js';
import { daysUntil, relativeDay } from '../data/dateUtils.js';
import { allocationByType, withinMaturityWindow } from '../data/crmModel.js';
import { channelLabel } from '../services/calendarService.js';
import { urgencyOf, buildTalkingPoints } from '../services/insightEngine.js';

export const DETAIL_TABS = [
  ['basic', '基本資料'],
  ['products', '持有商品'],
  ['timeline', '互動紀錄'],
  ['insight', 'AI 洞察'],
  ['followup', 'Follow Up'],
];

/* -------------------------------- 分頁內容 -------------------------------- */

function basicTab(customer, phoneRevealed) {
  const rows = [
    ['客戶編號', customer.id],
    ['姓名', customer.name],
    ['年齡', customer.age ? `${customer.age} 歲` : '未提供'],
    ['職業', customer.occupation ?? '未提供'],
    ['家庭狀況', customer.familyStatus ?? '未提供'],
    ['生日', customer.birthday
      ? `${customer.birthday}（${relativeDay(customer.birthdayIn)}）`
      : '未提供'],
    ['資產規模', formatAssets(customer.total_assets)],
    ['風險屬性', `${customer.risk_level ?? '未評估'}・${customer.style}`],
    ['最近聯絡', customer.lastContact
      ? `${customer.lastContact}（${customer.daysSinceContact} 天前）`
      : '無紀錄'],
    ['建檔日', customer.joinedAt ?? '未提供'],
  ];

  const derivedNote = customer.derived.includes('lastContact')
    ? html`<p class="mt-3 text-[11px] ${raw(TEXT_FAINT)}">
        ※ 最近聯絡日由互動紀錄推導，非資料表的 last_contact 欄位。
      </p>`
    : '';

  return html`
    <dl class="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
      ${raw(rows.map(([label, value]) => html`
        <div>
          <dt class="text-xs ${raw(TEXT_FAINT)}">${label}</dt>
          <dd class="mt-0.5 text-sm ${raw(TEXT_HEAD)}">${value}</dd>
        </div>`).join(''))}
      <div>
        <dt class="text-xs ${raw(TEXT_FAINT)}">聯絡電話</dt>
        <dd class="mt-0.5 flex items-center gap-2 text-sm">
          <span class="font-mono ${raw(phoneRevealed ? TEXT_HEAD : TEXT_MUTED)}">
            ${(phoneRevealed ? customer.phone : maskPhone(customer.phone)) || '—'}
          </span>
          ${customer.phone
            ? raw(html`<button type="button" data-action="reveal-phone" data-id="${customer.id}"
                       class="rounded px-1.5 py-0.5 text-[11px] text-sky-600 ring-1 ring-inset ring-sky-200 hover:bg-sky-50
                              dark:text-sky-400 dark:ring-sky-800 dark:hover:bg-sky-950"
                       title="揭露動作將寫入稽核軌跡">${phoneRevealed ? '隱藏' : '顯示'}</button>`)
            : ''}
        </dd>
      </div>
    </dl>
    ${derivedNote}`;
}

function productsTab(customer) {
  if (!customer.products.length) return emptyRow('尚無持有商品資料');

  const { total, rows: alloc } = allocationByType(customer);

  const allocBar = alloc.length > 1
    ? html`
      <div class="mb-5">
        <div class="mb-2 flex h-2.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          ${raw(alloc.map((a, i) => `
            <div class="${['bg-indigo-500', 'bg-violet-500', 'bg-sky-500', 'bg-emerald-500', 'bg-amber-500', 'bg-rose-500'][i % 6]}"
                 style="width:${(a.share * 100).toFixed(1)}%"></div>`).join(''))}
        </div>
        <div class="flex flex-wrap gap-x-4 gap-y-1 text-[11px] ${raw(TEXT_MUTED)}">
          ${raw(alloc.map((a) => html`<span>${a.type} ${formatPercent(a.share)}</span>`).join(''))}
        </div>
      </div>`
    : '';

  const rows = customer.products.map((p) => {
    const pnl = formatPnl(p.pnl);
    const maturing = withinMaturityWindow(p.maturity);
    const d = daysUntil(p.maturity);

    return html`
      <div class="flex items-center justify-between gap-4 border-b border-slate-100 py-3 last:border-0 dark:border-slate-800">
        <div class="min-w-0">
          <div class="flex flex-wrap items-center gap-2">
            ${badge(p.type, 'slate')}
            <span class="truncate text-sm font-medium ${raw(TEXT_HEAD)}">${p.name}</span>
            ${maturing ? badge(d <= 0 ? '已到期' : `${d} 天後到期`, d <= 0 ? 'rose' : 'amber') : ''}
          </div>
          <p class="mt-1 text-xs ${raw(TEXT_FAINT)}">
            ${p.maturity ? `到期日 ${p.maturity}` : '無到期日'}
            ${p.ratio !== null ? ` ｜ 佔比 ${formatPercent(p.ratio)}` : ''}
          </p>
        </div>
        <div class="shrink-0 text-right">
          <p class="text-sm font-semibold tabular-nums ${raw(TEXT_HEAD)}">${formatAssets(p.amount)}</p>
          <p class="text-xs tabular-nums ${raw(pnl.cls)}">${pnl.text}
            ${p.changePct !== null
              ? raw(html`<span class="ml-1">(${p.changePct > 0 ? '+' : ''}${p.changePct}%)</span>`)
              : ''}
          </p>
        </div>
      </div>`;
  }).join('');

  const derivedNote = customer.derived.includes('productAmount')
    ? html`<p class="mt-3 text-[11px] ${raw(TEXT_FAINT)}">
        ※ 各部位金額由「總資產 × 配置比重」推算，非帳務餘額，不可用於對客戶報價。
      </p>`
    : '';

  return html`${allocBar}${raw(rows)}
    <p class="mt-4 text-xs ${raw(TEXT_MUTED)}">商品總額 ${formatAssets(total)}</p>
    ${derivedNote}`;
}

function timelineTab(timeline, storePersistent) {
  if (!timeline.length) return emptyRow('尚無互動紀錄，點右上角「新增通話紀錄」開始第一筆');

  const items = timeline.map((item, idx) => html`
    <li class="flex gap-4">
      <div class="flex flex-col items-center">
        <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full
                     ${raw(item.source === 'local' ? 'bg-amber-400' : 'bg-indigo-500')}"></span>
        ${idx < timeline.length - 1
          ? raw('<span class="w-px flex-1 bg-slate-200 dark:bg-slate-700"></span>')
          : ''}
      </div>
      <div class="flex-1 pb-5">
        <p class="flex flex-wrap items-center gap-2 text-xs ${raw(TEXT_FAINT)}">
          ${item.date ?? '日期未紀錄'}
          ${badge(channelLabel(item.channel), 'slate')}
          ${item.source === 'local' && !storePersistent ? sourceNote('僅存本機', 'rose') : ''}
          ${item.source === 'local' && storePersistent ? sourceNote('未寫回資料庫') : ''}
        </p>
        <p class="mt-1.5 text-sm ${raw(TEXT_HEAD)}">${item.content}</p>
        ${(item.needs?.length || item.reaction)
          ? raw(html`<div class="mt-2 flex flex-wrap gap-1.5">
              ${(item.needs ?? []).map((n) => badge(n, 'indigo'))}
              ${item.reaction
                ? badge(`客戶反應：${item.reaction}`,
                    item.reaction === '正面' ? 'emerald' : item.reaction === '保留' ? 'rose' : 'slate')
                : ''}
            </div>`)
          : ''}
        ${item.followUp
          ? raw(html`<p class="mt-2 text-xs ${raw(TEXT_MUTED)}">
              <i class="fa-regular fa-clock mr-1" aria-hidden="true"></i>Follow Up：${item.followUp}
              ${item.nextContact ? `（下次聯絡 ${item.nextContact}）` : ''}
            </p>`)
          : ''}
      </div>
    </li>`).join('');

  return html`<ul class="flex flex-col">${raw(items)}</ul>`;
}

function insightTab(customer, ctx) {
  const manual = customer.tags ?? [];
  const auto = customer.autoTags ?? [];

  const tagBlock = (title, tags, tone, note) => html`
    <div class="mb-5">
      <h4 class="mb-2 text-xs font-semibold ${raw(TEXT_MUTED)}">${title}</h4>
      ${tags.length
        ? raw(html`<div class="flex flex-wrap gap-1.5">${tags.map((t) => badge(t, tone))}</div>`)
        : raw(html`<p class="text-xs ${raw(TEXT_FAINT)}">（無）</p>`)}
      <p class="mt-2 text-[11px] ${raw(TEXT_FAINT)}">${note}</p>
    </div>`;

  return html`
    ${tagBlock('理專維護標籤', manual, 'indigo', '由理專於資料表 tags 欄位維護。')}
    ${tagBlock('系統歸納標籤', auto, 'slate',
      '依到期日、聯絡間隔、部位波動等規則即時計算，不寫回資料庫，條件消失即自動移除。')}

    <div class="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
      <h4 class="mb-2 flex items-center gap-2 text-xs font-semibold ${raw(TEXT_MUTED)}">
        <i class="fa-solid fa-wand-magic-sparkles text-indigo-500" aria-hidden="true"></i> 深入分析
      </h4>
      <p class="mb-3 text-xs ${raw(TEXT_MUTED)}">
        六種分析動作（客戶輪廓、資產配置、風險適配、商品建議…）集中在「AI 助理」頁，
        送出前會先經去識別化處理。
      </p>
      <button type="button" data-action="ai-analyze" data-id="${customer.id}"
              class="${raw(BTN_OUTLINE)} text-xs">
        <i class="fa-solid fa-arrow-right" aria-hidden="true"></i> 帶入 AI 助理分析
      </button>
    </div>

    <p class="mt-4 text-[11px] ${raw(TEXT_FAINT)}">
      ${ctx.aiMode === 'gemini'
        ? '目前 AI 生成走 Gemini（客戶資料經 anonymizer 去識別化後才送出）。'
        : '目前未設定 Gemini 金鑰，AI 生成為規則式模擬結果。'}
    </p>`;
}

function followUpTab(customer, followUps) {
  const own = followUps.filter((f) => String(f.customerId) === String(customer.id));
  if (!own.length) return emptyRow('目前沒有 Follow Up 項目');

  const rows = own
    .sort((a, b) => String(a.dueDate).localeCompare(String(b.dueDate)))
    .map((f) => {
      const d = daysUntil(f.dueDate) ?? 0;
      const u = urgencyOf(d);
      const done = f.status === 'done';

      return html`
        <div class="flex items-center justify-between gap-4 border-b border-slate-100 py-3 last:border-0 dark:border-slate-800">
          <div class="min-w-0">
            <p class="truncate text-sm font-medium ${raw(done ? `line-through ${TEXT_FAINT}` : TEXT_HEAD)}">
              ${f.content}
            </p>
            <p class="mt-1 text-xs ${raw(TEXT_FAINT)}">預定日期：${f.dueDate}</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            ${done ? badge('已完成', 'emerald') : badge(u.label, u.tone)}
            ${done
              ? ''
              : raw(html`<button type="button" data-action="complete-followup" data-id="${f.id}"
                         class="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">標記完成</button>`)}
          </div>
        </div>`;
    }).join('');

  return rows;
}

/* --------------------------------- 主渲染 --------------------------------- */

export function renderCustomerDetail(ctx) {
  const { customer, detailTab, timeline, followUps, phoneRevealed } = ctx;
  if (!customer) return html`<div class="${raw(CARD_PAD)}">${raw(emptyRow('找不到客戶資料'))}</div>`;

  const talkingPoints = buildTalkingPoints(customer, followUps);
  const pendingCount = followUps.filter(
    (f) => String(f.customerId) === String(customer.id) && f.status === 'pending').length;

  const tabs = DETAIL_TABS.map(([key, label]) => {
    const count = key === 'followup' && pendingCount ? ` (${pendingCount})` : '';
    return html`<button type="button" data-action="detail-tab" data-tab="${key}"
      class="${raw(detailTab === key ? TAB_ACTIVE : TAB)}">${label}${count}</button>`;
  }).join('');

  const body = detailTab === 'basic' ? basicTab(customer, phoneRevealed)
    : detailTab === 'products' ? productsTab(customer)
      : detailTab === 'timeline' ? timelineTab(timeline, ctx.storePersistent)
        : detailTab === 'insight' ? insightTab(customer, ctx)
          : followUpTab(customer, followUps);

  const stats = [
    ['資產規模', formatAssets(customer.total_assets)],
    ['風險屬性', `${customer.risk_level ?? '未評估'}・${customer.style}`],
    ['最近聯絡', customer.daysSinceContact === null ? '無紀錄' : `${customer.daysSinceContact} 天前`],
    ['持有商品', `${customer.products.length} 項`],
  ];

  return html`
    <div class="flex flex-col gap-5">
      <button type="button" data-action="goto" data-view="customers"
              class="${raw(BTN_GHOST)} w-fit px-0 text-sm">
        <i class="fa-solid fa-arrow-left" aria-hidden="true"></i> 返回客戶列表
      </button>

      <div class="flex flex-wrap items-start justify-between gap-4">
        <div class="flex items-center gap-4">
          ${avatarOf(customer.name, 'lg')}
          <div>
            <h2 class="flex flex-wrap items-center gap-2 text-xl font-bold ${raw(TEXT_HEAD)}">
              ${customer.name}
              ${customer.__fallback ? sourceNote('示範資料') : ''}
            </h2>
            <p class="mt-1 text-sm ${raw(TEXT_MUTED)}">
              ${customer.age ? `${customer.age} 歲・` : ''}${customer.occupation ?? '職業未提供'}
              ${customer.familyStatus ? `・${customer.familyStatus}` : ''}
            </p>
          </div>
        </div>
        <div class="flex gap-2">
          <button type="button" data-action="call-customer" data-id="${customer.id}" class="${raw(BTN_OUTLINE)}">
            <i class="fa-solid fa-phone" aria-hidden="true"></i> 撥打
          </button>
          <button type="button" data-action="new-call-log" data-id="${customer.id}" class="${raw(BTN_PRIMARY)}">
            <i class="fa-solid fa-plus" aria-hidden="true"></i> 新增通話紀錄
          </button>
        </div>
      </div>

      <div class="grid grid-cols-2 gap-3 lg:grid-cols-4">
        ${raw(stats.map(([label, value]) => html`
          <div class="${raw(CARD)} p-4">
            <p class="text-xs ${raw(TEXT_MUTED)}">${label}</p>
            <p class="mt-1 text-sm font-semibold ${raw(TEXT_HEAD)}">${value}</p>
          </div>`).join(''))}
      </div>

      <div class="${raw(HERO)}">
        <div class="mb-3 flex items-center gap-2 text-sm font-semibold">
          <i class="fa-solid fa-comments text-amber-300" aria-hidden="true"></i> 今天可以聊什麼
        </div>
        <ol class="flex flex-col gap-2">
          ${raw(talkingPoints.map((p, i) => html`
            <li class="flex gap-2 text-sm leading-relaxed">
              <span class="opacity-70">${i + 1}.</span><span>${p}</span>
            </li>`).join(''))}
        </ol>
        <div class="mt-4 flex flex-wrap gap-2">
          <button type="button" data-script="${customer.id}"
                  class="rounded-lg bg-white/15 px-3 py-1.5 text-xs font-semibold backdrop-blur transition hover:bg-white/25">
            🤖 生成完整 AI 話術劇本
          </button>
        </div>
      </div>

      <div>
        <div class="flex gap-1 overflow-x-auto border-b border-slate-200 dark:border-slate-800">${raw(tabs)}</div>
        <div class="${raw(CARD)} rounded-t-none border-t-0 p-5">${raw(body)}</div>
      </div>
    </div>`;
}
