/**
 * js/views/dashboard.js
 * -----------------------------------------------------------------------------
 * 首頁 —— 「今天該做什麼」的單一入口。
 *
 * 排版原則：最上面是不需要思考的數字（統計卡），中間是需要立刻決定的事
 * （每日建議、今日待辦），下面才是可以慢慢看的分類清單。理專早上開機第一眼
 * 應該直接看到今天的行動清單，而不是先自己掃一遍客戶名單。
 *
 * 所有渲染函式皆為純字串產生器，事件透過 data-action 交由 main.js 統一處理。
 * -----------------------------------------------------------------------------
 */

import { html, raw, formatAssets } from '../components/domUtils.js';
import {
  CARD, CARD_PAD, HERO, SECTION_TITLE, ROW_BTN, TEXT_HEAD, TEXT_MUTED, TEXT_FAINT,
  badge, avatarOf, emptyRow, sourceNote,
} from '../components/styles.js';
import { relativeDay } from '../data/dateUtils.js';
import { growthTrend, urgencyOf } from '../services/insightEngine.js';

/** 統計卡片：label / value / icon / tone */
function statCards(stats) {
  const cards = [
    { label: '客戶數', value: `${stats.customerCount} 位`, icon: 'fa-solid fa-users' },
    { label: '管理資產 AUM', value: formatAssets(stats.aum), icon: 'fa-solid fa-wallet' },
    { label: '今日待辦', value: `${stats.todosDone}/${stats.todosTotal}`, icon: 'fa-regular fa-circle-check' },
    { label: '今日生日', value: `${stats.birthdaysToday} 位`, icon: 'fa-solid fa-cake-candles' },
    { label: '本月新增客戶', value: `${stats.newThisMonth} 位`, icon: 'fa-solid fa-arrow-trend-up' },
    { label: 'Call 客完成率', value: `${stats.callRate}%`, icon: 'fa-regular fa-clock' },
  ];

  return cards.map((c) => html`
    <div class="${raw(CARD)} p-4">
      <div class="mb-2 flex items-center gap-2">
        <i class="${raw(c.icon)} text-xs text-indigo-500" aria-hidden="true"></i>
        <span class="text-xs font-medium ${raw(TEXT_MUTED)}">${c.label}</span>
      </div>
      <p class="text-xl font-bold tabular-nums ${raw(TEXT_HEAD)}">${c.value}</p>
    </div>`).join('');
}

/** 近 6 個月客戶數趨勢（純 CSS 長條圖，不引入圖表套件） */
function growthChart(customers) {
  const series = growthTrend(customers, 6);
  const max = Math.max(...series.map((s) => s.value), 1);

  const bars = series.map((s) => html`
    <div class="flex flex-1 flex-col items-center gap-2">
      <span class="text-[11px] font-medium tabular-nums ${raw(TEXT_FAINT)}">${s.value}</span>
      <div class="flex w-full max-w-[36px] items-end" style="height:88px">
        <div class="w-full rounded-t-lg bg-gradient-to-b from-indigo-400 to-indigo-600"
             style="height:${raw(String(Math.max(6, Math.round((s.value / max) * 88))))}px"></div>
      </div>
      <span class="text-[11px] ${raw(TEXT_FAINT)}">${s.label}</span>
    </div>`).join('');

  return html`
    <div class="${raw(CARD_PAD)}">
      <h3 class="${raw(SECTION_TITLE)}">
        <i class="fa-solid fa-arrow-trend-up text-indigo-500" aria-hidden="true"></i> 近 6 個月客戶數趨勢
      </h3>
      <div class="flex items-end gap-3">${raw(bars)}</div>
      <p class="mt-3 text-[11px] ${raw(TEXT_FAINT)}">
        依客戶建檔日（joined_at）回推累計人數；未填建檔日者計入所有月份的基數。
      </p>
    </div>`;
}

