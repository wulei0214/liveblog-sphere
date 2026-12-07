import test from 'node:test';
import assert from 'node:assert/strict';

import { createStorageStore } from '../src/lib/storageStore.js';

/** 内存隔离存储：全程不触碰全局 localStorage/sessionStorage */
const createMemoryStorage = () => {
  const values = new Map();
  return {
    getItem: (key) => (values.has(key) ? values.get(key) : null),
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  };
};

test('工厂拒绝不实现 getItem/setItem 的存储', () => {
  assert.throws(() => createStorageStore(null), TypeError);
  assert.throws(() => createStorageStore({ getItem: () => null }), TypeError);
  assert.throws(() => createStorageStore({ setItem: () => {} }), TypeError);
});

test('create/getById 走注入存储，键名与 JSON 格式不变', () => {
  const storage = createMemoryStorage();
  const store = createStorageStore(storage);
  const created = store.create('posts', { id: 'p1', title: '文章' });

  assert.equal(created.id, 'p1');
  assert.deepEqual(JSON.parse(storage.getItem('posts')), [{ id: 'p1', title: '文章' }]);
  assert.deepEqual(store.getById('posts', 'p1'), { id: 'p1', title: '文章' });
  assert.equal(store.getById('posts', 'missing'), null);
});

test('getAll/update/remove/query/clearTable 在隔离存储上行为正确', () => {
  const storage = createMemoryStorage();
  const store = createStorageStore(storage);

  store.createMany('users', [
    { id: 'u1', role: 'admin' },
    { id: 'u2', role: 'user' },
  ]);
  assert.equal(store.getAll('users').length, 2);

  const updated = store.update('users', 'u2', { role: 'editor' });
  assert.equal(updated.role, 'editor');
  assert.equal(store.update('users', 'missing', { role: 'x' }), null);

  assert.deepEqual(store.query('users', (u) => u.role === 'editor').map((u) => u.id), ['u2']);

  assert.equal(store.remove('users', 'u1'), true);
  assert.equal(store.remove('users', 'u1'), false);
  assert.equal(store.getAll('users').length, 1);

  store.clearTable('users');
  assert.deepEqual(store.getAll('users'), []);
});

test('隔离存储互不串扰：两个 store 写同一键名互不影响', () => {
  const storageA = createMemoryStorage();
  const storageB = createMemoryStorage();
  const storeA = createStorageStore(storageA);
  const storeB = createStorageStore(storageB);

  storeA.create('posts', { id: 'a1' });
  storeB.create('posts', { id: 'b1' });

  assert.deepEqual(storeA.getAll('posts').map((p) => p.id), ['a1']);
  assert.deepEqual(storeB.getAll('posts').map((p) => p.id), ['b1']);
});

test('损坏 JSON 时 getAll 容错返回空数组且不抛错', () => {
  const storage = createMemoryStorage();
  storage.setItem('posts', '{not-json');
  const store = createStorageStore(storage);
  assert.deepEqual(store.getAll('posts'), []);
});

test('create 无 id 抛错且不写入', () => {
  const storage = createMemoryStorage();
  const store = createStorageStore(storage);
  assert.throws(() => store.create('posts', { title: '无ID' }), /记录必须有ID/);
  assert.equal(storage.getItem('posts'), null);
});
