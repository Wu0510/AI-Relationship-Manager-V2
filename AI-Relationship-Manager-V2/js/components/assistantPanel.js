/**
 * js/components/assistantPanel.js
 * -----------------------------------------------------------------------------
 * 浮動 AI 助理 —— 隨時可叫出的查詢視窗。
 *
 * 答案全部由 assistantEngine 在本機檢索產生（原因見該檔案的說明），
 * 因此面板標題明確寫「本機查詢」，避免使用者以為這是可以問任何事的 LLM 聊天框。
 *
 * 訊息內容一律經 html`` 跳脫 —— 使用者輸入與客戶備註都是不可信輸入。
 * -----------------------------------------------------------------------------
 */

import { html, el, raw } from './domUtils.js';
import { TEXT_HEAD, TEXT_MUTED, TEXT_FAINT, INPUT } from './styles.js';
import { answerQuestion, HELP_TEXT } from '../services/assistantEngine.js';

const QUICK_ASKS = ['今天該聯絡誰？', '有誰的定存快到期？', '誰太久沒聯繫了？'];

/**
 * @param {object} props
 * @param {()=>object} props.getContext 取得當前資料脈絡（customers / reminders / …）
 * @param {(customerId:*)=>void} [props.onOpenCustomer]
 * @returns {{ el: HTMLElement, toggle: Function, close: Function, destroy: Function }}
 */
export function createAssistantPanel(props = {}) {
  const messages = [
    {
      role: 'ai',
      text: `嗨，我是你的 AI 理專助理。我可以查詢工作台上的客戶資料。\n\n${HELP_TEXT}`,
    },
  ];
  let open = false;

  const root = el(html`
    <div class="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-3">
      <div data-panel class="hidden w-[min(92vw,360px)] flex-col overflow-hidden rounded-2xl border border-slate-200
                             bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900">
        <div class="flex items-center gap-2 border-b border-slate-200 px-4 py-3 dark:border-slate-800">
          <i class="fa-solid fa-wand-magic-sparkles text-indigo-500" aria-hidden="true"></i>
          <span class="text-sm font-semibold ${raw(TEXT_HEAD)}">AI 助理</span>
          <span class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium ${raw(TEXT_MUTED)}
                       dark:bg-slate-800">本機查詢・不外傳</span>
        </div>

        <div data-messages class="flex max-h-[380px] min-h-[220px] flex-col gap-3 overflow-y-auto p-4"></div>

        <div class="border-t border-slate-200 p-3 dark:border-slate-800">
          <div data-quick class="mb-2 flex flex-wrap gap-1.5"></div>
          <form data-form class="flex items-center gap-2">
            <input data-input type="text" autocomplete="off" placeholder="輸入問題…"
                   aria-label="向 AI 助理提問" class="${raw(INPUT)} py-1.5 text-xs" />
            <button type="submit"
                    class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-indigo-600 text-white
                           transition hover:bg-indigo-700" aria-label="送出">
              <i class="fa-solid fa-paper-plane text-xs" aria-hidden="true"></i>
            </button>
          </form>
        </div>
      </div>

      <button data-fab type="button"
              class="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-indigo-600 text-white
                     shadow-lg transition hover:bg-indigo-700"
              aria-label="開啟 AI 助理" aria-expanded="false">
        <i data-fab-icon class="fa-regular fa-comments text-lg" aria-hidden="true"></i>
      </button>
    </div>`);

  const panel = root.querySelector('[data-panel]');
  const messageBox = root.querySelector('[data-messages]');
  const quickBox = root.querySelector('[data-quick]');
  const form = root.querySelector('[data-form]');
  const input = root.querySelector('[data-input]');
  const fab = root.querySelector('[data-fab]');
  const fabIcon = root.querySelector('[data-fab-icon]');

  function renderMessages() {
    messageBox.innerHTML = messages.map((m) => {
      const isUser = m.role === 'user';
      const refs = (m.refs ?? []).length
        ? html`<div class="mt-2 flex flex-wrap gap-1">
            ${raw(m.refs.slice(0, 6).map((r) => html`
              <button type="button" data-open-customer="${r.id}"
                      class="rounded-full bg-white/70 px-2 py-0.5 text-[10px] font-medium text-indigo-700
                             ring-1 ring-inset ring-indigo-200 hover:bg-white
                             dark:bg-slate-900/60 dark:text-indigo-300 dark:ring-indigo-800">
                ${r.name} →
              </button>`).join(''))}
          </div>`
        : '';

      return html`
        <div class="flex ${raw(isUser ? 'justify-end' : 'justify-start')}">
          <div class="max-w-[85%] whitespace-pre-line rounded-2xl px-3 py-2 text-xs leading-relaxed
                      ${raw(isUser
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200')}">
            ${m.text}${refs}
          </div>
        </div>`;
    }).join('');

    messageBox.scrollTop = messageBox.scrollHeight;
  }

  function renderQuick() {
    quickBox.innerHTML = QUICK_ASKS.map((q) => html`
      <button type="button" data-quick-ask="${q}"
              class="rounded-full border border-slate-200 px-2.5 py-1 text-[10px] font-medium ${raw(TEXT_FAINT)}
                     transition hover:border-indigo-300 hover:text-indigo-600
                     dark:border-slate-700 dark:hover:border-indigo-600">${q}</button>`).join('');
  }

  function ask(question) {
    const text = String(question ?? '').trim();
    if (!text) return;

    messages.push({ role: 'user', text });
    const result = answerQuestion(text, props.getContext?.() ?? { customers: [] });
    messages.push({ role: 'ai', text: result.text, refs: result.refs });
    renderMessages();
  }

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    ask(input.value);
    input.value = '';
  });

  root.addEventListener('click', (event) => {
    const quick = event.target.closest('[data-quick-ask]');
    if (quick) return ask(quick.dataset.quickAsk);

    const openBtn = event.target.closest('[data-open-customer]');
    if (openBtn) {
      props.onOpenCustomer?.(openBtn.dataset.openCustomer);
      setOpen(false);
      return;
    }

    if (event.target.closest('[data-fab]')) setOpen(!open);
  });

  function setOpen(next) {
    open = next;
    panel.classList.toggle('hidden', !open);
    panel.classList.toggle('flex', open);
    fab.setAttribute('aria-expanded', String(open));
    fabIcon.className = open ? 'fa-solid fa-xmark text-lg' : 'fa-regular fa-comments text-lg';
    if (open) {
      renderMessages();
      input.focus();
    }
  }

  renderQuick();
  renderMessages();

  return {
    el: root,
    toggle: () => setOpen(!open),
    close: () => setOpen(false),
    destroy: () => root.remove(),
  };
}
