/**
 * js/data/dateUtils.js
 * -----------------------------------------------------------------------------
 * 日期工具 —— 全站唯一的「今天」來源。
 *
 * 設計理由：
 *  1. 提醒／到期／久未聯繫等判斷全靠日期差，散落各處各自 new Date() 會導致
 *     跨午夜或跨時區時前後畫面不一致，因此集中在此。
 *  2. config.DEMO_TODAY 可凍結「今天」，讓截圖／錄影／測試有穩定輸出；
 *     留空時使用系統時間。
 *  3. 一律以「本地時區的午夜」為基準做整日運算，避免 UTC 位移造成差一天。
 * -----------------------------------------------------------------------------
 */

import { config } from '../config.js';

const MS_PER_DAY = 86_400_000;

/** 'YYYY-MM-DD' → 本地時區午夜的 Date（跨平台一致，不受 ISO 解析差異影響） */
export function parseDate(value) {
  if (value instanceof Date) return startOfDay(value);
  if (typeof value !== 'string' || !value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : startOfDay(d);
  }
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function startOfDay(date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate());
}

const pad2 = (n) => String(n).padStart(2, '0');

/** Date → 'YYYY-MM-DD'（用本地欄位組字串，不經 toISOString 以免時區位移） */
export function toISODate(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 今天（本地午夜）。config.DEMO_TODAY 有值時以其為準 */
export function today() {
  return parseDate(config.DEMO_TODAY) ?? startOfDay(new Date());
}

export function todayISO() {
  return toISODate(today());
}

export function addDays(days, from = today()) {
  const d = new Date(from);
  d.setDate(d.getDate() + days);
  return d;
}

/** 相對今天的天數：未來為正、過去為負。無法解析回傳 null */
export function daysUntil(value) {
  const d = parseDate(value);
  if (!d) return null;
  return Math.round((d - today()) / MS_PER_DAY);
}

/** 距今已過幾天（久未聯繫用）。未來日期回傳負數 */
export function daysSince(value) {
  const d = daysUntil(value);
  return d === null ? null : -d;
}

/** 天數 → 中文相對描述 */
export function relativeDay(days) {
  if (days === null || days === undefined) return '—';
  if (days === 0) return '今天';
  if (days === 1) return '明天';
  if (days === -1) return '昨天';
  return days < 0 ? `${-days} 天前` : `${days} 天後`;
}

/**
 * 生日的「下一次」相對天數。
 * 生日欄位年份多為出生年或去年，直接算差值會得到負幾千天，
 * 故將月日套到今年／明年後再比較。
 */
export function daysUntilAnniversary(value) {
  const d = parseDate(value);
  if (!d) return null;
  const base = today();
  let next = new Date(base.getFullYear(), d.getMonth(), d.getDate());
  if (next < base) next = new Date(base.getFullYear() + 1, d.getMonth(), d.getDate());
  return Math.round((next - base) / MS_PER_DAY);
}

/** 是否落在同一個年月（'YYYY-MM' 比較） */
export function isSameMonth(value, ref = today()) {
  const d = parseDate(value);
  return Boolean(d) && d.getFullYear() === ref.getFullYear() && d.getMonth() === ref.getMonth();
}

export const WEEKDAY_LABELS = Object.freeze(['日', '一', '二', '三', '四', '五', '六']);

/** 中文長格式：2026 年 8 月 3 日 星期一 */
export function formatFullDate(date = today()) {
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月 ${date.getDate()} 日 星期${WEEKDAY_LABELS[date.getDay()]}`;
}

/** 依時段回傳問候語 */
export function greeting(date = new Date()) {
  const h = date.getHours();
  if (h < 6) return '夜深了';
  if (h < 12) return '早安';
  if (h < 18) return '午安';
  return '晚安';
}
