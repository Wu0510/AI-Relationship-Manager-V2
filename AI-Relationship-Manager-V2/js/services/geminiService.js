/**
 * js/services/geminiService.js
 * -----------------------------------------------------------------------------
 * Gemini 生成服務 —— 接收「去敏化後的客戶資料」＋「市場新聞」，產出理專行動建議。
 *
 * 合規要點：
 *  1. 只能在後端（BFF）執行。GEMINI_API_KEY 不得出現在前端 bundle。
 *  2. 入口強制檢查 `_meta.anonymized`，未經去識別化的資料一律拒絕送出（Fail-closed）。
 *  3. 本模組刻意「不做」unmask —— 回傳的 script 仍為 Cust_A 代號版本，
 *     還原是呼叫端在顯示前的獨立動作，兩者可分別稽核。
 *  4. 以 responseSchema 強制結構化輸出，避免解析模型自由文字造成的注入面。
 * -----------------------------------------------------------------------------
 */

import { audit } from '../security/auditLogger.js';
import { toPromptContext } from './newsService.js';

/** 同一份程式碼要能在 Node（BFF）與瀏覽器執行，故不可在 top-level 直接碰 process */
const env = (key) => (typeof process !== 'undefined' ? process.env?.[key] : undefined);

const DEFAULT_TIMEOUT_MS = 20_000;

/** 預設值：Node 走環境變數；瀏覽器由 config.js 呼叫 configureGemini() 注入 */
const defaults = {
  apiBase: env('GEMINI_API_BASE') ?? 'https://generativelanguage.googleapis.com',
  model: env('GEMINI_MODEL') ?? 'gemini-1.5-flash',
  apiKey: env('GEMINI_API_KEY') ?? '',
  isProduction: env('NODE_ENV') === 'production',
};

/**
 * 設定模組層級預設值，讓呼叫端不必每次傳金鑰。
 * @param {{apiKey?:string, model?:string, apiBase?:string, isProduction?:boolean}} options
 */
export function configureGemini(options = {}) {
  Object.assign(defaults, Object.fromEntries(
    Object.entries(options).filter(([, v]) => v !== undefined && v !== null && v !== ''),
  ));
}

/** Gemini 結構化輸出 schema —— 由 API 端強制，非僅靠 prompt 拜託模型 */
const RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    talkPoint: { type: 'STRING', description: '今日溝通切入點，一句話，需連結市場事件與該客戶的實際部位' },
    recommendedProduct: { type: 'STRING', description: '建議推薦的商品「類別」，非特定商品代號' },
    script: {
      type: 'ARRAY',
      description: '擬真電話開場白，恰好 3 句',
      items: { type: 'STRING' },
      minItems: 3,
      maxItems: 3,
    },
  },
  required: ['talkPoint', 'recommendedProduct', 'script'],
};

export class AnonymizationRequiredError extends Error {
  constructor(msg) {
    super(`[geminiService] 拒絕送出未去識別化的資料：${msg}`);
    this.name = 'AnonymizationRequiredError';
  }
}

export class GeminiResponseError extends Error {
  constructor(msg, raw) {
    super(`[geminiService] ${msg}`);
    this.name = 'GeminiResponseError';
    this.raw = raw;
  }
}

/* ============================================================================
 * Prompt 組裝
 * ==========================================================================*/

const SYSTEM_INSTRUCTION = `你是台灣某金融機構的資深理財顧問策略助理，協助第一線理專準備當日客戶溝通。

【身分與稱謂】
- 客戶資料已去識別化，一律以代號（如 Cust_A）稱呼，嚴禁臆造或推測真實姓名、電話、Email、地址。
- 若資料中出現 [PHONE_REDACTED]、[EMAIL_REDACTED] 等標記，代表該資訊已依法遮蔽，請直接略過，不要在輸出中提及這些標記，也不要編造內容填補。

【專業要求】
- 建議必須與客戶的 risk_level 相符：RR1-RR2 保守、RR3 穩健、RR4-RR5 積極。切勿向保守型客戶推薦高波動商品。
- 必須同時援引「市場焦點」與「客戶既有 portfolio」，做出有連結性的研判，不要講空泛的場面話。
- recommendedProduct 只給「商品類別」（例：短天期投資級債券基金、月配息平衡型基金），不得指定特定商品代號或保證報酬。

【法遵紅線】
- 不得使用「保證獲利」「穩賺」「零風險」「一定會漲」等字眼。
- 不得預測特定標的的價格數字。
- 語氣專業、親切、不施壓，不得製造急迫感促使客戶倉促決策。`;

