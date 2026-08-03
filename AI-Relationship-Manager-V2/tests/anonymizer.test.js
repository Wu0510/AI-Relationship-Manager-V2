import test from 'node:test';
import assert from 'node:assert/strict';

import {
  AnonymizationSession,
  maskCustomerData,
  unmaskText,
  maskPhone,
  scrubFreeText,
  verifyNoLeak,
} from '../js/security/anonymizer.js';

const baseCustomer = () => ({
  id: 'C-1',
  name: '王小明',
  phone: '0912345678',
  email: 'ming@example.com',
  id_number: 'A123456789',
  risk_level: 'RR4',
  total_assets: 18_500_000,
  portfolio: [{ name: '台積電', ratio: 0.35, account: '700-123456789' }],
  notes: ['王小明說可以打 0912-345-678 或寄 ming@example.com，身分證 A123456789。'],
});

test('maskCustomerData：代號、電話遮蔽、Email 去除', () => {
  const s = new AnonymizationSession();
  const m = maskCustomerData(baseCustomer(), { session: s });

  assert.equal(m.code_name, 'Cust_A');
  assert.equal(m.phone_masked, '0912-***-***');
  assert.equal(m.email, undefined);
  assert.equal(m.has_email, true);
});

test('maskCustomerData：保留金融研判特徵', () => {
  const m = maskCustomerData(baseCustomer(), { session: new AnonymizationSession() });
  assert.equal(m.risk_level, 'RR4');
  assert.equal(m.total_assets, 18_500_000);
  assert.equal(m.portfolio[0].name, '台積電');
  assert.equal(m.portfolio[0].ratio, 0.35);
  assert.equal(m.notes.length, 1);
});

test('portfolio 內的帳號欄位會被丟棄，商品名稱保留', () => {
  const m = maskCustomerData(baseCustomer(), { session: new AnonymizationSession() });
  assert.equal('account' in m.portfolio[0], false);
});

test('notes 內嵌的 PII 會被清洗', () => {
  const m = maskCustomerData(baseCustomer(), { session: new AnonymizationSession() });
  const note = m.notes[0];
  assert.ok(!note.includes('王小明'));
  assert.ok(!note.includes('ming@example.com'));
  assert.ok(!note.includes('0912-345-678'));
  assert.ok(!note.includes('A123456789'));
  assert.ok(note.includes('Cust_A'));
});

test('verifyNoLeak：乾淨 payload 應通過', () => {
  const c = baseCustomer();
  const m = maskCustomerData(c, { session: new AnonymizationSession() });
  assert.deepEqual(verifyNoLeak(m, c), { safe: true, violations: [] });
});

test('unmaskText：代號還原為真實姓名，電話預設不還原', () => {
  const s = new AnonymizationSession();
  const c = baseCustomer();
  maskCustomerData(c, { session: s });

  const out = unmaskText('請對 Cust_A 說明，並致電 [PHONE_REDACTED]。', c, { session: s });
  assert.ok(out.includes('王小明'));
  assert.ok(out.includes('[PHONE_REDACTED]'));
});

test('unmaskText：Cust_A 不會誤命中 Cust_AA', () => {
  const s = new AnonymizationSession();
  const a = { id: 'A', name: '甲先生' };
  maskCustomerData(a, { session: s });
  // 手動塞到第 27 位取得 Cust_AA
  for (let i = 1; i < 26; i++) maskCustomerData({ id: `X${i}`, name: `測試${i}` }, { session: s });
  const aa = { id: 'AA', name: '乙女士' };
  const maskedAA = maskCustomerData(aa, { session: s });
  assert.equal(maskedAA.code_name, 'Cust_AA');

  const out = unmaskText('Cust_AA 與 Cust_A 兩位', aa, { session: s });
  assert.ok(out.includes('乙女士'));
  assert.ok(out.includes('Cust_A '), '未註冊查詢對象的代號應保持遮蔽');
});

test('unmaskText：未註冊的幻覺代號不予還原', () => {
  const s = new AnonymizationSession();
  const c = baseCustomer();
  maskCustomerData(c, { session: s });
  const out = unmaskText('Cust_Z 是誰？', c, { session: s });
  assert.ok(out.includes('Cust_Z'));
});

test('maskPhone：各種格式', () => {
  assert.equal(maskPhone('0912345678'), '0912-***-***');
  assert.equal(maskPhone('+886-912-345-678'), '0912-***-***');
  assert.equal(maskPhone('02-23456789'), '02-****-****');
  assert.equal(maskPhone(''), '');
});

test('scrubFreeText：金額不會被誤判為信用卡號', () => {
  const out = scrubFreeText('本月申購 1850000 元，帳戶淨值 18500000。');
  assert.ok(out.includes('1850000'));
  assert.ok(out.includes('18500000'));
});

test('scrubFreeText：通過 Luhn 的卡號會被遮蔽', () => {
  const out = scrubFreeText('卡號 4111 1111 1111 1111 已停用');
  assert.ok(out.includes('[CARD_REDACTED]'));
});
