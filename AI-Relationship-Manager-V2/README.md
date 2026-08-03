# AI 理財專員 CRM 工作台 — 去識別化架構

理專每天要決定「該聯絡誰、聊什麼、如何跟進」。這個專案把那三個問題做成一套工作台，
同時滿足金融業導入 LLM 的核心約束：**客戶個資不得離開內網邊界**。

做法是把「判斷」與「生成」分開：

| 環節 | 由誰做 | 為什麼 |
|---|---|---|
| **判斷該聯絡誰** | 本機規則引擎（`insightEngine`） | 排序全客戶名單需要整份資料，不該外送；且每個分數都要能回溯稽核 |
| **生成怎麼說** | Gemini（經去識別化） | 已知要聯絡誰之後，只送單一客戶的去識別化特徵 |
| **查詢既有資料** | 本機檢索（`assistantEngine`） | 自由問答無法界定範圍，全客戶打包外送違反最小化原則 |

未設定金鑰時全站仍可完整操作：AI 生成退回規則式實作，客戶資料退回示範資料，
並在畫面上標示來源。

## 資料流

```
                      ┌─── 本機規則引擎 ────────────────────────┐
                      │  scoreCustomers / collectReminders      │
DB ──► toCrmCustomer ─┤  （零外送，每個建議都附可稽核的理由）    ├─► 儀表板 / 提醒 / 行事曆
                      └────────────────────────────────────────┘
       │
       └─► maskCustomerData() ──► verifyNoLeak() ──► Gemini API
                    │                    │
             （對照表留在              └─ 不通過即中止送出
               記憶體）
                    ▼
              unmaskText()  ◄────── LLM 產出（仍為 Cust_A 代號）
                    │
                    ▼
                前端 UI 顯示
```

## 功能

| 分頁 | 內容 |
|---|---|
| **首頁** | 6 項統計、AI 每日建議、今日待辦、6 個月客戶趨勢、建議聯絡／Follow Up／生日／定存到期／基金到期／部位波動 |
| **客戶管理** | 搜尋（姓名／編號／職業／標籤）、風險屬性篩選、三種排序、電話 need-to-know 揭露、新增客戶 |
| **客戶詳情** | 「今天可以聊什麼」＋ 基本資料／持有商品／互動紀錄／AI 洞察／Follow Up 五個分頁 |
| **行事曆** | 月曆（生日／到期／Follow Up／互動紀錄四類事件）＋ 當日行程面板 |
| **AI 助理** | 六種結構化分析動作，走去識別化管線；附「這次送出了什麼」說明 |
| **提醒中心** | 全部提醒依緊急度排序，可按類別過濾、標記完成 |
| **設定** | 深色模式、久未聯繫門檻、資料來源狀態、清除本機資料 |
| 全站 | 登入閘門、深色模式、浮動助理（本機查詢）、通話紀錄彈窗（AI 整理草稿 → 理專確認 → 儲存） |

## 專案結構

```
├── index.html                    SPA 外殼（Tailwind / FontAwesome / Supabase SDK CDN）
├── js/
│   ├── config.js                 純設定檔（不建立連線物件）
│   ├── main.js                 ★ SPA Controller：登入閘門 + 路由 + 事件分派 + AI 管線串接
│   ├── data/
│   │   ├── dateUtils.js          全站唯一的「今天」來源；相對日期計算
│   │   └── crmModel.js         ★ Supabase 資料列 → CRM 視圖模型（推導值一律登記在 derived）
│   ├── security/
│   │   ├── anonymizer.js       ★ 去識別化核心（mask / unmask / 洩漏檢查）
│   │   └── auditLogger.js        稽核軌跡（客戶識別碼雜湊後記錄）
│   ├── services/
│   │   ├── supabaseService.js    getCustomers / addCustomer（連線失敗自動 Fallback）
│   │   ├── newsService.js        市場焦點（目前為 mock）
│   │   ├── geminiService.js      LLM 生成：話術劇本 / 客戶分析 / 通話摘要（強制 JSON schema）
│   │   ├── insightEngine.js    ★ 規則式建議引擎（評分、提醒分類、規則式 AI 降級實作）
│   │   ├── assistantEngine.js    浮動助理的本機檢索問答
│   │   ├── calendarService.js    月曆格與事件組裝
│   │   ├── crmStore.js           Follow Up / 待辦 / 通話紀錄（localStorage，原型級）
│   │   ├── prefsStore.js         主題與提醒門檻偏好
│   │   └── authService.js        模擬登入（**非**身分驗證）
│   ├── views/                    純字串渲染，事件以 data-action 交回 main.js
│   │   ├── dashboard.js  customers.js  customerDetail.js
│   │   ├── calendar.js   reminders.js  aiAssistant.js
│   │   └── settings.js   login.js
│   └── components/               vanilla ES Modules + Tailwind
│       ├── domUtils.js           跳脫（html``）、格式化、風險徽章
│       ├── styles.js             共用 class 語彙（含 dark: 變體）
│       ├── theme.js              深色模式（class 策略）
│       ├── toast.js              操作結果提示
│       ├── customerModal.js      客戶彈窗 + AI 話術劇本
│       ├── callLogModal.js       通話紀錄 + AI 整理草稿
│       ├── assistantPanel.js     浮動助理
│       └── customerList.js       表格式清單（views/customers.js 為現行實作，此檔未使用）
├── scripts/demo-pipeline.js      後端（Node）端到端流程示範
├── tests/                        106 項測試
├── .env.example
└── package.json
```

