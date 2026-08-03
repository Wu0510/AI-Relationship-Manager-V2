/**
 * js/views/aiAssistant.js
 * -----------------------------------------------------------------------------
 * AI 助理 —— 不是聊天框，是六個結構化分析動作。
 *
 * 為什麼不做成自由問答：理專需要的是穩定可重複的產出（客戶輪廓、配置分析、
 * 適配性檢查），而自由問答會讓每次結果都不一樣，也讓 prompt 難以加上法遵約束。
 * 固定動作 + 固定 responseSchema，才有辦法在送出前確認遮蔽、在收回後驗證格式。
 *
 * 資料流（與話術劇本相同）：
 *   maskCustomerData → verifyNoLeak → Gemini → unmaskText → 顯示
 * 未設定金鑰時改走 insightEngine 的規則式版本，並在畫面標示來源。
 * -----------------------------------------------------------------------------
 */

import { html, raw, formatAssets } from '../components/domUtils.js';
import {
  CARD, CARD_PAD, HERO, BTN_PRIMARY, BTN_OUTLINE, INPUT, FIELD_LABEL,
  CHIP, TEXT_HEAD, TEXT_MUTED, avatarOf, sourceNote,
} from '../components/styles.js';
import { ANALYSIS_ACTIONS } from '../services/insightEngine.js';

export function renderAiAssistant(ctx) {
  const { customers, suggestions, aiConsole, aiMode } = ctx;
  const selected = customers.find((c) => String(c.id) === String(aiConsole.customerId)) ?? customers[0];

  const options = customers.map((c) => html`
    <option value="${c.id}" ${raw(selected && String(c.id) === String(selected.id) ? 'selected' : '')}>
      ${c.name}（${c.risk_level ?? '未評估'}・${formatAssets(c.total_assets)}）
    </option>`).join('');

  const actionButtons = ANALYSIS_ACTIONS.map((a) => html`
    <button type="button" data-action="ai-run" data-key="${a.key}"
            ${raw(aiConsole.status === 'loading' ? 'disabled' : '')}
            class="${raw(aiConsole.action === a.key ? BTN_PRIMARY : BTN_OUTLINE)} text-xs">
      <i class="${raw(a.icon)}" aria-hidden="true"></i> ${a.label}
    </button>`).join('');

  const shortcuts = suggestions.slice(0, 4).map((s) => html`
    <button type="button" data-action="ai-select" data-id="${s.customer.id}" class="${raw(CHIP)}">
      ${s.customer.name} · ${s.reasons[0]}
    </button>`).join('');

  return html`
    <div class="flex flex-col gap-4">
      <div>
        <h2 class="text-xl font-bold ${raw(TEXT_HEAD)}">AI 助理</h2>
        <p class="mt-1 text-sm ${raw(TEXT_MUTED)}">
          針對單一客戶執行結構化分析。送出前客戶資料會先經去識別化處理，顯示前才還原姓名。
        </p>
      </div>

      <div class="${raw(CARD_PAD)}">
        <h3 class="mb-3 flex items-center gap-2 text-sm font-semibold ${raw(TEXT_HEAD)}">
          <i class="fa-solid fa-wand-magic-sparkles text-indigo-500" aria-hidden="true"></i> 今天建議優先聯繫
        </h3>
        <div class="flex flex-wrap gap-2">
          ${shortcuts ? raw(shortcuts) : raw(html`<span class="text-sm ${raw(TEXT_MUTED)}">今天沒有需要優先聯繫的客戶</span>`)}
        </div>
      </div>

      <div class="${raw(CARD_PAD)}">
        <div class="mb-4 flex flex-wrap items-end gap-3">
          <div class="min-w-[240px] flex-1">
            <label class="${raw(FIELD_LABEL)}" for="ai-customer">選擇客戶</label>
            <select id="ai-customer" class="${raw(INPUT)}">${raw(options)}</select>
          </div>
          ${selected
            ? raw(html`
              <div class="flex items-center gap-3 pb-1">
                ${avatarOf(selected.name, 'sm')}
                <div class="text-xs ${raw(TEXT_MUTED)}">
                  <p class="font-medium ${raw(TEXT_HEAD)}">${selected.name}</p>
                  <p>${selected.risk_level ?? '未評估'}・${selected.style}
                    ｜ ${selected.daysSinceContact === null ? '無聯絡紀錄' : `${selected.daysSinceContact} 天前聯絡`}</p>
                </div>
              </div>`)
            : ''}
        </div>
        <div class="flex flex-wrap gap-2">${raw(actionButtons)}</div>
      </div>

      ${raw(outputBlock(aiConsole, aiMode))}

      <div class="${raw(CARD)} p-4">
        <h3 class="mb-2 flex items-center gap-2 text-xs font-semibold ${raw(TEXT_MUTED)}">
          <i class="fa-solid fa-shield-halved" aria-hidden="true"></i> 這次送出了什麼
        </h3>
        <p class="text-xs leading-relaxed ${raw(TEXT_MUTED)}">
          送往模型的內容只有：客戶代號（Cust_A）、風險等級、資產金額、投資組合、
          以及經 PII 清洗的備註文字。姓名、電話、Email 一律不在其中，
          對照表留在本次瀏覽的記憶體內，關閉頁面即消失。
          ${aiMode === 'gemini'
            ? '每次呼叫都會寫入稽核軌跡（雜湊後的客戶識別碼、操作者、時間）。'
            : '目前未設定金鑰，分析結果由本機規則產生，沒有任何資料離開瀏覽器。'}
        </p>
      </div>
    </div>`;
}

