/**
 * 图片文件头（魔数）校验（M0-02）
 *
 * 依据：SEC-03「上传只信任客户端声明的 MIME 类型，未校验文件头」
 *
 * 不信任客户端 content-type，只按实际字节判断。
 * 覆盖 uploads.ts 白名单的四种格式。
 */

export type DetectedImageType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif' | null;

const startsWith = (buf: Buffer, bytes: number[]): boolean => {
  if (buf.length < bytes.length) return false;
  return bytes.every((b, i) => buf[i] === b);
};

/**
 * 读取前 12 字节判定真实类型。
 * PNG : 89 50 4E 47 0D 0A 1A 0A
 * JPEG: FF D8 FF
 * WEBP: 52 49 46 46 .... 57 45 42 50（RIFF + 偏移 8 处 WEBP）
 * GIF : 47 49 46 38（GIF8）
 */
export const detectImageType = (head: Buffer): DetectedImageType => {
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (
    startsWith(head, [0x52, 0x49, 0x46, 0x46]) &&
    head.length >= 12 &&
    head[8] === 0x57 && head[9] === 0x45 && head[10] === 0x42 && head[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (startsWith(head, [0x47, 0x49, 0x46, 0x38])) return 'image/gif';
  return null;
};

/** 真实类型 → 扩展名 */
export const extensionFor = (type: DetectedImageType): string => {
  switch (type) {
    case 'image/png': return '.png';
    case 'image/jpeg': return '.jpg';
    case 'image/webp': return '.webp';
    case 'image/gif': return '.gif';
    default: return '';
  }
};