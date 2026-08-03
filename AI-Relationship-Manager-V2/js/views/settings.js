/**
 * js/views/settings.js
 * -----------------------------------------------------------------------------
 * 設定 —— 外觀、提醒門檻、資料來源狀態、本機資料清除。
 *
 * 「資料與隱私」區塊不是裝飾性的說明頁：使用者有權知道自己的瀏覽器裡存了哪些
 * 客戶資料、能不能存得住、以及怎麼清掉。個資法的當事人權利（查詢、刪除）
 * 必須有對應的介面，不能只寫在文件裡。
 * -----------------------------------------------------------------------------
 */

import { html, raw } from '../components/domUtils.js';
import {
  CARD, CARD_PAD, BTN_OUTLINE, PANEL_SUBTLE, TEXT_HEAD, TEXT_MUTED, TEXT_FAINT,
  badge, avatarOf,
} from '../components/styles.js';
import { config } from '../config.js';

const THEME_OPTIONS = [
  ['light', '淺色', 'fa-solid fa-sun'],
  ['dark', '深色', 'fa-solid fa-moon'],
  ['system', '跟隨系統', 'fa-solid fa-desktop'],
];

export function renderSettings(ctx) {
  const { user, prefs, source, news, aiMode, storePersistent, store, customers } = ctx;

  const themeButtons = THEME_OPTIONS.map(([value, label, icon]) => html`
    <button type="button" data-action="set-theme" data-value="${value}"
            class="flex-1 rounded-lg border px-3 py-2 text-xs font-medium transition
                   ${raw(prefs.theme === value
                     ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300'
                     : `border-slate-200 ${TEXT_MUTED} hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800`)}">
      <i class="${raw(icon)} mr-1.5" aria-hidden="true"></i>${label}
    </button>`).join('');

  const statusRows = [
    ['客戶資料', source === 'supabase' ? 'Supabase 已連線' : '示範資料（未連線）', source === 'supabase' ? 'emerald' : 'amber'],
    ['市場行情', news?.isMock ? '模擬資料' : '外部資料源', news?.isMock ? 'amber' : 'emerald'],
    ['AI 生成', aiMode === 'gemini' ? `Gemini（${config.GEMINI_MODEL}）` : '規則式模擬', aiMode === 'gemini' ? 'emerald' : 'slate'],
    ['金鑰模式', config.MODE === 'bff' ? 'BFF 代理（正式環境建議）' : 'direct（金鑰在前端，僅限開發）', config.MODE === 'bff' ? 'emerald' : 'rose'],
    ['本機儲存', storePersistent ? 'localStorage 可用' : '不可用，紀錄不會保留', storePersistent ? 'emerald' : 'rose'],
  ];

  const localCounts = {
    callLogs: store.callLogs.length,
    followUps: store.followUps.length,
    todos: store.todos.length,
  };

  return html`
    <div class="flex max-w-3xl flex-col gap-4">
      <h2 class="text-xl font-bold ${raw(TEXT_HEAD)}">設定</h2>

      <div class="${raw(CARD_PAD)}">
        <h3 class="mb-4 text-sm font-semibold ${raw(TEXT_HEAD)}">帳號</h3>
        <div class="flex items-center gap-4">
          ${avatarOf(user?.name ?? '?', 'lg')}
          <div class="min-w-0">
            <p class="text-sm font-semibold ${raw(TEXT_HEAD)}">${user?.name ?? '未登入'}</p>
            <p class="text-xs ${raw(TEXT_MUTED)}">${user?.branch ?? ''}・${user?.title ?? ''}</p>
            <p class="mt-0.5 font-mono text-[11px] ${raw(TEXT_FAINT)}">
              ${user?.email ?? ''} ｜ operator: ${config.OPERATOR_ID}
            </p>
          </div>
        </div>
        <div class="${raw(PANEL_SUBTLE)} mt-4 p-3">
          <p class="text-[11px] leading-relaxed ${raw(TEXT_MUTED)}">
            ⚠ 目前的登入為前端模擬，非身分驗證。正式環境須改用 Supabase Auth 或企業 SSO，
            並將 advisor_id 取自已驗證的 JWT，客戶資料存取控制交由資料庫 RLS 執行。
          </p>
        </div>
      </div>

      <div class="${raw(CARD_PAD)}">
        <h3 class="mb-4 text-sm font-semibold ${raw(TEXT_HEAD)}">外觀</h3>
        <div class="flex gap-2">${raw(themeButtons)}</div>
      </div>

      <div class="${raw(CARD_PAD)}">
        <h3 class="mb-1 text-sm font-semibold ${raw(TEXT_HEAD)}">提醒門檻</h3>
        <div class="mb-3 flex items-center justify-between">
          <p class="text-xs ${raw(TEXT_MUTED)}">超過此天數未聯繫的客戶會進入提醒名單</p>
          <span id="stale-days-label" class="text-sm font-semibold tabular-nums text-indigo-600 dark:text-indigo-400">
            ${prefs.staleDays} 天
          </span>
        </div>
        <input id="stale-days" type="range" min="15" max="90" step="5" value="${prefs.staleDays}"
               class="w-full accent-indigo-600" aria-label="久未聯繫提醒門檻" />
        <div class="mt-1 flex justify-between text-[11px] ${raw(TEXT_FAINT)}">
          <span>15 天</span><span>90 天</span>
        </div>
        <p class="mt-3 text-xs ${raw(TEXT_MUTED)}">
          目前有 ${raw(String(customers.filter((c) => (c.daysSinceContact ?? 0) >= prefs.staleDays).length))}
          位客戶超過門檻。
        </p>
      </div>

      <div class="${raw(CARD_PAD)}">
        <h3 class="mb-4 text-sm font-semibold ${raw(TEXT_HEAD)}">資料來源狀態</h3>
        <dl class="flex flex-col gap-3">
          ${raw(statusRows.map(([label, value, tone]) => html`
            <div class="flex items-center justify-between gap-4">
              <dt class="text-xs ${raw(TEXT_MUTED)}">${label}</dt>
              <dd>${badge(value, tone)}</dd>
            </div>`).join(''))}
        </dl>
      </div>

      <div class="${raw(CARD)} border-amber-200 p-5 dark:border-amber-900">
        <h3 class="mb-2 text-sm font-semibold ${raw(TEXT_HEAD)}">資料與隱私</h3>
        <p class="text-xs leading-relaxed ${raw(TEXT_MUTED)}">
          本機瀏覽器目前存有 ${raw(String(localCounts.callLogs))} 筆通話紀錄、
          ${raw(String(localCounts.followUps))} 筆 Follow Up、${raw(String(localCounts.todos))} 筆待辦。
          通話紀錄含客戶談話內容，屬個人資料 —— localStorage 未加密、同源 JavaScript
          （含瀏覽器擴充套件）皆可讀取，且無法遠端撤銷。這是原型的權宜做法，
          正式環境必須改存後端資料表並套用 RLS 與稽核軌跡。
        </p>
        <button type="button" data-action="clear-local"
                class="${raw(BTN_OUTLINE)} mt-4 border-rose-200 text-rose-600 hover:bg-rose-50
                       dark:border-rose-900 dark:text-rose-400 dark:hover:bg-rose-950">
          <i class="fa-regular fa-trash-can" aria-hidden="true"></i> 清除本機工作資料
        </button>
      </div>
    </div>`;
}
