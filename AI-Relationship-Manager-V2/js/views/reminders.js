/**
 * js/views/reminders.js
 * -----------------------------------------------------------------------------
 * 提醒中心 —— 把所有時效性事件集中成一份依緊急度排序的清單。
 *
 * 排序刻意用「距今天數」而非事件類型：理專早上要的是一份可以從上往下打的名單，
 * 不是五個各自排序的分類區塊。分類切換只是過濾器。
 * -----------------------------------------------------------------------------
 */

import { html, raw, formatAssets } from '../components/domUtils.js';
import {
  CARD, CHIP, CHIP_ACTIVE, ROW_BTN, TEXT_HEAD, TEXT_MUTED, TEXT_FAINT,
  badge, avatarOf, emptyRow,
} from '../components/styles.js';
import { urgencyOf } from '../services/insightEngine.js';

export const REMINDER_TABS = [
  ['all', '全部'],
  ['followup', 'Follow Up'],
  ['birthday', '生日'],
  ['maturity', '商品到期'],
  ['stale', '久未聯繫'],
  ['volatile', '部位波動'],
];

const TYPE_LABELS = {
  followup: 'Follow Up',
  birthday: '生日',
  maturity: '商品到期',
  stale: '久未聯繫',
  volatile: '部位波動',
};

/** 把分類化的提醒攤平成單一清單 */
export function flattenReminders(reminders) {
  const rows = [];

  for (const r of reminders.followUps) {
    if (!r.customer) continue;
    rows.push({ type: 'followup', customer: r.customer, days: r.days, text: r.followUp.content, followUpId: r.followUp.id });
  }
  for (const r of reminders.birthdays) {
    rows.push({ type: 'birthday', customer: r.customer, days: r.days, text: '生日提醒，可致電祝賀並關心近況' });
  }
  for (const r of reminders.cdMaturity) {
    rows.push({ type: 'maturity', customer: r.customer, days: r.days, text: `定存到期：${r.product.name}（${formatAssets(r.product.amount)}）` });
  }
  for (const r of reminders.fundMaturity) {
    rows.push({ type: 'maturity', customer: r.customer, days: r.days, text: `基金到期：${r.product.name}` });
  }
  for (const r of reminders.stale) {
    // days 取負值，讓「越久沒聯繫」在依 days 升冪排序時往前擠
    rows.push({ type: 'stale', customer: r.customer, days: -r.days, text: `已 ${r.days} 天未聯繫` });
  }
  for (const r of reminders.volatile) {
    const up = r.product.changePct > 0;
    rows.push({
      type: 'volatile',
      customer: r.customer,
      days: 0,
      text: `${r.product.name} 近期${up ? '上漲' : '下跌'} ${Math.abs(r.product.changePct)}%，建議主動說明`,
      // 波動沒有「到期日」概念，顯示緊急度徽章會變成一律「今天」，改以漲跌幅呈現
      badge: {
        label: `${up ? '+' : ''}${r.product.changePct}%`,
        tone: up ? 'rose' : 'emerald', // 台股慣例：紅漲綠跌
      },
    });
  }

  return rows.sort((a, b) => a.days - b.days);
}

export function renderReminders(ctx) {
  const { reminders, remindersTab } = ctx;
  const all = flattenReminders(reminders);
  const rows = remindersTab === 'all' ? all : all.filter((r) => r.type === remindersTab);

  const counts = all.reduce((acc, r) => ({ ...acc, [r.type]: (acc[r.type] ?? 0) + 1 }), {});

  const chips = REMINDER_TABS.map(([key, label]) => {
    const count = key === 'all' ? all.length : (counts[key] ?? 0);
    return html`<button type="button" data-action="reminders-tab" data-tab="${key}"
      class="${raw(remindersTab === key ? CHIP_ACTIVE : CHIP)}">${label} ${count}</button>`;
  }).join('');

  const list = rows.length
    ? rows.map((r) => {
      const u = urgencyOf(r.days);
      return html`
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-2 py-2.5 last:border-0
                    dark:border-slate-800">
          <button type="button" data-action="open-customer" data-id="${r.customer.id}"
                  class="${raw(ROW_BTN)} min-w-0 flex-1 px-1">
            ${avatarOf(r.customer.name, 'sm')}
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium ${raw(TEXT_HEAD)}">${r.customer.name}</span>
              <span class="block truncate text-xs ${raw(TEXT_MUTED)}">${r.text}</span>
            </span>
          </button>
          <div class="flex shrink-0 items-center gap-2 pr-1">
            ${badge(TYPE_LABELS[r.type] ?? r.type, 'slate')}
            ${r.badge
              ? badge(r.badge.label, r.badge.tone)
              : badge(r.type === 'stale' ? `${-r.days} 天前` : u.label, r.type === 'stale' ? 'rose' : u.tone)}
            ${r.followUpId
              ? raw(html`<button type="button" data-action="complete-followup" data-id="${r.followUpId}"
                         class="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">標記完成</button>`)
              : ''}
          </div>
        </div>`;
    }).join('')
    : emptyRow('這個分類目前沒有提醒');

  return html`
    <div class="flex flex-col gap-4">
      <div>
        <h2 class="text-xl font-bold ${raw(TEXT_HEAD)}">提醒中心</h2>
        <p class="mt-1 text-sm ${raw(TEXT_MUTED)}">
          依緊急度排序，逾期與今日到期的項目排在最前面。門檻可於「設定」頁調整。
        </p>
      </div>
      <div class="flex flex-wrap gap-2">${raw(chips)}</div>
      <div class="${raw(CARD)} p-3">${raw(list)}</div>
      <p class="text-[11px] ${raw(TEXT_FAINT)}">
        提醒由本機規則引擎即時計算（到期日、聯絡間隔、部位波動、Follow Up 期限），
        不經任何外部服務，客戶資料不會因為產生提醒而離開瀏覽器。
      </p>
    </div>`;
}
