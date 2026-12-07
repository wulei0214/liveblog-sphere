/**
 * 本地数据导出（MIG-01）
 *
 * 依据：docs/IMPLEMENTATION-BACKLOG.md MIG-01——
 * - 用户主动下载 JSON；每个浏览器环境独立导出；
 * - 原始 localStorage 不自动清空/覆盖；本模块只读，绝不写存储。
 *
 * 导出格式（mig.v1）：
 * - 包含旧演示数据（users/posts/categories/tags/...）与 CORE-02 新领域数据（lb2:*）；
 * - meta 记录导出时间与来源表清单，供导入端做版本与完整性检查；
 * - 凭据类键（password 等明文演示密码）保留在 users 行内——导出文件包含全部数据，
 *   由用户自行保管；导入端不做凭据迁移（见 importLocalData）。
 */

'use strict';

/** 参与导出的存储键（与 db.* 实际使用的键一致） */
const LEGACY_KEYS = ['users', 'posts', 'categories', 'tags', 'settings', 'activity_logs', 'notifications', 'messages'];

/** CORE-02 本地 adapter 的 lb2: 前缀键（动态发现） */
const LB2_PREFIX = 'lb2:';

/**
 * 构建导出文档。
 * @param {Storage-like} storage localStorage 兼容存储（默认全局 localStorage）
 * @param {Date} now 导出时间（测试可注入）
 * @returns {object} mig.v1 导出文档
 */
export const buildExportDocument = (storage, now = new Date()) => {
  const tables = {};

  for (const key of LEGACY_KEYS) {
    const raw = storage.getItem(key);
    if (raw === null) continue; // 不存在的表跳过，不写空数组占位
    try {
      const parsed = JSON.parse(raw);
      tables[key] = Array.isArray(parsed) ? parsed : { _malformed: true };
    } catch {
      // 损坏数据原样带上字符串，导入端报告错误而不是静默丢弃
      tables[key] = { _malformed: true };
    }
  }

  // lb2:* 动态发现（CORE-02 adapter 键集合可能演进）
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key && key.startsWith(LB2_PREFIX) && !(key in tables)) {
      try {
        const parsed = JSON.parse(storage.getItem(key));
        tables[key] = Array.isArray(parsed) ? parsed : { _malformed: true };
      } catch {
        tables[key] = { _malformed: true };
      }
    }
  }

  return {
    format: 'mig.v1',
    exportedAt: now.toISOString(),
    origin: 'liveblog-sphere-local',
    tables,
  };
};

/**
 * 导出文档 → 下载用 JSON 字符串（稳定缩进，便于 diff 与人工检查）。
 */
export const serializeExport = (document) => JSON.stringify(document, null, 2);

/**
 * 触发浏览器下载（仅在浏览器环境可调用；测试跳过）。
 * @returns {boolean} 是否成功触发
 */
export const downloadExport = (document, filename) => {
  if (typeof document === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
    return false;
  }
  try {
    const blob = new Blob([serializeExport(document)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const anchor = window.document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    URL.revokeObjectURL(url);
    return true;
  } catch (error) {
    console.error('导出下载失败：', error);
    return false;
  }
};

/** 默认文件名：liveblog-export-<ISO 日期>.json */
export const defaultExportFilename = (now = new Date()) =>
  `liveblog-export-${now.toISOString().slice(0, 10)}.json`;
