/**
 * js/security/anonymizer.js
 * -----------------------------------------------------------------------------
 * 客戶資料去識別化 (De-identification) 模組
 *
 * 設計原則：
 *  1. Allowlist（白名單）優先：只有明確列出的欄位可以離開內網送往 LLM，
 *     未知欄位一律丟棄。避免上游 schema 新增欄位時造成「靜默外洩」。
 *  2. 對照表不外流：maskCustomerData() 回傳的物件「本身不含任何真實 PII」，
 *     JSON.stringify() 後可安全送往 Gemini。真實值只存在 Session 記憶體中。
 *  3. 自由文字必須清洗：notes（歷史對話紀錄）是最大的外洩破口，
 *     必須掃描內嵌的姓名／電話／Email／身分證／卡號／地址／帳號。
 *  4. 寧可過度遮蔽：偵測規則傾向 false positive（多遮）而非 false negative（漏遮）。
 *
 * 本檔案不依賴任何 Node.js 專屬 API，可於 Node 18+ 與瀏覽器執行。
 * 但請注意：unmaskText() 會還原真實姓名，建議只在 BFF/後端層呼叫。
 * -----------------------------------------------------------------------------
 */

/* ============================================================================
 * 一、常數定義
 * ==========================================================================*/

/** 送往 LLM 時，PII 一律以下列語意化 token 取代（模型看得懂上下文，但拿不到真值） */
export const REDACTION_TOKENS = Object.freeze({
  EMAIL: '[EMAIL_REDACTED]',
  PHONE: '[PHONE_REDACTED]',
  NATIONAL_ID: '[ID_REDACTED]',
  CARD: '[CARD_REDACTED]',
  ACCOUNT: '[ACCOUNT_REDACTED]',
  ADDRESS: '[ADDRESS_REDACTED]',
  BIRTHDAY: '[DOB_REDACTED]',
  PERSON: '[PERSON_REDACTED]',
});

/** 允許送往 LLM 的金融研判特徵欄位（白名單） */
const SAFE_FIELDS = Object.freeze([
  'risk_level',    // 風險等級（KYC 屬性，非個資）
  'total_assets',  // 資產規模
  'portfolio',     // 投資組合
  'notes',         // 歷史對話紀錄（需先清洗）
]);

/** 巢狀物件中「一律刪除」的鍵名（人別識別欄位；商品名稱 name 不在此列，予以保留） */
const SENSITIVE_KEY_PATTERN =
  /(^|_)(tel|fax|mobile|phone|cellphone|email|mail|addr|address|zip|postal|birth|birthday|dob|age|ssn|iban|swift|passport|card|cardno|cvv|account|acct|bankacct|idno|idnumber|nationalid|taxid|lineid|wechat|realname|fullname|customername|contact)(_|$)/i;

/** 台灣市話區碼（依長度由長至短，供最長匹配使用） */
const TW_AREA_CODES = Object.freeze(
  ['02', '03', '037', '04', '049', '05', '06', '07', '08', '082', '0826', '0836', '089']
    .sort((a, b) => b.length - a.length),
);

const MAX_DEPTH = 6;        // 巢狀遞迴深度上限（防 DoS / 環狀結構）
const MAX_ARRAY_ITEMS = 200; // 陣列項目上限（防 prompt 塞爆與成本失控）

/* ============================================================================
 * 二、工具函式
 * ==========================================================================*/

const escapeRegExp = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const isPlainObject = (v) =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** 將 camelCase / PascalCase 正規化為 snake_case，供鍵名比對 */
const normalizeKey = (k) =>
  String(k).replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();

/** 序號轉英文代號：0 → A、25 → Z、26 → AA */
function indexToLetters(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    out = String.fromCharCode(65 + r) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Luhn 檢查碼驗證 —— 用來區分「信用卡號」與「一般金額數字」，降低誤遮 */
function isLuhnValid(digits) {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let d = digits.charCodeAt(i) - 48;
    if (d < 0 || d > 9) return false;
    if (double) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    double = !double;
  }
  return sum % 10 === 0;
}

/* ============================================================================
 * 三、單一欄位遮蔽
 * ==========================================================================*/

/**
 * 電話遮蔽：0912345678 → 0912-***-***
 * 保留電信業者前綴／區碼（研判價值低但有助對話自然度），其餘全數遮蔽。
 *
 * @param {string} raw
 * @returns {string} 遮蔽後字串；無法解析時回傳 REDACTION_TOKENS.PHONE
 */
