/**
 * scripts/demo-pipeline.js —— 後端（Node）端到端流程示範
 *
 * 不需 Supabase 與 Gemini 金鑰即可執行：`node scripts/demo-pipeline.js`
 * （supabaseService 退回 Fallback 資料，geminiService 退回模擬結果）
 *
 * 完整管線：
 *   Supabase ─► maskCustomerData ─► verifyNoLeak ─► Gemini ─► unmaskText ─► UI
 *
 * 註：瀏覽器端的 Controller 是 js/app.js，兩者流程相同但執行環境不同。
 */

import {
  AnonymizationSession,
  maskCustomerData,
  unmaskText,
  verifyNoLeak,
  findResidualTokens,
} from '../js/security/anonymizer.js';
import { fetchCustomers } from '../js/services/supabaseService.js';
import { fetchMarketNews } from '../js/services/newsService.js';
import { generateAdvisorInsight } from '../js/services/geminiService.js';

const OPERATOR_ID = 'ADV-01';

async function main() {
  // 1) 取客戶資料（連線失敗自動退回 Fallback）
  const { data: customers, source, count } = await fetchCustomers({ advisorId: OPERATOR_ID, limit: 2 });
  console.log(`\n【1】客戶資料來源：${source}（${customers.length} 筆，DB 回傳 ${count} 筆）`);

  // 2) 取市場焦點
  const news = await fetchMarketNews();
  console.log(`【2】市場資料：${news.asOf}${news.isMock ? '（模擬）' : ''}`);
  console.log(`      ${news.fed.marketExpectation}`);

  // 每個請求開獨立 session，處理完即清除
  const session = new AnonymizationSession();

  for (const customer of customers) {
    console.log(`\n${'='.repeat(70)}`);

    // 3) 去識別化
    const masked = maskCustomerData(customer, { session });
    console.log(`【3】${customer.id} → ${masked.code_name}｜${masked.risk_level}｜電話 ${masked.phone_masked}`);

    // 4) 送出前防線
    const check = verifyNoLeak(masked, customer);
    console.log(`【4】外洩檢查：${check.safe ? '通過' : '不通過 → ' + check.violations.join('; ')}`);
    if (!check.safe) continue;

    // 5) 呼叫 Gemini（輸出仍為代號版本）
    const insight = await generateAdvisorInsight(masked, news, { operatorId: OPERATOR_ID });
    console.log(`【5】生成來源：${insight._source}（${insight._model}）`);
    console.log(`      切入點　：${insight.talkPoint}`);
    console.log(`      建議商品：${insight.recommendedProduct}`);
    insight.script.forEach((line, i) => console.log(`      話術 ${i + 1}　：${line}`));

    // 6) 顯示前才還原
    const display = insight.script.map((line) => unmaskText(line, customer, { session }));
    console.log('【6】還原後（前端顯示）：');
    display.forEach((line, i) => console.log(`      ${i + 1}. ${line}`));
    console.log(`      殘留代號檢查：${JSON.stringify(findResidualTokens(display.join(' ')))}`);
  }

  session.clear();
  console.log(`\n${'='.repeat(70)}\n完成。對照表已清除（session.size = ${session.size}）`);
}

main().catch((err) => {
  console.error('流程失敗：', err.message);
  process.exitCode = 1;
});