function buildUserPrompt(maskedCustomer, marketNews) {
  const marketContext =
    typeof marketNews === 'string' ? marketNews : toPromptContext(marketNews);

  return [
    '【市場焦點】',
    marketContext,
    '',
    '【客戶資料（已去識別化）】',
    JSON.stringify(maskedCustomer, null, 2),
    '',
    '【任務】',
    '請針對這位客戶，產出今日的溝通準備：',
    '1. talkPoint：今日溝通切入點（一句話，需具體連結上述市場事件與該客戶的實際持倉狀況）。',
    '2. recommendedProduct：建議推薦的商品類別（需符合其風險等級）。',
    '3. script：3 句擬真電話開場白，依序為「問候與來電理由」→「市場觀察與其部位的關聯」→「邀請進一步討論」。語氣自然口語，每句 40 字內。',
    '',
    '僅輸出 JSON，不要加上任何說明文字或 markdown 語法。',
  ].join('\n');
}

/* ============================================================================
 * 主要 API
 * ==========================================================================*/

/**
 * 產生理專行動建議。
 *
 * @param {object} maskedCustomer  maskCustomerData() 的輸出（必須含 _meta.anonymized）
 * @param {object|string} marketNews  fetchMarketNews() 的輸出，或已格式化的字串
 * @param {object} [options]
 * @param {string} [options.apiKey]     預設讀 process.env.GEMINI_API_KEY
 * @param {string} [options.model]      預設 gemini-1.5-flash
 * @param {number} [options.temperature=0.7]
 * @param {number} [options.timeoutMs=20000]
 * @param {number} [options.maxRetries=1] JSON 解析失敗時的重試次數
 * @param {string} [options.operatorId]   稽核用：發動此次呼叫的理專帳號
 * @param {boolean}[options.mock]        無金鑰時是否退回模擬結果（正式環境自動關閉）
 * @returns {Promise<{ talkPoint: string, recommendedProduct: string, script: string[], _source: 'gemini'|'mock', _model: string }>}
 */
export async function generateAdvisorInsight(maskedCustomer, marketNews, options = {}) {
  const {
    apiKey = defaults.apiKey,
    model = defaults.model,
    temperature = 0.7,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxRetries = 1,
    operatorId = 'system',
    mock,
  } = options;

  assertAnonymized(maskedCustomer);

  const allowMock = mock ?? !defaults.isProduction;
  if (!apiKey) {
    if (!allowMock) throw new Error('[geminiService] 缺少 GEMINI_API_KEY');
    console.warn('[geminiService] 未設定 GEMINI_API_KEY → 回傳模擬結果');
    return buildMockInsight(maskedCustomer, marketNews);
  }

  const body = {
    systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
    contents: [{ role: 'user', parts: [{ text: buildUserPrompt(maskedCustomer, marketNews) }] }],
    generationConfig: {
      temperature,
      maxOutputTokens: 1024,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
    },
    safetySettings: [],
  };

  let lastError;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const raw = await callGemini({ apiKey, model, body, timeoutMs });
      const insight = validateInsight(parseJsonLoose(raw));

      await audit({
        action: 'LLM_CALL',
        operatorId,
        customerKey: maskedCustomer.code_name,
        detail: { model, attempt, ok: true },
      });

      return { ...insight, _source: 'gemini', _model: model };
    } catch (err) {
      lastError = err;
      if (!(err instanceof GeminiResponseError) || attempt === maxRetries) break;
      console.warn(`[geminiService] 回應格式不符，重試 ${attempt + 1}/${maxRetries}：${err.message}`);
    }
  }

  await audit({
    action: 'LLM_CALL',
    operatorId,
    customerKey: maskedCustomer.code_name,
    detail: { model, ok: false, error: lastError?.name },
  });
  throw lastError;
}

/** 批次處理多位客戶（限制併發，避免觸發供應商速率限制） */
export async function generateAdvisorInsightBatch(maskedCustomers, marketNews, options = {}) {
  const { concurrency = 3, ...rest } = options;
  const results = [];

  for (let i = 0; i < maskedCustomers.length; i += concurrency) {
    const chunk = maskedCustomers.slice(i, i + concurrency);
    const settled = await Promise.allSettled(
      chunk.map((c) => generateAdvisorInsight(c, marketNews, rest)),
    );
    settled.forEach((r, idx) => {
      results.push(
        r.status === 'fulfilled'
          ? { code_name: chunk[idx].code_name, ok: true, insight: r.value }
          : { code_name: chunk[idx].code_name, ok: false, error: r.reason?.message },
      );
    });
  }
  return results;
}

