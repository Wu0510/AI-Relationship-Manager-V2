/**
 * js/services/supabaseService.js
 * -----------------------------------------------------------------------------
 * 客戶資料存取層（Supabase）
 *
 * 對外 API：
 *   getCustomers(options)      撈取客戶清單
 *   addCustomer(customerData)  新增客戶
 *   setSupabaseClient(client)  外部注入既有 Client（測試 / BFF 用）
 *   getFallbackCustomers()     取得虛構測試資料
 *
 * 設計要點：
 *  1. 只 SELECT 白名單欄位（最小蒐集原則），不使用 select('*')。
 *     上游哪天加了 id_number 欄位，也不會被自動撈出來送進 LLM。
 *  2. 寫入同樣走白名單（防 mass-assignment）。advisor_id 由設定決定，
 *     不接受呼叫端指定，避免前端把客戶掛到別的理專名下。
 *  3. 錯誤處理絕不把 row 內容寫進 log，只記錄錯誤碼與筆數。
 *  4. 連線不可用時讀取降級為 Fallback 測試資料；
 *     但寫入**不會假裝成功**，會明確標示未持久化。
 * -----------------------------------------------------------------------------
 */

import { config, isSupabaseConfigured } from '../config.js';
import { addDays, toISODate, today } from '../data/dateUtils.js';

/** 允許讀取的核心欄位（PII 欄位會在 anonymizer 層被遮蔽/丟棄） */
const CORE_COLUMNS = [
  'id',
  'name',
  'phone',
  'email',
  'risk_level',
  'total_assets',
  'portfolio',
  'notes',
  'advisor_id',
  'updated_at',
];

/**
 * CRM 工作台擴充欄位（選用）。
 *
 * 這些欄位驅動儀表板、行事曆與提醒中心；資料表若尚未建立，Postgres 會回
 * 42703 undefined_column，屆時 runSelect() 會自動退回只查 CORE_COLUMNS，
 * 畫面改以推導值運作（crmModel.js 負責），不會整段查詢失敗。
 *
 * 對應 DDL 見 README「CRM 擴充欄位」一節。
 */
const CRM_COLUMNS = [
  'occupation',
  'age',
  'family_status',
  'birthday',
  'last_contact',
  'joined_at',
  'tags',
];

const SELECT_COLUMNS = CORE_COLUMNS.join(', ');
const SELECT_COLUMNS_WITH_CRM = [...CORE_COLUMNS, ...CRM_COLUMNS].join(', ');

/** 允許由呼叫端寫入的欄位（advisor_id / id / updated_at 不在此列，由系統決定） */
const INSERTABLE_FIELDS = [
  'name', 'phone', 'email', 'risk_level', 'total_assets', 'portfolio', 'notes',
  'occupation', 'age', 'family_status', 'birthday', 'last_contact', 'tags',
];

/** Postgres：欄位不存在。用於判斷是否該退回核心欄位重試 */
const UNDEFINED_COLUMN = '42703';

/** 擴充欄位確認不存在後就不再重試，避免每次查詢都白跑一輪 */
let crmColumnsAvailable = null;

/** 測試用：重設擴充欄位探測狀態 */
export function resetColumnProbe() {
  crmColumnsAvailable = null;
}

const VALID_RISK_LEVELS = ['RR1', 'RR2', 'RR3', 'RR4', 'RR5'];
const DEFAULT_TIMEOUT_MS = 8000;

/** 同一份程式碼要能在 Node（BFF）與瀏覽器執行，故不可直接碰 process */
const env = (key) => (typeof process !== 'undefined' ? process.env?.[key] : undefined);

/* ============================================================================
 * Supabase Client 初始化
 * ==========================================================================*/

let _clientPromise = null;

/**
 * 由外部注入已建立的 Client（單元測試、或 BFF 已自行建立時使用）。
 * 傳入 null 可強制走 Fallback。
 */
export function setSupabaseClient(client) {
  _clientPromise = Promise.resolve(client ?? null);
}

/**
 * 取得（並快取）Supabase Client。
 * 依序嘗試三種取得方式，全部失敗則回傳 null，由上層降級為 Fallback：
 *   1. 瀏覽器：index.html 以 CDN 載入的 window.supabase（UMD 全域）
 *   2. 套件：npm 安裝的 @supabase/supabase-js（Node / bundler）
 *   3. 皆無 → null
 */
