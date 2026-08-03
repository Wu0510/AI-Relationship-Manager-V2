/**
 * js/services/insightEngine.js
 * -----------------------------------------------------------------------------
 * 規則式建議引擎 —— 決定「今天該聯絡誰、為什麼」。
 *
 * 為什麼不用 LLM 做這件事：
 *   1. 隱私：排序全客戶名單需要把整份客戶資料送出，去識別化後也難以避免關聯風險；
 *      本模組完全在本機執行，一筆資料都不出瀏覽器。
 *   2. 可稽核：每個分數都附上可回溯的 reasons，理專與稽核人員能複驗結果。
 *      LLM 給的排序無法解釋，也不保證下次相同輸入得到相同輸出。
 *   3. 成本與延遲：這段邏輯每次進首頁都要跑，不值得付 LLM 的錢與等待。
 *
 *   LLM 的角色在後半段 —— 已經知道要聯絡誰之後，用來生成「怎麼說」
 *   （見 geminiService.js，且必須先經 anonymizer 去識別化）。
 * -----------------------------------------------------------------------------
 */

import { daysSince, daysUntil, daysUntilAnniversary, isSameMonth, relativeDay } from '../data/dateUtils.js';
import { withinMaturityWindow, allocationByType } from '../data/crmModel.js';

/** 到期關注區間：已到期 3 天內仍要追、未來 7 天內要提前準備 */
const MATURITY_WINDOW = { before: 7, after: 3 };
/** 部位漲跌幅達此門檻即視為「值得主動說明」 */
const VOLATILITY_THRESHOLD = 5;

/* ============================================================================
 * 一、客戶優先序評分
 * ==========================================================================*/

/**
 * 為每位客戶計算「今日聯絡優先度」。
 *
 * 權重設計原則：有明確時間壓力的事（Follow Up 逾期、商品今日到期）永遠壓過
 * 「久未聯繫」這類可以晚一天做的事。
 *
 * @param {object[]} customers toCrmCustomer() 的輸出
 * @param {object[]} [followUps] crmStore 的待辦追蹤
 * @param {object} [options]
 * @param {number} [options.staleDays=45]
 * @returns {Array<{customer:object, score:number, reasons:string[]}>} 依分數由高至低
 */
export function scoreCustomers(customers, followUps = [], options = {}) {
  const { staleDays = 45 } = options;
  const results = [];

  for (const customer of customers) {
    let score = 0;
    const reasons = [];

    // --- 久未聯繫：每多一天加一分，讓越久的越浮上來 ---
    const since = daysSince(customer.lastContact);
    if (since !== null && since >= staleDays) {
      score += since;
      reasons.push(`已 ${since} 天未聯繫`);
    }

    // --- 商品到期與部位波動 ---
    for (const p of customer.products) {
      if (withinMaturityWindow(p.maturity, MATURITY_WINDOW)) {
        const d = daysUntil(p.maturity);
        score += (MATURITY_WINDOW.before - d) * 8;
        reasons.push(d <= 0 ? `${p.name} 已到期` : `${p.name} ${d} 天後到期`);
      }
      if (p.changePct !== null && Math.abs(p.changePct) >= VOLATILITY_THRESHOLD) {
        score += Math.abs(p.changePct) * 3;
        reasons.push(`${p.name} 近期${p.changePct > 0 ? '上漲' : '下跌'} ${Math.abs(p.changePct)}%`);
      }
    }

    // --- 生日 ---
    const birthdayIn = daysUntilAnniversary(customer.birthday);
    if (birthdayIn !== null && birthdayIn <= 7) {
      score += (7 - birthdayIn) * 5;
      reasons.push(birthdayIn === 0 ? '今天生日' : `${birthdayIn} 天後生日`);
    }

    // --- Follow Up 到期／逾期（最高權重：這是已對客戶承諾過的事）---
    for (const f of pendingFollowUpsOf(followUps, customer.id)) {
      const d = daysUntil(f.dueDate);
      if (d === null || d > 1) continue;
      score += d < 0 ? 60 : 40;
      reasons.push(
        d < 0 ? `Follow Up 已逾期 ${-d} 天`
          : d === 0 ? 'Follow Up 今天到期'
            : 'Follow Up 明天到期',
      );
    }

    if (score > 0) results.push({ customer, score: Math.round(score), reasons });
  }

  return results.sort((a, b) => b.score - a.score);
}