export function maskPhone(raw) {
  if (!raw) return '';
  let digits = String(raw).replace(/\D/g, '');
  if (!digits) return '';

  // 國碼正規化：+886-912-345-678 → 0912345678
  if (digits.startsWith('886')) digits = '0' + digits.slice(3);

  // 台灣手機
  if (/^09\d{8}$/.test(digits)) {
    return `${digits.slice(0, 4)}-***-***`;
  }
  // 台灣市話：以區碼表最長匹配，避免把用戶號碼前段誤判為區碼
  for (const code of TW_AREA_CODES) {
    if (!digits.startsWith(code)) continue;
    const rest = digits.slice(code.length);
    if (rest.length < 6 || rest.length > 8) continue;
    const head = Math.ceil(rest.length / 2);
    return `${code}-${'*'.repeat(head)}-${'*'.repeat(rest.length - head)}`;
  }
  // 其他格式：保留前 4 碼
  if (digits.length > 4) {
    return `${digits.slice(0, 4)}-${'*'.repeat(Math.max(digits.length - 4, 3))}`;
  }
  return REDACTION_TOKENS.PHONE;
}

/**
 * 自由文字 PII 清洗器。
 * 順序有意義：先處理「含數字的結構化 PII」，最後才處理姓名，避免互相破壞。
 *
 * @param {string} text
 * @param {{ nameVariants?: string[], codeName?: string, detectPersonTitles?: boolean }} opts
 * @returns {string}
 */
export function scrubFreeText(text, opts = {}) {
  if (typeof text !== 'string' || !text) return '';
  const { nameVariants = [], codeName = REDACTION_TOKENS.PERSON, detectPersonTitles = true } = opts;

  let out = text;

  // 1) Email（含中文全形 @ 的變形寫法）
  out = out.replace(
    /[A-Za-z0-9._%+-]+\s*[@＠]\s*[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
    REDACTION_TOKENS.EMAIL,
  );

  // 2) 身分證字號 / 居留證號（A123456789、AB12345678）
  out = out.replace(/(?<![A-Za-z0-9])[A-Za-z][12ABCDabcd89]\d{8}(?![A-Za-z0-9])/g,
    REDACTION_TOKENS.NATIONAL_ID);

  // 3) 信用卡號（13~19 碼，允許 - 或空白分隔，須通過 Luhn）
  out = out.replace(/(?<!\d)(?:\d[ -]?){12,18}\d(?!\d)/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return isLuhnValid(digits) ? REDACTION_TOKENS.CARD : m;
  });

  // 4) 電話（手機 / 市話 / 含國碼）
  out = out.replace(
    /(?<![\d*])(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}(?![\d*])/g,
    REDACTION_TOKENS.PHONE,
  );
  out = out.replace(
    /(?<![\d*])0[2-8][-\s(]?\d{2,4}[-\s)]?\d{3,4}[-\s]?\d{3,4}(?![\d*])/g,
    REDACTION_TOKENS.PHONE,
  );

  // 5) 銀行帳號 —— 純數字誤判率高，故以上下文關鍵字為觸發條件
  out = out.replace(
    /((?:帳號|戶號|匯款帳戶|扣款帳戶|account(?:\s*(?:no|number))?)\s*[:：]?\s*)(\d[\d-]{8,20}\d)/gi,
    (_m, prefix) => prefix + REDACTION_TOKENS.ACCOUNT,
  );

  // 6) 生日 —— 同樣以上下文觸發，避免把「交易日期」等有分析價值的日期一併遮掉
  out = out.replace(
    /((?:生日|出生(?:日期|年月日)?|DOB)\s*[:：]?\s*)(民國\s?\d{2,3}\s?年\s?\d{1,2}\s?月\s?\d{1,2}\s?日|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}|\d{1,3}[/\-.]\d{1,2}[/\-.]\d{1,2})/gi,
    (_m, prefix) => prefix + REDACTION_TOKENS.BIRTHDAY,
  );

  // 7) 地址
  out = out.replace(
    /[一-龥]{2,4}[縣市][一-龥]{1,6}[區鄉鎮市][^\s，,。;；]{0,25}?\d{1,4}(?:之\d{1,3})?號(?:\d{1,3}樓)?(?:之\d{1,3})?/g,
    REDACTION_TOKENS.ADDRESS,
  );

  // 8) 本客戶姓名及其變體 → 代號（長度長者優先，避免「王小明」被「小明」先吃掉）
  const variants = [...new Set(nameVariants.filter(Boolean))]
    .sort((a, b) => b.length - a.length);
  for (const v of variants) {
    out = out.replace(new RegExp(escapeRegExp(v), 'g'), codeName);
  }

  // 9) 第三人姓名啟發式（配偶、家屬、其他客戶）：百家姓 + 稱謂
  if (detectPersonTitles) {
    out = out.replace(
      /[一-龥]{1,2}(?:先生|小姐|女士|太太|老師|醫師|經理|總監|董事長)/g,
      REDACTION_TOKENS.PERSON,
    );
  }

  return out;
}

