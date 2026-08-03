/**
 * js/components/theme.js
 * -----------------------------------------------------------------------------
 * 深色模式 —— Tailwind class 策略（見 index.html 的 tailwind.config）。
 *
 * 'system' 會跟隨作業系統設定並在使用者切換時即時反應；明確選了 light/dark
 * 之後就不再跟隨，因為使用者的顯式選擇應該勝過系統偏好。
 * -----------------------------------------------------------------------------
 */

import { getPrefs, setPrefs, subscribePrefs } from '../services/prefsStore.js';

const query = () => globalThis.matchMedia?.('(prefers-color-scheme: dark)');

/** 依偏好計算實際要不要套用 dark class */
export function resolveDark(theme = getPrefs().theme) {
  if (theme === 'dark') return true;
  if (theme === 'light') return false;
  return Boolean(query()?.matches);
}

export function applyTheme(theme = getPrefs().theme) {
  const root = globalThis.document?.documentElement;
  if (!root) return false;
  const dark = resolveDark(theme);
  root.classList.toggle('dark', dark);
  root.style.colorScheme = dark ? 'dark' : 'light';
  return dark;
}

/** 在 light / dark 之間切換（從 system 出發時，切成與當前相反的明確值） */
export function toggleTheme() {
  const next = resolveDark() ? 'light' : 'dark';
  setPrefs({ theme: next });
  return next;
}

/** 啟動：套用當前偏好，並訂閱偏好變更與系統主題變更 */
export function initTheme() {
  applyTheme();
  subscribePrefs((prefs) => applyTheme(prefs.theme));

  const mq = query();
  mq?.addEventListener?.('change', () => {
    if (getPrefs().theme === 'system') applyTheme('system');
  });
}