async function getClient() {
  if (_clientPromise) return _clientPromise;

  _clientPromise = (async () => {
    // 瀏覽器優先讀 config；Node 端沿用環境變數
    const url = isSupabaseConfigured ? config.SUPABASE_URL : env('SUPABASE_URL');
    const key = isSupabaseConfigured
      ? config.SUPABASE_ANON_KEY
      : (env('SUPABASE_SERVICE_ROLE_KEY') ?? env('SUPABASE_ANON_KEY'));

    if (!url || !key) return null;

    const options = {
      auth: { persistSession: typeof window !== 'undefined', autoRefreshToken: true },
      global: { headers: { 'x-application-name': 'ai-wealth-crm' } },
    };

    // 1) CDN 全域（瀏覽器）
    const sdk = globalThis.window?.supabase;
    if (sdk?.createClient) return sdk.createClient(url, key, options);

    // 2) npm 套件（Node / bundler）
    try {
      const { createClient } = await import('@supabase/supabase-js');
      return createClient(url, key, options);
    } catch {
      console.warn(
        '[supabaseService] 找不到 Supabase SDK。' +
        '請在 index.html 加入：<script src="https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2"></script>',
      );
      return null;
    }
  })();

  return _clientPromise;
}

/** 為查詢加上逾時上限，避免慢查詢把畫面卡在 Loading */
function withTimeout(promise, ms) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error(`Supabase 逾時 (${ms}ms)`)), ms)),
  ]);
}

/* ============================================================================
 * 讀取
 * ==========================================================================*/

/**
 * 撈取客戶清單。
 *
 * 連線失敗、SDK 未載入、設定未填、或查無資料時，一律回傳 Fallback 測試資料，
 * 並以 `source` 標明來源，讓 UI 能顯示「示範資料」浮水印。
 *
 * @param {object} [options]
 * @param {number} [options.limit=50]
 * @param {string} [options.advisorId]        只撈指定理專名下的客戶（配合 RLS）
 * @param {string} [options.riskLevel]        風險等級篩選，如 'RR4'
 * @param {boolean}[options.allowFallback=true] false 時連線失敗直接 throw
 * @param {number} [options.timeoutMs=8000]
 * @returns {Promise<{ data: object[], source: 'supabase'|'fallback', error: string|null, count: number }>}
 */
