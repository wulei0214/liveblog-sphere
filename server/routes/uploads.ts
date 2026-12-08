/**
 * 图片上传（M0-02 加固 + M1 S-05 压缩与 EXIF 清除）
 *
 * 流程：
 * 1. 配额检查
 * 2. 收文件到临时文件（限制大小）
 * 3. 魔数校验（真实字节，不信客户端 MIME）
 * 4. sharp 处理：清除 EXIF、限制最大边 2560、压缩（GIF 跳过以保留动画）
 * 5. 复核处理后仍是合法图片
 * 6. 命名落盘 + 写 uploads 表（失败则删文件，保持库盘一致）
 *
 * 限制：单文件 ≤ env.maxUploadBytes（生产 2 MB）；每用户每日配额见下方常量。
 */
import type { FastifyInstance } from 'fastify';
import { createHash, randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, rename, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import sharp from 'sharp';

import { env } from '../env.ts';
import { query, queryOne } from '../db.ts';
import { HttpError, requireMember } from '../middleware/auth.ts';
import { detectImageType, extensionFor } from '../validation/imageMagic.ts';

/** 每人每日配额（与 ADR-T14 对齐） */
const DAILY_UPLOAD_COUNT = 50;
const DAILY_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB

/** 处理后的最大边长 */
const MAX_DIMENSION = 2560;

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
    const uploaderId = request.actor!.profileId!;
    await enforceDailyQuota(uploaderId);

    const part = await request.file();
    if (!part) throw new HttpError(400, 'validation', '未收到文件');

    const dir = resolve(process.cwd(), env.uploadDir);
    await mkdir(dir, { recursive: true });

    // ---- 收文件到临时文件 ----
    const tmpPath = join(dir, `.tmp-${randomBytes(8).toString('hex')}`);
    let sha256: string;
    try {
      const hash = createHash('sha256');
      await pipeline(
        part.file,
        async function* (source: AsyncIterable<Buffer>) {
          for await (const chunk of source) {
            hash.update(chunk);
            yield chunk;
          }
        },
        createWriteStream(tmpPath)
      );
      sha256 = hash.digest('hex');
    } catch {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '上传失败');
    }

    if ((await stat(tmpPath)).size === 0) {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'validation', '文件为空');
    }

    // ---- 魔数校验 ----
    const head = Buffer.alloc(12);
    try {
      const fs = await import('node:fs/promises');
      const handle = await fs.open(tmpPath, 'r');
      await handle.read(head, 0, 12, 0);
      await handle.close();
    } catch {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '无法读取上传文件');
    }
    const detected = detectImageType(head);
    if (!detected) {
      await unlink(tmpPath).catch(() => {});
      throw new HttpError(400, 'unsupported_type', '仅支持 JPEG / PNG / WebP / GIF');
    }

    // ---- sharp 处理：清 EXIF + 压缩 + 限边长（GIF 跳过以保留动画）----
    const finalPath = join(dir, `.final-${randomBytes(8).toString('hex')}`);
    try {
      if (detected === 'image/gif') {
        await sharp(tmpPath, { animated: true }).gif().toFile(finalPath);
      } else {
        let chain = sharp(tmpPath).rotate(); // 依据 EXIF 方向旋转，随后元数据被清除
        if (detected === 'image/jpeg') chain = chain.jpeg({ quality: 82, mozjpeg: true });
        else if (detected === 'image/webp') chain = chain.webp({ quality: 82 });
        else if (detected === 'image/png') chain = chain.png({ compressionLevel: 8 });
        await chain
          .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
          .toFile(finalPath); // 不调用 withMetadata => 输出不含 EXIF
      }
    } catch {
      await unlink(tmpPath).catch(() => {});
      await unlink(finalPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '图片处理失败');
    } finally {
      await unlink(tmpPath).catch(() => {});
    }

    // ---- 复核处理结果 ----
    const head2 = Buffer.alloc(12);
    try {
      const fs = await import('node:fs/promises');
      const handle = await fs.open(finalPath, 'r');
      await handle.read(head2, 0, 12, 0);
      await handle.close();
    } catch {
      await unlink(finalPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '图片处理失败');
    }
    const finalType = detectImageType(head2);
    if (!finalType) {
      await unlink(finalPath).catch(() => {});
      throw new HttpError(400, 'upload_failed', '图片处理失败');
    }

    const actualSize = (await stat(finalPath)).size;
    const ext = extensionFor(finalType);
    const filename = `${randomBytes(16).toString('hex')}${ext}`;
    const finalTarget = join(dir, filename);
    await rename(finalPath, finalTarget);

    const path = `/uploads/${filename}`;

    // ---- 写库（失败删文件）----
    try {
      await query(
        `INSERT INTO uploads (uploader_id, path, mime_type, byte_size, sha256)
         VALUES ($1, $2, $3, $4, $5)`,
        [uploaderId, path, finalType, actualSize, sha256]
      );
    } catch (error) {
      await unlink(finalTarget).catch(() => {});
      throw error;
    }

    return reply.status(201).send({
      path,
      bytes: actualSize,
      mimeType: finalType,
      // 压缩信息（前端可提示）
      originalBytes: undefined,
    });
  });
}