/**
 * CRM 層單元測試：日期工具、視圖模型推導、建議引擎、行事曆、工作事項 store、
 * 助理問答引擎、模擬登入。
 *
 * 這些模組是「今天該聯絡誰」的判斷依據 —— 算錯的後果是理專漏掉客戶的到期商品，
 * 因此邊界條件（今日到期、剛好等於門檻、跨年生日）都必須有測試釘住。
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  toISODate, addDays, daysUntil, daysSince, relativeDay, daysUntilAnniversary,
  isSameMonth, today, parseDate,
} from '../js/data/dateUtils.js';
import { toCrmCustomer, toCrmCustomers, buildTimeline, allocationByType, inferProductType, investmentStyle } from '../js/data/crmModel.js';
import {
  scoreCustomers, collectReminders, dashboardStats, dailyBrief, urgencyOf,
  analyzeCustomer, summarizeCallNote, buildTalkingPoints, growthTrend,
} from '../js/services/insightEngine.js';
import { buildCalendarDays, buildCalendarEvents } from '../js/services/calendarService.js';
import { createCrmStore } from '../js/services/crmStore.js';
import { answerQuestion } from '../js/services/assistantEngine.js';
import { login, DEMO_ACCOUNT } from '../js/services/authService.js';
import { getFallbackCustomers } from '../js/services/supabaseService.js';
import { flattenReminders } from '../js/views/reminders.js';
import { applyFilter } from '../js/views/customers.js';

const day = (n) => toISODate(addDays(n));

/* ================================ dateUtils ================================ */

test('dateUtils：daysUntil / daysSince 以整日為單位且方向正確', () => {
  assert.equal(daysUntil(day(0)), 0);
  assert.equal(daysUntil(day(7)), 7);
  assert.equal(daysUntil(day(-3)), -3);
  assert.equal(daysSince(day(-3)), 3);
  assert.equal(daysUntil('not-a-date'), null);
  assert.equal(daysUntil(null), null);
});

test('dateUtils：parseDate 以本地午夜為基準，不受時區位移影響', () => {
  const d = parseDate('2026-08-03');
  assert.equal(d.getFullYear(), 2026);
  assert.equal(d.getMonth(), 7);
  assert.equal(d.getDate(), 3);
  assert.equal(d.getHours(), 0);
});

test('dateUtils：relativeDay 的中文描述', () => {
  assert.equal(relativeDay(0), '今天');
  assert.equal(relativeDay(1), '明天');
  assert.equal(relativeDay(-1), '昨天');
  assert.equal(relativeDay(5), '5 天後');
  assert.equal(relativeDay(-9), '9 天前');
});