## 快速開始

```bash
npm install
npm run dev         # 靜態伺服器 → http://localhost:5173
npm start           # 後端（Node）流程示範，不需任何金鑰
npm test            # 106 項測試（含 jsdom 端到端與登入閘門測試）
```

示範帳號 `rm@bank.com` / `password123`，或按「一鍵使用示範帳號登入」。

## 設定（js/config.js）

```js
window.__ENV__ = {                    // 建議由伺服器端注入，勿把真實金鑰 commit
  MODE: 'bff',                        // 'direct' | 'bff'
  SUPABASE_URL: 'https://xxxx.supabase.co',
  SUPABASE_ANON_KEY: '...',
  OPERATOR_ID: 'ADV-01',
  STALE_DAYS: 45,                     // 久未聯繫提醒門檻（使用者可於設定頁調整）
  ENABLE_CRM_COLUMNS: true,           // 是否查詢 CRM 擴充欄位
  DEMO_TODAY: '',                     // 凍結「今天」，僅供截圖／錄影
};
```

| 模式 | 行為 | 適用 |
|---|---|---|
| `direct` | 瀏覽器直呼 Gemini，`GEMINI_API_KEY` 存在前端 | 開發 / Demo |
| `bff` | 呼叫 `BFF_ENDPOINT`，由後端完成 mask → Gemini → unmask | **正式環境** |

> ⚠️ **`GEMINI_API_KEY` 放前端等於公開** —— 任何人開 DevTools 就能取走，且 Google API 金鑰無法限制單一使用者流量。`direct` 模式請只搭配有額度上限的測試金鑰。
>
> ⚠️ **`SUPABASE_ANON_KEY` 可以放前端，但前提是 RLS 已啟用**：
> ```sql
> alter table customers enable row level security;
> create policy "advisor_reads_own" on customers
>   for select using (advisor_id = auth.jwt() ->> 'advisor_id');
> ```
> RLS 未開時，這把 key 等同把整張客戶表公開。

## 資料表

### 核心欄位（必要）

`id` / `name` / `phone` / `email` / `risk_level` / `total_assets` / `portfolio` /
`notes` / `advisor_id` / `updated_at`

`portfolio` 為 jsonb 陣列，每筆可含 `{ name, type, ratio, amount, unrealized_pnl, change_pct, maturity }`。
`type` 與 `change_pct` 缺漏時由 `crmModel` 推導（名稱關鍵詞、未實現損益反推報酬率），
推導結果會標記在 `derived` 供 UI 顯示「※ 推導值」。

### CRM 擴充欄位（選用）

驅動儀表板、行事曆與提醒中心。**沒有這些欄位也能跑** —— 查詢收到
`42703 undefined_column` 時會自動退回核心欄位，並改以推導值運作（例如
「最近聯絡日」取 `notes` 最後一筆的日期）。

```sql
alter table customers
  add column occupation    text,
  add column age           integer,
  add column family_status text,
  add column birthday      date,
  add column last_contact  date,
  add column joined_at     date,
  add column tags          jsonb default '[]'::jsonb;
```

### 尚未落地的資料表

Follow Up、今日待辦、通話紀錄目前存在 **localStorage**，屬原型級持久化。
`crmStore.js` 一律回報 `persistent` 狀態，UI 會顯示「僅存於本機」警示。

正式環境必須改為後端資料表（`crmStore.js` 檔頭附 DDL 範例），原因：

1. **通話紀錄含客戶談話內容，屬個人資料。** localStorage 未加密、同源
   JavaScript（含瀏覽器擴充套件）皆可讀取，且無法遠端撤銷。