export async function getCustomers(options = {}) {
  const {
    limit = config.CUSTOMER_LIMIT,
    advisorId,
    riskLevel,
    allowFallback = true,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;

  const fail = (reason) => {
    if (!allowFallback) throw new Error(`[supabaseService] ${reason}`);
    console.warn(`[supabaseService] ${reason} → 使用 Fallback 測試資料`);
    return {
      data: filterFallback(getFallbackCustomers(), { limit, advisorId, riskLevel }),
      source: 'fallback',
      error: reason,
      count: 0,
    };
  };

  const supabase = await getClient();
  if (!supabase) return fail('Supabase 未設定或 SDK 未載入');

  try {
    const { data, error } = await runSelect(supabase, { limit, advisorId, riskLevel, timeoutMs });

    // 只記錄錯誤碼與訊息，不記錄 data 內容（避免 PII 落入 console/log）
    if (error) return fail(`查詢失敗 (${error.code ?? 'unknown'}): ${error.message}`);
    if (!Array.isArray(data) || data.length === 0) return fail('查無資料');

    return { data: data.map(normalizeCustomer), source: 'supabase', error: null, count: data.length };
  } catch (err) {
    return fail(err.message);
  }
}

/**
 * 執行查詢，並在 CRM 擴充欄位不存在時自動退回核心欄位。
 *
 * 這個降級是刻意的：擴充欄位純粹是 CRM 便利欄位，缺了畫面仍可用推導值運作，
 * 不值得讓整個客戶清單因為 schema 沒跟上而變成錯誤畫面。
 */
async function runSelect(supabase, { limit, advisorId, riskLevel, timeoutMs }) {
  const attempt = async (columns) => {
    let query = supabase
      .from(config.SUPABASE_TABLE)
      .select(columns)
      .order('updated_at', { ascending: false })
      .limit(Math.min(limit, 200));

    if (advisorId) query = query.eq('advisor_id', advisorId);
    if (riskLevel) query = query.eq('risk_level', riskLevel);

    return withTimeout(query, timeoutMs);
  };

  const wantCrm = config.ENABLE_CRM_COLUMNS && crmColumnsAvailable !== false;
  if (!wantCrm) return attempt(SELECT_COLUMNS);

  const result = await attempt(SELECT_COLUMNS_WITH_CRM);
  if (result.error?.code === UNDEFINED_COLUMN) {
    crmColumnsAvailable = false;
    console.warn(
      '[supabaseService] 資料表缺少 CRM 擴充欄位，已退回核心欄位查詢。' +
      'CRM 欄位將改以 notes / portfolio 推導（見 README「CRM 擴充欄位」）。',
    );
    return attempt(SELECT_COLUMNS);
  }

  if (!result.error) crmColumnsAvailable = true;
  return result;
}

/** 舊介面別名，維持既有呼叫端（scripts/demo-pipeline.js）可用 */
export const fetchCustomers = getCustomers;

/* ============================================================================
 * 寫入
 * ==========================================================================*/

/**
 * 新增客戶。
 *
 * 與讀取不同，寫入失敗**不會假裝成功**：無連線時資料只會進到記憶體中的
 * Fallback 陣列（供原型畫面即時反映），並以 source='fallback' 明確標示未持久化。
 *
 * @param {object} customerData
 * @param {string} customerData.name              必填
 * @param {string} [customerData.phone]
 * @param {string} [customerData.email]
 * @param {string} [customerData.risk_level]      RR1 ~ RR5
 * @param {number} [customerData.total_assets]
 * @param {object[]} [customerData.portfolio]
 * @param {object[]|string} [customerData.notes]
 * @returns {Promise<{ data: object|null, source: 'supabase'|'fallback', error: string|null }>}
 */
export async function addCustomer(customerData) {
  const { value: payload, error: invalid } = validateCustomer(customerData);
  if (invalid) return { data: null, source: 'none', error: invalid };

  // advisor_id 由系統指定，不接受呼叫端傳入，避免客戶被掛到別的理專名下
  payload.advisor_id = config.OPERATOR_ID;

  const supabase = await getClient();

  if (!supabase) {
    const record = {
      ...payload,
      id: `LOCAL-${String(FALLBACK_SEED.length + 1).padStart(3, '0')}`,
      __fallback: true,
      updated_at: new Date().toISOString(),
    };
    FALLBACK_SEED.unshift(record);
    console.warn('[supabaseService] 未連線 Supabase，新增客戶僅保存於記憶體，重新整理後即消失');
    return { data: structuredClone(record), source: 'fallback', error: 'Supabase 未設定或 SDK 未載入' };
  }

  try {
    const { data, error } = await withTimeout(
      supabase.from(config.SUPABASE_TABLE).insert(payload).select(SELECT_COLUMNS).single(),
      DEFAULT_TIMEOUT_MS,
    );

    if (error) {
      // 23505 = unique violation，多為手機/Email 重複
      const hint = error.code === '23505' ? '（該客戶可能已存在）' : '';
      return { data: null, source: 'supabase', error: `新增失敗 (${error.code ?? 'unknown'})${hint}: ${error.message}` };
    }
    return { data: normalizeCustomer(data), source: 'supabase', error: null };
  } catch (err) {
    return { data: null, source: 'supabase', error: err.message };
  }
}

/**
 * 寫入前驗證與白名單過濾。
 * @returns {{ value: object|null, error: string|null }}
 */
function validateCustomer(input) {
  if (typeof input !== 'object' || input === null) {
    return { value: null, error: '客戶資料格式不正確' };
  }

  const out = {};
  for (const key of INSERTABLE_FIELDS) {
    if (input[key] !== undefined) out[key] = input[key];
  }

  const name = String(out.name ?? '').trim();
  if (!name) return { value: null, error: '請輸入客戶姓名' };
  if (name.length > 50) return { value: null, error: '客戶姓名過長' };
  out.name = name;

  if (out.phone !== undefined && out.phone !== '') {
    const digits = String(out.phone).replace(/\D/g, '');
    if (digits.length < 8 || digits.length > 15) return { value: null, error: '電話格式不正確' };
    out.phone = String(out.phone).trim();
  } else {
    delete out.phone;
  }

  if (out.email !== undefined && out.email !== '') {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(out.email).trim())) {
      return { value: null, error: 'Email 格式不正確' };
    }
    out.email = String(out.email).trim();
  } else {
    delete out.email;
  }

  if (out.risk_level !== undefined && out.risk_level !== '') {
    const level = String(out.risk_level).toUpperCase();
    if (!VALID_RISK_LEVELS.includes(level)) {
      return { value: null, error: `風險屬性須為 ${VALID_RISK_LEVELS.join(' / ')}` };
    }
    out.risk_level = level;
  } else {
    delete out.risk_level;
  }

  if (out.total_assets !== undefined && out.total_assets !== '') {
    const assets = Number(out.total_assets);
    if (!Number.isFinite(assets) || assets < 0) return { value: null, error: '預估資產須為非負數字' };
    out.total_assets = assets;
  } else {
    delete out.total_assets;
  }

  out.portfolio = Array.isArray(out.portfolio) ? out.portfolio : [];
  if (typeof out.notes === 'string') out.notes = out.notes.trim() ? [out.notes.trim()] : [];
  else if (!Array.isArray(out.notes)) out.notes = [];

  if (out.age !== undefined && out.age !== '') {
    const age = Number(out.age);
    if (!Number.isInteger(age) || age < 0 || age > 120) return { value: null, error: '年齡須為 0–120 的整數' };
    out.age = age;
  } else {
    delete out.age;
  }

  for (const key of ['birthday', 'last_contact']) {
    if (out[key] === undefined || out[key] === '') {
      delete out[key];
      continue;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(out[key]).trim())) {
      return { value: null, error: `${key === 'birthday' ? '生日' : '最近聯絡日'}須為 YYYY-MM-DD 格式` };
    }
    out[key] = String(out[key]).trim();
  }

  for (const key of ['occupation', 'family_status']) {
    if (out[key] === undefined) continue;
    const text = String(out[key]).trim();
    if (!text) delete out[key];
    else if (text.length > 100) return { value: null, error: `${key} 過長` };
    else out[key] = text;
  }

  if (out.tags !== undefined) {
    if (!Array.isArray(out.tags)) delete out.tags;
    else out.tags = out.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 12);
  }

  // 擴充欄位確認不存在時直接剔除，否則 insert 會因 undefined_column 整筆失敗
  if (crmColumnsAvailable === false) {
    for (const key of CRM_COLUMNS) delete out[key];
  }

  return { value: out, error: null };
}