/* ============================================================================
 * 客戶分析（AI 助理頁的六個分析動作）
 * ==========================================================================*/

/** 每個分析動作的任務描述。共用同一組法遵紅線（SYSTEM_INSTRUCTION） */
const ANALYSIS_TASKS = {
  analyze: '綜合研判這位客戶的輪廓：資產規模、風險屬性、既有部位特徵，以及從 notes 看得出的關注點與顧慮。點出下次聯繫最該延續的脈絡。',
  opener: '產出 3 個今日可用的聊天開場方向，每個一句話。必須各自對應一個具體事實（部位漲跌、商品到期、既有話題），不要泛泛的問候。',
  allocation: '分析目前的資產配置：各類型佔比是否失衡、集中度風險在哪、與其風險等級是否相符。給出可執行的調整方向，不指定特定商品代號。',
  risk: '評估這位客戶的風險承受度與現有部位的適配性。若持倉風險高於其 risk_level，必須明確指出這是適合度議題。',
  product: '依風險等級與現有持倉，建議 2-3 個適合介紹的商品「類別」，並各附一句理由。不得指定特定商品代號或保證報酬。',
  followup: '依 notes 中未結案的事項與部位狀況，列出接下來兩週應完成的追蹤動作，含建議時間點。',
};

const ANALYSIS_SCHEMA = {
  type: 'OBJECT',
  properties: {
    text: { type: 'STRING', description: '分析結果，繁體中文，200 字內，可用換行分點' },
    highlights: {
      type: 'ARRAY',
      description: '2-4 個重點短句，供 UI 以列表呈現',
      items: { type: 'STRING' },
    },
  },
  required: ['text'],
};

/**
 * 針對單一客戶執行指定分析動作。
 *
 * 與 generateAdvisorInsight 相同的合規約束：輸入必須是 maskCustomerData() 的輸出，
 * 回傳內容仍為代號版本，呼叫端顯示前需自行 unmaskText()。
 *
 * @param {object} maskedCustomer
 * @param {object|string} marketNews
 * @param {object} options
 * @param {keyof typeof ANALYSIS_TASKS} options.action
 * @returns {Promise<{ text:string, highlights:string[], _source:'gemini'|'mock', _model:string }>}
 */
export async function generateCustomerAnalysis(maskedCustomer, marketNews, options = {}) {
  const {
    action,
    apiKey = defaults.apiKey,
    model = defaults.model,
    temperature = 0.6,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    operatorId = 'system',
    mock,
  } = options;

  assertAnonymized(maskedCustomer);

  const task = ANALYSIS_TASKS[action];
  if (!task) throw new Error(`[geminiService] 未知的分析動作：${action}`);

  if (!apiKey) {
    if (!(mock ?? !defaults.isProduction)) throw new Error('[geminiService] 缺少 GEMINI_API_KEY');
    // 規則式替代方案在 insightEngine.analyzeCustomer()，由 UI 層決定用哪個
    return { text: '', highlights: [], _source: 'mock', _model: 'mock' };
  }

  const userPrompt = [
    '【市場焦點】',
    typeof marketNews === 'string' ? marketNews : toPromptContext(marketNews),
    '',
    '【客戶資料（已去識別化）】',
    JSON.stringify(maskedCustomer, null, 2),
    '',
    '【任務】',
    task,
    '',
    '僅輸出 JSON，不要加上任何說明文字或 markdown 語法。',
  ].join('\n');

  const raw = await callGemini({
    apiKey,
    model,
    timeoutMs,
    body: {
      systemInstruction: { parts: [{ text: SYSTEM_INSTRUCTION }] },
      contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature,
        maxOutputTokens: 800,
        responseMimeType: 'application/json',
        responseSchema: ANALYSIS_SCHEMA,
      },
    },
  });

  const parsed = parseJsonLoose(raw);
  const text = String(parsed.text ?? '').trim();
  if (!text) throw new GeminiResponseError('分析結果為空', parsed);

  await audit({
    action: 'LLM_CALL',
    operatorId,
    customerKey: maskedCustomer.code_name,
    detail: { model, task: action, ok: true },
  });

  return {
    text,
    highlights: Array.isArray(parsed.highlights) ? parsed.highlights.map(String) : [],
    _source: 'gemini',
    _model: model,
  };
}

/* ============================================================================
 * 通話紀錄摘要
 * ==========================================================================*/

