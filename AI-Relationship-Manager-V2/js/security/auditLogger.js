/**
 * js/security/auditLogger.js
 * -----------------------------------------------------------------------------
 * 稽核軌跡（Audit Trail）
 *
 * 金融業合規要求：任何「還原個資」的動作都必須留存 who / when / what / why。
 * 本模組只記錄「雜湊後的客戶識別碼」，稽核日誌本身不得包含明文 PII。
 * -----------------------------------------------------------------------------
 */

const encoder = new TextEncoder();

/** SHA-256（Web Crypto，Node 18+ 與瀏覽器皆內建） */
async function sha256(input) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', encoder.encode(input));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * @param {object} event
 * @param {'MASK'|'UNMASK'|'LLM_CALL'|'LEAK_BLOCKED'} event.action
 * @param {string} event.operatorId 理專/使用者帳號
 * @param {string} event.customerKey 客戶識別碼（將被雜湊）
 * @param {string} [event.purpose]  處理目的（個資法第 20 條特定目的）
 * @param {object} [event.detail]   不得含明文 PII
 */
export async function audit(event, { salt = '', sink = console } = {}) {
  const entry = {
    ts: new Date().toISOString(),
    action: event.action,
    operator: event.operatorId ?? 'unknown',
    customer_hash: (await sha256(`${salt}:${event.customerKey ?? ''}`)).slice(0, 16),
    purpose: event.purpose ?? 'wealth-advisory',
    detail: event.detail ?? {},
  };
  sink.log(JSON.stringify(entry));
  return entry;
}