test('dateUtils：生日以「下一次」計算，不會因出生年份變成負數', () => {
  const base = today();
  const birthday = `1980-${String(base.getMonth() + 1).padStart(2, '0')}-${String(base.getDate()).padStart(2, '0')}`;
  assert.equal(daysUntilAnniversary(birthday), 0, '今天生日');

  const yesterday = addDays(-1);
  const passed = `1975-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
  const d = daysUntilAnniversary(passed);
  assert.ok(d > 300, `已過的生日應算到明年，得到 ${d}`);
});

test('dateUtils：isSameMonth', () => {
  assert.equal(isSameMonth(day(0)), true);
  assert.equal(isSameMonth('1999-01-01'), false);
});

/* ================================= crmModel ================================ */

test('crmModel：portfolio 換算為金額制持有商品', () => {
  const c = toCrmCustomer({
    id: 'X1', name: '測試', risk_level: 'RR3', total_assets: 10_000_000,
    portfolio: [{ name: '新台幣定存', type: '定存', ratio: 0.6, unrealized_pnl: 0, maturity: day(3) }],
    notes: [],
  });

  assert.equal(c.products.length, 1);
  assert.equal(c.products[0].amount, 6_000_000);
  assert.equal(c.products[0].type, '定存');
  assert.ok(c.derived.includes('productAmount'), '金額為推導值，需登記在 derived');
});

test('crmModel：缺 last_contact 時由 notes 最後一筆推導並標記', () => {
  const c = toCrmCustomer({
    id: 'X2', name: '測試', total_assets: 0, portfolio: [],
    notes: [{ date: day(-30), content: 'a' }, { date: day(-5), content: 'b' }],
  });

  assert.equal(c.lastContact, day(-5), '應取最新的一筆');
  assert.equal(c.daysSinceContact, 5);
  assert.ok(c.derived.includes('lastContact'));
});

test('crmModel：有 last_contact 欄位時優先採用，且不標記為推導', () => {
  const c = toCrmCustomer({
    id: 'X3', name: '測試', total_assets: 0, portfolio: [],
    last_contact: day(-2), notes: [{ date: day(-40), content: 'a' }],
  });

  assert.equal(c.lastContact, day(-2));
  assert.equal(c.derived.includes('lastContact'), false);
});

test('crmModel：自動標籤依規則產生，且與手動 tags 分開', () => {
  const c = toCrmCustomer({
    id: 'X4', name: '測試', risk_level: 'RR2', total_assets: 40_000_000,
    tags: ['理專手填標籤'],
    last_contact: day(-60),
    portfolio: [{ name: '定存', type: '定存', ratio: 1, unrealized_pnl: 0, maturity: day(0) }],
    notes: [],
  }, { staleDays: 45 });

  assert.deepEqual(c.tags, ['理專手填標籤']);
  assert.ok(c.autoTags.includes('久未聯繫'));
  assert.ok(c.autoTags.includes('定存到期'));
  assert.ok(c.autoTags.includes('高資產客戶'));
});

test('crmModel：staleDays 門檻邊界（剛好等於門檻要算久未聯繫）', () => {
  const build = (staleDays) => toCrmCustomer(
    { id: 'X5', name: '測試', total_assets: 0, portfolio: [], notes: [], last_contact: day(-45) },
    { staleDays },
  );
  assert.ok(build(45).autoTags.includes('久未聯繫'));
  assert.equal(build(46).autoTags.includes('久未聯繫'), false);
});

test('crmModel：inferProductType 依名稱推斷', () => {
  assert.equal(inferProductType('一年期定存'), '定存');
  assert.equal(inferProductType('0050 台灣 50 ETF'), 'ETF');
  assert.equal(inferProductType('全球平衡型基金'), '基金');
  assert.equal(inferProductType('黃金存摺'), '其他');
  assert.equal(inferProductType('活存'), '現金');
});

test('crmModel：investmentStyle 對應風險等級', () => {
  assert.equal(investmentStyle('RR1'), '保守型');
  assert.equal(investmentStyle('RR3'), '穩健型');
  assert.equal(investmentStyle('RR5'), '積極型');
  assert.equal(investmentStyle(undefined), '未評估');
});

test('crmModel：buildTimeline 合併 notes 與本機紀錄並標示來源', () => {
  const c = toCrmCustomer({
    id: 'X6', name: '測試', total_assets: 0, portfolio: [],
    notes: [{ date: day(-10), channel: 'phone', content: '舊紀錄' }],
  });
  const timeline = buildTimeline(c, [{ id: 'L1', customerId: 'X6', date: day(-1), content: '新紀錄' }]);

  assert.equal(timeline.length, 2);
  assert.equal(timeline[0].content, '新紀錄', '應依日期新到舊');
  assert.equal(timeline[0].source, 'local');
  assert.equal(timeline[1].source, 'db');
});

test('crmModel：allocationByType 依類型彙總佔比', () => {
  const c = toCrmCustomer({
    id: 'X7', name: '測試', total_assets: 1_000_000, portfolio: [
      { name: 'A 定存', type: '定存', ratio: 0.5 },
      { name: 'B 定存', type: '定存', ratio: 0.25 },
      { name: 'C ETF', type: 'ETF', ratio: 0.25 },
    ],
    notes: [],
  });
  const { rows, total } = allocationByType(c);

  assert.equal(total, 1_000_000);
  assert.equal(rows[0].type, '定存');
  assert.equal(rows[0].share, 0.75);
});

/* ============================== insightEngine ============================== */

const demoCustomers = () => toCrmCustomers(getFallbackCustomers(), { staleDays: 45 });

test('insightEngine：Follow Up 逾期的權重高於單純久未聯繫', () => {
  const customers = toCrmCustomers([
    { id: 'A', name: '甲', total_assets: 0, portfolio: [], notes: [], last_contact: day(-50) },
    { id: 'B', name: '乙', total_assets: 0, portfolio: [], notes: [], last_contact: day(-1) },
  ]);
  const followUps = [{ id: 'F1', customerId: 'B', dueDate: day(-3), content: '逾期事項', status: 'pending' }];

  const [top] = scoreCustomers(customers, followUps, { staleDays: 45 });
  assert.equal(top.customer.id, 'B');
  assert.ok(top.reasons.some((r) => r.includes('逾期')));
});

test('insightEngine：已完成的 Follow Up 不再計分', () => {
  const customers = toCrmCustomers([
    { id: 'A', name: '甲', total_assets: 0, portfolio: [], notes: [], last_contact: day(-1) },
  ]);
  const done = [{ id: 'F1', customerId: 'A', dueDate: day(-3), content: 'x', status: 'done' }];
  assert.equal(scoreCustomers(customers, done, { staleDays: 45 }).length, 0);
});

test('insightEngine：今日到期商品必定進入提醒（邊界）', () => {
  const customers = toCrmCustomers([{
    id: 'A', name: '甲', total_assets: 1_000_000, notes: [], last_contact: day(0),
    portfolio: [{ name: '美元定存', type: '定存', ratio: 1, maturity: day(0) }],
  }]);

  const reminders = collectReminders(customers, [], { staleDays: 45 });
  assert.equal(reminders.cdMaturity.length, 1);
  assert.equal(reminders.cdMaturity[0].days, 0);
});

test('insightEngine：到期關注區間為 -3 ~ +7 天，區間外不提醒', () => {
  const make = (offset) => toCrmCustomers([{
    id: 'A', name: '甲', total_assets: 1_000_000, notes: [], last_contact: day(0),
    portfolio: [{ name: '定存', type: '定存', ratio: 1, maturity: day(offset) }],
  }]);

  assert.equal(collectReminders(make(7), []).cdMaturity.length, 1, '第 7 天仍提醒');
  assert.equal(collectReminders(make(8), []).cdMaturity.length, 0, '第 8 天不提醒');
  assert.equal(collectReminders(make(-3), []).cdMaturity.length, 1, '逾期 3 天仍追蹤');
  assert.equal(collectReminders(make(-4), []).cdMaturity.length, 0, '逾期 4 天不再列入');
});

test('insightEngine：示範資料能產生完整的提醒分類', () => {
  const reminders = collectReminders(demoCustomers(), [], { staleDays: 45 });

  assert.ok(reminders.birthdays.length > 0, '應有近期生日');
  assert.ok(reminders.cdMaturity.length > 0, '應有定存到期');
  assert.ok(reminders.stale.length > 0, '應有久未聯繫');
  assert.ok(reminders.volatile.length > 0, '應有部位波動');
  // 久未聯繫依天數由多到少
  const days = reminders.stale.map((r) => r.days);
  assert.deepEqual(days, [...days].sort((a, b) => b - a));
});

test('insightEngine：urgencyOf 的緊急度色階', () => {
  assert.equal(urgencyOf(-2).tone, 'rose');
  assert.match(urgencyOf(-2).label, /已逾期 2 天/);
  assert.equal(urgencyOf(0).tone, 'rose');
  assert.equal(urgencyOf(2).tone, 'amber');
  assert.equal(urgencyOf(9).tone, 'slate');
});

test('insightEngine：dashboardStats 彙總正確', () => {
  const customers = demoCustomers();
  const todos = [{ id: 't1', done: true }, { id: 't2', done: false }];
  const stats = dashboardStats(customers, [], todos, { staleDays: 45 });

  assert.equal(stats.customerCount, customers.length);
  assert.equal(stats.aum, customers.reduce((s, c) => s + c.total_assets, 0));
  assert.equal(stats.todosDone, 1);
  assert.equal(stats.callRate, 50);
  assert.ok(stats.newThisMonth >= 1, '示範資料含本月新增客戶');
});

test('insightEngine：無建議時 dailyBrief 不會硬掰待辦', () => {
  assert.match(dailyBrief([]), /沒有時效性/);
  assert.match(dailyBrief([{ customer: { name: '甲' }, reasons: ['已 50 天未聯繫'] }]), /甲/);
});

test('insightEngine：growthTrend 長度與單調性', () => {
  const series = growthTrend(demoCustomers(), 6);
  assert.equal(series.length, 6);
  for (let i = 1; i < series.length; i++) {
    assert.ok(series[i].value >= series[i - 1].value, '累計客戶數不應下降');
  }
});

test('insightEngine：規則式分析六種動作皆有輸出且標明來源', () => {
  const [customer] = demoCustomers();
  for (const action of ['analyze', 'opener', 'allocation', 'risk', 'product', 'followup']) {
    const result = analyzeCustomer(customer, action, { followUps: [], timeline: [] });
    assert.equal(result.source, 'rule-based');
    assert.ok(result.text.length > 10, `${action} 應有實質輸出`);
  }
});

test('insightEngine：保守型客戶持有高比例股票時提出適配性警示', () => {
  const [customer] = toCrmCustomers([{
    id: 'A', name: '甲', risk_level: 'RR2', total_assets: 1_000_000, notes: [], last_contact: day(0),
    portfolio: [{ name: '台積電', type: '股票', ratio: 0.8 }],
  }]);

  const { text } = analyzeCustomer(customer, 'risk', {});
  assert.match(text, /適配性/);
});

test('insightEngine：summarizeCallNote 歸納需求與反應', () => {
  const positive = summarizeCallNote('客戶問到定存到期後要不要轉ETF，也提到子女留學資金，反應不錯。');
  assert.ok(positive.needs.includes('定存續存意願'));
  assert.ok(positive.needs.includes('ETF 配置需求'));
  assert.ok(positive.needs.includes('子女教育金規劃'));
  assert.equal(positive.reaction, '正面');
  assert.equal(positive.source, 'rule-based');

  assert.equal(summarizeCallNote('客戶說要再想想看').reaction, '中立');
  assert.equal(summarizeCallNote('客戶對虧損表達不滿').reaction, '保留');
  assert.deepEqual(summarizeCallNote('隨口聊了天氣').needs, ['一般關係維繫']);
});

test('insightEngine：buildTalkingPoints 只依實際資料產生，不留空手', () => {
  const [maturing] = toCrmCustomers([{
    id: 'A', name: '甲', risk_level: 'RR3', total_assets: 1_000_000, notes: [], last_contact: day(0),
    portfolio: [{ name: '美元定存', type: '定存', ratio: 1, maturity: day(0) }],
  }]);
  assert.ok(buildTalkingPoints(maturing, []).some((p) => p.includes('到期')));

  const [quiet] = toCrmCustomers([
    { id: 'B', name: '乙', total_assets: 0, portfolio: [], notes: [], last_contact: day(0) },
  ]);
  const points = buildTalkingPoints(quiet, []);
  assert.equal(points.length, 1);
  assert.match(points[0], /沒有時效性事件/);
});

/* ============================= calendarService ============================= */

test('calendarService：月曆格數為 7 的倍數且含補滿的鄰月日', () => {
  const cells = buildCalendarDays(2026, 7); // 2026-08
  assert.equal(cells.length % 7, 0);
  assert.equal(cells.filter((c) => c.inMonth).length, 31);
  assert.equal(cells[0].date.getDay(), 0, '第一格必為週日');
});

test('calendarService：事件依日期歸戶，生日投影到顯示年份', () => {
  const customers = toCrmCustomers([{
    id: 'A', name: '甲', total_assets: 1_000_000, birthday: '1980-08-15', last_contact: day(0),
    portfolio: [{ name: '定存', type: '定存', ratio: 1, maturity: '2026-08-20' }],
    notes: [{ date: '2026-08-10', channel: 'phone', content: 'x' }],
  }]);
  const followUps = [{ id: 'F1', customerId: 'A', dueDate: '2026-08-25', content: '追蹤', status: 'pending' }];

  const events = buildCalendarEvents({ customers, followUps, year: 2026 });
  assert.equal(events['2026-08-15']?.[0].type, 'birthday');
  assert.equal(events['2026-08-20']?.[0].type, 'maturity');
  assert.equal(events['2026-08-10']?.[0].type, 'contact');
  assert.equal(events['2026-08-25']?.[0].type, 'followup');
  assert.ok(events['2025-08-15'], '生日同時投影到前一年，避免跨年格子漏顯示');
});

/* ================================= crmStore ================================ */

/** 以純物件模擬 Storage，測試不依賴瀏覽器環境 */
function fakeStorage() {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

test('crmStore：新增通話紀錄時一併建立 Follow Up', () => {
  const store = createCrmStore({ storage: fakeStorage(), storageKey: 'k' });
  const { log, followUp } = store.addCallLog({
    customerId: 'A', date: day(0), content: '聊了定存', followUp: '寄送方案', nextContact: day(7),
  });

  assert.equal(store.callLogsFor('A').length, 1);
  assert.equal(log.content, '聊了定存');
  assert.equal(followUp.dueDate, day(7));
  assert.equal(store.pendingFollowUpsFor('A').length, 1);
});

test('crmStore：沒填 Follow Up 就不建立追蹤項目', () => {
  const store = createCrmStore({ storage: fakeStorage(), storageKey: 'k' });
  const { followUp } = store.addCallLog({ customerId: 'A', content: 'x' });
  assert.equal(followUp, null);
  assert.equal(store.followUps.length, 0);
});

test('crmStore：completeFollowUp 具幂等性', () => {
  const store = createCrmStore({ storage: fakeStorage(), storageKey: 'k' });
  const item = store.addFollowUp({ customerId: 'A', dueDate: day(1), content: 'x' });

  assert.ok(store.completeFollowUp(item.id));
  assert.equal(store.completeFollowUp(item.id), null, '重複標記完成不應再次生效');
  assert.equal(store.followUps[0].status, 'done');
});

test('crmStore：資料寫入指定 storage 並可重新載入', () => {
  const storage = fakeStorage();
  const a = createCrmStore({ storage, storageKey: 'shared' });
  a.addFollowUp({ customerId: 'A', dueDate: day(1), content: '要記住' });

  const b = createCrmStore({ storage, storageKey: 'shared' });
  assert.equal(b.followUps.length, 1);
  assert.equal(b.followUps[0].content, '要記住');
  assert.equal(b.persistent, true);
});

test('crmStore：storage 不可用時降級為記憶體並回報 persistent=false', () => {
  const store = createCrmStore({ storage: null, storageKey: 'k' });
  store.addFollowUp({ customerId: 'A', dueDate: day(1), content: 'x' });

  assert.equal(store.persistent, false, 'UI 需據此警示資料不會保留');
  assert.equal(store.followUps.length, 1, '本次瀏覽期間仍可運作');
});

test('crmStore：seed 依客戶現況產生示範待辦，且不覆寫既有資料', () => {
  const storage = fakeStorage();
  const store = createCrmStore({ storage, storageKey: 'k' });
  const customers = demoCustomers();
  const pick = (list) => list.slice(0, 3).map((c) => ({ customerId: c.id, reason: 'r' }));

  store.seed(customers, pick);
  const firstTodos = store.todos;
  assert.ok(firstTodos.length > 0);
  assert.ok(store.followUps.length > 0);

  store.toggleTodo(firstTodos[0].id);
  store.seed(customers, pick);
  assert.equal(store.todos[0].done, true, '同一天再 seed 不應清掉已勾選狀態');
});

test('crmStore：clear 清空所有本機資料', () => {
  const store = createCrmStore({ storage: fakeStorage(), storageKey: 'k' });
  store.addCallLog({ customerId: 'A', content: 'x', followUp: 'y', nextContact: day(1) });
  store.clear();

  assert.deepEqual(store.callLogs, []);
  assert.deepEqual(store.followUps, []);
  assert.deepEqual(store.todos, []);
});

/* ============================= assistantEngine ============================= */

function assistantContext() {
  const customers = demoCustomers();
  const followUps = [{ id: 'F1', customerId: 'DEMO-001', dueDate: day(-1), content: '寄送建議書', status: 'pending' }];
  const reminders = collectReminders(customers, followUps, { staleDays: 45 });
  return {
    customers,
    followUps,
    todos: [{ id: 't1', done: false }],
    callLogs: [],
    suggestions: scoreCustomers(customers, followUps, { staleDays: 45 }),
    reminders,
    stats: dashboardStats(customers, followUps, [], { staleDays: 45 }),
  };
}

test('assistantEngine：問到客戶姓名時回覆該客戶的近況', () => {
  const { text, refs } = answerQuestion('王小明上次聊了什麼？', assistantContext());
  assert.match(text, /王小明/);
  assert.match(text, /最近一次互動|沒有互動紀錄/);
  assert.equal(refs[0].id, 'DEMO-001');
});

test('assistantEngine：同時提到多位客戶時請使用者拆開問', () => {
  const { text } = answerQuestion('王小明和林建志誰比較重要', assistantContext());
  assert.match(text, /一次問一位/);
});

test('assistantEngine：各類查詢意圖', () => {
  const ctx = assistantContext();
  assert.match(answerQuestion('今天該聯絡誰？', ctx).text, /建議優先聯繫/);
  assert.match(answerQuestion('有誰的定存快到期', ctx).text, /到期/);
  assert.match(answerQuestion('誰太久沒聯繫了', ctx).text, /久未聯繫/);
  assert.match(answerQuestion('哪些客戶部位有成長', ctx).text, /%/);
  assert.match(answerQuestion('總共管理多少資產', ctx).text, /AUM/);
  assert.match(answerQuestion('有哪些 follow up 逾期', ctx).text, /Follow Up/);
});

test('assistantEngine：無法回答時給出可用問法，不亂編答案', () => {
  const { text } = answerQuestion('幫我預測台積電下週股價', assistantContext());
  assert.match(text, /還沒辦法回答/);
  assert.match(text, /今天該聯絡誰/);
});

/* =============================== authService =============================== */

test('authService：帳密錯誤不放行', () => {
  assert.equal(login({ email: 'wrong@bank.com', password: 'x' }).ok, false);
  assert.equal(login({ email: DEMO_ACCOUNT.email, password: 'wrong' }).ok, false);
  assert.match(login({ email: '', password: '' }).error, /請輸入/);
});

/* ================================== views ================================= */

test('views：flattenReminders 依緊急度排序，逾期在最前面', () => {
  const customers = demoCustomers();
  const followUps = [
    { id: 'F1', customerId: customers[0].id, dueDate: day(-5), content: '逾期', status: 'pending' },
    { id: 'F2', customerId: customers[0].id, dueDate: day(6), content: '還早', status: 'pending' },
  ];
  const rows = flattenReminders(collectReminders(customers, followUps, { staleDays: 45 }));

  const days = rows.map((r) => r.days);
  assert.deepEqual(days, [...days].sort((a, b) => a - b));
  assert.ok(rows.length > 2);
});

test('views：部位波動的提醒改顯示漲跌幅，不顯示無意義的「今天」', () => {
  const customers = toCrmCustomers([{
    id: 'A', name: '甲', total_assets: 1_000_000, notes: [], last_contact: day(0),
    portfolio: [{ name: '某 ETF', type: 'ETF', ratio: 1, change_pct: -7.5 }],
  }]);
  const [row] = flattenReminders(collectReminders(customers, [], { staleDays: 45 }))
    .filter((r) => r.type === 'volatile');

  assert.equal(row.badge.label, '-7.5%');
  assert.equal(row.badge.tone, 'emerald', '台股慣例：綠跌');
});

test('supabaseService：示範生日為真實出生日期（過去日期）', () => {
  for (const c of getFallbackCustomers()) {
    assert.ok(c.birthday, `${c.name} 應有生日`);
    assert.ok(daysUntil(c.birthday) < 0, `${c.name} 的生日 ${c.birthday} 應為過去日期`);

    const next = daysUntilAnniversary(c.birthday);
    assert.ok(next >= 0 && next <= 366, `${c.name} 的下次生日應落在一年內，得到 ${next}`);
  }
});

test('views：applyFilter 支援關鍵字（含職業與標籤）、風險與排序', () => {
  const customers = demoCustomers();
  const base = { keyword: '', risk: '全部', sort: 'assets' };

  assert.equal(applyFilter(customers, base)[0].id, 'DEMO-003', '依資產由高至低');
  assert.equal(applyFilter(customers, { ...base, sort: 'contact' })[0].id, 'DEMO-002', '最久未聯繫');
  assert.equal(applyFilter(customers, { ...base, risk: 'RR5' }).length, 2);
  assert.equal(applyFilter(customers, { ...base, keyword: '醫師' })[0].name, '吳志偉', '可搜職業');
  assert.ok(applyFilter(customers, { ...base, keyword: '久未聯繫' }).length > 0, '可搜自動標籤');
  assert.equal(applyFilter(customers, { ...base, keyword: 'zzz' }).length, 0);
});
