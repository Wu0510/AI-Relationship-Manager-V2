/**
 * js/services/authService.js
 * -----------------------------------------------------------------------------
 * 登入狀態（示範用）
 *
 * ⚠️ 這**不是**身分驗證。帳密比對在前端進行，任何人開 DevTools 就能改寫
 *    localStorage 直接進入畫面。它的用途只有兩個：
 *      1. 讓作品集原型呈現完整的登入 → 工作台動線；
 *      2. 標示出「受保護內容」的邊界在哪裡。
 *
 *    正式環境必須改為 Supabase Auth（或企業 SSO），並且：
 *      - 客戶資料的存取控制靠資料庫的 RLS，而不是前端的 if 判斷；
 *      - advisor_id 取自已驗證的 JWT（auth.jwt() ->> 'advisor_id'），
 *        不是 config.OPERATOR_ID 這種前端可改的值；
 *      - 前端「登入」只決定畫面顯示，擋不住任何真正想拿資料的人。
 * -----------------------------------------------------------------------------
 */

import { config } from '../config.js';

/** 示範帳號 —— 虛構人物，非任何真實員工 */
export const DEMO_ACCOUNT = Object.freeze({
  email: 'rm@bank.com',
  password: 'password123',
  name: '陳彥廷',
  title: '理財專員',
  branch: '台北信義分行',
  operatorId: 'ADV-01',
});

function pickStorage(remember) {
  try {
    return remember ? globalThis.localStorage : globalThis.sessionStorage;
  } catch {
    return null;
  }
}

/** 兩處都讀，因為使用者可能勾了或沒勾「記住我」 */
export function currentUser() {
  for (const remember of [true, false]) {
    const store = pickStorage(remember);
    if (!store) continue;
    try {
      const raw = store.getItem(config.AUTH_STORAGE_KEY);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (parsed?.email) return parsed;
    } catch { /* 壞掉的內容視為未登入 */ }
  }
  return null;
}

function persist(user, remember) {
  const store = pickStorage(remember);
  if (!store) {
    console.warn('[authService] 無法存取瀏覽器儲存空間，登入狀態不會保留');
    return;
  }
  try {
    store.setItem(config.AUTH_STORAGE_KEY, JSON.stringify(user));
  } catch (err) {
    console.warn(`[authService] 寫入登入狀態失敗：${err.message}`);
  }
}

function buildUser(remember) {
  return {
    email: DEMO_ACCOUNT.email,
    name: DEMO_ACCOUNT.name,
    title: DEMO_ACCOUNT.title,
    branch: DEMO_ACCOUNT.branch,
    operatorId: DEMO_ACCOUNT.operatorId,
    remember,
    loginAt: new Date().toISOString(),
    /** 明確標示這不是真 token，避免日後被誤當成憑證往後端送 */
    token: 'demo-not-a-real-token',
  };
}

/**
 * 比對示範帳密。
 * @returns {{ ok: true, user: object } | { ok: false, error: string }}
 */
export function login({ email, password, remember = true } = {}) {
  const account = String(email ?? '').trim().toLowerCase();
  if (!account || !password) return { ok: false, error: '請輸入帳號與密碼' };
  if (account !== DEMO_ACCOUNT.email || password !== DEMO_ACCOUNT.password) {
    return { ok: false, error: '帳號或密碼錯誤，請確認後再試一次' };
  }

  const user = buildUser(remember);
  persist(user, remember);
  return { ok: true, user };
}

/** 一鍵示範登入 */
export function loginAsDemo() {
  const user = buildUser(true);
  persist(user, true);
  return user;
}

export function logout() {
  for (const remember of [true, false]) {
    const store = pickStorage(remember);
    try {
      store?.removeItem(config.AUTH_STORAGE_KEY);
    } catch { /* 清不掉就算了，下次登入會覆寫 */ }
  }
}
