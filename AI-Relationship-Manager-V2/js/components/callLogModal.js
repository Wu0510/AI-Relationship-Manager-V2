/**
 * js/components/callLogModal.js
 * -----------------------------------------------------------------------------
 * 新增通話紀錄 —— 貼上原始筆記 → AI 整理成結構化欄位 → 理專確認後儲存。
 *
 * 為什麼中間要多一道「可編輯的 AI 結果」：
 *   模型會誤讀，也可能漏掉重點。直接把生成結果寫進客戶紀錄，等於讓錯誤的
 *   需求標籤影響後續所有推薦。這裡的設計是「AI 提草稿、理專簽名」——
 *   儲存的內容一律是理專看過並可修改的版本。
 *
 * 安全界線：
 *   原始筆記是自由文字，最可能夾帶個資（客戶姓名、家人姓名、電話）。
 *   本元件不自行決定要不要送出，一律交由上層的 onSummarize 處理；
 *   上層必須先經 scrubFreeText() 清洗，geminiService 入口還會再擋一次。
 * -----------------------------------------------------------------------------
 */

import { html, el, raw } from './domUtils.js';
import {
  BTN_PRIMARY, BTN_GHOST, BTN_OUTLINE, INPUT, FIELD_LABEL,
  TEXT_HEAD, TEXT_MUTED, TEXT_FAINT, badge, sourceNote,
} from './styles.js';
import { todayISO, toISODate, addDays } from '../data/dateUtils.js';

const FOCUSABLE = 'a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])';

const CHANNELS = [
  ['phone', '電話聯繫'],
  ['meeting', '面談'],
  ['branch', '臨櫃'],
  ['line', 'LINE 訊息'],
  ['email', 'Email'],
];

/**
 * @param {object} props
 * @param {(rawText:string, customer:object)=>Promise<{summary:string,needs:string[],reaction:string,followUp?:string,source:string}>} props.onSummarize
 * @param {(entry:object)=>void} props.onSave
 * @param {boolean} [props.persistent] 本機儲存是否可用，決定要不要顯示警示
 * @returns {{ el: HTMLElement, open: Function, close: Function, destroy: Function }}
 */
