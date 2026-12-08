import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyExternalImageUrl, scanExternalImages } from '../src/lib/externalImageScan.js';

// ---------- classifyExternalImageUrl ----------

test('分类：https/http/protocolRelative/dataUri 正确归类', () => {
  assert.equal(classifyExternalImageUrl('https://cdn.example.com/a.png'), 'https');
  assert.equal(classifyExternalImageUrl('http://cdn.example.com/a.png'), 'http');
  assert.equal(classifyExternalImageUrl('//cdn.example.com/a.png'), 'protocolRelative');
  assert.equal(classifyExternalImageUrl('data:image/png;base64,iVBORw0KGgo='), 'dataUri');
});

test('分类：相对路径、/uploads/、锚点、mailto:、about: 均为 internal', () => {
  assert.equal(classifyExternalImageUrl('images/a.png'), 'internal');
  assert.equal(classifyExternalImageUrl('/uploads/a.png'), 'internal');
  assert.equal(classifyExternalImageUrl('#anchor'), 'internal');
  assert.equal(classifyExternalImageUrl('mailto:a@b.c'), 'internal');
  assert.equal(classifyExternalImageUrl('about:blank'), 'internal');
});

test('分类：空串、null、非字符串、带空白为 internal', () => {
  assert.equal(classifyExternalImageUrl(''), 'internal');
  assert.equal(classifyExternalImageUrl('   '), 'internal');
  assert.equal(classifyExternalImageUrl(null), 'internal');
  assert.equal(classifyExternalImageUrl(123), 'internal');
  assert.equal(classifyExternalImageUrl(undefined), 'internal');
});

test('分类：首尾空白先 trim 再判断', () => {
  assert.equal(classifyExternalImageUrl('  https://a.com/x.png  '), 'https');
});

// ---------- scanExternalImages：正常路径 ----------

test('混合 Markdown 与 HTML 图片，各类计数与行号正确', () => {
  const posts = [
    {
      id: 'p1',
      title: '混合',
      content: [
        '前导文字',
        '![图一](https://cdn.example.com/one.png)',
        '文字 ![图二](http://cdn.example.com/two.jpg) 尾随',
        '<img src="https://a.com/x.png" alt="x">',
        "<img src='//cdn.example.com/rel.png'>",
        '![内嵌](data:image/gif;base64,R0lGOD=)',
      ].join('\n'),
    },
  ];
  const result = scanExternalImages(posts);
  assert.equal(result.posts.length, 1);
  assert.deepEqual(
    result.posts[0].images,
    [
      { url: 'https://cdn.example.com/one.png', line: 2, kind: 'https' },
      { url: 'http://cdn.example.com/two.jpg', line: 3, kind: 'http' },
      { url: 'https://a.com/x.png', line: 4, kind: 'https' },
      { url: '//cdn.example.com/rel.png', line: 5, kind: 'protocolRelative' },
      { url: 'data:image/gif;base64,R0lGOD=', line: 6, kind: 'dataUri' },
    ],
  );
  assert.equal(result.summary.totalPosts, 1);
  assert.equal(result.summary.postsWithExternal, 1);
  assert.equal(result.summary.totalImages, 5);
  assert.deepEqual(result.summary.byKind, { http: 1, https: 2, protocolRelative: 1, dataUri: 1 });
});

test('同一 URL 多行出现分别记录，行号各自正确', () => {
  const posts = [
    {
      id: 'p2',
      title: '重复',
      content: '![a](https://same.com/i.png)\n正文\n![b](https://same.com/i.png)',
    },
  ];
  const result = scanExternalImages(posts);
  assert.deepEqual(
    result.posts[0].images.map((img) => img.line),
    [1, 3],
  );
  assert.equal(result.summary.totalImages, 2);
  assert.equal(result.summary.byKind.https, 2);
});

