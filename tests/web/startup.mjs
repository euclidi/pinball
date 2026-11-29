import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const shell = readFileSync(new URL('../../apps/web/shell.html', import.meta.url), 'utf8');
const begin = shell.indexOf('async function withDeadline(');
const end = shell.indexOf('crossOriginIsolate().then(', begin);
assert(begin >= 0 && end > begin);
let reloads, store;
const context = vm.createContext({ setTimeout, clearTimeout, Promise });
vm.runInContext(shell.slice(begin, end), context);
function setup({ isolated = false, attempted = false, worker } = {}) {
   context.crossOriginIsolated = isolated;
   context.navigator = { serviceWorker: worker };
   reloads = 0;
   store = new Map(attempted ? [['isolating', '1']] : []);
   context.sessionStorage = { getItem: k => store.get(k), removeItem: k => store.delete(k), setItem: (k, v) => store.set(k, v) };
   context.location = { reload: () => reloads++ };
}
const test = async (name, fn) => { await fn(); console.log('PASS', name); };
await test('already isolated', async () => {
   setup({ isolated: true, attempted: true });
   assert.equal(await context.crossOriginIsolate(), 'isolated');
   assert.equal(store.size, 0); assert.equal(reloads, 0);
});
await test('no service worker', async () => {
   setup(); assert.equal(await context.crossOriginIsolate(), 'unsupported'); assert.equal(reloads, 0);
});
await test('reload loop prevention', async () => {
   setup({ attempted: true, worker: {} });
   assert.equal(await context.crossOriginIsolate(), 'unsupported'); assert.equal(store.size, 0); assert.equal(reloads, 0);
});
await test('registered and controlled', async () => {
   setup({ worker: { register: async path => assert.equal(path, 'sw.js'), ready: Promise.resolve(), controller: {} } });
   assert.equal(await context.crossOriginIsolate(), 'reloading'); assert.equal(store.get('isolating'), '1'); assert.equal(reloads, 1);
});
await test('wait for controller', async () => {
   let removed = false;
   const worker = { register: async () => {}, ready: Promise.resolve(), controller: null,
      addEventListener: (type, fn) => queueMicrotask(() => { worker.controller = {}; fn(); }),
      removeEventListener: () => { removed = true; } };
   setup({ worker }); assert.equal(await context.crossOriginIsolate(), 'reloading'); assert.equal(removed, true); assert.equal(reloads, 1);
});
await test('registration rejection', async () => {
   setup({ worker: { register: async () => { throw Error('denied'); }, ready: Promise.resolve() } });
   await assert.rejects(context.crossOriginIsolate(), /denied/); assert.equal(reloads, 0);
});
await test('deadline resolves', async () => assert.equal(await context.withDeadline(Promise.resolve(42), 20, 'timeout'), 42));
await test('deadline rejects', async () => await assert.rejects(context.withDeadline(new Promise(() => {}), 5, 'timeout'), /timeout/));
