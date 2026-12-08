/**
 * 图片上传（仅 active 成员）
 *
 * 限制：单文件 ≤ 10 MB；MIME 白名单（禁止 SVG）；文件名随机化；
 * 只存相对路径到数据库，实际文件由 nginx 静态服务。
 */
import type { FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdir, stat, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';

import { env } from '../env.ts';
import { HttpError, requireMember } from '../middleware/auth.ts';

const ALLOWED = new Map<string, string>([
  ['image/jpeg', '.jpg'],
  ['image/png', '.png'],
  ['image/webp', '.webp'],
  ['image/gif', '.gif'],
]);

export default async function uploadRoutes(app: FastifyInstance): Promise<void> {
  app.post('/', { preHandler: requireMember }, async (request, reply) => {
    const part = await request.file();
    if (!part) throw new HttpError(400, 'validation', '未收到文件');

    const ext = ALLOWED.get(part.mimetype);
    if (!ext) {
      // 消费掉流，避免连接挂起
      part.file.resume();
      throw new HttpError(400, 'unsupported_type', '仅支持 JPEG / PNG / WebP / GIF');
    }

    const dir = resolve(process.cwd(), env.uploadDir);
    await mkdir(dir, { recursive: true });

    const filename = `${randomBytes(16).toString('hex')}${ext}`;
    const target = join(dir, filename);

    let bytes = 0;
    try {
      await pipeline(part.file, createWriteStream(target));
      // 用文件实际大小回报（multipart 的 fileSize 限制已在上游生效）
      bytes = (await stat(target)).size;
    } catch (error) {
      await unlink(target).catch(() => {});
      if (error instanceof HttpError) throw error;
      throw new HttpError(400, 'upload_failed', '上传失败');
    }

    return reply.status(201).send({
      path: `/uploads/${filename}`,
      bytes,
      mimeType: part.mimetype,
    });
  });
}
