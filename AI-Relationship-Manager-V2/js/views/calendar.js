/**
 * js/views/calendar.js
 * -----------------------------------------------------------------------------
 * 行事曆 —— 月曆格 + 當日行程面板。
 *
 * 格子內只放色點與數量，不放文字：一個月 30 格塞滿字反而看不出哪天忙。
 * 詳細內容在右側面板，點日期切換。
 * -----------------------------------------------------------------------------
 */

import { html, raw } from '../components/domUtils.js';
import {
  CARD, CARD_PAD, ICON_BTN, BTN_GHOST, ROW_BTN,
  TEXT_HEAD, TEXT_MUTED, TEXT_FAINT, badge, avatarOf, emptyRow,
} from '../components/styles.js';
import { buildCalendarDays, EVENT_TYPES, WEEKDAY_LABELS } from '../services/calendarService.js';
import { todayISO } from '../data/dateUtils.js';

export function renderCalendar(ctx) {
  const { calendar, calendarEvents, customers } = ctx;
  const { year, month, selectedKey } = calendar;
  const cells = buildCalendarDays(year, month);
  const today = todayISO();
  const byId = new Map(customers.map((c) => [String(c.id), c]));

  const legend = Object.entries(EVENT_TYPES).map(([, style]) => html`
    <span class="inline-flex items-center gap-1.5 text-xs ${raw(TEXT_MUTED)}">
      <span class="h-2 w-2 rounded-full ${raw(style.dot)}"></span>${style.label}
    </span>`).join('');

  const weekdays = WEEKDAY_LABELS.map((w, i) => html`
    <div class="pb-2 text-center text-xs font-medium
                ${raw(i === 0 || i === 6 ? 'text-rose-400 dark:text-rose-500' : TEXT_FAINT)}">${w}</div>`).join('');

  const days = cells.map((cell) => {
    const events = calendarEvents[cell.key] ?? [];
    const isToday = cell.key === today;
    const isSelected = cell.key === selectedKey;

    const dots = events.slice(0, 4).map((ev) =>
      `<span class="h-1.5 w-1.5 rounded-full ${EVENT_TYPES[ev.type]?.dot ?? 'bg-slate-400'}"></span>`).join('');
    const more = events.length > 4 ? `<span class="text-[10px] leading-none text-slate-400">+${events.length - 4}</span>` : '';

    return html`
      <button type="button" data-action="cal-day" data-key="${cell.key}"
              class="flex h-[68px] flex-col items-center gap-1.5 rounded-xl border p-2 transition
                     ${raw(isSelected
                       ? 'border-indigo-400 bg-indigo-50 dark:border-indigo-500 dark:bg-indigo-950/50'
                       : 'border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/60')}
                     ${raw(cell.inMonth ? '' : 'opacity-40')}">
        <span class="flex h-6 w-6 items-center justify-center rounded-full text-xs tabular-nums
                     ${raw(isToday ? 'bg-indigo-600 font-bold text-white' : TEXT_HEAD)}">
          ${cell.date.getDate()}
        </span>
        <span class="flex flex-wrap items-center justify-center gap-1">${raw(dots)}${raw(more)}</span>
      </button>`;
  }).join('');

  const selectedEvents = calendarEvents[selectedKey] ?? [];
  const eventRows = selectedEvents.length
    ? selectedEvents.map((ev) => {
      const customer = byId.get(String(ev.customerId));
      const style = EVENT_TYPES[ev.type] ?? { label: '事件', tone: 'slate' };
      if (!customer) return '';
      return html`
        <button type="button" data-action="open-customer" data-id="${customer.id}" class="${raw(ROW_BTN)}">
          ${avatarOf(customer.name, 'sm')}
          <span class="min-w-0 flex-1">
            <span class="flex items-center justify-between gap-2">
              <span class="truncate text-sm font-medium ${raw(TEXT_HEAD)}">${customer.name}</span>
              ${badge(style.label, style.tone)}
            </span>
            <span class="mt-0.5 block truncate text-xs ${raw(ev.done ? `line-through ${TEXT_FAINT}` : TEXT_MUTED)}">
              ${ev.text}
            </span>
          </span>
        </button>`;
    }).join('')
    : emptyRow('這天沒有排定的事件');

  const [selY, selM, selD] = selectedKey.split('-');

  return html`
    <div class="flex flex-col gap-4">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="text-xl font-bold ${raw(TEXT_HEAD)}">行事曆</h2>
        <div class="flex flex-wrap items-center gap-3">${raw(legend)}</div>
      </div>

      <div class="grid gap-4 lg:grid-cols-[1.6fr_1fr]">
        <div class="${raw(CARD_PAD)}">
          <div class="mb-4 flex items-center justify-between">
            <p class="text-base font-semibold tabular-nums ${raw(TEXT_HEAD)}">${year} 年 ${month + 1} 月</p>
            <div class="flex items-center gap-1">
              <button type="button" data-action="cal-shift" data-delta="-1" class="${raw(ICON_BTN)}" aria-label="上個月">
                <i class="fa-solid fa-chevron-left text-xs" aria-hidden="true"></i>
              </button>
              <button type="button" data-action="cal-today" class="${raw(BTN_GHOST)} px-3 py-1.5 text-xs">回到今天</button>
              <button type="button" data-action="cal-shift" data-delta="1" class="${raw(ICON_BTN)}" aria-label="下個月">
                <i class="fa-solid fa-chevron-right text-xs" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div class="grid grid-cols-7">${raw(weekdays)}</div>
          <div class="grid grid-cols-7 gap-1">${raw(days)}</div>
        </div>

        <div class="${raw(CARD)} flex flex-col p-5">
          <h3 class="mb-3 flex items-center gap-2 text-sm font-semibold ${raw(TEXT_HEAD)}">
            <i class="fa-regular fa-calendar-days text-indigo-500" aria-hidden="true"></i>
            ${Number(selM)} 月 ${Number(selD)} 日的行程
            <span class="text-xs font-normal ${raw(TEXT_FAINT)}">${selY}</span>
          </h3>
          <div class="-mx-1 flex max-h-[420px] flex-col gap-0.5 overflow-y-auto">${raw(eventRows)}</div>
        </div>
      </div>
    </div>`;
}
