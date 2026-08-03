/**
 * js/services/prefsStore.js
 * -----------------------------------------------------------------------------
 * 使用者偏好（主題、提醒門檻）。
 *
 * 這些值不含個資，放 localStorage 沒有合規問題 —— 與 crmStore 的通話紀錄不同，
 * 後者才需要搬到後端。刻意分成兩個 store，避免日後有人為了清客戶資料
 * 而把主題設定一起砍掉，或反過來把個資留在偏好設定裡。
 * -----------------------------------------------------------------------------
 */

import { config } from '../config.js';

const DEFAULTS = Object.freeze({
  /** 'light' | 'dark' | 'system' */
  theme: 'system',
  staleDays: config.STALE_DAYS,
});

function read() {
  try {
    const raw = globalThis.localStorage?.getItem(config.PREF_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULTS };
    return {
      theme: ['light', 'dark', 'system'].includes(parsed.theme) ? parsed.theme : DEFAULTS.theme,
      staleDays: clampStaleDays(parsed.staleDays),
    };
  } catch {
    return { ...DEFAULTS };
  }
}

function clampStaleDays(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULTS.staleDays;
  return Math.min(90, Math.max(15, Math.round(n / 5) * 5));
}

let prefs = read();
const listeners = new Set();

export function getPrefs() {
  return { ...prefs };
}

/**
 * 更新偏好並廣播。
 * @param {{theme?:string, staleDays?:number}} patch
 */
export function setPrefs(patch) {
  const next = { ...prefs, ...patch };
  next.staleDays = clampStaleDays(next.staleDays);
  if (!['light', 'dark', 'system'].includes(next.theme)) next.theme = prefs.theme;

  prefs = next;
  try {
    globalThis.localStorage?.setItem(config.PREF_STORAGE_KEY, JSON.stringify(prefs));
  } catch { /* 存不進去只影響下次開啟的預設值 */ }

  for (const fn of listeners) fn(getPrefs());
  return getPrefs();
}

export function subscribePrefs(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
