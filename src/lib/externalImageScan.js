/**
 * 外链图片扫描（MIG-03）
 *
 * 依据：docs/IMPLEMENTATION-BACKLOG.md MIG-03——
 * 扫描旧演示数据 posts 中的 Markdown 图片与 HTML <img> 标签，
 * 识别外部图片 URL（http/https/协议相对/data URI），为迁移预检提供数据。
 *
 * 本模块是纯函数：不读 localStorage、不发网络请求、不修改输入。
 */

'use strict';

/** 图片 URL 分类结果（internal 为站内/相对路径等非外链） */
const EXTERNAL_KINDS = ['http', 'https', 'protocolRelative', 'dataUri'];

/** Markdown 图片语法：![alt](url "title")，alt/url 均不跨行 */
const MD_IMAGE_RE = /!\[[^\]\n]*\]\(\s*([^)\s]+)(?:\s+"[^"\n]*")?\s*\)/g;

/** HTML <img> 标签的 src 属性，兼容单引号与双引号 */
const HTML_IMG_RE = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"\n]*)"|'([^'\n]*)')/gi;

/**
 * 分类单个图片 URL。
 * trim 后判断：data: 开头 → dataUri；// 开头 → protocolRelative；
 * http:// / https:// → http / https；其余（空串、相对路径、
 * /uploads/、#锚点、mailto:、about: 等）→ internal。
 * @param {string|null} url 原始 URL（可能带 Markdown 转义或首尾空白）
 * @returns {'http'|'https'|'protocolRelative'|'dataUri'|'internal'}
 */
export const classifyExternalImageUrl = (url) => {
  if (typeof url !== 'string') return 'internal';
  const trimmed = url.trim();
  if (trimmed === '') return 'internal';
  if (trimmed.startsWith('data:')) return 'dataUri';
  if (trimmed.startsWith('//')) return 'protocolRelative';
  if (trimmed.startsWith('https://')) return 'https';
  if (trimmed.startsWith('http://')) return 'http';
  return 'internal';
};

/**
 * 扫描 posts 中的外链图片。
 * @param {Array<{id: string, title?: string, content?: string}>} posts 旧演示数据文章列表
 * @returns {{posts: Array, summary: object}} 仅包含含外链图片的文章；internal 不计入
 */
export const scanExternalImages = (posts) => {
  // 容错：非数组输入返回空结构
  const list = Array.isArray(posts) ? posts : [];

  const resultPosts = [];
  const byKind = { http: 0, https: 0, protocolRelative: 0, dataUri: 0 };
  let totalImages = 0;

  for (const post of list) {
    // 容错：单个 post 缺 content 或 content 非字符串，按空串处理
    const content = typeof (post && post.content) === 'string' ? post.content : '';
    if (content === '') continue;

    const lines = content.split(/\r\n|\r|\n/);
    // 记录图片 {url, line, kind}，url 为 trim 后的原始串（未分类的也暂存，稍后过滤）
    const found = [];

    lines.forEach((lineText, idx) => {
      const line = idx + 1; // 1-based 行号

      // Markdown 图片：同一行多图分别记录
      MD_IMAGE_RE.lastIndex = 0;
      let mdMatch;
      while ((mdMatch = MD_IMAGE_RE.exec(lineText)) !== null) {
        const url = mdMatch[1].trim();
        const kind = classifyExternalImageUrl(url);
        found.push({ url, line, kind });
      }

      // HTML <img src=...>：同一行多图分别记录
      HTML_IMG_RE.lastIndex = 0;
      let imgMatch;
      while ((imgMatch = HTML_IMG_RE.exec(lineText)) !== null) {
        const url = (imgMatch[1] !== undefined ? imgMatch[1] : imgMatch[2]).trim();
        const kind = classifyExternalImageUrl(url);
        found.push({ url, line, kind });
      }
    });

    // 只保留 external 四类，internal 不计入
    const externalImages = found.filter((item) => EXTERNAL_KINDS.includes(item.kind));
    for (const item of externalImages) {
      byKind[item.kind] += 1;
      totalImages += 1;
    }

    if (externalImages.length > 0) {
      resultPosts.push({
        id: post && post.id !== undefined ? post.id : null,
        title: post && post.title !== undefined ? post.title : null,
        images: externalImages,
      });
    }
  }

  return {
    posts: resultPosts,
    summary: {
      totalPosts: list.length,
      postsWithExternal: resultPosts.length,
      totalImages,
      byKind,
    },
  };
};