/* ============================================================================
 * 四、巢狀結構清洗（portfolio 等）
 * ==========================================================================*/

function sanitizeValue(value, scrubOpts, depth = 0, seen = new WeakSet()) {
  if (depth > MAX_DEPTH) return null;
  if (value === null || value === undefined) return value;

  const t = typeof value;
  if (t === 'string') return scrubFreeText(value, scrubOpts);
  if (t === 'number' || t === 'boolean') return value;
  if (t === 'bigint') return Number(value);
  if (t === 'function' || t === 'symbol') return undefined;
  if (value instanceof Date) return value.toISOString().slice(0, 10);

  if (Array.isArray(value)) {
    if (seen.has(value)) return null;
    seen.add(value);
    return value
      .slice(0, MAX_ARRAY_ITEMS)
      .map((v) => sanitizeValue(v, scrubOpts, depth + 1, seen))
      .filter((v) => v !== undefined);
  }

  if (isPlainObject(value)) {
    if (seen.has(value)) return null;
    seen.add(value);
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      // 人別識別欄位直接丟棄，不進入 LLM prompt
      if (SENSITIVE_KEY_PATTERN.test(normalizeKey(k))) continue;
      const sv = sanitizeValue(v, scrubOpts, depth + 1, seen);
      if (sv !== undefined) out[k] = sv;
    }
    return out;
  }

  return undefined;
}

/** notes 可能是字串、字串陣列，或 [{ date, content }] —— 統一清洗並保留時序 */
function sanitizeNotes(notes, scrubOpts) {
  if (!notes) return [];
  const list = Array.isArray(notes) ? notes : [notes];
  return list.slice(0, MAX_ARRAY_ITEMS).map((item) => {
    if (typeof item === 'string') return scrubFreeText(item, scrubOpts);
    if (isPlainObject(item)) {
      const body = item.content ?? item.text ?? item.note ?? item.summary ?? '';
      const record = { content: scrubFreeText(String(body), scrubOpts) };
      if (item.date) record.date = String(item.date).slice(0, 10);
      if (item.channel) record.channel = String(item.channel);
      return record;
    }
    return scrubFreeText(String(item), scrubOpts);
  });
}

/* ============================================================================
 * 五、姓名變體推導
 * ==========================================================================*/

/**
 * 由真實姓名推導出對話紀錄中可能出現的所有寫法。
 * 例：「王小明」→ 王小明 / 小明 / 王先生 / 王小姐 / 王總 ...
 */
function buildNameVariants(name, extraAliases = []) {
  const variants = new Set();
  const full = String(name || '').trim();
  if (!full) return [...extraAliases].filter(Boolean);

  variants.add(full);
  for (const a of extraAliases) if (a) variants.add(String(a).trim());

  if (/^[一-龥]{2,4}$/.test(full)) {
    const surname = full.length >= 4 ? full.slice(0, 2) : full.slice(0, 1);
    const given = full.slice(surname.length);
    if (given.length >= 2) variants.add(given);            // 小明
    for (const title of ['先生', '小姐', '女士', '太太', '總', '董', '經理', '姊', '哥']) {
      variants.add(surname + title);                        // 王先生
    }
  } else {
    // 英文名：拆出 first / last name
    for (const part of full.split(/\s+/)) {
      if (part.length >= 3) variants.add(part);
    }
  }
  // 單字元變體風險過高（會誤傷正常文字），一律排除
  return [...variants].filter((v) => v.length >= 2);
}

/* ============================================================================
 * 六、Session：代號 ⇄ 真實值對照表（僅存在記憶體，絕不序列化外送）
 * ==========================================================================*/

export class AnonymizationSession {
  #records = new Map(); // key -> { codeName, realName, phone, variants }
  #counter = 0;

