/**
 * 注入式本地存储工厂（CORE-01A）
 *
 * 依据：docs/IMPLEMENTATION-BACKLOG.md CORE-01A、docs/REFACTOR-ROADMAP.md §5 第 3 步。
 * 目标：Repository 不再直接捕获全局 localStorage，可注入隔离存储做测试与未来切换。
 *
 * 设计：
 * - createStorageStore(storage) 返回与 src/lib/database.ts 相同签名的 db.* 方法集，
 *   但所有读写都走注入的 storage（localStorage 兼容接口：getItem/setItem/removeItem）。
 * - 现有 `import * as db from '../lib/database'` 调用方保持原状：lib/database.ts 的
 *   模块级导出即「默认全局存储实例」，由本工厂以 localStorage 创建，行为不变。
 * - 不引入通用 ORM；不改变任何存储键名与 JSON 序列化格式。
 * - 与 src/lib/favorites.js、postInitializationPolicy.js 同为纯 JS 模块，
 *   可被 node --test 直接测试。
 */

'use strict';

/**
 * 基于注入存储创建表存取方法集。
 * @param {object} storage 实现 getItem/setItem 的同步存储（localStorage、sessionStorage 或内存实现）
 * @returns {object} 与 lib/database.ts 等价的 getAll/getById/create/createMany/update/remove/query/clearTable
 */
export const createStorageStore = (storage) => {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
    throw new TypeError('createStorageStore: storage 必须实现 getItem/setItem');
  }

  const getTableData = (table) => {
    try {
      const data = storage.getItem(table);
      return data ? JSON.parse(data) : [];
    } catch (error) {
      console.error(`获取表${table}数据失败:`, error);
      return [];
    }
  };

  const saveTableData = (table, data) => {
    try {
      storage.setItem(table, JSON.stringify(data));
    } catch (error) {
      console.error(`保存表${table}数据失败:`, error);
    }
  };

  return {
    getAll: (table) => getTableData(table),

    getById: (table, id) => {
      const records = getTableData(table);
      return records.find((record) => record.id === id) || null;
    },

    create: (table, data) => {
      const records = getTableData(table);
      if (!data.id) {
        throw new Error('记录必须有ID');
      }
      records.push(data);
      saveTableData(table, records);
      return data;
    },

    createMany: (table, dataArray) => {
      const records = getTableData(table);
      dataArray.forEach((data) => {
        if (!data.id) {
          throw new Error('所有记录必须有ID');
        }
      });
      const newRecords = [...records, ...dataArray];
      saveTableData(table, newRecords);
      return dataArray;
    },

    update: (table, id, data) => {
      const records = getTableData(table);
      const index = records.findIndex((record) => record.id === id);
      if (index === -1) {
        return null;
      }
      records[index] = { ...records[index], ...data };
      saveTableData(table, records);
      return records[index];
    },

    remove: (table, id) => {
      const records = getTableData(table);
      const filteredRecords = records.filter((record) => record.id !== id);
      if (filteredRecords.length === records.length) {
        return false;
      }
      saveTableData(table, filteredRecords);
      return true;
    },

    query: (table, filter) => {
      const records = getTableData(table);
      return records.filter(filter);
    },

    clearTable: (table) => {
      saveTableData(table, []);
    },
  };
};

/**
 * @typedef {object} SyncStorageLike
 * @property {(key: string) => string | null} getItem
 * @property {(key: string, value: string) => void} setItem
 * @property {((key: string) => void)=} removeItem
 */
export default createStorageStore;