/* ============================================================================
 * 共用
 * ==========================================================================*/

/**
 * 欄位正規化：Supabase 的 jsonb 欄位可能以字串形式回傳，
 * 且 notes 可能為 null，統一整形以免下游需要處理各種型別。
 */
function normalizeCustomer(row) {
  const parseJson = (v, fallback) => {
    if (v == null) return fallback;
    if (typeof v !== 'string') return v;
    try {
      return JSON.parse(v);
    } catch {
      return fallback;
    }
  };

  return {
    ...row,
    total_assets: Number(row.total_assets ?? 0),
    portfolio: parseJson(row.portfolio, []),
    notes: parseJson(row.notes, []),
    tags: parseJson(row.tags, []),
  };
}

function filterFallback(list, { limit, advisorId, riskLevel }) {
  return list
    .filter((c) => (advisorId ? c.advisor_id === advisorId : true))
    .filter((c) => (riskLevel ? c.risk_level === riskLevel : true))
    .slice(0, limit);
}

/* ============================================================================
 * Fallback 測試資料
 * 全為虛構人物與虛構號碼（example.com），用途：離線開發、CI、
 * 以及 Supabase 不可用時維持原型可 Demo。
 * 嚴禁以真實客戶資料充當測試種子。
 *
 * 日期一律以「今天」為基準動態產生（見 dateUtils），因此不論何時開啟，
 * 儀表板都會有到期／生日／久未聯繫的情境可看，不會像寫死日期的原型那樣過期。
 * ==========================================================================*/

/** @returns {object[]} 每次回傳深拷貝，避免呼叫端改動汙染共用種子 */
export function getFallbackCustomers() {
  return structuredClone(FALLBACK_SEED);
}

/** 相對今天第 n 天的 'YYYY-MM-DD' */
const day = (n) => toISODate(addDays(n));
/** 相對今天第 n 天的 timestamptz（updated_at 用） */
const stamp = (n) => `${day(n)}T09:00:00+08:00`;
/** 本月一號 —— 讓「本月新增客戶」的示範情境不會因今天是月初而落到上個月 */
const monthStart = () => {
  const t = today();
  return toISODate(new Date(t.getFullYear(), t.getMonth(), 1));
};

/**
 * 生日：月日取「相對今天第 n 天」，年份回推為出生年份。
 * 直接用未來日期當生日欄位（例如 2026-08-14）雖然功能上可行 ——
 * daysUntilAnniversary 只看月日 —— 但畫面顯示出來會像是打錯字。
 */