test('postsWithExternal 只统计含外链的文章', () => {
  const posts = [
    { id: 'a', title: '有外链', content: '![x](https://a.com/1.png)' },
    { id: 'b', title: '无外链', content: '![x](/uploads/local.png)' },
    { id: 'c', title: '也无外链', content: '纯文字' },
  ];
  const result = scanExternalImages(posts);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].id, 'a');
  assert.equal(result.summary.totalPosts, 3);
  assert.equal(result.summary.postsWithExternal, 1);
  assert.equal(result.summary.totalImages, 1);
});

// ---------- scanExternalImages：失败/边界路径 ----------

test('posts=null 返回空结构', () => {
  const result = scanExternalImages(null);
  assert.deepEqual(result.posts, []);
  assert.deepEqual(result.summary, {
    totalPosts: 0,
    postsWithExternal: 0,
    totalImages: 0,
    byKind: { http: 0, https: 0, protocolRelative: 0, dataUri: 0 },
  });
});

test('posts=[] 返回空结构', () => {
  const result = scanExternalImages([]);
  assert.deepEqual(result.posts, []);
  assert.equal(result.summary.totalPosts, 0);
});

test('post 缺 content 视为空串，不产生记录', () => {
  const result = scanExternalImages([{ id: 'x', title: '缺正文' }]);
  assert.deepEqual(result.posts, []);
  assert.equal(result.summary.postsWithExternal, 0);
  assert.equal(result.summary.totalPosts, 1);
});

test('content 非字符串视为空串', () => {
  const result = scanExternalImages([
    { id: 'y', title: '数字正文', content: 12345 },
    { id: 'z', title: '对象正文', content: { bad: true } },
  ]);
  assert.deepEqual(result.posts, []);
  assert.equal(result.summary.postsWithExternal, 0);
});

test('空 url 判 internal 不计入', () => {
  const result = scanExternalImages([{ id: 'e', title: '空url', content: '![a]()' }]);
  assert.deepEqual(result.posts, []);
  assert.equal(result.summary.totalImages, 0);
});

test('相对路径图片判 internal 不计入 summary', () => {
  const result = scanExternalImages([
    { id: 'r', title: '相对', content: '![a](/uploads/pic.png)\n<img src="images/b.jpg">' },
  ]);
  assert.deepEqual(result.posts, []);
  assert.equal(result.summary.totalImages, 0);
  assert.deepEqual(result.summary.byKind, { http: 0, https: 0, protocolRelative: 0, dataUri: 0 });
});

test('dataUri 判 external 并计入 dataUri', () => {
  const result = scanExternalImages([
    { id: 'd', title: 'dataUri', content: '![d](data:image/png;base64,AAAA)' },
  ]);
  assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].images[0].kind, 'dataUri');
  assert.equal(result.summary.byKind.dataUri, 1);
});

test('![a](url "title") 带标题语法正确提取 url', () => {
  const result = scanExternalImages([
    { id: 't', title: '带标题', content: '![alt](https://a.com/p.png "图片标题")' },
  ]);
  assert.deepEqual(result.posts[0].images, [{ url: 'https://a.com/p.png', line: 1, kind: 'https' }]);
});

test('同一行多图分别记录', () => {
  const result = scanExternalImages([
    {
      id: 'm',
      title: '同行多图',
      content: '<img src="https://a.com/1.png"><img src="http://b.com/2.png"> ![c](https://c.com/3.png)',
    },
  ]);
  assert.equal(result.posts[0].images.length, 3);
  assert.deepEqual(
    result.posts[0].images.map((img) => img.line),
    [1, 1, 1],
  );
  assert.equal(result.summary.totalImages, 3);
});

// ---------- 纯函数性 ----------

test('纯函数性：调用前后输入对象不被修改', () => {
  const input = [
    { id: 'p1', title: 'A', content: '![x](https://a.com/1.png)\n<img src="//b.com/2.png">' },
    { id: 'p2', title: 'B', content: '![y](/uploads/local.png)' },
  ];
  const before = JSON.parse(JSON.stringify(input));
  scanExternalImages(input);
  assert.deepEqual(input, before);
});
