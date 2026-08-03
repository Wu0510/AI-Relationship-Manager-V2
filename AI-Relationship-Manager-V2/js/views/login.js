/**
 * js/views/login.js
 * -----------------------------------------------------------------------------
 * 登入頁（示範）。
 *
 * 這道畫面標示出「受保護內容」的邊界，但它不是存取控制 —— 帳密比對在前端，
 * 真正的防線是資料庫的 RLS。頁面上直接寫出測試帳密，正是因為它擋不住任何人，
 * 假裝它是安全機制才是更危險的做法。
 *
 * 未登入時 main.js 不會載入任何客戶資料，也不會掛載工作台 —— 這是刻意的：
 * 就算前端擋不住有心人，至少不該在未登入狀態下先把資料抓下來放在記憶體裡。
 * -----------------------------------------------------------------------------
 */

import { html, raw } from '../components/domUtils.js';
import {
  BTN_PRIMARY, BTN_OUTLINE, ICON_BTN, INPUT, FIELD_LABEL, TEXT_HEAD, TEXT_MUTED, TEXT_FAINT,
} from '../components/styles.js';
import { DEMO_ACCOUNT } from '../services/authService.js';

export function renderLogin({ error = '', submitting = false, dark = false } = {}) {
  return html`
    <div class="flex min-h-screen w-full">
      <!-- 品牌側欄（桌機才顯示） -->
      <div class="relative hidden w-[46%] flex-col justify-between overflow-hidden
                  bg-gradient-to-br from-indigo-600 via-indigo-700 to-violet-800 p-10 text-white lg:flex">
        <div class="absolute inset-0 opacity-20"
             style="background-image:radial-gradient(circle at 1px 1px, white 1px, transparent 0);background-size:28px 28px"></div>

        <div class="relative flex items-center gap-3">
          <span class="flex h-10 w-10 items-center justify-center rounded-xl bg-white/15 backdrop-blur">
            <i class="fa-solid fa-brain" aria-hidden="true"></i>
          </span>
          <span class="text-lg font-semibold tracking-tight">AI Relationship Manager</span>
        </div>

        <div class="relative max-w-md">
          <h1 class="text-3xl font-semibold leading-snug">每天知道該聯絡誰、聊什麼、如何跟進。</h1>
          <p class="mt-4 text-base leading-relaxed text-white/80">
            客戶個資不離開內網邊界的 AI 理財專員工作台 —— 去識別化後送模型，顯示前才還原。
          </p>
          <ul class="mt-8 flex flex-col gap-3 text-sm text-white/80">
            ${raw([
              ['fa-solid fa-shield-halved', '送出前去識別化，並以 verifyNoLeak 做最後防線'],
              ['fa-solid fa-list-check', '規則式提醒引擎，每個建議都附可稽核的理由'],
              ['fa-solid fa-file-shield', '個資揭露動作全數寫入稽核軌跡'],
            ].map(([icon, text]) => html`
              <li class="flex items-start gap-3">
                <i class="${raw(icon)} mt-0.5 text-amber-300" aria-hidden="true"></i><span>${text}</span>
              </li>`).join(''))}
          </ul>
        </div>

        <p class="relative text-xs text-white/50">作品集原型・資料為虛構情境，僅供展示流程使用。</p>
      </div>

      <!-- 表單側 -->
      <div class="flex flex-1 flex-col">
        <div class="flex justify-end p-6">
          <button type="button" data-action="toggle-theme" class="${raw(ICON_BTN)}" aria-label="切換深色模式">
            <i class="${raw(dark ? 'fa-solid fa-sun' : 'fa-solid fa-moon')}" aria-hidden="true"></i>
          </button>
        </div>

        <div class="flex flex-1 items-center justify-center px-6 pb-20">
          <div class="w-full max-w-sm">
            <div class="mb-8 flex items-center gap-3 lg:hidden">
              <span class="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-600 text-white">
                <i class="fa-solid fa-brain text-sm" aria-hidden="true"></i>
              </span>
              <span class="font-semibold ${raw(TEXT_HEAD)}">AI Relationship Manager</span>
            </div>

            <h2 class="text-2xl font-semibold ${raw(TEXT_HEAD)}">歡迎回來</h2>
            <p class="mt-1 text-sm ${raw(TEXT_MUTED)}">登入以進入客戶工作台</p>

            <form id="login-form" class="mt-6 flex flex-col gap-4">
              <div>
                <label class="${raw(FIELD_LABEL)}" for="login-email">帳號</label>
                <input id="login-email" name="email" type="text" autocomplete="username"
                       value="${DEMO_ACCOUNT.email}" class="${raw(INPUT)}" />
              </div>
              <div>
                <label class="${raw(FIELD_LABEL)}" for="login-password">密碼</label>
                <input id="login-password" name="password" type="password" autocomplete="current-password"
                       value="${DEMO_ACCOUNT.password}" class="${raw(INPUT)}" />
              </div>

              ${error
                ? raw(html`<p role="alert"
                    class="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700
                           dark:bg-rose-950/60 dark:text-rose-300">${error}</p>`)
                : ''}

              <div class="flex items-center justify-between">
                <label class="flex cursor-pointer items-center gap-2 text-sm ${raw(TEXT_MUTED)}">
                  <input id="login-remember" type="checkbox" checked
                         class="h-4 w-4 accent-indigo-600" /> 記住我
                </label>
                <button type="button" data-action="forgot-password"
                        class="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">
                  忘記密碼？
                </button>
              </div>

              <button type="submit" ${raw(submitting ? 'disabled' : '')} class="${raw(BTN_PRIMARY)} w-full py-2.5">
                ${submitting ? raw('<i class="fa-solid fa-circle-notch animate-spin"></i> 登入中…') : '登入'}
              </button>
            </form>

            <button type="button" data-action="demo-login" class="${raw(BTN_OUTLINE)} mt-3 w-full py-2.5">
              <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> 一鍵使用示範帳號登入
            </button>

            <div class="mt-6 rounded-lg border border-slate-200 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/40">
              <p class="text-center text-xs ${raw(TEXT_MUTED)}">
                測試帳號 <span class="font-mono">${DEMO_ACCOUNT.email}</span>
                ・密碼 <span class="font-mono">${DEMO_ACCOUNT.password}</span>
              </p>
              <p class="mt-1.5 text-center text-[11px] ${raw(TEXT_FAINT)}">
                此為前端模擬登入，非身分驗證機制。正式環境請改用 Supabase Auth 並啟用 RLS。
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>`;
}