2. 換一台電腦或清快取就會消失 —— 對客戶的承諾追蹤不能建立在這上面。
3. 沒有稽核軌跡與備份。

## 服務層 API

| 模組 | 函式 | 說明 |
|---|---|---|
| `supabaseService` | `getCustomers(opts)` | 回傳 `{ data, source, error, count }`；`source` 為 `'supabase'` 或 `'fallback'` |
| | `addCustomer(data)` | 白名單欄位 + 驗證後寫入；無連線時**不假裝成功** |
| | `getFallbackCustomers()` | 8 筆虛構客戶，日期以「今天」為基準動態產生，示範情境不會過期 |
| `crmModel` | `toCrmCustomer(row, opts)` | 補上 `products` / `lastContact` / `autoTags` / `derived` |
| | `buildTimeline(customer, logs)` | 合併 DB `notes` 與本機通話紀錄，保留 `source` 標記 |
| | `allocationByType(customer)` | 依商品類型彙總金額與佔比 |
| `insightEngine` | `scoreCustomers(...)` | 今日聯絡優先序，附 `reasons[]` |
| | `collectReminders(...)` | 生日／定存／基金／波動／久未聯繫／Follow Up 分類 |
| | `dashboardStats(...)` `growthTrend(...)` | 儀表板彙總 |
| | `analyzeCustomer(c, action)` | 規則式分析（LLM 不可用時的降級路徑） |
| | `summarizeCallNote(text)` | 規則式通話摘要 |
| | `buildTalkingPoints(...)` | 「今天可以聊什麼」 |
| `newsService` | `fetchMarketNews(opts)` | 美聯儲利率、6 項大盤指數、5 檔熱門 ETF、今日焦點 |
| `geminiService` | `generateAdvisorInsight(...)` | `{ talkPoint, recommendedProduct, script[3] }` |
| | `generateCustomerAnalysis(...)` | 六種分析動作，`{ text, highlights[] }` |
| | `summarizeCallNote(text, opts)` | 通話筆記 → `{ summary, needs[], reaction, followUp }`；**必須傳 `scrubbed: true`** |
| `assistantEngine` | `answerQuestion(q, ctx)` | 本機檢索問答，零外送 |
| `calendarService` | `buildCalendarDays(y, m)` `buildCalendarEvents({...})` | 月曆格與事件對照表 |

### 服務層的降級策略

各模組都能在「沒有任何外部相依」的情況下跑完整流程，且一律標明資料來源：

| 情況 | 行為 | 標記 |
|---|---|---|
| 無 Supabase 設定／連線失敗／查無資料 | 回傳 8 筆虛構客戶 | `source: 'fallback'` |
| 資料表缺 CRM 擴充欄位 | 退回核心欄位，改用推導值 | `customer.derived[]` |
| 市場資料 | 目前一律為模擬資料 | `isMock: true` |
| 無 `GEMINI_API_KEY`（非 production） | AI 生成走 `insightEngine` 規則式實作 | `source: 'rule-based'` |
| localStorage 不可用 | 工作事項降級為記憶體 | `store.persistent === false` |

上層 UI **必須**依這些標記顯示浮水印 —— 理專拿著被誤認為真實的示範數字打電話給客戶，
是這個專案最需要避免的失效模式。首頁橫幅與設定頁的「資料來源狀態」就是為此存在。

## anonymizer.js API

| 函式 | 說明 |
|---|---|
| `maskCustomerData(customer, opts)` | 產出可安全送往 LLM 的 payload。**回傳物件本身不含任何真實 PII** |
| `unmaskText(text, customer, opts)` | 將 `Cust_A` 還原為真實姓名 |
| `maskPhone(raw)` | `0912345678` → `0912-***-***` |
| `scrubFreeText(text, opts)` | 自由文字 PII 清洗（可獨立使用） |
| `verifyNoLeak(masked, customer)` | 送出前最後防線，回傳 `{ safe, violations }` |
| `findResidualTokens(text)` | 找出 UI 顯示前未還原的代號 |
| `AnonymizationSession` | 代號 ⇄ 真值對照表；**建議每個請求 new 一個，用畢 `clear()`** |

### 設計要點

