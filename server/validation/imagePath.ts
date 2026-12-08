/**
 * 站内图片路径校验（M0-03）
 *
 * 依据：SEC-05「封面与头像地址接受任意字符串，未限定为站内上传路径」
 *
 * 目标：只允许本站 `/uploads/<32位hex>.<ext>` 形式，拒绝外链。
 * 与 uploads.ts 的命名保持一致：randomBytes(16).toString('hex') = 32 位 hex。
 *
 * 为什么不用「任意 /uploads/ 开头」：防止 /uploads/../../etc/passwd 类路径穿越。
 */
import { z } from 'zod';

/** 允许的扩展名（与 uploads.ts 的 ALLOWED 对应） */
const ALLOWED_EXT = '(jpg|png|webp|gif)';

/** /uploads/ + 32 位小写 hex + 扩展名 */
const INTERNAL_IMAGE_PATH = new RegExp(`^/uploads/[a-f0-9]{32}\\.${ALLOWED_EXT}$`);

/**
 * 站内图片路径（可空）的 zod 校验器。
 * 空字符串按「未提供」处理，与实际使用习惯一致。
 */
export const internalImagePathSchema = z
  .string()
  .trim()
  .max(500)
  .refine((value) => value === '' || INTERNAL_IMAGE_PATH.test(value), {
    message: '图片地址必须是站内上传路径（/uploads/…）',
  })
  .nullable()
  .optional();

/** 纯函数版本，供非 zod 场景复用（如已有数据兼容检查） */
export const isInternalImagePath = (value: string | null | undefined): boolean => {
  if (value === null || value === undefined || value === '') return true;
  return INTERNAL_IMAGE_PATH.test(value);
};