  /** 取得客戶的穩定鍵值；沒有 id 就以姓名+電話組合（此值不會外送） */
  #keyOf(customer) {
    return String(
      customer?.id ??
      customer?.customer_id ??
      customer?.customerId ??
      `${customer?.name ?? ''}|${customer?.phone ?? ''}`,
    );
  }

  /** 註冊（或取回）客戶代號；同一客戶在同一 session 內代號恆定 */
  register(customer, extraAliases = []) {
    const key = this.#keyOf(customer);
    if (this.#records.has(key)) return this.#records.get(key);

    const realName = String(customer?.name ?? customer?.full_name ?? '').trim();
    const record = {
      key,
      codeName: `Cust_${indexToLetters(this.#counter++)}`,
      realName,
      phone: String(customer?.phone ?? customer?.mobile ?? '').trim(),
      variants: buildNameVariants(realName, extraAliases),
    };
    this.#records.set(key, record);
    return record;
  }

  lookup(customer) {
    return this.#records.get(this.#keyOf(customer)) ?? null;
  }

  /** 所有 codeName → record，供 unmaskText 批次還原 */
  entries() {
    return [...this.#records.values()];
  }

  /** 用畢即清（避免長生命週期程序累積 PII 於記憶體） */
  clear() {
    this.#records.clear();
    this.#counter = 0;
  }

  get size() {
    return this.#records.size;
  }
}

/** 模組級預設 session —— 單一請求生命週期內使用；伺服器端建議每請求 new 一個 */
export const defaultSession = new AnonymizationSession();

/* ============================================================================
 * 七、對外主要 API
 * ==========================================================================*/

/**
 * 將客戶資料去識別化，產出可安全送往 Gemini 的 payload。
 *
 * 回傳物件「不含任何真實 PII」，可直接 JSON.stringify() 放進 prompt。
 *
 * @param {object} customer 原始客戶資料
 * @param {object} [options]
 * @param {AnonymizationSession} [options.session]      對照表 session（預設 defaultSession）
 * @param {string[]}             [options.aliases]      額外別名（暱稱、配偶稱呼等）
 * @param {boolean}              [options.bucketAssets] true = 資產改以區間呈現（更嚴格的最小揭露）
 * @param {string[]}             [options.extraSafeFields] 額外允許通過白名單的欄位
 * @returns {{code_name: string, phone_masked: string, risk_level: string, total_assets: number|null, portfolio: any, notes: any[], _meta: object}}
 */
export function maskCustomerData(customer, options = {}) {
  if (!isPlainObject(customer)) {
    throw new TypeError('maskCustomerData: customer 必須是物件');
  }

  const {
    session = defaultSession,
    aliases = [],
    bucketAssets = false,
    extraSafeFields = [],
  } = options;

  const record = session.register(customer, aliases);
  const scrubOpts = {
    nameVariants: record.variants,
    codeName: record.codeName,
    detectPersonTitles: true,
  };

  // --- 身分識別欄位：以代號 / 遮蔽值取代 ---
  const masked = {
    code_name: record.codeName,
    phone_masked: maskPhone(record.phone),
    // email 依需求「完全去除」，僅保留是否具備此聯絡管道的布林特徵
    has_email: Boolean(customer.email || customer.mail),
  };

  // --- 金融研判特徵：白名單通過 ---
  masked.risk_level = customer.risk_level ?? customer.riskLevel ?? null;

  const assets = Number(customer.total_assets ?? customer.totalAssets);
  if (Number.isFinite(assets)) {
    if (bucketAssets) {
      masked.total_assets_band = toAssetBand(assets);
    } else {
      masked.total_assets = assets;
    }
  } else {
    masked[bucketAssets ? 'total_assets_band' : 'total_assets'] = null;
  }

  masked.portfolio = sanitizeValue(customer.portfolio ?? [], scrubOpts) ?? [];
  masked.notes = sanitizeNotes(customer.notes ?? customer.history ?? [], scrubOpts);

  for (const f of extraSafeFields) {
    if (f in customer && !SENSITIVE_KEY_PATTERN.test(normalizeKey(f))) {
      masked[f] = sanitizeValue(customer[f], scrubOpts);
    }
  }

  masked._meta = Object.freeze({
    anonymized: true,
    policy: 'allowlist-v1',
    safe_fields: [...SAFE_FIELDS, ...extraSafeFields],
  });

  return masked;
}

/** 資產分級（最小揭露模式使用） */
export function toAssetBand(amount) {
  const bands = [
    [1_000_000, '<100萬'],
    [3_000_000, '100萬-300萬'],
    [10_000_000, '300萬-1000萬'],
    [30_000_000, '1000萬-3000萬'],
    [100_000_000, '3000萬-1億'],
  ];
  for (const [ceil, label] of bands) if (amount < ceil) return label;
  return '>=1億';
}

/**
 * 將 LLM 產出的文字還原為真人可讀內容（代號 → 真實姓名）。
 *
 * 安全設計：
 *  - 只還原「本 session 已註冊」的代號；模型幻覺出的 Cust_X 會原樣保留。
 *  - 使用邊界判定，Cust_A 不會誤命中 Cust_AA。
 *  - 電話／Email 預設不還原（最小揭露）；需前端顯示時才開 revealContact。
 *
 * @param {string} text            Gemini 產出的銷售劇本
 * @param {object} originalCustomer 原始客戶物件（用於查回代號）
 * @param {object} [options]
 * @param {AnonymizationSession} [options.session]
 * @param {boolean}              [options.revealContact] 是否一併還原電話
 * @param {boolean}              [options.allSession]    還原本 session 內所有客戶代號
 * @returns {string}
 */
export function unmaskText(text, originalCustomer, options = {}) {
  if (typeof text !== 'string' || !text) return '';

  const { session = defaultSession, revealContact = false, allSession = false } = options;

  const targets = allSession
    ? session.entries()
    : [session.lookup(originalCustomer)].filter(Boolean);

  // 呼叫端若沒先 mask 就直接 unmask，退回以原始姓名重新註冊，確保行為可預期
  if (!allSession && targets.length === 0 && isPlainObject(originalCustomer)) {
    targets.push(session.register(originalCustomer));
  }

  let out = text;
  // 長代號優先，避免 Cust_A 先行取代掉 Cust_AA 的前綴
  const ordered = [...targets].sort((a, b) => b.codeName.length - a.codeName.length);

  for (const rec of ordered) {
    if (!rec?.realName) continue;
    const pattern = new RegExp(
      `(?<![A-Za-z0-9_])${escapeRegExp(rec.codeName)}(?![A-Za-z0-9_])`,
      'g',
    );
    out = out.replace(pattern, rec.realName);

    if (revealContact && rec.phone) {
      const maskedPhone = maskPhone(rec.phone);
      if (maskedPhone) {
        out = out.replace(new RegExp(escapeRegExp(maskedPhone), 'g'), rec.phone);
      }
      out = out.split(REDACTION_TOKENS.PHONE).join(rec.phone);
    }
  }

  return out;
}

/* ============================================================================
 * 八、送出前的最後防線
 * ==========================================================================*/

/**
 * Pre-flight 檢查：確認 masked payload 內確實不含該客戶的真實 PII。
 * 建議在呼叫 Gemini 前執行；strict 模式下不通過即中止請求。
 *
 * @param {object} maskedPayload maskCustomerData() 的輸出
 * @param {object} originalCustomer 原始資料
 * @returns {{ safe: boolean, violations: string[] }}
 */
export function verifyNoLeak(maskedPayload, originalCustomer) {
  const serialized = JSON.stringify(maskedPayload ?? {});
  const violations = [];

  const realName = String(originalCustomer?.name ?? '').trim();
  if (realName.length >= 2 && serialized.includes(realName)) {
    violations.push('真實姓名殘留於 payload');
  }

  const phoneDigits = String(originalCustomer?.phone ?? '').replace(/\D/g, '');
  if (phoneDigits.length >= 8) {
    const tail = phoneDigits.slice(-6);
    if (serialized.replace(/\D/g, '').includes(tail)) {
      violations.push('電話號碼後段殘留於 payload');
    }
  }

  const email = String(originalCustomer?.email ?? '').trim();
  if (email && serialized.includes(email)) violations.push('Email 殘留於 payload');

  if (/[A-Za-z][12ABCD89]\d{8}/.test(serialized)) violations.push('疑似身分證字號殘留');
  if (/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(serialized)) {
    violations.push('疑似 Email 格式殘留');
  }

  return { safe: violations.length === 0, violations };
}

/** 找出文字中尚未被還原的代號（用於 UI 顯示前的健檢） */
export function findResidualTokens(text) {
  return [...new Set(String(text).match(/Cust_[A-Z]+|\[[A-Z_]+_REDACTED\]/g) ?? [])];
}

export default {
  maskCustomerData,
  unmaskText,
  maskPhone,
  scrubFreeText,
  verifyNoLeak,
  findResidualTokens,
  toAssetBand,
  AnonymizationSession,
  defaultSession,
  REDACTION_TOKENS,
};