function pendingFollowUpsOf(followUps, customerId) {
  return followUps.filter((f) => String(f.customerId) === String(customerId) && f.status === 'pending');
}

/* ============================================================================
 * 二、提醒分類
 * ==========================================================================*/

/**
 * 把客戶資料攤平成提醒中心／儀表板需要的分類清單。
 *
 * @returns {{
 *   birthdays: Array<{customer:object, days:number}>,
 *   cdMaturity: Array<{customer:object, product:object, days:number}>,
 *   fundMaturity: Array<{customer:object, product:object, days:number}>,
 *   volatile: Array<{customer:object, product:object}>,
 *   stale: Array<{customer:object, days:number}>,
 *   followUps: Array<{followUp:object, customer:object|undefined, days:number}>,
 * }}
 */
export function collectReminders(customers, followUps = [], options = {}) {
  const { staleDays = 45 } = options;
  const birthdays = [];
  const cdMaturity = [];
  const fundMaturity = [];
  const volatile = [];
  const stale = [];

  for (const customer of customers) {
    const birthdayIn = daysUntilAnniversary(customer.birthday);
    if (birthdayIn !== null && birthdayIn <= 7) birthdays.push({ customer, days: birthdayIn });

    for (const product of customer.products) {
      if (withinMaturityWindow(product.maturity, MATURITY_WINDOW)) {
        const days = daysUntil(product.maturity);
        if (product.type === '定存') cdMaturity.push({ customer, product, days });
        else if (product.type === '基金') fundMaturity.push({ customer, product, days });
      }
      if (product.changePct !== null && Math.abs(product.changePct) >= VOLATILITY_THRESHOLD) {
        volatile.push({ customer, product });
      }
    }

    const since = daysSince(customer.lastContact);
    if (since !== null && since >= staleDays) stale.push({ customer, days: since });
  }

  const byDays = (a, b) => a.days - b.days;
  const pending = followUps
    .filter((f) => f.status === 'pending')
    .map((f) => ({
      followUp: f,
      customer: customers.find((c) => String(c.id) === String(f.customerId)),
      days: daysUntil(f.dueDate) ?? 0,
    }))
    .sort(byDays);

  return {
    birthdays: birthdays.sort(byDays),
    cdMaturity: cdMaturity.sort(byDays),
    fundMaturity: fundMaturity.sort(byDays),
    volatile,
    stale: stale.sort((a, b) => b.days - a.days),
    followUps: pending,
  };
}

/** 提醒中心的緊急度色階 */
export function urgencyOf(days) {
  if (days < 0) return { tone: 'rose', label: `已逾期 ${-days} 天` };
  if (days === 0) return { tone: 'rose', label: '今天' };
  if (days <= 3) return { tone: 'amber', label: relativeDay(days) };
  return { tone: 'slate', label: relativeDay(days) };
}

/* ============================================================================
 * 三、儀表板統計
 * ==========================================================================*/

/** 首頁統計卡片所需的彙總值 */
export function dashboardStats(customers, followUps, todos, options = {}) {
  const reminders = collectReminders(customers, followUps, options);
  const doneTodos = todos.filter((t) => t.done).length;

  return {
    customerCount: customers.length,
    aum: customers.reduce((s, c) => s + (Number(c.total_assets) || 0), 0),
    todosDone: doneTodos,
    todosTotal: todos.length,
    callRate: todos.length ? Math.round((doneTodos / todos.length) * 100) : 0,
    birthdaysToday: reminders.birthdays.filter((r) => r.days === 0).length,
    newThisMonth: customers.filter((c) => isSameMonth(c.joinedAt)).length,
    maturingSoon: reminders.cdMaturity.length + reminders.fundMaturity.length,
    staleCount: reminders.stale.length,
    overdueFollowUps: reminders.followUps.filter((r) => r.days < 0).length,
  };
}