/** 今日待辦 —— 點一下切換完成狀態 */
function todoList(todos, byId) {
  if (!todos.length) return emptyRow('今天沒有排定的聯絡待辦');

  return todos.map((t) => {
    const customer = byId.get(String(t.customerId));
    if (!customer) return '';
    return html`
      <button type="button" data-action="toggle-todo" data-id="${t.id}"
              class="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60">
        <i class="${raw(t.done ? 'fa-solid fa-circle-check text-emerald-500' : 'fa-regular fa-circle text-slate-300 dark:text-slate-600')}"
           aria-hidden="true"></i>
        <span class="flex-1 truncate text-sm ${raw(t.done ? `line-through ${TEXT_FAINT}` : TEXT_HEAD)}">
          ${customer.name}
          ${t.reason ? raw(html`<span class="ml-1 text-xs ${raw(TEXT_MUTED)}">· ${t.reason}</span>`) : ''}
        </span>
        <span class="shrink-0 text-xs tabular-nums ${raw(TEXT_FAINT)}">${t.time}</span>
      </button>`;
  }).join('');
}

/** 通用「客戶 + 說明 + 徽章」列 */
function customerRow(customer, { text, badgeText, tone }) {
  return html`
    <button type="button" data-action="open-customer" data-id="${customer.id}"
            class="${raw(ROW_BTN)} justify-between">
      <span class="flex min-w-0 items-center gap-3">
        ${avatarOf(customer.name, 'sm')}
        <span class="min-w-0">
          <span class="block truncate text-sm font-medium ${raw(TEXT_HEAD)}">${customer.name}</span>
          ${text ? raw(html`<span class="block truncate text-xs ${raw(TEXT_MUTED)}">${text}</span>`) : ''}
        </span>
      </span>
      ${badgeText ? badge(badgeText, tone) : ''}
    </button>`;
}

function listCard({ title, icon, rows, empty, action }) {
  return html`
    <div class="${raw(CARD_PAD)}">
      <div class="mb-3 flex items-center justify-between">
        <h3 class="flex items-center gap-2 text-sm font-semibold ${raw(TEXT_HEAD)}">
          <i class="${raw(icon)} text-indigo-500" aria-hidden="true"></i> ${title}
        </h3>
        ${action
          ? raw(html`<button type="button" data-action="goto" data-view="${action.view}"
                     class="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400">${action.label}</button>`)
          : ''}
      </div>
      <div class="-mx-1 flex flex-col gap-0.5">${rows.length ? raw(rows.join('')) : raw(emptyRow(empty))}</div>
    </div>`;
}

/**
 * @param {object} ctx main.js 組出的視圖脈絡
 */
