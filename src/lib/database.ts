
import { Tables } from './databaseSchema';
import { createStorageStore } from './storageStore';

/**
 * 简单的本地存储数据库实现
 *
 * CORE-01A：本模块的 db.* 导出改为「默认全局存储实例」——由 createStorageStore
 * 以 localStorage 创建，方法签名与序列化格式不变，现有 Repository 调用方无需改动。
 * 需要隔离存储（测试、未来云端切换）的调用方应改用
 * `createStorageStore(storage)`（见 src/lib/storageStore.js），不再直接读取全局 storage。
 */

// 默认全局实例：显式以 localStorage 创建，模块内不再散落 localStorage 直接调用
const globalStore = createStorageStore(globalThis.localStorage);

// 获取所有记录
export const getAll = <T>(table: Tables): T[] => {
  return globalStore.getAll<T>(table);
};

/**
 * 按ID获取单个记录
 * @param table 表名
 * @param id 记录ID
 * @returns 记录对象或null
 */
export const getById = <T extends { id: string }>(table: Tables, id: string): T | null => {
  return globalStore.getById<T>(table, id);
};

/**
 * 创建新记录
 * @param table 表名
 * @param data 记录数据
 * @returns 创建的记录
 */
export const create = <T extends { id: string }>(table: Tables, data: T): T => {
  return globalStore.create<T>(table, data);
};

/**
 * 批量创建记录
 * @param table 表名
 * @param dataArray 记录数据数组
 * @returns 创建的记录数组
 */
export const createMany = <T extends { id: string }>(table: Tables, dataArray: T[]): T[] => {
  return globalStore.createMany<T>(table, dataArray);
};

/**
 * 更新记录
 * @param table 表名
 * @param id 记录ID
 * @param data 更新数据
 * @returns 更新后的记录或null
 */
export const update = <T extends { id: string }>(table: Tables, id: string, data: Partial<T>): T | null => {
  return globalStore.update<T>(table, id, data);
};

/**
 * 删除记录
 * @param table 表名
 * @param id 记录ID
 * @returns 是否成功
 */
export const remove = <T extends { id: string }>(table: Tables, id: string): boolean => {
  return globalStore.remove<T>(table, id);
};

/**
 * 查询记录
 * @param table 表名
 * @param filter 过滤函数
 * @returns 符合条件的记录数组
 */
export const query = <T>(table: Tables, filter: (record: T) => boolean): T[] => {
  return globalStore.query<T>(table, filter);
};

/**
 * 清空表
 * @param table 表名
 */
export const clearTable = (table: Tables): void => {
  globalStore.clearTable(table);
};

export { createStorageStore } from './storageStore';
export type { SyncStorageLike } from './storageStore';