/** 首頁「AI 每日建議」的一句話摘要（規則式，不呼叫 LLM） */
export function dailyBrief(suggestions) {
  const top = suggestions.slice(0, 3);
  if (top.length === 0) {
    return '今天沒有時效性的客戶待辦，適合安排例行關係維繫，或回顧本季尚未接觸的名單。';
  }
  const list = top.map((s) => `${s.customer.name}（${s.reasons[0]}）`).join('、');
  return `今天建議優先聯繫 ${top.length} 位客戶：${list}。`;
}

/**
 * 近 N 個月的客戶數趨勢。
 * 依 joinedAt 回推累計客戶數；缺 joinedAt 的客戶視為「一直都在」，
 * 計入所有月份的基數（寧可讓趨勢平緩，也不要憑空製造成長曲線）。
 */
export function growthTrend(customers, months = 6) {
  const now = new Date();
  const series = [];

  for (let i = months - 1; i >= 0; i--) {
    const cutoff = new Date(now.getFullYear(), now.getMonth() - i + 1, 1);
    const count = customers.filter((c) => {
      if (!c.joinedAt) return true;
      const joined = new Date(c.joinedAt);
      return Number.isNaN(joined.getTime()) ? true : joined < cutoff;
    }).length;
    const label = new Date(now.getFullYear(), now.getMonth() - i, 1);
    series.push({ label: `${label.getMonth() + 1}月`, value: count });
  }
  return series;
}

/* ============================================================================
 * 四、規則式 AI 替代方案（LLM 不可用時的降級路徑）
 * ==========================================================================*/

/** AI 助理頁的分析動作 */
export const ANALYSIS_ACTIONS = Object.freeze([
  { key: 'analyze', label: '分析客戶', icon: 'fa-solid fa-user-magnifying-glass' },
  { key: 'opener', label: '產生聊天開場', icon: 'fa-regular fa-comments' },
  { key: 'allocation', label: '分析資產配置', icon: 'fa-solid fa-chart-pie' },
  { key: 'risk', label: '分析客戶風險', icon: 'fa-solid fa-shield-halved' },
  { key: 'product', label: '推薦適合商品', icon: 'fa-solid fa-wand-magic-sparkles' },
  { key: 'followup', label: '產生 Follow Up 建議', icon: 'fa-regular fa-clock' },
]);

const RISK_COMMENTARY = {
  RR1: '風險承受度極保守，應以保本型與活存／定存為主，任何具本金風險的商品都需再確認適配性。',
  RR2: '風險承受度偏保守，適合以保本、穩定收益型商品為主，避免高波動部位佔比過高。',
  RR3: '風險承受度中等，可在核心穩健部位之外，搭配少量成長型資產拉高報酬空間。',
  RR4: '風險承受度中高，具備一定波動承受能力，可適度提高股票／ETF 部位。',
  RR5: '風險承受度高，可承受較大波動，但仍建議定期檢視部位集中度，避免單一標的曝險過高。',
};

/**
 * 規則式客戶分析（離線可用、輸出穩定）。
 *
 * 有設定 Gemini 金鑰時，UI 會優先走 geminiService 的 LLM 版本並標示資料來源；
 * 這裡的輸出一律標記為 rule-based，不可與 LLM 結果混為一談。
 *
 * @param {object} customer toCrmCustomer() 的輸出
 * @param {'analyze'|'opener'|'allocation'|'risk'|'product'|'followup'} action
 * @param {object} [context]
 * @param {object[]} [context.followUps]
 * @param {object[]} [context.timeline]
 * @returns {{ text: string, source: 'rule-based' }}
 */
