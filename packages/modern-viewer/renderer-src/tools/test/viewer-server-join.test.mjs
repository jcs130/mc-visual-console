import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../src/viewer-server-join.js', import.meta.url), 'utf8');
const css = await readFile(new URL('../../src/viewer-server-join.css', import.meta.url), 'utf8');
const settle = () => new Promise(resolve => setImmediate(resolve));
const response = (serverJoin, ok = true) => ({ ok: true, json: async () => ({ ok, serverJoin }) });

function fixture(search = '') {
  const listeners = {};
  const body = { append(element) { this.badge = element; } };
  const rail = { prepend(element) { this.badge = element; } };
  const timers = new Map();
  let timerId = 0;
  const window = {
    location: { search, pathname: '/third/' },
    navigator: { onLine: true },
    fetch(url, options) {
      assert.equal(url.href, 'https://viewer.example/minecraft/healthz');
      assert.equal(options.cache, 'no-store');
      window.reads += 1;
      return Promise.resolve(response({ title: '小鱼的 TIG', address: 'play.example', port: 42539 }));
    },
    reads: 0,
    setTimeout(callback, delay) { timers.set(++timerId, { callback, delay }); return timerId; },
    clearTimeout(id) { timers.delete(id); },
    addEventListener(name, fn) { listeners[name] = fn; },
  };
  const document = {
    baseURI: 'https://viewer.example/minecraft/third/',
    currentScript: { src: 'https://viewer.example/minecraft/viewer-server-join.js' },
    body,
    getElementById: () => body.badge ?? null,
    querySelector: selector => selector === '.viewer-rail-left' ? rail : null,
    createElement: () => ({ textContent: '', setAttribute() {}, append(...children) { this.children = children; } }),
  };
  runInNewContext(source, {
    window, document, URL, URLSearchParams, AbortController,
    MutationObserver: class { observe() {} disconnect() {} },
  });
  return {
    get badge() { return body.badge; },
    get railBadge() { return rail.badge; },
    window, listeners, timers,
    async poll() {
      const [id, tick] = [...timers].find(([, item]) => item.delay === 3000);
      timers.delete(id);
      tick.callback();
      await settle();
    },
  };
}

test('scopes the endpoint to the current health response through change, disconnect and old host', async () => {
  const f = fixture();
  await settle();
  assert.equal(f.badge.hidden, false);
  assert.equal(f.railBadge, undefined);
  assert.deepEqual([...f.badge.children].map(el => el.textContent), ['小鱼的 TIG', 'play.example:42539']);

  f.window.fetch = async () => response({ address: '2001:db8::1', port: 25565 });
  await f.poll();
  assert.equal(f.badge.children[1].textContent, '[2001:db8::1]:25565');

  f.window.fetch = async () => response(null);
  await f.poll();
  assert.equal(f.badge.hidden, true);
  assert.equal(f.badge.children[1].textContent, '');

  f.window.fetch = async () => response(undefined);
  await f.poll();
  assert.equal(f.badge.hidden, true);
  f.window.fetch = async () => response({ address: 'https://host.example/', port: 42539 });
  await f.poll();
  assert.equal(f.badge.hidden, true);
  f.window.fetch = async () => response({ address: 'host.example', port: 42539 }, false);
  await f.poll();
  assert.equal(f.badge.hidden, true);
  f.listeners.pagehide();
  assert.equal(f.timers.size, 0);
});

test('clears on network failure and ignores a response after leaving the page', async () => {
  const f = fixture();
  await settle();
  f.window.fetch = async () => { throw Error('connection lost'); };
  await f.poll();
  assert.equal(f.badge.hidden, true);

  let reply;
  f.window.fetch = () => new Promise(resolve => { reply = resolve; });
  await f.poll();
  f.listeners.pagehide();
  reply(response({ address: 'old.example', port: 42539 }));
  await settle();
  assert.equal(f.badge.hidden, true);
  assert.equal(f.badge.children[1].textContent, '');
  assert.equal(f.timers.size, 0);

  f.window.fetch = async () => response({ address: 'new.example', port: 25600 });
  f.listeners.pageshow({ persisted: true });
  await settle();
  assert.equal(f.badge.children[1].textContent, 'new.example:25600');
  f.listeners.pagehide();
});

test('skips photo and clean query modes and respects live clean mode styling', () => {
  for (const search of ['?photo=1', '?clean=1']) {
    const f = fixture(search);
    assert.equal(f.window.reads, 0);
    assert.equal(f.badge, undefined);
  }
  assert.match(css, /data-viewer-clean=true[^}]+display:none/u);
  assert.match(css, /left:50%;transform:translateX\(-50%\)/u);
  assert.match(css, /#viewer-server-join code\{[^}]*22px/u);
});
