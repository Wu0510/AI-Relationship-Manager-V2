/**
 * js/services/crmStore.js
 * -----------------------------------------------------------------------------
 * 工作事項存放區 —— Follow Up、今日待辦、通話紀錄。
 *
 * ⚠️ 目前落在 localStorage，屬**原型級**持久化，正式環境必須改為 Supabase 資料表：
 *
 *      create table follow_ups (
 *        id uuid primary key default gen_random_uuid(),
 *        customer_id text not null references customers(id),
 *        advisor_id  text not null,
 *        due_date date not null,
 *        content text not null,
 *        status text not null default 'pending',
 *        created_at timestamptz default now()
 *      );
 *      alter table follow_ups enable row level security;
 *
 *   為什麼不能就這樣上線：
 *     1. 通話紀錄含客戶談話內容，屬個資。localStorage 未加密、任何同源
 *        JavaScript（含瀏覽器擴充套件）皆可讀取，且無法遠端撤銷。
 *     2. 換一台電腦或清快取就會消失，理專的承諾追蹤不能建立在這上面。
 *     3. 沒有稽核軌跡與備份。
 *
 *   因此本模組一律回報 `persistent` 狀態，UI 必須據此顯示「僅存於本機」的警示。
 * -----------------------------------------------------------------------------
 */

import { config } from '../config.js';
import { todayISO, toISODate, addDays, daysUntil } from '../data/dateUtils.js';
import { withinMaturityWindow } from '../data/crmModel.js';

