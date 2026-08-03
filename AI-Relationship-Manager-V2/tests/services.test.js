import test from 'node:test';
import assert from 'node:assert/strict';

import { fetchCustomers, getFallbackCustomers } from '../js/services/supabaseService.js';
import { fetchMarketNews, toPromptContext } from '../js/services/newsService.js';
import {
  generateAdvisorInsight,
  AnonymizationRequiredError,
} from '../js/services/geminiService.js';
import { AnonymizationSession, maskCustomerData } from '../js/security/anonymizer.js';

/* ---------------------------------- supabase --------------------------------- */

test('fetchCustomers：無環境變數時退回 Fallback 並標明來源', async () => {
  const res = await fetchCustomers({ limit: 3 });
  assert.equal(res.source, 'fallback');
  assert.ok(res.data.length > 0 && res.data.length <= 3);
  assert.ok(res.error, '應說明退回原因');
});

test('fetchCustomers：allowFallback=false 時直接拋錯', async () => {
  await assert.rejects(() => fetchCustomers({ allowFallback: false }), /supabaseService/);
});

test('fetchCustomers：支援 advisorId / riskLevel 篩選', async () => {
  const res = await fetchCustomers({ advisorId: 'ADV-02' });
  assert.ok(res.data.every((c) => c.advisor_id === 'ADV-02'));

  const rr5 = await fetchCustomers({ riskLevel: 'RR5' });
  assert.ok(rr5.data.every((c) => c.risk_level === 'RR5'));
});

test('Fallback 種子回傳深拷貝，改動不會汙染後續呼叫', () => {
  const a = getFallbackCustomers();
  a[0].name = 'MUTATED';
  assert.notEqual(getFallbackCustomers()[0].name, 'MUTATED');
});

test('Fallback 資料可直接餵給 anonymizer 且通過去識別化', () => {
  const s = new AnonymizationSession();
  for (const c of getFallbackCustomers()) {
    const m = maskCustomerData(c, { session: s });
    assert.match(m.code_name, /^Cust_[A-Z]+$/);
    assert.equal(m.email, undefined);
    assert.ok(!JSON.stringify(m).includes(c.name));
  }
});

/* ----------------------------------- news ------------------------------------ */

test('fetchMarketNews：回傳完整的三大區塊', async () => {
  const news = await fetchMarketNews();
  assert.ok(news.fed.currentRate);
  assert.ok(news.fed.marketExpectation);
  assert.ok(news.indices.some((i) => i.symbol === 'TWII'));
  assert.ok(news.indices.some((i) => i.symbol === 'SPX'));
  assert.ok(news.etfTrends.length >= 3);
  assert.ok(news.headlines.length >= 3);
  assert.equal(news.isMock, true);
});

test('toPromptContext：壓縮為含關鍵段落的文字', async () => {
  const ctx = toPromptContext(await fetchMarketNews());
  for (const section of ['【利率環境】', '【大盤概況】', '【熱門 ETF 趨勢】', '【今日焦點】']) {
    assert.ok(ctx.includes(section), `缺少 ${section}`);
  }
  assert.ok(ctx.length < 2000, 'prompt context 不應過長');
});

/* ---------------------------------- gemini ----------------------------------- */

const maskedFixture = () =>
  maskCustomerData(getFallbackCustomers()[0], { session: new AnonymizationSession() });

test('generateAdvisorInsight：拒絕未去識別化的資料（fail-closed）', async () => {
  await assert.rejects(
    () => generateAdvisorInsight({ name: '王小明', risk_level: 'RR4' }, {}, { mock: true }),
    AnonymizationRequiredError,
  );
});

test('generateAdvisorInsight：即使有 _meta 標記，殘留 PII 欄位仍會被擋下', async () => {
  const tampered = { ...maskedFixture(), phone: '0912345678' };
  await assert.rejects(
    () => generateAdvisorInsight(tampered, {}, { mock: true }),
    /仍含 PII 欄位/,
  );
});

test('generateAdvisorInsight：mock 模式回傳合約規定的三個欄位', async () => {
  const news = await fetchMarketNews();
  const insight = await generateAdvisorInsight(maskedFixture(), news, { mock: true, apiKey: '' });

  assert.equal(typeof insight.talkPoint, 'string');
  assert.equal(typeof insight.recommendedProduct, 'string');
  assert.ok(Array.isArray(insight.script));
  assert.equal(insight.script.length, 3, 'script 必須恰好 3 句');
  assert.equal(insight._source, 'mock');
});

test('generateAdvisorInsight：mock 輸出仍為代號版本，不含真實姓名', async () => {
  const insight = await generateAdvisorInsight(maskedFixture(), await fetchMarketNews(), { mock: true });
  const all = JSON.stringify(insight);
  assert.ok(all.includes('Cust_A'));
  assert.ok(!all.includes('王小明'));
});

test('generateAdvisorInsight：建議需隨風險等級調整', async () => {
  const s = new AnonymizationSession();
  const [rr4, rr2] = getFallbackCustomers();
  const a = await generateAdvisorInsight(maskCustomerData(rr4, { session: s }), {}, { mock: true });
  const b = await generateAdvisorInsight(maskCustomerData(rr2, { session: s }), {}, { mock: true });
  assert.notEqual(a.recommendedProduct, b.recommendedProduct);
});
