/**
 * js/config.js
 * -----------------------------------------------------------------------------
 * 純設定檔（不建立任何連線物件）。
 * Supabase Client 的初始化在 js/services/supabaseService.js。
 *
 * ⚠️ 安全告示
 *
 * 1. SUPABASE_ANON_KEY —— 可以放前端，但**前提是 customers 資料表已啟用 RLS**：
 *      alter table customers enable row level security;
 *      create policy "advisor_reads_own" on customers
 *        for select using (advisor_id = auth.jwt() ->> 'advisor_id');
 *    RLS 未開時，這把 key 等同把整張客戶表公開給網際網路。
 *
 * 2. GEMINI_API_KEY —— 放前端等於公開。任何人開 DevTools 就能取走，
 *    且 Google API 金鑰無法限制單一使用者流量。
 *    → 開發/Demo 用 MODE='direct'（請用有額度上限的測試金鑰）。
 *    → 正式環境改 MODE='bff'，由自家後端代理，前端完全不持有金鑰。
 *
 * 3. 真實金鑰不要 commit。正式部署請由伺服器端注入 window.__ENV__。
 * -----------------------------------------------------------------------------
 */

/** 伺服器端注入的設定優先於本檔字面值 */
const injected = globalThis.window?.__ENV__ ?? {};

export const config = Object.freeze({
  /**
   * 'direct' = 瀏覽器直呼 Gemini（金鑰會外洩，僅限開發/Demo）
   * 'bff'    = 呼叫自家後端 BFF_ENDPOINT，由後端完成 mask → Gemini → unmask
   */
  MODE: injected.MODE ?? 'direct',
  BFF_ENDPOINT: injected.BFF_ENDPOINT ?? '/api/insight',

  // --- Supabase ---
  SUPABASE_URL: injected.SUPABASE_URL ?? 'https://YOUR-PROJECT.supabase.co',
  SUPABASE_ANON_KEY: injected.SUPABASE_ANON_KEY ?? 'YOUR-ANON-KEY',
  SUPABASE_TABLE: injected.SUPABASE_TABLE ?? 'customers',

  // --- Gemini ---
  GEMINI_API_KEY: injected.GEMINI_API_KEY ?? '',
  GEMINI_MODEL: injected.GEMINI_MODEL ?? 'gemini-1.5-flash',

  // --- 應用層 ---
  /** 現行登入的理專帳號；正式環境應由 Supabase Auth 的 session 取得，而非寫死 */
  OPERATOR_ID: injected.OPERATOR_ID ?? 'ADV-01',
  AUDIT_SALT: injected.AUDIT_SALT ?? 'local-dev-salt',
  CUSTOMER_LIMIT: injected.CUSTOMER_LIMIT ?? 50,

  // --- CRM 工作台 ---
  /**
   * 是否連帶查詢 CRM 擴充欄位（birthday / last_contact / occupation …）。
   * 資料表若尚未建立這些欄位，supabaseService 會在收到 42703（undefined_column）
   * 後自動退回核心欄位，因此開著也不會讓查詢整段失敗。
   */
  ENABLE_CRM_COLUMNS: injected.ENABLE_CRM_COLUMNS ?? true,

  /** 久未聯繫提醒門檻（天）；使用者可於「設定」頁調整，僅存於瀏覽器 */
  STALE_DAYS: injected.STALE_DAYS ?? 45,

  /**
   * 覆寫「今天」，僅供截圖 / 錄影時凍結畫面用（如 '2026-08-03'）。
   * 留空即使用系統時間 —— 示範資料的日期皆以今天為基準動態產生，
   * 不會像寫死日期的原型那樣隨時間過期。
   */
  DEMO_TODAY: injected.DEMO_TODAY ?? '',

  /** LocalStorage 鍵名（示範用途；正式環境改用 Supabase Auth + 後端資料表） */
  AUTH_STORAGE_KEY: injected.AUTH_STORAGE_KEY ?? 'arm_v2_auth',
  CRM_STORAGE_KEY: injected.CRM_STORAGE_KEY ?? 'arm_v2_crm',
  PREF_STORAGE_KEY: injected.PREF_STORAGE_KEY ?? 'arm_v2_prefs',
});

/** 設定是否已填入真實值（仍是 placeholder 時，supabaseService 會走 Fallback） */
export const isSupabaseConfigured =
  config.SUPABASE_URL.startsWith('https://') &&
  !config.SUPABASE_URL.includes('YOUR-PROJECT') &&
  config.SUPABASE_ANON_KEY !== 'YOUR-ANON-KEY' &&
  config.SUPABASE_ANON_KEY.length > 20;

if (config.MODE === 'direct' && config.GEMINI_API_KEY) {
  console.warn(
    '[config] MODE=direct：Gemini 金鑰已暴露於前端，僅適用開發環境。正式環境請改為 MODE=\'bff\'。',
  );
}