const birthOn = (offsetDays, age) => {
  const [year, month, date] = day(offsetDays).split('-');
  return `${Number(year) - age}-${month}-${date}`;
};

const FALLBACK_SEED = [
  {
    id: 'DEMO-001',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '王小明',
    phone: '0912345678',
    email: 'demo.wang@example.com',
    risk_level: 'RR4',
    total_assets: 18_500_000,
    updated_at: stamp(-3),
    occupation: '工程師',
    age: 45,
    family_status: '已婚，育有 2 名子女',
    birthday: birthOn(11, 45),
    last_contact: day(-3),
    joined_at: day(-620),
    tags: ['偏好 ETF', '資產穩定成長', '積極投資'],
    portfolio: [
      { name: '台積電', type: '股票', ratio: 0.35, unrealized_pnl: 420_000, change_pct: 8.4 },
      { name: '00878 高股息 ETF', type: 'ETF', ratio: 0.25, unrealized_pnl: -18_000, change_pct: -0.4 },
      { name: '美元投資級公司債基金', type: '基金', ratio: 0.4, unrealized_pnl: 96_000, maturity: day(38) },
    ],
    notes: [
      { date: day(-80), channel: 'phone', content: '王小明來電詢問降息後的債券配置，提到小明太太反對加碼股票。' },
      { date: day(-3), channel: 'branch', content: '臨櫃辦理定期定額，表示明年有子女留學資金需求約 300 萬。' },
    ],
  },
  {
    id: 'DEMO-002',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '陳美玲',
    phone: '0922333444',
    email: 'demo.chen@example.com',
    risk_level: 'RR2',
    total_assets: 4_200_000,
    updated_at: stamp(-52),
    occupation: '公務員',
    age: 58,
    family_status: '已婚，育有 1 名子女',
    birthday: birthOn(2, 58),
    last_contact: day(-52),
    joined_at: day(-950),
    tags: ['久未聯繫', '保守型', '退休規劃需求'],
    portfolio: [
      { name: '新台幣定存', type: '定存', ratio: 0.6, unrealized_pnl: 0, maturity: day(5) },
      { name: '0050 台灣 50 ETF', type: 'ETF', ratio: 0.4, unrealized_pnl: 88_000, change_pct: 6.2 },
    ],
    notes: [
      { date: day(-105), channel: 'line', content: '陳美玲表示風險承受度低，只想保本，對股票型基金無興趣。' },
      { date: day(-52), channel: 'phone', content: '詢問定存到期後有無比定存高一點但穩健的選項。' },
    ],
  },
  {
    id: 'DEMO-003',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '林建志',
    phone: '0933555777',
    email: 'demo.lin@example.com',
    risk_level: 'RR5',
    total_assets: 62_000_000,
    updated_at: stamp(-44),
    occupation: '科技業高階主管',
    age: 51,
    family_status: '已婚，育有 2 名子女',
    birthday: birthOn(26, 51),
    last_contact: day(-44),
    joined_at: day(-1_400),
    tags: ['高資產客戶', '久未聯繫', 'AI 供應鏈關注'],
    portfolio: [
      { name: '美股科技類股基金', type: '基金', ratio: 0.45, unrealized_pnl: 3_800_000 },
      { name: '00757 費城半導體 ETF', type: 'ETF', ratio: 0.3, unrealized_pnl: 1_250_000, change_pct: 9.1 },
      { name: '新興市場高收益債', type: '基金', ratio: 0.15, unrealized_pnl: -420_000, maturity: day(21) },
      { name: '現金部位', type: '現金', ratio: 0.1, unrealized_pnl: 0 },
    ],
    notes: [
      { date: day(-70), channel: 'meeting', content: '林建志為科技業高階主管，積極型，關注 AI 供應鏈，願承受較高波動。' },
      { date: day(-44), channel: 'phone', content: '對新興市場債部位虧損表達不滿，考慮轉換至美債。' },
    ],
  },
  {
    id: 'DEMO-004',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '張淑芬',
    phone: '0955888999',
    email: 'demo.chang@example.com',
    risk_level: 'RR3',
    total_assets: 9_800_000,
    updated_at: stamp(-19),
    occupation: '藥師',
    age: 57,
    family_status: '已婚',
    birthday: birthOn(0, 57),
    last_contact: day(-19),
    joined_at: day(-800),
    tags: ['三年內退休', '現金流導向', '穩健投資'],
    portfolio: [
      { name: '全球平衡型基金', type: '基金', ratio: 0.5, unrealized_pnl: 210_000, maturity: day(3) },
      { name: '00679B 美債 20 年 ETF', type: 'ETF', ratio: 0.3, unrealized_pnl: -65_000, change_pct: -5.2 },
      { name: '黃金存摺', type: '其他', ratio: 0.2, unrealized_pnl: 340_000 },
    ],
    notes: [
      { date: day(-148), channel: 'branch', content: '張淑芬即將於三年內退休，希望轉為現金流導向配置。' },
      { date: day(-19), channel: 'line', content: '詢問月配息型商品的稅務問題。' },
    ],
  },
  {
    id: 'DEMO-005',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '陳建國',
    phone: '0966123456',
    email: 'demo.kuo@example.com',
    risk_level: 'RR3',
    total_assets: 21_000_000,
    updated_at: stamp(0),
    occupation: '退休人士',
    age: 60,
    family_status: '已婚',
    birthday: birthOn(6, 60),
    last_contact: day(0),
    joined_at: day(-1_100),
    tags: ['定存到期', '保守型', '重視穩定收益'],
    portfolio: [
      { name: '美元定存', type: '定存', ratio: 0.6, unrealized_pnl: 0, maturity: day(0) },
      { name: '全球債券型基金', type: '基金', ratio: 0.4, unrealized_pnl: 125_000 },
    ],
    notes: [
      { date: day(0), channel: 'system', content: '200 萬美元定存今日到期，須聯繫確認續存或轉換。' },
    ],
  },
  {
    id: 'DEMO-006',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '黃雅婷',
    phone: '0977456123',
    email: 'demo.huang@example.com',
    risk_level: 'RR3',
    total_assets: 6_500_000,
    updated_at: stamp(-12),
    occupation: '教師',
    age: 48,
    family_status: '已婚，育有 1 名子女',
    birthday: birthOn(115, 48),
    last_contact: day(-12),
    joined_at: day(-540),
    tags: ['子女教育金需求', '穩健投資'],
    portfolio: [
      { name: '新興市場債券基金', type: '基金', ratio: 0.55, unrealized_pnl: 62_000, maturity: day(5) },
      { name: '0056 元大高股息 ETF', type: 'ETF', ratio: 0.45, unrealized_pnl: 148_000, change_pct: 3.1 },
    ],
    notes: [
      { date: day(-12), channel: 'phone', content: '討論子女教育金規劃方向，希望穩健增值，對高波動商品保留。' },
    ],
  },
  {
    id: 'DEMO-007',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '吳志偉',
    phone: '0988321654',
    email: 'demo.wu@example.com',
    risk_level: 'RR5',
    total_assets: 15_000_000,
    updated_at: stamp(-41),
    occupation: '醫師',
    age: 55,
    family_status: '已婚',
    birthday: birthOn(1, 55),
    last_contact: day(-41),
    joined_at: day(-1_020),
    tags: ['高資產客戶', 'ESG 投資關注', '久未聯繫'],
    portfolio: [
      { name: '00878 國泰永續高股息 ETF', type: 'ETF', ratio: 0.6, unrealized_pnl: 540_000, change_pct: 5.4 },
      { name: 'ESG 主題基金', type: '基金', ratio: 0.4, unrealized_pnl: 96_000 },
    ],
    notes: [
      { date: day(-41), channel: 'meeting', content: '討論 ESG 相關投資標的，興趣濃厚，希望收到相關主題基金資料。' },
    ],
  },
  {
    id: 'DEMO-008',
    __fallback: true,
    advisor_id: 'ADV-01',
    name: '張家豪',
    phone: '0911777888',
    email: 'demo.chang.ch@example.com',
    risk_level: 'RR4',
    total_assets: 5_600_000,
    updated_at: stamp(-7),
    occupation: '軟體工程師',
    age: 33,
    family_status: '未婚',
    birthday: birthOn(58, 33),
    last_contact: day(-7),
    joined_at: monthStart(),
    tags: ['年輕高潛力客戶', 'ETF 追蹤', '本月新增'],
    portfolio: [
      { name: '0056 元大高股息 ETF', type: 'ETF', ratio: 0.7, unrealized_pnl: 204_000, change_pct: 6.8 },
      { name: '活存', type: '現金', ratio: 0.3, unrealized_pnl: 0 },
    ],
    notes: [
      { date: day(-7), channel: 'line', content: '討論 0056 配息狀況，表示滿意，關注被動收入與長期存股。' },
    ],
  },
];
