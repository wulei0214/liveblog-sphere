/**
 * 密码哈希：Node 内置 scrypt（零第三方依赖）
 *
 * 存储格式：scrypt$N$r$p$saltHex$hashHex
 * - salt 16 字节随机；hash 64 字节
 * - 校验使用 timingSafeEqual，防时序攻击
 */
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';

/** promisify 的类型签名不接受 options，手写包装 */
const scryptAsync = (password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, opts, (err, derived) => (err ? reject(err) : resolve(derived)));
  });

const N = 16384; // CPU/内存成本
const R = 8;
const P = 1;
const KEY_LEN = 64;
const SALT_LEN = 16;

export const hashPassword = async (password: string): Promise<string> => {
  const salt = randomBytes(SALT_LEN);
  const derived = await scryptAsync(password, salt, KEY_LEN, { N, r: R, p: P });
  return `scrypt$${N}$${R}$${P}$${salt.toString('hex')}$${derived.toString('hex')}`;
};

export const verifyPassword = async (password: string, stored: string): Promise<boolean> => {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;

  const [, nStr, rStr, pStr, saltHex, hashHex] = parts;
  const n = Number(nStr);
  const r = Number(rStr);
  const p = Number(pStr);
  if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) return false;

  let salt: Buffer;
  let expected: Buffer;
  try {
    salt = Buffer.from(saltHex, 'hex');
    expected = Buffer.from(hashHex, 'hex');
  } catch {
    return false;
  }
  if (salt.length === 0 || expected.length === 0) return false;

  try {
    const derived = await scryptAsync(password, salt, expected.length, { N: n, r, p });
    // 长度不同时 timingSafeEqual 会抛错，先对齐长度
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
};

/** 密码强度：至少 8 位，含字母与数字 */
export const validatePasswordStrength = (password: string): string | null => {
  if (password.length < 8) return '密码至少 8 位';
  if (password.length > 200) return '密码过长';
  if (!/[A-Za-z]/.test(password)) return '密码需包含字母';
  if (!/\d/.test(password)) return '密码需包含数字';
  return null;
};