1. **Allowlist 而非 blacklist** — 只有 `risk_level` / `total_assets` / `portfolio` / `notes` 會通過。上游 schema 新增欄位不會造成靜默外洩。
2. **對照表不隨 payload 外送** — 真實值只存在 `AnonymizationSession` 記憶體中，`JSON.stringify(masked)` 依設計即為安全。
3. **notes 是最大破口** — 自由文字會掃描並清洗內嵌的姓名／電話／Email／身分證／信用卡（Luhn 驗證）／銀行帳號／地址／生日。
4. **誤判方向偏保守** — 寧可多遮（例：「小明太太」→「Cust_A太太」），不可漏遮。
5. **最小揭露** — `unmaskText` 預設只還原姓名；電話需顯式傳 `revealContact: true`。

## 前端安全設計

- **XSS 防護**：`domUtils.js` 的 `` html`` `` 標籤模板會自動跳脫所有插值。這不是形式主義 —— 客戶 `notes` 與 LLM 輸出都是不可信輸入，被 prompt injection 誘導輸出 `<img onerror>` 是實際存在的攻擊路徑。需輸出原始 HTML 必須顯式呼叫 `raw()`，讓風險點可被 grep。
- **電話 need-to-know 揭露**：清單、詳情、彈窗的電話預設遮蔽，點「顯示」才揭露並寫入稽核軌跡。理專有正當業務需要看號碼，但「整頁攤開」在截圖外流情境下風險過高。
- **請求競態防護**：彈窗與 AI 助理皆以 `requestId` 作廢過期回應，切換客戶或關閉彈窗時，前一次的慢回應不會覆蓋畫面。
- **登入閘門**：未登入時不渲染工作台，也**不發出任何客戶資料請求**。前端登入擋不住有心人（真正的防線是 RLS），但「未登入就先把整份名單抓進記憶體」是可以避免的。
- **登出即清記憶體**：登出會清掉 `state.customers` 與 `AnonymizationSession` 對照表，不只是把畫面藏起來。
- **無障礙**：彈窗 `role="dialog"` + focus trap + ESC 關閉 + 焦點還原。

## 通話紀錄的 AI 整理

全站最敏感的一條路徑 —— 原始筆記是自由文字，最可能夾帶客戶與第三人的姓名、電話：

```
理專輸入原始筆記
   ↓  scrubFreeText（帶入該客戶的姓名變體）
   ↓  geminiService.summarizeCallNote（入口再驗一次殘留 PII，不通過即中止）
   ↓  Gemini（responseSchema 強制結構化）
   ↓  unmaskText 還原代號
可編輯的 AI 草稿  ──►  理專確認／修改  ──►  儲存
```

中間刻意保留「可編輯草稿」這一步：模型會誤讀，也可能漏掉重點。直接把生成結果寫進
客戶紀錄，等於讓錯誤的需求標籤影響後續所有推薦。設計原則是**AI 提草稿、理專簽名**。

任何一步不通過就整段不送，改用本機規則式摘要 —— LLM 不可用不該讓理專無法記錄通話。

## 合規注意事項

- **`unmaskText` 應在 BFF/後端執行。** 若在瀏覽器還原，真實姓名與對照表必須下發前端，遮蔽就只擋得住 Gemini、擋不住前端與瀏覽器擴充套件。
- **`GEMINI_API_KEY` 與 `SUPABASE_SERVICE_ROLE_KEY` 不得打包進前端 bundle。** service_role key 會繞過 RLS，落入前端等同全表外洩。
- **`geminiService` 是 fail-closed 的。** 客戶資料入口檢查 `_meta.anonymized` 與殘留 PII 欄位；自由文字入口要求呼叫端明示 `scrubbed: true` 並再掃一次格式化 PII。
- **模擬市場資料嚴禁進入正式環境。** LLM 引用的行情數字必須來自可稽核資料源，並於 UI 標示資料時間與免責聲明。
- **登入為前端模擬，不是身分驗證。** 正式環境須改用 Supabase Auth 或企業 SSO，且 `advisor_id` 取自已驗證的 JWT，而非前端可改的 `config.OPERATOR_ID`。
- 本模組屬**規則式（rule-based）**去識別化，對「非結構化中文姓名」無法保證 100% 召回率。正式上線前建議：
  - 以真實對話樣本做紅隊測試，量化漏遮率；
  - 於閘道層再加一道 DLP 掃描；
  - 與供應商簽署不使用資料訓練模型（no-training / zero-retention）條款；
  - 依《個資法》第 27 條與金管會〈金融機構運用新興科技作業規範〉留存處理目的與稽核軌跡。
- 已知限制：第三人姓名僅以「百家姓＋稱謂」啟發式偵測，無稱謂的人名（如純「淑芬」）不會被攔截；如需更高保證，應在 `maskCustomerData` 的 `aliases` 參數傳入已知關係人姓名。