function outputBlock(aiConsole, aiMode) {
  if (aiConsole.status === 'loading') {
    return html`
      <div class="${raw(CARD_PAD)} flex items-center gap-3">
        <i class="fa-solid fa-circle-notch animate-spin text-indigo-500" aria-hidden="true"></i>
        <span class="text-sm ${raw(TEXT_MUTED)}">正在分析…（去識別化 → 生成 → 還原姓名）</span>
      </div>`;
  }

  if (aiConsole.status === 'error') {
    return html`
      <div class="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800
                  dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-200">
        <p class="font-semibold">
          <i class="fa-solid fa-triangle-exclamation mr-1" aria-hidden="true"></i> 分析失敗
        </p>
        <p class="mt-1">${aiConsole.error}</p>
      </div>`;
  }

  if (!aiConsole.output) {
    return html`
      <div class="${raw(CARD)} p-10 text-center">
        <i class="fa-solid fa-wand-magic-sparkles text-3xl text-slate-300 dark:text-slate-600" aria-hidden="true"></i>
        <p class="mt-3 text-sm ${raw(TEXT_MUTED)}">選擇一位客戶，並點擊上方任一分析動作。</p>
      </div>`;
  }

  const label = ANALYSIS_ACTIONS.find((a) => a.key === aiConsole.action)?.label ?? '分析結果';
  const isRule = aiConsole.source === 'rule-based';

  return html`
    <div class="${raw(HERO)}">
      <div class="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
        <i class="fa-solid fa-wand-magic-sparkles text-amber-300" aria-hidden="true"></i>
        ${label}
        <span class="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-medium">
          ${isRule ? '規則式模擬' : `Gemini・${aiConsole.model ?? ''}`}
        </span>
      </div>
      <p class="whitespace-pre-line text-sm leading-relaxed opacity-95">${aiConsole.output}</p>
      ${aiConsole.highlights?.length
        ? raw(html`<ul class="mt-4 flex flex-col gap-1.5 border-t border-white/20 pt-3">
            ${aiConsole.highlights.map((h) => html`<li class="flex gap-2 text-xs"><span>・</span><span>${h}</span></li>`)}
          </ul>`)
        : ''}
      <p class="mt-4 text-[11px] opacity-70">
        ${isRule
          ? '本結果由本機規則產生，非 LLM 輸出。'
          : 'LLM 產出僅供理專參考，對客戶說明前請自行核實數據與商品條件。'}
        ${aiMode === 'gemini' ? '引用之行情數字須來自可稽核資料源。' : ''}
      </p>
    </div>`;
}

/** 供其他頁面重用的「未設定金鑰」提示 */
export function aiModeNote(aiMode) {
  return aiMode === 'gemini' ? '' : sourceNote('未設定 Gemini 金鑰，AI 功能為規則式模擬', 'slate');
}
