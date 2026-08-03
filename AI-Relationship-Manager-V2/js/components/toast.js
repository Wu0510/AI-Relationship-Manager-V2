/**
 * js/components/toast.js
 * -----------------------------------------------------------------------------
 * 操作結果提示。
 *
 * 只用來回報「剛才那個動作成功／失敗了」。需要使用者做決定的訊息不該用 toast
 * （會自動消失），那種情況要用 modal 或就地錯誤訊息。
 *
 * 訊息內容經 html`` 跳脫 —— 錯誤訊息常夾帶後端回傳的字串，屬不可信輸入。
 * -----------------------------------------------------------------------------
 */

import { html, el, raw } from './domUtils.js';
import { toneClass } from './styles.js';

const ICONS = {
  success: 'fa-solid fa-circle-check',
  error: 'fa-solid fa-circle-exclamation',
  info: 'fa-solid fa-circle-info',
};

const TONES = { success: 'emerald', error: 'rose', info: 'slate' };

/**
 * @returns {{ el: HTMLElement, show: Function, destroy: Function }}
 */
export function createToaster() {
  const root = el(html`
    <div class="pointer-events-none fixed bottom-6 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2"
         role="status" aria-live="polite"></div>`);

  const timers = new Set();

  /**
   * @param {string} message
   * @param {'success'|'error'|'info'} [kind]
   * @param {number} [duration] 毫秒；錯誤訊息預設停留久一點
   */
  function show(message, kind = 'success', duration) {
    const tone = TONES[kind] ?? 'slate';
    const node = el(html`
      <div class="pointer-events-auto flex items-center gap-2 rounded-full px-4 py-2 text-sm font-medium
                  shadow-lg ring-1 ring-inset ${raw(toneClass(tone))}">
        <i class="${raw(ICONS[kind] ?? ICONS.info)}" aria-hidden="true"></i>
        <span>${message}</span>
      </div>`);

    root.append(node);
    const timer = setTimeout(() => {
      node.remove();
      timers.delete(timer);
    }, duration ?? (kind === 'error' ? 4200 : 2400));
    timers.add(timer);
  }

  return {
    el: root,
    show,
    success: (m) => show(m, 'success'),
    error: (m) => show(m, 'error'),
    info: (m) => show(m, 'info'),
    destroy() {
      for (const t of timers) clearTimeout(t);
      timers.clear();
      root.remove();
    },
  };
}