const CALL_NOTE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    summary: { type: 'STRING', description: '通話重點摘要，繁體中文 80 字內' },
    needs: {
      type: 'ARRAY',
      description: '歸納出的客戶需求標籤，1-4 個短詞',
      items: { type: 'STRING' },
    },
    reaction: { type: 'STRING', description: '客戶反應，僅能是「正面」「中立」「保留」三者之一' },
    followUp: { type: 'STRING', description: '建議的下一步追蹤動作，一句話' },
  },
  required: ['summary', 'needs', 'reaction', 'followUp'],
};

const CALL_NOTE_INSTRUCTION = `你負責把理專的通話筆記整理成結構化紀錄。

【輸入性質】
- 筆記已經過 PII 清洗，姓名／電話／Email 等已被替換為 [PHONE_REDACTED]、Cust_A 等標記。
- 遇到這些標記請直接沿用或略過，嚴禁臆造真實姓名或聯絡資訊來「補完」句子。

【整理原則】
- summary 只寫筆記中確實出現的內容，不得補充推測。筆記沒提到的需求就不要寫進去。
- reaction 僅能填「正面」「中立」「保留」。無法判斷時填「中立」。
- followUp 必須是理專可執行的具體動作（例：寄送退休試算表），不是「持續關注」這種空話。
- 不得在輸出中加入投資建議或商品推薦，這裡只做紀錄整理。`;

const RESIDUAL_PII_PATTERNS = [
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, 'Email'],
  [/(?<![\d*])(?:\+?886[-\s]?|0)9\d{2}[-\s]?\d{3}[-\s]?\d{3}(?![\d*])/, '手機號碼'],
  [/(?<![A-Za-z0-9])[A-Za-z][12ABCDabcd89]\d{8}(?![A-Za-z0-9])/, '身分證字號'],
];

/**
 * Fail-closed 守門：自由文字送出前必須已經過 scrubFreeText()。
 *
 * 只檢查「明顯格式化的 PII」。中文姓名無法用正則保證攔得到，因此呼叫端仍須
 * 確實呼叫 scrubFreeText() 並傳入 nameVariants —— 這道檢查是安全網，不是替代品。
 */
function assertScrubbed(text, scrubbed) {
  if (scrubbed !== true) {
    throw new AnonymizationRequiredError('自由文字必須先經 scrubFreeText() 清洗，並傳入 scrubbed: true');
  }
  for (const [pattern, label] of RESIDUAL_PII_PATTERNS) {
    if (pattern.test(text)) {
      throw new AnonymizationRequiredError(`清洗後仍偵測到${label}，已中止送出`);
    }
  }
}

/**
 * 將通話原始筆記整理為結構化紀錄。
 *
 * @param {string} scrubbedText 已經過 scrubFreeText() 的筆記內容
 * @param {object} options
 * @param {boolean} options.scrubbed 必須明確傳 true，作為呼叫端的責任宣告
 * @param {string} [options.codeName] 客戶代號，供稽核記錄用
 * @returns {Promise<{ summary:string, needs:string[], reaction:string, followUp:string, _source:'gemini' }>}
 */
export async function summarizeCallNote(scrubbedText, options = {}) {
  const {
    scrubbed,
    codeName = 'unknown',
    apiKey = defaults.apiKey,
    model = defaults.model,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    operatorId = 'system',
  } = options;

  const text = String(scrubbedText ?? '').trim();
  if (!text) throw new Error('[geminiService] 通話內容為空');
  assertScrubbed(text, scrubbed);

  if (!apiKey) throw new Error('[geminiService] 缺少 GEMINI_API_KEY');

  const raw = await callGemini({
    apiKey,
    model,
    timeoutMs,
    body: {
      systemInstruction: { parts: [{ text: CALL_NOTE_INSTRUCTION }] },
      contents: [{ role: 'user', parts: [{ text: `【通話筆記（已清洗）】\n${text}\n\n僅輸出 JSON。` }] }],
      generationConfig: {
        temperature: 0.3, // 紀錄整理要穩定，不需要創意
        maxOutputTokens: 512,
        responseMimeType: 'application/json',
        responseSchema: CALL_NOTE_SCHEMA,
      },
    },
  });

  const parsed = parseJsonLoose(raw);
  const summary = String(parsed.summary ?? '').trim();
  if (!summary) throw new GeminiResponseError('摘要為空', parsed);

  const reaction = ['正面', '中立', '保留'].includes(parsed.reaction) ? parsed.reaction : '中立';
  const needs = Array.isArray(parsed.needs)
    ? parsed.needs.map((n) => String(n).trim()).filter(Boolean).slice(0, 4)
    : [];

  await audit({
    action: 'LLM_CALL',
    operatorId,
    customerKey: codeName,
    detail: { model, task: 'call-note-summary', ok: true },
  });

  return {
    summary,
    needs: needs.length ? needs : ['一般關係維繫'],
    reaction,
    followUp: String(parsed.followUp ?? '').trim(),
    _source: 'gemini',
  };
}