export function createCallLogModal(props = {}) {
  const state = {
    customer: null,
    status: 'idle', // idle | summarizing | ready | error
    draft: null,
    error: null,
    requestId: 0,
  };

  const root = el(html`
    <div class="fixed inset-0 z-50 hidden" role="dialog" aria-modal="true" aria-labelledby="cl-title">
      <div data-backdrop class="absolute inset-0 bg-slate-900/50 backdrop-blur-sm"></div>
      <div class="absolute inset-0 flex items-end justify-center p-0 sm:items-center sm:p-6">
        <div data-panel
             class="flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-t-2xl bg-white shadow-2xl
                    ring-1 ring-slate-900/10 sm:rounded-2xl dark:bg-slate-900 dark:ring-slate-100/10"></div>
      </div>
    </div>`);

  const panel = root.querySelector('[data-panel]');
  let lastFocused = null;

  /* --------------------------- AI 整理結果（可編輯） --------------------------- */

  function draftBlock() {
    if (state.status === 'summarizing') {
      return html`
        <div class="flex items-center gap-2 rounded-xl border border-slate-200 p-4 text-sm ${raw(TEXT_MUTED)}
                    dark:border-slate-700">
          <i class="fa-solid fa-circle-notch animate-spin text-indigo-500" aria-hidden="true"></i> AI 整理中…
        </div>`;
    }

    if (state.status === 'error') {
      return html`
        <div class="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700
                    dark:border-rose-900 dark:bg-rose-950/50 dark:text-rose-300">
          <p class="font-semibold">整理失敗</p>
          <p class="mt-1">${state.error}</p>
          <p class="mt-1.5 ${raw(TEXT_FAINT)}">你仍可直接手動填寫下方欄位後儲存。</p>
        </div>`;
    }

    if (!state.draft) return '';

    const d = state.draft;
    return html`
      <div class="flex flex-col gap-3 rounded-xl border border-indigo-200 bg-indigo-50/50 p-4
                  dark:border-indigo-900 dark:bg-indigo-950/30">
        <p class="flex flex-wrap items-center gap-2 text-xs font-semibold ${raw(TEXT_HEAD)}">
          <i class="fa-solid fa-wand-magic-sparkles text-indigo-500" aria-hidden="true"></i>
          AI 整理結果（請確認後再儲存）
          ${d.source === 'rule-based' ? sourceNote('規則式模擬', 'slate') : badge('Gemini', 'emerald')}
        </p>

        <div>
          <label class="${raw(FIELD_LABEL)}" for="cl-summary">摘要</label>
          <textarea id="cl-summary" rows="3" class="${raw(INPUT)}">${d.summary}</textarea>
        </div>
        <div>
          <label class="${raw(FIELD_LABEL)}" for="cl-needs">客戶需求（以「、」分隔）</label>
          <input id="cl-needs" type="text" value="${d.needs.join('、')}" class="${raw(INPUT)}" />
        </div>
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="${raw(FIELD_LABEL)}" for="cl-reaction">客戶反應</label>
            <select id="cl-reaction" class="${raw(INPUT)}">
              ${raw(['正面', '中立', '保留'].map((r) => html`
                <option ${raw(d.reaction === r ? 'selected' : '')}>${r}</option>`).join(''))}
            </select>
          </div>
          <div>
            <label class="${raw(FIELD_LABEL)}" for="cl-next">下次聯絡日</label>
            <input id="cl-next" type="date" value="${d.nextContact}" class="${raw(INPUT)}" />
          </div>
        </div>
        <div>
          <label class="${raw(FIELD_LABEL)}" for="cl-followup">Follow Up 事項（留空則不建立追蹤）</label>
          <input id="cl-followup" type="text" value="${d.followUp}" class="${raw(INPUT)}" />
        </div>
      </div>`;
  }

  function render() {
    const c = state.customer;
    if (!c) return;

    panel.innerHTML = html`
      <header class="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
        <h3 id="cl-title" class="text-sm font-semibold ${raw(TEXT_HEAD)}">新增通話紀錄・${c.name}</h3>
        <button type="button" data-action="close"
                class="rounded p-1.5 ${raw(TEXT_MUTED)} hover:bg-slate-100 dark:hover:bg-slate-800"
                aria-label="關閉">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </header>

      <div class="flex flex-col gap-4 overflow-y-auto p-5">
        <div class="grid gap-3 sm:grid-cols-2">
          <div>
            <label class="${raw(FIELD_LABEL)}" for="cl-date">通話日期</label>
            <input id="cl-date" type="date" value="${todayISO()}" class="${raw(INPUT)}" />
          </div>
          <div>
            <label class="${raw(FIELD_LABEL)}" for="cl-channel">聯繫管道</label>
            <select id="cl-channel" class="${raw(INPUT)}">
              ${raw(CHANNELS.map(([v, l]) => html`<option value="${v}">${l}</option>`).join(''))}
            </select>
          </div>
        </div>

        <div>
          <label class="${raw(FIELD_LABEL)}" for="cl-raw">通話內容（貼上或輸入原始筆記）</label>
          <textarea id="cl-raw" rows="5" class="${raw(INPUT)}"
                    placeholder="例如：跟客戶聊到定存到期後想找報酬高一點但穩健的標的，也提到子女明年留學的資金需求，客戶反應正面…"></textarea>
          <p class="mt-1.5 text-[11px] ${raw(TEXT_FAINT)}">
            送往 AI 整理前，內容會先經 PII 清洗（姓名、電話、Email、身分證等會被遮蔽），
            原始文字只保留在你這台裝置上。
          </p>
        </div>

        <button type="button" data-action="summarize"
                ${raw(state.status === 'summarizing' ? 'disabled' : '')}
                class="${raw(BTN_OUTLINE)} w-full">
          <i class="fa-solid fa-wand-magic-sparkles" aria-hidden="true"></i> AI 整理摘要
        </button>

        ${raw(draftBlock())}
      </div>

      <footer class="flex items-center justify-between gap-3 border-t border-slate-200 px-5 py-4 dark:border-slate-800">
        <p class="text-[11px] ${raw(TEXT_FAINT)}">
          ${props.persistent === false
            ? '⚠ 瀏覽器儲存不可用，這筆紀錄重新整理後會消失'
            : '紀錄僅存於本機瀏覽器，尚未寫回資料庫'}
        </p>
        <div class="flex gap-2">
          <button type="button" data-action="close" class="${raw(BTN_GHOST)}">取消</button>
          <button type="button" data-action="save" class="${raw(BTN_PRIMARY)}">儲存紀錄</button>
        </div>
      </footer>`;
  }

  /* -------------------------------- 動作 -------------------------------- */

  async function summarize() {
    const raw$ = panel.querySelector('#cl-raw')?.value ?? '';
    if (!raw$.trim()) {
      state.status = 'error';
      state.error = '請先輸入通話內容';
      return render();
    }

    const reqId = ++state.requestId;
    const keep = raw$; // render() 會重建 DOM，先留住輸入內容
    state.status = 'summarizing';
    state.error = null;
    render();
    restoreRaw(keep);

    try {
      const result = await props.onSummarize?.(raw$, state.customer);
      if (reqId !== state.requestId) return; // 已被新的請求或關閉動作取代

      state.draft = {
        summary: result?.summary ?? '',
        needs: Array.isArray(result?.needs) ? result.needs : [],
        reaction: result?.reaction ?? '中立',
        nextContact: result?.nextContact ?? toISODate(addDays(14)),
        followUp: result?.followUp ?? '',
        source: result?.source ?? 'rule-based',
      };
      state.status = 'ready';
    } catch (err) {
      if (reqId !== state.requestId) return;
      state.status = 'error';
      state.error = err?.message ?? '未知錯誤';
    }

    render();
    restoreRaw(keep);
  }

  function restoreRaw(text) {
    const field = panel.querySelector('#cl-raw');
    if (field) field.value = text;
  }

  function save() {
    const get = (id) => panel.querySelector(id)?.value ?? '';
    const content = get('#cl-summary').trim() || get('#cl-raw').trim();
    if (!content) {
      state.status = 'error';
      state.error = '請輸入通話內容或摘要';
      return render();
    }

    const followUp = get('#cl-followup').trim();
    props.onSave?.({
      customerId: state.customer.id,
      date: get('#cl-date') || todayISO(),
      channel: get('#cl-channel') || 'phone',
      content,
      needs: get('#cl-needs').split('、').map((s) => s.trim()).filter(Boolean),
      reaction: get('#cl-reaction') || '中立',
      followUp: followUp || null,
      nextContact: get('#cl-next') || null,
      aiSource: state.draft?.source ?? null,
    });
    close();
  }

  /* ------------------------- 鍵盤 / 焦點 / 開關 ------------------------- */

  function trapFocus(event) {
    if (event.key !== 'Tab') return;
    const nodes = [...panel.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
    if (!nodes.length) return;
    const [first] = nodes;
    const last = nodes[nodes.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function onKeydown(event) {
    if (event.key === 'Escape') return close();
    trapFocus(event);
  }

  function onClick(event) {
    if (event.target.closest('[data-backdrop]')) return close();
    const action = event.target.closest('[data-action]')?.dataset.action;
    if (action === 'close') return close();
    if (action === 'summarize') return summarize();
    if (action === 'save') return save();
  }

  function open(customer) {
    if (!customer) return;
    lastFocused = document.activeElement;
    Object.assign(state, { customer, status: 'idle', draft: null, error: null });
    state.requestId++;

    render();
    root.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
    document.addEventListener('keydown', onKeydown);
    panel.querySelector('#cl-raw')?.focus();
  }

  function close() {
    if (root.classList.contains('hidden')) return;
    root.classList.add('hidden');
    document.body.style.overflow = '';
    document.removeEventListener('keydown', onKeydown);
    state.requestId++; // 關閉即作廢進行中的整理請求
    lastFocused?.focus?.();
  }

  root.addEventListener('click', onClick);

  return {
    el: root,
    open,
    close,
    destroy() {
      document.removeEventListener('keydown', onKeydown);
      root.removeEventListener('click', onClick);
      document.body.style.overflow = '';
      root.remove();
    },
  };
}