export function analyzeCustomer(customer, action, context = {}) {
  const { followUps = [], timeline = [] } = context;
  const wan = (n) => `${Math.round((n ?? 0) / 10_000).toLocaleString('zh-TW')} 萬`;
  const text = (() => {
    switch (action) {
      case 'analyze': {
        const bits = [
          `${customer.name}（${customer.age ? `${customer.age} 歲・` : ''}${customer.occupation ?? '職業未提供'}）`,
          `目前資產規模約 ${wan(customer.total_assets)}，風險屬性 ${customer.risk_level ?? '未評估'}／${customer.style}。`,
        ];
        const tags = [...customer.tags, ...customer.autoTags];
        if (tags.length) bits.push(`關注標籤：${[...new Set(tags)].join('、')}。`);
        if (timeline[0]?.content) bits.push(`最近一次互動紀錄：「${timeline[0].content}」`);
        bits.push('建議下次聯繫延續上述脈絡切入，比從零開始更容易建立信任。');
        return bits.join('');
      }

      case 'opener':
        return buildTalkingPoints(customer, followUps).map((s, i) => `${i + 1}. ${s}`).join('\n');

      case 'allocation': {
        const { total, rows } = allocationByType(customer);
        if (!rows.length) return `${customer.name} 目前尚無持有商品資料，建議先完成資產健檢與需求訪談。`;
        const lines = rows.map((r) => `${r.type} ${wan(r.amount)}（約 ${Math.round(r.share * 100)}%）`).join('、');
        const concentrated = rows[0].share >= 0.6;
        return `${customer.name} 持有商品總額約 ${wan(total)}：${lines}。`
          + (concentrated
            ? ` 其中 ${rows[0].type} 佔比達 ${Math.round(rows[0].share * 100)}%，集中度偏高，可評估適度分散。`
            : ' 配置涵蓋多種商品類型，屬相對分散的組合，可視市場狀況微調比重。');
      }

      case 'risk': {
        const note = RISK_COMMENTARY[customer.risk_level] ?? '尚未完成風險屬性評估，建議先安排 KYC 問卷再討論商品。';
        const mismatch = riskMismatch(customer);
        return `${customer.name} 的風險屬性為 ${customer.risk_level ?? '未評估'}（${customer.style}）。${note}`
          + (mismatch ? ` ⚠ 適配性提醒：${mismatch}` : '');
      }

      case 'product':
        return `依 ${customer.name} 的風險屬性與現有持倉，可介紹的商品類別：${recommendCategories(customer).join('、')}。`
          + '（僅為類別建議，實際銷售前仍須完成適合度評估與商品說明義務。）';

      case 'followup': {
        const pending = pendingFollowUpsOf(followUps, customer.id);
        if (!pending.length) {
          return `${customer.name} 目前沒有待處理的 Follow Up。建議依「今天可以聊什麼」安排下一次聯繫，並在通話後建立新的追蹤項目。`;
        }
        const lines = pending
          .map((f) => `・${f.content}（${relativeDay(daysUntil(f.dueDate))}）`)
          .join('\n');
        return `${customer.name} 有 ${pending.length} 筆待處理 Follow Up：\n${lines}\n建議本週內處理完畢，逾期會直接影響客戶信任感。`;
      }

      default:
        return '';
    }
  })();

  return { text, source: 'rule-based' };
}

/** 商品適配性反向檢查：保守型客戶持有高波動部位時主動提醒 */
function riskMismatch(customer) {
  const conservative = ['RR1', 'RR2'].includes(customer.risk_level);
  if (!conservative) return null;
  const risky = customer.products.filter((p) => ['股票', 'ETF'].includes(p.type));
  const share = risky.reduce((s, p) => s + (p.ratio ?? 0), 0);
  if (share <= 0.3) return null;
  return `保守型客戶持有 ${Math.round(share * 100)}% 的股票／ETF 部位，與風險屬性不一致，建議留存適合度評估紀錄。`;
}

function recommendCategories(customer) {
  const has = (type) => customer.products.some((p) => p.type === type);
  const recs = [];

  if (['RR1', 'RR2'].includes(customer.risk_level)) recs.push('高利活存／短天期定存', '保本型結構商品');
  else if (customer.risk_level === 'RR3') recs.push('平衡型基金', '投資等級債券 ETF');
  else recs.push('高股息 ETF', '全球型股票基金');

  if (!has('ETF')) recs.push('核心市值型 ETF 作為入門部位');
  if (has('定存') && !has('基金')) recs.push('定存到期時可討論部分轉入穩健型基金');
  if (customer.total_assets >= 30_000_000) recs.push('資產配置健檢與稅務／傳承規劃諮詢');

  return recs;
}

