/**
 * js/data/crmModel.js
 * -----------------------------------------------------------------------------
 * CRM 視圖模型 —— 把 Supabase 的資料列，補成儀表板／行事曆／提醒中心需要的形狀。
 *
 * 為什麼需要這一層：
 *   資料表以「最小蒐集」為原則，只有 risk_level / total_assets / portfolio /
 *   notes 等必要欄位。但 CRM 工作台要顯示「最近聯絡」「持有商品到期日」「客戶
 *   標籤」等資訊。這些值有三種來源，優先序如下：
 *
 *     1. 資料表的 CRM 擴充欄位（last_contact / birthday / tags …）—— 最準確
 *     2. 由既有欄位推導（notes 最後一筆日期 → 最近聯絡；portfolio → 持有商品）
 *     3. 規則歸納（久未聯繫、定存到期 → 自動標籤）
 *
 *   凡屬第 2、3 種來源者，一律登記在 `derived` 陣列中，讓 UI 能標示「推導值」。
 *   理專依這些數字打電話給客戶，分不清哪個是真實紀錄、哪個是系統猜的，是會出事的。
 *
 * 本模組為純函式，不碰 DOM、不碰網路，也不依賴任何 store。
 * -----------------------------------------------------------------------------
 */

import { daysSince, daysUntil, daysUntilAnniversary, isSameMonth, toISODate, parseDate } from './dateUtils.js';

/* ============================================================================
 * 風險等級 → 投資風格
 * ==========================================================================*/

const STYLE_BY_RISK = {
  RR1: '保守型',
  RR2: '保守型',
  RR3: '穩健型',
  RR4: '積極型',
  RR5: '積極型',
};

export function investmentStyle(riskLevel) {
  return STYLE_BY_RISK[riskLevel] ?? '未評估';
}

/* ============================================================================
 * 商品類型推斷
 * ==========================================================================*/

export const PRODUCT_TYPES = Object.freeze(['定存', 'ETF', '基金', '股票', '保險', '現金', '其他']);

/** 依商品名稱推斷類型。資料列已有 type 欄位時不會用到這裡 */
export function inferProductType(name) {
  const s = String(name ?? '');
  if (/定存|存單|定期存款/.test(s)) return '定存';
  if (/ETF|指數股票/i.test(s)) return 'ETF';
  if (/基金/.test(s)) return '基金';
  if (/保單|保險|年金/.test(s)) return '保險';
  if (/現金|活存|支存/.test(s)) return '現金';
  if (/存摺|黃金|白銀|外幣|結構/.test(s)) return '其他';
  if (/^\d{4}[A-Z]?(\s|$)/.test(s) || /股|控股|電子|科技/.test(s)) return '股票';
  return '其他';
}

/**
 * portfolio（比重制）→ 持有商品清單（金額制）。
 *
 * 金額由 total_assets × ratio 推得，屬推導值：真實系統應以帳務餘額為準，
 * 這裡的用途只是讓畫面能排序與比較，不可用於對客戶報價。
 */
function toProducts(row, derived) {
  const portfolio = Array.isArray(row.portfolio) ? row.portfolio : [];
  const total = Number(row.total_assets) || 0;
  let amountDerived = false;
  let changeDerived = false;

  const products = portfolio.map((p, index) => {
    const ratio = Number(p.ratio);
    const hasAmount = Number.isFinite(Number(p.amount));
    const amount = hasAmount
      ? Number(p.amount)
      : (Number.isFinite(ratio) ? Math.round(total * ratio) : null);
    if (!hasAmount && amount !== null) amountDerived = true;

    const pnl = Number(p.unrealized_pnl);
    let changePct = Number(p.change_pct);
    if (!Number.isFinite(changePct) && Number.isFinite(pnl) && amount) {
      const cost = amount - pnl;
      if (cost > 0) {
        changePct = Number(((pnl / cost) * 100).toFixed(2));
        changeDerived = true;
      }
    }

    return {
      id: `${row.id}-P${index + 1}`,
      name: p.name ?? '未命名部位',
      type: p.type ?? inferProductType(p.name),
      ratio: Number.isFinite(ratio) ? ratio : null,
      amount,
      pnl: Number.isFinite(pnl) ? pnl : null,
      changePct: Number.isFinite(changePct) ? changePct : null,
      maturity: p.maturity ?? p.maturity_date ?? null,
    };
  });

  if (amountDerived) derived.push('productAmount');
  if (changeDerived) derived.push('productChangePct');
  return products;
}

/* ============================================================================
 * 最近聯絡日
 * ==========================================================================*/

/** notes 可能是字串或 { date, content } 物件，統一取出日期 */
function noteDate(note) {
  if (!note || typeof note !== 'object') return null;
  return note.date ?? note.contacted_at ?? null;
}

function resolveLastContact(row, derived) {
  if (row.last_contact) return row.last_contact;

  const dates = (Array.isArray(row.notes) ? row.notes : [])
    .map(noteDate)
    .filter(Boolean)
    .sort();

  if (dates.length) {
    derived.push('lastContact');
    return dates[dates.length - 1];
  }

  if (row.updated_at) {
    derived.push('lastContact');
    const d = parseDate(row.updated_at);
    return d ? toISODate(d) : null;
  }
  return null;
}

