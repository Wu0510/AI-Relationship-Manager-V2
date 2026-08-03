/**
 * js/components/styles.js
 * -----------------------------------------------------------------------------
 * 共用 Tailwind class 語彙。
 *
 * 為什麼集中管理：深色模式採 class 策略（見 index.html 的 tailwind.config），
 * 每個表面都要同時寫淺色與 dark: 變體。散在各檔案手抄的結果就是漏一兩個
 * dark: 造成深色模式下白底白字，因此統一在這裡定義「卡片」「列」「徽章」等
 * 語意單位，各 view 只引用不重寫。
 * -----------------------------------------------------------------------------
 */

import { html, raw } from './domUtils.js';

/* --------------------------------- 表面 --------------------------------- */

export const CARD =
  'rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900';

export const CARD_PAD = `${CARD} p-5`;

export const CARD_FLAT =
  'rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900';

export const HERO =
  'rounded-2xl bg-gradient-to-r from-indigo-600 to-violet-600 p-6 text-white shadow-lg';

export const PANEL_SUBTLE =
  'rounded-xl border border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-800/40';

/* --------------------------------- 文字 --------------------------------- */

export const TEXT_HEAD = 'text-slate-900 dark:text-slate-100';
export const TEXT_BODY = 'text-slate-700 dark:text-slate-300';
export const TEXT_MUTED = 'text-slate-500 dark:text-slate-400';
export const TEXT_FAINT = 'text-slate-400 dark:text-slate-500';

export const SECTION_TITLE =
  `mb-4 flex items-center gap-2 text-sm font-semibold ${TEXT_HEAD}`;

/* --------------------------------- 控件 --------------------------------- */

export const BTN =
  'inline-flex items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-60';

export const BTN_PRIMARY = `${BTN} bg-indigo-600 text-white hover:bg-indigo-700`;

export const BTN_OUTLINE =
  `${BTN} border border-slate-200 bg-white text-slate-700 hover:bg-slate-50
   dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800`;

export const BTN_GHOST =
  `${BTN} text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800`;

export const BTN_XS =
  'inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition';

export const ICON_BTN =
  `inline-flex h-9 w-9 items-center justify-center rounded-lg ${TEXT_MUTED}
   transition hover:bg-slate-100 dark:hover:bg-slate-800`;

export const INPUT =
  `w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm ${TEXT_BODY}
   placeholder:text-slate-400 focus:border-indigo-400 focus:outline-none focus:ring-2 focus:ring-indigo-100
   dark:border-slate-700 dark:bg-slate-800 dark:focus:ring-indigo-900/50`;

export const FIELD_LABEL = `mb-1.5 block text-xs font-medium ${TEXT_MUTED}`;

export const ROW_BTN =
  `flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition
   hover:bg-slate-50 dark:hover:bg-slate-800/60`;

export const TAB =
  `border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium transition
   border-transparent text-slate-500 hover:text-slate-800
   dark:text-slate-400 dark:hover:text-slate-200`;

export const TAB_ACTIVE =
  'border-b-2 px-3 pb-2.5 pt-1 text-sm font-medium border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400';

export const CHIP =
  `rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium ${TEXT_MUTED}
   transition hover:border-indigo-300 hover:text-indigo-600
   dark:border-slate-700 dark:bg-slate-900 dark:hover:border-indigo-500`;

export const CHIP_ACTIVE =
  'rounded-full border border-indigo-600 bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white';

/* -------------------------------- 徽章 -------------------------------- */

const TONE_CLASSES = {
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-200 dark:bg-indigo-950 dark:text-indigo-300 dark:ring-indigo-900',
  emerald: 'bg-emerald-50 text-emerald-700 ring-emerald-200 dark:bg-emerald-950 dark:text-emerald-300 dark:ring-emerald-900',
  amber: 'bg-amber-50 text-amber-700 ring-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:ring-amber-900',
  rose: 'bg-rose-50 text-rose-700 ring-rose-200 dark:bg-rose-950 dark:text-rose-300 dark:ring-rose-900',
  sky: 'bg-sky-50 text-sky-700 ring-sky-200 dark:bg-sky-950 dark:text-sky-300 dark:ring-sky-900',
  slate: 'bg-slate-100 text-slate-600 ring-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700',
};

export function toneClass(tone) {
  return TONE_CLASSES[tone] ?? TONE_CLASSES.slate;
}

/** 小徽章。text 一律經 html`` 跳脫，可安全帶入客戶標籤等不可信內容 */
export function badge(text, tone = 'slate') {
  return raw(html`<span
    class="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset ${raw(toneClass(tone))}"
  >${text}</span>`);
}

/** 資料來源浮水印：示範資料 / 模擬 AI / 僅存本機 —— UI 一律要標示 */
export function sourceNote(text, tone = 'amber') {
  return raw(html`<span
    class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium ring-1 ring-inset ${raw(toneClass(tone))}"
  >⚠ ${text}</span>`);
}

/* -------------------------------- 頭像 -------------------------------- */

const AVATAR_TONES = [
  'bg-indigo-100 text-indigo-700 dark:bg-indigo-900/60 dark:text-indigo-200',
  'bg-violet-100 text-violet-700 dark:bg-violet-900/60 dark:text-violet-200',
  'bg-sky-100 text-sky-700 dark:bg-sky-900/60 dark:text-sky-200',
  'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/60 dark:text-emerald-200',
  'bg-amber-100 text-amber-700 dark:bg-amber-900/60 dark:text-amber-200',
  'bg-rose-100 text-rose-700 dark:bg-rose-900/60 dark:text-rose-200',
];

const SIZES = { sm: 'h-9 w-9 text-sm', md: 'h-10 w-10 text-base', lg: 'h-14 w-14 text-xl' };

/** 依姓名決定色相，讓同一位客戶在各頁面顏色一致（避免載入外部圖片） */
export function avatarOf(name, size = 'sm') {
  const label = String(name ?? '?').trim();
  const tone = AVATAR_TONES[(label.charCodeAt(0) || 0) % AVATAR_TONES.length];
  return raw(html`<span
    class="flex shrink-0 items-center justify-center rounded-full font-bold ${raw(SIZES[size] ?? SIZES.sm)} ${raw(tone)}"
    aria-hidden="true"
  >${label.charAt(0) || '?'}</span>`);
}

/* -------------------------------- 圖示 -------------------------------- */

/** FontAwesome 圖示（index.html 已載入）。class 由呼叫端控制大小與顏色 */
export function icon(name, extra = '') {
  return raw(`<i class="${name} ${extra}" aria-hidden="true"></i>`);
}

/** 空狀態列 */
export function emptyRow(text) {
  return html`<p class="px-3 py-6 text-center text-sm ${raw(TEXT_FAINT)}">${text}</p>`;
}
