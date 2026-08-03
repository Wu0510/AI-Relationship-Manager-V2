/**
 * js/services/calendarService.js
 * -----------------------------------------------------------------------------
 * 行事曆資料組裝 —— 把客戶資料裡「有日期的東西」攤成月曆事件。
 *
 * 事件來源：生日、商品到期日、Follow Up 預定日、歷史互動紀錄。
 * 本模組純函式、無狀態，方便單元測試與未來換成真實行事曆同步（CalDAV / Google）。
 * -----------------------------------------------------------------------------
 */

import { parseDate, toISODate, WEEKDAY_LABELS } from '../data/dateUtils.js';

export { WEEKDAY_LABELS };

/** 事件樣式與圖例文字。tone 對應 Tailwind 色系名，由 UI 層決定實際 class */
export const EVENT_TYPES = Object.freeze({
  followup: { label: 'Follow Up', tone: 'indigo', dot: 'bg-indigo-500' },
  birthday: { label: '生日', tone: 'amber', dot: 'bg-amber-500' },
  maturity: { label: '商品到期', tone: 'rose', dot: 'bg-rose-500' },
  contact: { label: '互動紀錄', tone: 'emerald', dot: 'bg-emerald-500' },
});

/**
 * 產生月曆格子（含補滿前後月的空白日）。
 *
 * @param {number} year
 * @param {number} month 0-11
 * @returns {Array<{date:Date, key:string, inMonth:boolean}>} 長度為 7 的倍數
 */
export function buildCalendarDays(year, month) {
  const startWeekday = new Date(year, month, 1).getDay();
  const daysInMonth = new Date(year, month + 1, 0).getDate();
  const totalCells = Math.ceil((startWeekday + daysInMonth) / 7) * 7;
  const cells = [];

  for (let i = 0; i < totalCells; i++) {
    const date = new Date(year, month, i - startWeekday + 1);
    cells.push({ date, key: toISODate(date), inMonth: date.getMonth() === month });
  }
  return cells;
}

/**
 * 組裝事件對照表。
 *
 * 生日會被投影到「顯示年份的前後一年」共三年，因為月曆格子可能跨年
 * （例如 1 月的格子含去年 12 月），只算單一年份會漏掉邊界上的生日。
 *
 * @param {object} input
 * @param {object[]} input.customers toCrmCustomer() 的輸出
 * @param {object[]} [input.followUps]
 * @param {object[]} [input.callLogs] 本機新增的通話紀錄
 * @param {number} [input.year] 顯示中的年份，決定生日投影範圍
 * @returns {Record<string, Array<{type:string, customerId:*, text:string}>>}
 */
export function buildCalendarEvents({ customers = [], followUps = [], callLogs = [], year } = {}) {
  const map = Object.create(null);
  const baseYear = year ?? new Date().getFullYear();

  const push = (dateStr, event) => {
    const d = parseDate(dateStr);
    if (!d) return;
    const key = toISODate(d);
    (map[key] ??= []).push(event);
  };

  const byId = new Map(customers.map((c) => [String(c.id), c]));

  for (const c of customers) {
    // 生日：只取月日，投影到前後一年
    const birthday = parseDate(c.birthday);
    if (birthday) {
      for (const y of [baseYear - 1, baseYear, baseYear + 1]) {
        push(toISODate(new Date(y, birthday.getMonth(), birthday.getDate())), {
          type: 'birthday', customerId: c.id, text: `${c.name}・生日`,
        });
      }
    }

    for (const p of c.products) {
      if (p.maturity) {
        push(p.maturity, { type: 'maturity', customerId: c.id, text: `${c.name}・${p.name} 到期` });
      }
    }

    for (const note of Array.isArray(c.notes) ? c.notes : []) {
      const date = typeof note === 'object' ? note.date : null;
      if (date) push(date, { type: 'contact', customerId: c.id, text: `${c.name}・${channelLabel(note.channel)}` });
    }
  }

  for (const log of callLogs) {
    const c = byId.get(String(log.customerId));
    if (c) push(log.date, { type: 'contact', customerId: c.id, text: `${c.name}・通話紀錄` });
  }

  for (const f of followUps) {
    const c = byId.get(String(f.customerId));
    if (c) {
      push(f.dueDate, {
        type: 'followup',
        customerId: c.id,
        text: `${c.name}・${f.content}`,
        done: f.status === 'done',
      });
    }
  }

  return map;
}

const CHANNEL_LABELS = {
  phone: '電話聯繫',
  branch: '臨櫃辦理',
  line: 'LINE 訊息',
  meeting: '面談',
  email: 'Email',
  system: '系統事件',
  note: '備註',
};

export function channelLabel(channel) {
  return CHANNEL_LABELS[channel] ?? '互動紀錄';
}
