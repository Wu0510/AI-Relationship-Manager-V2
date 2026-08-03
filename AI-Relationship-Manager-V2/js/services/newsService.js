/**
 * js/services/newsService.js
 * -----------------------------------------------------------------------------
 * 市場焦點資料源
 *
 * 目前為「模擬資料（mock）」，介面已按真實情境設計，
 * 未來接上真實來源（Alpha Vantage / FinMind / 券商 API / RSS）時，
 * 只需替換 fetchMarketNews() 內部實作，下游 geminiService 不需改動。
 *
 * ⚠️ 合規提醒：LLM 生成的投資建議若引用行情數字，該數字必須來自可稽核的資料源，
 *    並在 UI 上標示資料時間與免責聲明。模擬資料嚴禁進入正式環境。
 * -----------------------------------------------------------------------------
 */

/** 資料是否為模擬 —— 上層應據此在 UI 顯示浮水印 */
export const IS_MOCK = true;

/**
 * 取得當日財經與大盤焦點。
 *
 * @param {object} [options]
 * @param {string} [options.date] ISO 日期字串，預設今日
 * @param {'zh-TW'} [options.locale]
 * @returns {Promise<MarketNews>}
 */
export async function fetchMarketNews(options = {}) {
  const { date = new Date().toISOString().slice(0, 10) } = options;

  // 模擬網路延遲，讓上層的 loading 狀態在開發階段就能被驗證
  await new Promise((r) => setTimeout(r, 120));

  /** @type {MarketNews} */
  const news = {
    asOf: `${date}T08:30:00+08:00`,
    source: 'mock',
    isMock: IS_MOCK,

    // === 美聯儲 / 利率環境 ===
    fed: {
      currentRate: '4.00% - 4.25%',
      lastAction: '2026-07-29 FOMC 維持利率不變',
      nextMeeting: '2026-09-16',
      marketExpectation: '市場定價 9 月降息 1 碼機率約 68%，年底前累計降息 2 碼',
      dotPlotSignal: '點陣圖中位數顯示 2026 年底政策利率降至 3.50% - 3.75%',
      commentary:
        '主席談話重申通膨回落趨勢確立但服務業物價仍具僵固性，強調將依數據逐次會議決策；' +
        '市場解讀偏鴿，10 年期美債殖利率回落至 3.92%。',
    },

    // === 大盤指數 ===
    indices: [
      { symbol: 'TWII', name: '台股加權指數', close: 24_180.55, changePct: +0.82, note: '電子權值領漲，成交量 4,120 億元' },
      { symbol: 'SPX', name: 'S&P 500', close: 6_412.30, changePct: +0.45, note: '創歷史新高，受降息預期與財報優於預期帶動' },
      { symbol: 'IXIC', name: 'NASDAQ', close: 21_845.12, changePct: +0.91, note: 'AI 硬體族群續強' },
      { symbol: 'SOX', name: '費城半導體指數', close: 6_980.44, changePct: +1.35, note: '先進封裝與 HBM 供應鏈同步走揚' },
      { symbol: 'US10Y', name: '美國 10 年期公債殖利率', close: 3.92, changePct: -0.04, unit: '%', note: '殖利率下行，長天期債價回升' },
      { symbol: 'USDTWD', name: '美元兌新台幣', close: 30.42, changePct: -0.18, note: '外資淨匯入，台幣小幅升值' },
    ],

    // === 熱門 ETF 趨勢 ===
    etfTrends: [
      {
        symbol: '0050',
        name: '元大台灣 50',
        trend: 'up',
        changePct: +0.88,
        flow: '近一週淨申購 12.4 億元',
        insight: '受惠權值股走強，散戶定期定額續增，適合作為核心配置。',
      },
      {
        symbol: '00878',
        name: '國泰永續高股息',
        trend: 'flat',
        changePct: +0.12,
        flow: '近一週淨申購 6.1 億元',
        insight: '除息行情後表現平穩，殖利率題材在降息環境下相對吸引保守型投資人。',
      },
      {
        symbol: '00679B',
        name: '元大美債 20 年',
        trend: 'up',
        changePct: +0.74,
        flow: '近一週淨申購 18.9 億元',
        insight: '降息預期升溫推動長天期債價，為本週資金流入最顯著的固定收益 ETF。',
      },
      {
        symbol: '00757',
        name: '統一 FANG+',
        trend: 'up',
        changePct: +1.52,
        flow: '近一週淨申購 9.3 億元',
        insight: '波動度高，僅適合 RR5 等級以上且能承受回檔的客戶。',
      },
      {
        symbol: '00929',
        name: '復華台灣科技優息',
        trend: 'down',
        changePct: -0.35,
        flow: '近一週淨贖回 2.7 億元',
        insight: '月配息熱度降溫，部分資金轉向債券 ETF。',
      },
    ],

    // === 今日焦點標題 ===
    headlines: [
      { title: 'FOMC 按兵不動，鮑爾釋出 9 月可能降息訊號', category: '總體經濟', impact: 'high' },
      { title: '台積電法說釋出先進製程擴產計畫，供應鏈同步受惠', category: '台股', impact: 'high' },
      { title: '美國 7 月非農就業 14.2 萬人，略低於市場預期', category: '總體經濟', impact: 'medium' },
      { title: '債券 ETF 連四週淨流入，長天期需求最旺', category: '固定收益', impact: 'medium' },
      { title: '外資單日買超台股 186 億元，回補電子權值', category: '資金流向', impact: 'medium' },
    ],

    disclaimer: '本資料僅供參考，不構成投資建議。投資有風險，過往績效不代表未來表現。',
  };

  return news;
}

/**
 * 將完整市場資料壓縮為適合放入 LLM prompt 的精簡文字。
 * 直接把整包 JSON 丟給模型會浪費 token 且稀釋重點，因此另外提供此格式化函式。
 *
 * @param {MarketNews} news
 * @returns {string}
 */
export function toPromptContext(news) {
  if (!news) return '（無市場資料）';

  const indices = news.indices
    .map((i) => `${i.name} ${i.close}${i.unit ?? ''}（${i.changePct >= 0 ? '+' : ''}${i.changePct}%）`)
    .join('、');

  const etfs = news.etfTrends
    .map((e) => `${e.symbol} ${e.name}：${e.trend === 'up' ? '走揚' : e.trend === 'down' ? '走弱' : '持平'}，${e.insight}`)
    .join('\n  - ');

  const headlines = news.headlines.map((h) => `[${h.category}] ${h.title}`).join('\n  - ');

  return [
    `資料時間：${news.asOf}`,
    '',
    '【利率環境】',
    `  現行政策利率 ${news.fed.currentRate}；${news.fed.lastAction}`,
    `  ${news.fed.marketExpectation}`,
    `  ${news.fed.commentary}`,
    '',
    '【大盤概況】',
    `  ${indices}`,
    '',
    '【熱門 ETF 趨勢】',
    `  - ${etfs}`,
    '',
    '【今日焦點】',
    `  - ${headlines}`,
  ].join('\n');
}

/**
 * @typedef {object} MarketNews
 * @property {string} asOf
 * @property {string} source
 * @property {boolean} isMock
 * @property {object} fed
 * @property {Array<{symbol:string,name:string,close:number,changePct:number,unit?:string,note?:string}>} indices
 * @property {Array<{symbol:string,name:string,trend:'up'|'down'|'flat',changePct:number,flow:string,insight:string}>} etfTrends
 * @property {Array<{title:string,category:string,impact:'high'|'medium'|'low'}>} headlines
 * @property {string} disclaimer
 */