/** localStorage 可能因隱私模式／配額而不可用，一律經此包裝取用 */
function safeStorage() {
  try {
    const s = globalThis.localStorage;
    if (!s) return null;
    const probe = '__arm_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

const EMPTY = { followUps: [], todos: [], callLogs: [], seededFor: null };

/**
 * 建立工作事項 store。
 *
 * @param {object} [options]
 * @param {string} [options.storageKey]
 * @param {Storage|null} [options.storage] 測試時可注入假的 Storage，或傳 null 強制走記憶體
 * @returns {object}
 */
export function createCrmStore(options = {}) {
  const storageKey = options.storageKey ?? config.CRM_STORAGE_KEY;
  const storage = options.storage === undefined ? safeStorage() : options.storage;

  let data = load();
  const listeners = new Set();

  function load() {
    if (!storage) return structuredClone(EMPTY);
    try {
      const parsed = JSON.parse(storage.getItem(storageKey) ?? 'null');
      if (!parsed || typeof parsed !== 'object') return structuredClone(EMPTY);
      return {
        followUps: Array.isArray(parsed.followUps) ? parsed.followUps : [],
        todos: Array.isArray(parsed.todos) ? parsed.todos : [],
        callLogs: Array.isArray(parsed.callLogs) ? parsed.callLogs : [],
        seededFor: parsed.seededFor ?? null,
      };
    } catch {
      console.warn('[crmStore] 本機資料解析失敗，已重置');
      return structuredClone(EMPTY);
    }
  }

  function commit() {
    if (storage) {
      try {
        storage.setItem(storageKey, JSON.stringify(data));
      } catch (err) {
        console.warn(`[crmStore] 寫入本機儲存失敗：${err.message}`);
      }
    }
    for (const fn of listeners) fn(snapshot());
  }

  function snapshot() {
    return {
      followUps: [...data.followUps],
      todos: [...data.todos],
      callLogs: [...data.callLogs],
    };
  }

  /** 遞增 id：時間戳＋序號，避免同一毫秒內連續新增碰撞 */
  let seq = 0;
  const nextId = (prefix) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`;

  return {
    /** 資料是否真的存得住。false 時 UI 必須提示重新整理即消失 */
    get persistent() {
      return Boolean(storage);
    },

    get followUps() {
      return [...data.followUps];
    },
    get todos() {
      return [...data.todos];
    },
    get callLogs() {
      return [...data.callLogs];
    },

    callLogsFor(customerId) {
      return data.callLogs
        .filter((l) => String(l.customerId) === String(customerId))
        .sort((a, b) => String(b.date).localeCompare(String(a.date)));
    },

    pendingFollowUpsFor(customerId) {
      return data.followUps.filter(
        (f) => String(f.customerId) === String(customerId) && f.status === 'pending',
      );
    },

    /* ------------------------------ Follow Up ------------------------------ */

    addFollowUp({ customerId, dueDate, content }) {
      const item = {
        id: nextId('FU'),
        customerId,
        dueDate: dueDate || todayISO(),
        content: String(content ?? '').trim() || '待確認事項',
        status: 'pending',
        createdAt: new Date().toISOString(),
      };
      data.followUps = [...data.followUps, item];
      commit();
      return item;
    },

    completeFollowUp(id) {
      const target = data.followUps.find((f) => f.id === id);
      if (!target || target.status === 'done') return null;
      data.followUps = data.followUps.map((f) =>
        f.id === id ? { ...f, status: 'done', completedAt: new Date().toISOString() } : f);
      commit();
      return target;
    },

    reopenFollowUp(id) {
      data.followUps = data.followUps.map((f) =>
        f.id === id ? { ...f, status: 'pending', completedAt: null } : f);
      commit();
    },

    /* -------------------------------- 待辦 -------------------------------- */

    toggleTodo(id) {
      data.todos = data.todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t));
      commit();
    },

    /** 依建議清單重建今日待辦（僅在日期換掉時呼叫，避免蓋掉已勾選狀態） */
    rebuildTodos(entries) {
      data.todos = entries.map((e, i) => ({
        id: nextId('TD'),
        customerId: e.customerId,
        time: e.time ?? defaultSlot(i),
        reason: e.reason ?? '',
        done: false,
        forDate: todayISO(),
      }));
      commit();
    },

    /* ------------------------------ 通話紀錄 ------------------------------ */

    /**
     * 新增通話紀錄，並可一併建立 Follow Up。
     * @returns {{ log: object, followUp: object|null }}
     */
    addCallLog(entry) {
      const log = {
        id: nextId('CL'),
        customerId: entry.customerId,
        date: entry.date || todayISO(),
        channel: entry.channel ?? 'phone',
        content: String(entry.content ?? '').trim(),
        needs: Array.isArray(entry.needs) ? entry.needs : [],
        reaction: entry.reaction ?? '中立',
        followUp: entry.followUp ?? null,
        nextContact: entry.nextContact ?? null,
        aiSource: entry.aiSource ?? null,
        createdAt: new Date().toISOString(),
      };
      data.callLogs = [...data.callLogs, log];

      let followUp = null;
      if (log.followUp) {
        followUp = {
          id: nextId('FU'),
          customerId: log.customerId,
          dueDate: log.nextContact || todayISO(),
          content: log.followUp,
          status: 'pending',
          createdAt: log.createdAt,
        };
        data.followUps = [...data.followUps, followUp];
      }

      commit();
      return { log, followUp };
    },

    /* -------------------------------- 種子 -------------------------------- */

    /**
     * 首次使用（或換日）時，依客戶資料產生示範用的 Follow Up 與今日待辦，
     * 讓畫面一開就有東西可看。已有資料時不覆寫使用者的操作結果。
     *
     * @param {object[]} customers toCrmCustomer() 的輸出
     * @param {(customers:object[])=>Array<{customerId:*, reason:string}>} pickTodos
     */
    seed(customers, pickTodos) {
      const stamp = todayISO();
      let changed = false;

      if (!data.followUps.length) {
        data.followUps = seedFollowUps(customers).map((f) => ({ ...f, id: nextId('FU') }));
        changed = true;
      }

      if (data.seededFor !== stamp || !data.todos.length) {
        const picks = pickTodos(customers).slice(0, 5);
        data.todos = picks.map((p, i) => ({
          id: nextId('TD'),
          customerId: p.customerId,
          time: defaultSlot(i),
          reason: p.reason ?? '',
          done: false,
          forDate: stamp,
        }));
        data.seededFor = stamp;
        changed = true;
      }

      if (changed) commit();
    },

    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },

    /** 清空本機資料（設定頁提供，讓使用者能自行移除瀏覽器裡的客戶談話內容） */
    clear() {
      data = structuredClone(EMPTY);
      if (storage) {
        try {
          storage.removeItem(storageKey);
        } catch { /* 忽略：清不掉也只是保留舊資料 */ }
      }
      for (const fn of listeners) fn(snapshot());
    },
  };
}

const SLOTS = ['09:30', '10:30', '11:00', '14:00', '15:30'];
const defaultSlot = (i) => SLOTS[i] ?? '16:30';

/**
 * 依客戶現況產生示範 Follow Up：到期商品需確認、久未聯繫需關心。
 * 這些是「系統建議的追蹤項目」，一經理專確認就會變成正式承諾。
 */
function seedFollowUps(customers) {
  const items = [];

  for (const c of customers) {
    const maturing = c.products.find((p) => withinMaturityWindow(p.maturity));
    if (maturing) {
      items.push({
        customerId: c.id,
        dueDate: clampFuture(maturing.maturity),
        content: `確認 ${maturing.name} 到期後的續作意願`,
        status: 'pending',
        createdAt: new Date().toISOString(),
        __seeded: true,
      });
      continue;
    }
    if ((c.daysSinceContact ?? 0) >= 40) {
      items.push({
        customerId: c.id,
        dueDate: toISODate(addDays(1)),
        content: '關心近況並更新需求訪談紀錄',
        status: 'pending',
        createdAt: new Date().toISOString(),
        __seeded: true,
      });
    }
  }

  return items.slice(0, 6);
}

/** 到期日已過的，追蹤日順延到明天，避免一開站就全是逾期項目 */
function clampFuture(dateStr) {
  const d = daysUntil(dateStr);
  return d !== null && d < 0 ? toISODate(addDays(1)) : dateStr;
}
