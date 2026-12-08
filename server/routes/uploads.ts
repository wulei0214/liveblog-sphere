/**
 * 图片上传（M0-02 加固版）
 *
 * 依据：docs/DEVELOPMENT-PLAN-V0.3.md M0-02
 *
 * 加固点：
 * 1. 魔数校验（不信任客户端 MIME）
 * 2. uploads 表记录上传者/大小/哈希/路径
 * 3. 每人每日配额（次数 + 字节数双限）
 * 4. 写入前先落临时文件，校验通过才改名（避免半成品文件）
 *
 * 限制：单文件 ≤ env.maxUploadBytes（生产 2 MB）
 */
import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { env } from '../env.ts';
import { query, queryOne } from '../db.ts';
import { HttpError, requireMember } from '../middleware/auth.ts';
import { detectImageType, extensionFor } from '../validation/imageMagic.ts';

/** 每人每日配额（与 ADR-T14 对齐） */
const DAILY_UPLOAD_COUNT = 50;
const DAILY_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

/** 配额校验：返回今日已用次数与字节数，超限抛 429 */
const enforceDailyQuota = async (uploaderId: string): Promise<void> => {
  const row = await queryOne<{ cases: number; bytes: bigint | null }>(
    `SELECT count(*)::int AS cases, COALESCE(sum(byte_size), 0) AS bytes
       FROM uploads
      WHERE uploader_id = $1
        AND created_at >= date_trunc('day', now())`,
    [uploaderId]
  );
  const cases = row?.cases ?? 0;
  const bytes = Number(row?.bytes ?? 0);

  if (cases >= DAILY_UPLOAD_COUNT || bytes >= DAILY_UPLOAD_BYTES) {
    throw new HttpError(429, 'rate_limited', '今日上传配额已用完，请明日再试');
  }
};

export default async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post('/', { preHandler: requireMember }, async (request, reply) => {
    const actor = request.actor!;
    const uploaderId = actor.profileId!;

    // 1) 先查配额（避免收下大文件才发现超限）
    await enforceDailyQuota(uploaderId);

    const part = await request.file();
    if (!part) throw new HttpError(400, 'validation', '未收到文件');

    const dir = resolve(process.cwd(), env.uploadDir);
    await mkdir(dir, { recursive: true });

    // 2) 先落临时文件
    const tmpName = `.tmp-${randomBytes(8).toString('hex')}`;
    const tmpPath = join(dir, tmpName);

    let byteSize = 0;
    let sha256: string;
    try {
      const hash = createHash('sha256');
      await pipeline(
        part.file,
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            byteSize += chunk.length;
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(tmpPath)
      );
      sha256 = hash.digest('hex');
    } catch (error) {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '上传失败');
    }

    if (byteSize === 0) {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'validation', '文件为空');
    }

    // 3) 魔数校验（读真实文件头）
    let head: Buffer;
    try {
      const handle = await import('node:fs/promises').then((m) => m.open(tmpPath, 'r'));
      const buffer = Buffer.alloc(12);
      await handle.read(buffer, 0, 12, 0);
      await handle.close();
      head = buffer;
    } catch {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '无法读取上传文件');
    }

    const detected = detectImageType(head);
    if (!detected) {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'unsupported_type', '仅支持 JPEG / PNG / WebP / GIF');
    }

    // 4) 通过校验：改名为正式文件
    const ext = extensionFor(detected);
    const filename = `${randomBytes(16).toString('hex')}${ext}`;
    const finalPath = join(dir, filename);
    await rename(tmpPath, finalPath);

    const path = `/uploads/${filename}`;
    const actualSize = (await stat(finalPath)).size;

    // 5) 写库
    try {
      await query(
        `INSERT INTO uploads (uploader_id, path, mime_type, byte_size, sha256)
         VALUES ($1, $2, $3, $4, $5)`,
        [uploaderId, path, detected, actualSize, sha256]
      );
    } catch (error) {
      // 写库失败则删除文件，保持「库有记录 <=> 盘有文件」
      await unlink(finalPath).catch(() => {});
      throw error;
    }

    return reply.status(201).send({ path, bytes: actualSize, mimeType: detected });
  });
}