export function renderDashboard(ctx) {
  const { customers, stats, suggestions, reminders, todos, news, source, brief, aiMode } = ctx;
  const byId = new Map(customers.map((c) => [String(c.id), c]));

  const suggestionRows = suggestions.slice(0, 5).map((s) =>
    customerRow(s.customer, { text: s.reasons[0], badgeText: `${s.score} 分`, tone: 'indigo' }));

  const birthdayRows = reminders.birthdays.map((r) =>
    customerRow(r.customer, {
      text: r.customer.birthday ? `生日 ${r.customer.birthday.slice(5)}` : '',
      badgeText: relativeDay(r.days),
      tone: r.days === 0 ? 'rose' : 'amber',
    }));

  const cdRows = reminders.cdMaturity.map((r) =>
    customerRow(r.customer, {
      text: `${r.product.name}・${formatAssets(r.product.amount)}`,
      badgeText: relativeDay(r.days),
      tone: r.days <= 0 ? 'rose' : 'amber',
    }));

  const fundRows = reminders.fundMaturity.map((r) =>
    customerRow(r.customer, {
      text: r.product.name,
      badgeText: relativeDay(r.days),
      tone: r.days <= 0 ? 'rose' : 'amber',
    }));

  const volatileRows = reminders.volatile.map((r) =>
    customerRow(r.customer, {
      text: r.product.name,
      badgeText: `${r.product.changePct > 0 ? '+' : ''}${r.product.changePct}%`,
      tone: r.product.changePct > 0 ? 'rose' : 'emerald', // 台股慣例：紅漲綠跌
    }));

  const followUpRows = reminders.followUps.slice(0, 5).map((r) => {
    if (!r.customer) return '';
    const u = urgencyOf(r.days);
    return customerRow(r.customer, { text: r.followUp.content, badgeText: u.label, tone: u.tone });
  });

  return html`
    <div class="flex flex-col gap-6">
      ${raw(dataSourceBanner(source, news, aiMode, ctx.storePersistent))}

      <div class="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">${raw(statCards(stats))}</div>

      <div class="grid gap-4 lg:grid-cols-3">
        <div class="${raw(HERO)} flex flex-col lg:col-span-2">
          <div class="mb-3 flex items-center gap-2 text-sm font-semibold">
            <i class="fa-solid fa-wand-magic-sparkles text-amber-300" aria-hidden="true"></i>
            AI 每日建議
            <span class="rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-medium">規則式・可稽核</span>
          </div>
          <p class="text-base leading-relaxed opacity-95">${brief}</p>
          <div class="mt-4 flex flex-wrap gap-2">
            ${raw(suggestions.slice(0, 3).map((s) => html`
              <button type="button" data-action="open-customer" data-id="${s.customer.id}"
                      class="rounded-full bg-white/15 px-3 py-1.5 text-xs font-medium backdrop-blur transition hover:bg-white/25">
                ${s.customer.name} · ${s.reasons[0]}
              </button>`).join(''))}
          </div>
          <div class="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-white/20 pt-3 text-[11px] opacity-75">
            <span>依 Follow Up 期限、商品到期日、部位波動、聯絡間隔計算</span>
            <span>·</span>
            <span>本機規則引擎，客戶資料不外送</span>
            <button type="button" data-action="goto" data-view="settings" class="underline hover:no-underline">
              調整提醒門檻 →
            </button>
          </div>
        </div>

        <div class="${raw(CARD_PAD)}">
          <div class="mb-3 flex items-center justify-between">
            <h3 class="flex items-center gap-2 text-sm font-semibold ${raw(TEXT_HEAD)}">
              <i class="fa-regular fa-circle-check text-indigo-500" aria-hidden="true"></i>
              今日待辦 (${stats.todosDone}/${stats.todosTotal})
            </h3>
            <span class="text-xs tabular-nums ${raw(TEXT_FAINT)}">${stats.callRate}%</span>
          </div>
          <div class="-mx-1 flex flex-col gap-0.5">${raw(todoList(todos, byId))}</div>
        </div>
      </div>

      ${raw(growthChart(customers))}

      <!-- items-start：讓每張卡片只長到內容高度，不被同列最高者拉出大片空白 -->
      <div class="grid items-start gap-4 md:grid-cols-2 xl:grid-cols-3">
        ${raw(listCard({
          title: '今日建議聯絡', icon: 'fa-solid fa-users', rows: suggestionRows,
          empty: '今天沒有需要優先聯繫的客戶', action: { view: 'ai', label: '前往 AI 助理 →' },
        }))}
        ${raw(listCard({
          title: 'Follow Up 提醒', icon: 'fa-regular fa-clock', rows: followUpRows,
          empty: '沒有待處理的 Follow Up', action: { view: 'reminders', label: '全部提醒 →' },
        }))}
        ${raw(listCard({ title: '生日提醒', icon: 'fa-solid fa-cake-candles', rows: birthdayRows, empty: '近 7 天無客戶生日' }))}
        ${raw(listCard({ title: '定存到期', icon: 'fa-solid fa-building-columns', rows: cdRows, empty: '近期無定存到期' }))}
        ${raw(listCard({ title: '基金到期', icon: 'fa-solid fa-wallet', rows: fundRows, empty: '近期無基金到期' }))}
        ${raw(listCard({ title: '部位波動追蹤', icon: 'fa-solid fa-arrow-trend-up', rows: volatileRows, empty: '近期無明顯波動' }))}
      </div>
    </div>`;
}

/**
 * 資料來源橫幅。
 *
 * 這一條不是裝飾。示範客戶、模擬行情、規則式 AI、僅存本機的通話紀錄 ——
 * 任何一項被誤認為真實資料，理專就可能拿著假數字打電話給客戶。
 */
function dataSourceBanner(source, news, aiMode, storePersistent) {
  const notes = [];
  if (source === 'fallback') notes.push(sourceNote('客戶為示範資料（未連線 Supabase）'));
  if (news?.isMock) notes.push(sourceNote('行情為模擬資料，不可引用於對客戶說明'));
  if (aiMode === 'rule-based') notes.push(sourceNote('AI 生成為規則式模擬（未設定 Gemini 金鑰）', 'slate'));
  if (!storePersistent) notes.push(sourceNote('瀏覽器儲存不可用，通話紀錄重新整理即消失', 'rose'));
  if (!notes.length) return '';

  return html`<div class="flex flex-wrap items-center gap-2">${notes}</div>`;
}