/* ============================================================================
 * 規則歸納標籤
 * ==========================================================================*/

/**
 * 由資料本身歸納出的標籤。與資料表的 `tags` 分開存放，UI 需標示為「系統歸納」，
 * 避免與理專手動維護的標籤混為一談。
 */
function buildAutoTags(customer, staleDays) {
  const tags = [];
  const since = daysSince(customer.lastContact);

  if (since !== null && since >= staleDays) tags.push('久未聯繫');
  if (customer.products.some((p) => p.type === '定存' && withinMaturityWindow(p.maturity))) tags.push('定存到期');
  if (customer.products.some((p) => p.type === '基金' && withinMaturityWindow(p.maturity))) tags.push('基金到期');
  if (customer.products.some((p) => p.changePct !== null && Math.abs(p.changePct) >= 5)) tags.push('部位波動明顯');
  if (customer.total_assets >= 30_000_000) tags.push('高資產客戶');
  if (isSameMonth(customer.joinedAt)) tags.push('本月新增');

  const birthdayIn = daysUntilAnniversary(customer.birthday);
  if (birthdayIn !== null && birthdayIn <= 7) tags.push('近期生日');

  return tags;
}

/** 到期關注區間：已過期 3 天內仍需追蹤，未來 7 天內需提前準備 */
export function withinMaturityWindow(maturity, { before = 7, after = 3 } = {}) {
  const d = daysUntil(maturity);
  return d !== null && d >= -after && d <= before;
}

/* ============================================================================
 * 主要 API
 * ==========================================================================*/

/**
 * Supabase 資料列 → CRM 視圖模型。
 *
 * 保留原始欄位不動（anonymizer 走白名單，額外欄位不會外洩），
 * 推導欄位一律用 camelCase，方便與資料表的 snake_case 區分。
 *
 * @param {object} row getCustomers() 回傳的單筆資料
 * @param {object} [options]
 * @param {number} [options.staleDays=45] 久未聯繫門檻，影響自動標籤
 * @returns {object} 含 products / lastContact / autoTags / derived 的客戶物件
 */
export function toCrmCustomer(row, options = {}) {
  const { staleDays = 45 } = options;
  const derived = [];

  const customer = {
    ...row,
    // --- 基本資料（缺值時由 UI 顯示「未提供」，不臆造） ---
    occupation: row.occupation ?? null,
    age: Number.isFinite(Number(row.age)) ? Number(row.age) : null,
    familyStatus: row.family_status ?? null,
    birthday: row.birthday ?? null,
    joinedAt: row.joined_at ?? null,
    style: investmentStyle(row.risk_level),
    tags: Array.isArray(row.tags) ? row.tags : [],
  };

  customer.products = toProducts(row, derived);
  customer.lastContact = resolveLastContact(row, derived);
  customer.daysSinceContact = daysSince(customer.lastContact);
  customer.birthdayIn = daysUntilAnniversary(customer.birthday);
  customer.autoTags = buildAutoTags(customer, staleDays);
  customer.derived = derived;

  return customer;
}

/** 批次轉換 */
export function toCrmCustomers(rows, options) {
  return (Array.isArray(rows) ? rows : []).map((r) => toCrmCustomer(r, options));
}

/**
 * 互動時間軸：資料表的 notes 與本機新增的通話紀錄合併後依日期新到舊排序。
 *
 * 兩種來源刻意保留 `source` 標記 —— 本機紀錄尚未寫回 Supabase，
 * UI 必須讓理專看得出哪幾筆重新整理後會消失。
 *
 * @param {object} customer toCrmCustomer() 的輸出
 * @param {object[]} [callLogs] crmStore 中屬於該客戶的通話紀錄
 */
export function buildTimeline(customer, callLogs = []) {
  const fromNotes = (Array.isArray(customer.notes) ? customer.notes : []).map((note, i) => {
    if (typeof note === 'string') {
      return { id: `${customer.id}-N${i}`, date: null, channel: 'note', content: note, source: 'db' };
    }
    return {
      id: note.id ?? `${customer.id}-N${i}`,
      date: noteDate(note),
      channel: note.channel ?? 'note',
      content: note.content ?? '',
      needs: Array.isArray(note.needs) ? note.needs : [],
      reaction: note.reaction ?? null,
      followUp: note.follow_up ?? null,
      source: 'db',
    };
  });

  const fromLocal = callLogs.map((log) => ({ ...log, source: 'local' }));

  return [...fromNotes, ...fromLocal].sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
}

/** 資產配置摘要：依商品類型彙總金額與佔比 */
export function allocationByType(customer) {
  const total = customer.products.reduce((s, p) => s + (p.amount ?? 0), 0);
  const byType = new Map();

  for (const p of customer.products) {
    byType.set(p.type, (byType.get(p.type) ?? 0) + (p.amount ?? 0));
  }

  return {
    total,
    rows: [...byType.entries()]
      .map(([type, amount]) => ({ type, amount, share: total ? amount / total : 0 }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** 管理資產總額（AUM） */
export function totalAum(customers) {
  return customers.reduce((sum, c) => sum + (Number(c.total_assets) || 0), 0);
}