/* ============================================================================
 * 內部：HTTP 呼叫、解析、驗證
 * ==========================================================================*/

async function callGemini({ apiKey, model, body, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch(`${defaults.apiBase}/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
      signal: controller.signal,
    });

    if (!res.ok) {
      // 錯誤訊息可能回帶送出的 prompt 片段，僅取狀態碼與前 300 字避免 PII 大量落入 log
      const detail = (await res.text()).slice(0, 300);
      throw new Error(`Gemini API ${res.status}: ${detail}`);
    }

    const data = await res.json();
    const candidate = data?.candidates?.[0];

    if (candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason)) {
      throw new GeminiResponseError(`生成被中止：${candidate.finishReason}`, data);
    }

    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
    if (!text.trim()) throw new GeminiResponseError('回應內容為空', data);

    return text;
  } catch (err) {
    if (err.name === 'AbortError') throw new Error(`[geminiService] 呼叫逾時 (${timeoutMs}ms)`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** 容錯解析：responseSchema 通常已保證純 JSON，但仍防守模型偶發包上 markdown fence */
function parseJsonLoose(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      try {
        return JSON.parse(cleaned.slice(start, end + 1));
      } catch { /* fall through */ }
    }
    throw new GeminiResponseError('無法解析為 JSON', text.slice(0, 500));
  }
}

function validateInsight(obj) {
  if (typeof obj !== 'object' || obj === null) {
    throw new GeminiResponseError('回應不是物件', obj);
  }

  const talkPoint = String(obj.talkPoint ?? '').trim();
  const recommendedProduct = String(obj.recommendedProduct ?? '').trim();
  let script = obj.script;

  if (typeof script === 'string') {
    script = script.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  }
  if (!Array.isArray(script)) {
    throw new GeminiResponseError('script 欄位不是陣列', obj);
  }
  script = script.map((s) => String(s).trim()).filter(Boolean);

  if (!talkPoint || !recommendedProduct || script.length === 0) {
    throw new GeminiResponseError('必要欄位缺漏', obj);
  }
  // 要求恰好 3 句：多的截斷、少的視為不合格並觸發重試
  if (script.length < 3) throw new GeminiResponseError(`script 僅 ${script.length} 句，需 3 句`, obj);
  script = script.slice(0, 3);

  return { talkPoint, recommendedProduct, script };
}

/** Fail-closed：入口守門，未經去識別化一律不送 */
function assertAnonymized(maskedCustomer) {
  if (typeof maskedCustomer !== 'object' || maskedCustomer === null) {
    throw new AnonymizationRequiredError('客戶資料必須是物件');
  }
  if (maskedCustomer._meta?.anonymized !== true) {
    throw new AnonymizationRequiredError('缺少 _meta.anonymized 標記，請先經過 maskCustomerData()');
  }
  for (const key of ['name', 'phone', 'email', 'address', 'id_number']) {
    if (key in maskedCustomer) {
      throw new AnonymizationRequiredError(`payload 仍含 PII 欄位 "${key}"`);
    }
  }
}

/* ============================================================================
 * 無金鑰時的模擬結果（離線開發 / CI 用）
 * ==========================================================================*/

function buildMockInsight(maskedCustomer, marketNews) {
  const code = maskedCustomer.code_name ?? 'Cust_A';
  const risk = maskedCustomer.risk_level ?? 'RR3';
  const topHolding = maskedCustomer.portfolio?.[0]?.name ?? '現有部位';
  const conservative = ['RR1', 'RR2', 'RR3'].includes(risk);
  const fedLine =
    typeof marketNews === 'object' ? marketNews?.fed?.marketExpectation ?? '降息預期升溫' : '降息預期升溫';

  return {
    talkPoint: `${fedLine}，可從 ${code} 目前的「${topHolding}」部位切入，討論利率環境轉向對其配置的影響。`,
    recommendedProduct: conservative
      ? '中短天期投資級債券基金／月配息平衡型基金'
      : '長天期公債 ETF 搭配科技類股基金的核心衛星配置',
    script: [
      `${code} 您好，我是您的專屬理財顧問，今天想跟您分享一則跟您帳戶有關的市場消息。`,
      `這次聯準會會議後，市場對降息的預期明顯升溫，這對您手上的「${topHolding}」會有些影響。`,
      '想跟您約個 15 分鐘，一起看看目前的配置需不需要微調，您這週方便嗎？',
    ],
    _source: 'mock',
    _model: 'mock',
  };
}
