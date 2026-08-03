/**
 * js/components/domUtils.js
 * -----------------------------------------------------------------------------
 * UI 層共用工具
 *
 * ⚠️ 安全重點：LLM 產出的文字與 DB 的 notes 欄位都屬於「不可信輸入」。
 *    若客戶備註被寫入 <img src=x onerror=...>，或模型被 prompt injection 誘導輸出
 *    HTML，直接塞進 innerHTML 就是儲存型 XSS。本檔的 html`` 標籤模板會自動跳脫
 *    所有插值，需要輸出原始 HTML 時必須顯式呼叫 raw()，讓風險點在程式碼中可被搜尋。
 * -----------------------------------------------------------------------------
 */

const RAW = Symbol('raw-html');

/** 明確標記為安全的 HTML 片段（唯一繞過跳脫的方式） */
export function raw(str) {
  return { [RAW]: String(str) };
}

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** 標籤模板：html`<p>${untrusted}</p>` —— 插值一律跳脫 */
export function html(strings, ...values) {
  return strings.reduce((acc, s, i) => {
    if (i === 0) return s;
    const v = values[i - 1];
    let rendered;
    if (v == null || v === false) rendered = '';
    else if (typeof v === 'object' && RAW in v) rendered = v[RAW];
    else if (Array.isArray(v)) rendered = v.map((x) => (x && typeof x === 'object' && RAW in x ? x[RAW] : escapeHtml(x))).join('');
    else rendered = escapeHtml(v);
    return acc + rendered + s;
  }, '');
}

/** 由 HTML 字串建立 DOM 節點 */
export function el(htmlString) {
  const tpl = document.createElement('template');
  tpl.innerHTML = htmlString.trim();
  return tpl.content.firstElementChild;
}

/* -------------------------------- 格式化 -------------------------------- */

/** 18500000 →「1,850 萬」；620000000 → 「6.20 億」 */
export function formatAssets(amount) {
  // Number(null) === 0，會讓「未填寫資產」顯示成 0，故先擋掉空值
  if (amount == null || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1e8) return `${(n / 1e8).toFixed(2)} 億`;
  if (Math.abs(n) >= 1e4) return `${Math.round(n / 1e4).toLocaleString('zh-TW')} 萬`;
  return n.toLocaleString('zh-TW');
}

export function formatPercent(ratio) {
  const n = Number(ratio);
  return Number.isFinite(n) ? `${(n * 100).toFixed(0)}%` : '—';
}

export function formatSignedPercent(pct) {
  const n = Number(pct);
  if (!Number.isFinite(n)) return '—';
  return `${n >= 0 ? '+' : ''}${n.toFixed(2)}%`;
}

export function formatPnl(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n === 0) return { text: '—', cls: 'text-slate-400' };
  return {
    text: `${n > 0 ? '+' : '-'}${Math.abs(n).toLocaleString('zh-TW')}`,
    cls: n > 0 ? 'text-rose-600' : 'text-emerald-600', // 台股慣例：紅漲綠跌
  };
}

/* ------------------------------ 風險等級徽章 ------------------------------ */

const RISK_META = {
  RR1: { label: '極保守', badge: 'bg-slate-100 text-slate-700 ring-slate-200' },
  RR2: { label: '保守', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-200' },
  RR3: { label: '穩健', badge: 'bg-sky-50 text-sky-700 ring-sky-200' },
  RR4: { label: '積極', badge: 'bg-amber-50 text-amber-700 ring-amber-200' },
  RR5: { label: '極積極', badge: 'bg-rose-50 text-rose-700 ring-rose-200' },
};

export function riskMeta(level) {
  return RISK_META[level] ?? { label: '未評估', badge: 'bg-slate-100 text-slate-500 ring-slate-200' };
}

export function riskBadge(level) {
  const meta = riskMeta(level);
  return raw(html`
    <span class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset ${raw(meta.badge)}">
      <span class="font-semibold">${level ?? 'N/A'}</span>
      <span class="text-[11px] opacity-75">${meta.label}</span>
    </span>
  `);
}

/** 姓名首字頭像（避免載入外部圖片） */
export function avatar(name) {
  const initial = String(name ?? '?').trim().charAt(0) || '?';
  return raw(html`
    <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-semibold text-slate-600 ring-1 ring-slate-200">
      ${initial}
    </span>
  `);
}

/** 示範資料浮水印 */
export function mockBadge(text = '示範資料') {
  return raw(html`
    <span class="inline-flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 ring-1 ring-inset ring-amber-200">
      ⚠ ${text}
    </span>
  `);
}

export function spinner(cls = 'h-4 w-4') {
  return raw(`
    <svg class="${cls} animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
      <path class="opacity-90" fill="currentColor" d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"></path>
    </svg>
  `);
}