/**
 * 「今天可以聊什麼」—— 客戶詳情頁與開場話術共用。
 * 全部由當前資料推導，因此不會出現與客戶實況矛盾的建議。
 */
export function buildTalkingPoints(customer, followUps = []) {
  const points = [];

  for (const p of customer.products) {
    if (withinMaturityWindow(p.maturity, MATURITY_WINDOW)) {
      const d = daysUntil(p.maturity);
      points.push(d <= 0
        ? `${p.name} 已於 ${relativeDay(d)}到期，需確認續作、轉換或贖回意願。`
        : `${p.name} 將於 ${d} 天後到期，可提前討論接續方案。`);
    }
    if (p.changePct !== null && Math.abs(p.changePct) >= VOLATILITY_THRESHOLD) {
      points.push(p.changePct > 0
        ? `${p.name} 近期上漲 ${p.changePct}%，可主動分享並討論是否部分獲利了結或加碼。`
        : `${p.name} 近期下跌 ${Math.abs(p.changePct)}%，建議主動說明原因，避免客戶從新聞得知。`);
    }
  }

  const birthdayIn = daysUntilAnniversary(customer.birthday);
  if (birthdayIn !== null && birthdayIn <= 7) {
    points.push(birthdayIn === 0 ? '今天是客戶生日，可致上祝福並順勢關心近況。' : `${birthdayIn} 天後是客戶生日，可預先安排祝賀。`);
  }

  for (const f of pendingFollowUpsOf(followUps, customer.id)) {
    points.push(`Follow Up：${f.content}（${relativeDay(daysUntil(f.dueDate))}）`);
  }

  const since = daysSince(customer.lastContact);
  if (since !== null && since >= 30) {
    points.push(`已 ${since} 天未聯繫，建議先以關心近況開場，不要一開口就談商品。`);
  }

  for (const tag of customer.tags) {
    if (points.length >= 5) break;
    points.push(`可延續「${tag}」這個既有話題深入了解需求。`);
  }

  if (!points.length) points.push('目前沒有時效性事件，可做例行關係維繫並確認聯絡資訊是否有變動。');
  return points.slice(0, 5);
}

/* ============================================================================
 * 五、通話紀錄摘要（規則式）
 * ==========================================================================*/

const NEED_PATTERNS = [
  [/ETF|0050|0056|00878|00757|00679B/i, 'ETF 配置需求'],
  [/退休|年金/, '退休規劃需求'],
  [/基金|贖回|轉換/, '基金轉換／贖回需求'],
  [/保單|保險/, '保單相關需求'],
  [/定存|存單|續存/, '定存續存意願'],
  [/教育金|子女|留學/, '子女教育金規劃'],
  [/房|購屋|貸款/, '購屋／貸款需求'],
  [/稅|傳承|贈與|信託/, '稅務與傳承規劃'],
];

/**
 * 由通話原始筆記歸納摘要、需求標籤與客戶反應。
 *
 * ⚠️ 這是 LLM 不可用時的降級實作，僅做關鍵詞比對，不理解語意。
 *    有設定金鑰時，UI 會改走 geminiService.summarizeCallNote()，
 *    且原始筆記必須先經 scrubFreeText() 清洗才會送出。
 *
 * @param {string} rawText 理專輸入的原始筆記
 * @returns {{ summary:string, needs:string[], reaction:'正面'|'中立'|'保留', source:'rule-based' }}
 */
export function summarizeCallNote(rawText) {
  const trimmed = String(rawText ?? '').trim();
  const summary = trimmed
    ? trimmed.slice(0, 90) + (trimmed.length > 90 ? '…' : '')
    : '（尚未輸入通話內容）';

  const needs = NEED_PATTERNS.filter(([re]) => re.test(trimmed)).map(([, label]) => label);
  if (!needs.length) needs.push('一般關係維繫');

  const reaction = /不滿|抱怨|不高興|拒絕|生氣|失望/.test(trimmed) ? '保留'
    : /考慮|再想想|再看看|評估一下|不確定/.test(trimmed) ? '中立'
      : '正面';

  return { summary, needs, reaction, source: 'rule-based' };
}
