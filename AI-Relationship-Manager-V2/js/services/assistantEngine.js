/**
 * js/services/assistantEngine.js
 * -----------------------------------------------------------------------------
 * 浮動助理的問答引擎 —— 本機檢索，不呼叫任何外部服務。
 *
 * 為什麼這裡刻意不接 LLM：
 *   自由問答的問題無法預先界定範圍。「哪些客戶資產有成長」這種問題，要回答就得
 *   把整份客戶名單送出去 —— 即使去識別化，把全客戶的資產、風險、持倉一次打包
 *   外送，也已經違反資料最小化原則，且一旦被 prompt injection 誘導就是整批外洩。
 *
 *   因此浮動助理只做「查詢既有資料並整理成句子」：所有答案都能在本機資料中
 *   找到出處，沒有任何一個字元離開瀏覽器。需要生成性內容（話術、分析）時，
 *   請走 AI 助理頁，那裡是單一客戶、固定 schema、且經過去識別化的路徑。
 * -----------------------------------------------------------------------------
 */

import { formatAssets } from '../components/domUtils.js';
import { relativeDay, daysUntil } from '../data/dateUtils.js';
import { buildTimeline } from '../data/crmModel.js';

const HELP_TEXT = [
  '我可以查詢目前工作台上的資料，例如：',
  '・「王小明上次聊了什麼？」',
  '・「今天該聯絡誰？」',
  '・「有誰的定存快到期？」',
  '・「哪些客戶的部位有成長？」',
  '・「誰太久沒聯繫了？」',
  '・「本月新增幾位客戶？」',
].join('\n');

/**
 * 回答問題。
 *
 * @param {string} question
 * @param {object} ctx
 * @param {object[]} ctx.customers
 * @param {object[]} ctx.followUps
 * @param {object[]} ctx.todos
 * @param {object[]} ctx.callLogs
 * @param {Array<{customer:object,score:number,reasons:string[]}>} ctx.suggestions
 * @param {object} ctx.reminders
 * @param {object} ctx.stats
 * @returns {{ text: string, refs: Array<{id:*, name:string}> }}
 */
export function answerQuestion(question, ctx) {
  const q = String(question ?? '').trim();
  if (!q) return { text: HELP_TEXT, refs: [] };

  // 客戶姓名優先：問題提到某位客戶時，其他關鍵詞多半是修飾語
  const matched = ctx.customers.filter((c) => c.name && q.includes(c.name));
  if (matched.length === 1) return describeCustomer(matched[0], ctx);
  if (matched.length > 1) {
    return {
      text: `你提到了 ${matched.map((c) => c.name).join('、')}，一次問一位我比較好整理。`,
      refs: matched.map(ref),
    };
  }

  // 順序有意義：較具體的意圖先判斷。
  // 「誰太久沒聯繫」也含「聯繫」二字，若先比對「該聯絡誰」會被錯誤導向優先名單。
  if (/久未|沒聯|未聯|失聯|多久沒/.test(q)) return answerStale(ctx);
  if (/定存|到期|續存/.test(q)) return answerMaturity(ctx);
  if (/生日/.test(q)) return answerBirthday(ctx);
  if (/成長|上漲|下跌|漲|跌|獲利|虧損|績效|波動/.test(q)) return answerVolatile(ctx);
  if (/follow\s?up|追蹤|逾期/i.test(q)) return answerFollowUps(ctx);
  if (/該聯[絡繫]|要聯[絡繫]|優先|今天做什麼|今天要做|待辦|todo/i.test(q)) return answerPriority(ctx);
  if (/資產|AUM|規模|總共|幾位|多少客戶|新增/i.test(q)) return answerPortfolioStats(ctx);
  if (/你能|會什麼|怎麼用|help|幫助/i.test(q)) return { text: HELP_TEXT, refs: [] };

  return {
    text: `這個問題我還沒辦法回答。\n\n${HELP_TEXT}`,
    refs: [],
  };
}

const ref = (c) => ({ id: c.id, name: c.name });

/* ------------------------------- 單一客戶 ------------------------------- */

function describeCustomer(customer, ctx) {
  const logs = ctx.callLogs.filter((l) => String(l.customerId) === String(customer.id));
  const timeline = buildTimeline(customer, logs);
  const last = timeline[0];
  const pending = ctx.followUps.filter(
    (f) => String(f.customerId) === String(customer.id) && f.status === 'pending');

  const lines = [
    `${customer.name}｜${customer.risk_level ?? '未評估'}・${customer.style}｜資產 ${formatAssets(customer.total_assets)}`,
  ];

  lines.push(last
    ? `最近一次互動（${last.date ?? '日期未紀錄'}）：「${last.content}」`
    + (last.reaction ? `客戶反應為${last.reaction}。` : '')
    : '目前沒有互動紀錄。');

  if (customer.daysSinceContact !== null) {
    lines.push(`距今 ${customer.daysSinceContact} 天未聯繫。`);
  }

  const maturing = customer.products.filter((p) => p.maturity && (daysUntil(p.maturity) ?? 99) <= 30);
  if (maturing.length) {
    lines.push(`近一個月到期：${maturing.map((p) => `${p.name}（${relativeDay(daysUntil(p.maturity))}）`).join('、')}。`);
  }

  const tags = [...new Set([...(customer.tags ?? []), ...(customer.autoTags ?? [])])];
  if (tags.length) lines.push(`標籤：${tags.join('、')}。`);
  if (pending.length) lines.push(`待處理 Follow Up：${pending.map((f) => f.content).join('、')}。`);

  return { text: lines.join('\n'), refs: [ref(customer)] };
}

/* ------------------------------- 各類查詢 ------------------------------- */

function answerPriority(ctx) {
  const top = ctx.suggestions.slice(0, 5);
  if (!top.length) return { text: '今天沒有時效性的客戶待辦，適合安排例行關係維繫。', refs: [] };

  const lines = top.map((s, i) => `${i + 1}. ${s.customer.name}（${s.reasons.slice(0, 2).join('、')}）`);
  const undone = ctx.todos.filter((t) => !t.done).length;
  return {
    text: [`今天建議優先聯繫這 ${top.length} 位：`, ...lines,
      undone ? `\n今日待辦還有 ${undone} 筆未完成。` : '\n今日待辦已全部完成。'].join('\n'),
    refs: top.map((s) => ref(s.customer)),
  };
}

function answerMaturity(ctx) {
  const items = [...ctx.reminders.cdMaturity, ...ctx.reminders.fundMaturity]
    .sort((a, b) => a.days - b.days);
  if (!items.length) return { text: '近 7 天內沒有商品到期。', refs: [] };

  const lines = items.map((r) =>
    `・${r.customer.name}｜${r.product.name}｜${formatAssets(r.product.amount)}｜${relativeDay(r.days)}`);
  return { text: `近期到期的商品共 ${items.length} 筆：\n${lines.join('\n')}`, refs: items.map((r) => ref(r.customer)) };
}

function answerBirthday(ctx) {
  const items = ctx.reminders.birthdays;
  if (!items.length) return { text: '近 7 天沒有客戶生日。', refs: [] };
  const lines = items.map((r) => `・${r.customer.name}｜${relativeDay(r.days)}`);
  return { text: `近 7 天的客戶生日：\n${lines.join('\n')}`, refs: items.map((r) => ref(r.customer)) };
}

function answerStale(ctx) {
  const items = ctx.reminders.stale;
  if (!items.length) return { text: '目前沒有超過提醒門檻未聯繫的客戶。', refs: [] };
  const lines = items.map((r) => `・${r.customer.name}｜已 ${r.days} 天未聯繫｜資產 ${formatAssets(r.customer.total_assets)}`);
  return {
    text: `久未聯繫的客戶共 ${items.length} 位（依天數排序）：\n${lines.join('\n')}`,
    refs: items.map((r) => ref(r.customer)),
  };
}

function answerVolatile(ctx) {
  const items = ctx.reminders.volatile;
  if (!items.length) return { text: '目前沒有漲跌幅超過 5% 的部位。', refs: [] };
  const lines = items.map((r) =>
    `・${r.customer.name}｜${r.product.name}｜${r.product.changePct > 0 ? '+' : ''}${r.product.changePct}%`);
  return {
    text: `部位波動明顯的客戶：\n${lines.join('\n')}\n\n漲跌都值得主動聯繫 —— 跌的更要，避免客戶從新聞才知道。`,
    refs: items.map((r) => ref(r.customer)),
  };
}

function answerFollowUps(ctx) {
  const items = ctx.reminders.followUps.filter((r) => r.customer);
  if (!items.length) return { text: '目前沒有待處理的 Follow Up。', refs: [] };
  const overdue = items.filter((r) => r.days < 0);
  const lines = items.slice(0, 8).map((r) => `・${r.customer.name}｜${r.followUp.content}｜${relativeDay(r.days)}`);
  return {
    text: [`待處理 Follow Up 共 ${items.length} 筆${overdue.length ? `，其中 ${overdue.length} 筆已逾期` : ''}：`,
      ...lines].join('\n'),
    refs: items.map((r) => ref(r.customer)),
  };
}

function answerPortfolioStats(ctx) {
  const { stats } = ctx;
  return {
    text: [
      `目前管理 ${stats.customerCount} 位客戶，AUM 合計 ${formatAssets(stats.aum)}。`,
      `本月新增 ${stats.newThisMonth} 位；近期有 ${stats.maturingSoon} 筆商品到期；`,
      `${stats.staleCount} 位客戶超過聯繫門檻${stats.overdueFollowUps ? `；${stats.overdueFollowUps} 筆 Follow Up 已逾期` : ''}。`,
    ].join('\n'),
    refs: [],
  };
}

export { HELP_TEXT };
