import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { createApp } from '../src/server.js';
import { ImapSource } from '../src/mail/imap.js';
import { DemoSource } from '../src/mail/demo.js';
import { startImap, startFakeOllama } from './helpers.js';

// Every outgoing connection the process makes during these tests, to prove nothing leaves the computer.
const hosts = new Set();
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...a) {
  const o = typeof a[0] === 'object' && !Array.isArray(a[0]) ? a[0] : { port: a[0], host: a[1] };
  if (o.host || o.port) hosts.add(o.host || 'localhost');
  return realConnect.apply(this, a);
};

const boot = async (ollama, extra = {}) => {
  const fetchImpl = (u, o) => fetch(String(u).replace('http://127.0.0.1:11434', ollama ? ollama.url : 'http://127.0.0.1:9'), o);
  const app = createApp({ fetchImpl, ...extra });
  const port = await app.listen(0);
  const call = (name, body, headers = {}) => fetch(`http://127.0.0.1:${port}/api/${name}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-goblin-token': app.token, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = async (name, body) => { const r = await call(name, body); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
  const until = async (pred) => { for (let i = 0; i < 400; i++) { const s = await json('state'); if (pred(s)) return s; await new Promise((r) => setTimeout(r, 25)); } throw new Error('timed out'); };
  return { app, port, call, json, until };
};

test('the page carries the token, and the API refuses calls without it', async () => {
  const t = await boot();
  try {
    const page = await (await fetch(`http://127.0.0.1:${t.port}/`)).text();
    assert.ok(page.includes(t.app.token));
    assert.equal((await t.call('state', undefined, { 'x-goblin-token': 'nope' })).status, 403);
    assert.equal((await t.call('connect', { demo: true }, { origin: 'https://evil.example' })).status, 403);
    // A page served under another name for this address (DNS rebinding) is refused.
    const r = await new Promise((resolve) => {
      const s = net.connect(t.port, '127.0.0.1', () => s.write(`GET / HTTP/1.1\r\nHost: evil.example:${t.port}\r\nConnection: close\r\n\r\n`));
      let d = ''; s.on('data', (c) => (d += c)); s.on('end', () => resolve(d));
    });
    assert.match(r, /^HTTP\/1\.1 421/);
    assert.equal((await fetch(`http://127.0.0.1:${t.port}/..%2fpackage.json`)).status, 404);
  } finally { await t.app.close(); }
});

test('demo: scan, preview, eat, undo, and Trash still counts until emptied', async () => {
  const t = await boot();
  try {
    await t.json('connect', { demo: true });
    await t.json('scan', {});
    const s = await t.until((x) => x.scan.status === 'done');
    assert.ok(s.senders.length >= 15);
    const promo = s.senders.find((x) => x.address === 'deals@megamart.example');
    assert.equal(promo.suggested, true);
    assert.equal(s.senders.find((x) => x.address === 'mum@family.example').suggested, false);
    const usedBefore = s.quota.used;
    const pre = await t.json('clear', { addresses: [promo.address], preview: true });
    assert.equal(pre.count, promo.count - promo.starred);
    const after0 = await t.json('state');
    assert.equal(after0.messages, s.messages, 'preview changes nothing');
    const r = await t.json('clear', { addresses: [promo.address] });
    assert.equal(r.moved, pre.count);
    const after = await t.json('state');
    assert.equal(after.messages, s.messages - pre.count);
    assert.equal(after.trash.count, pre.count);
    assert.equal(after.quota.used, usedBefore, 'Trash still counts against the quota');
    await t.json('undo', {});
    const back = await t.json('state');
    assert.equal(back.messages, s.messages);
    assert.equal(back.trash.count, 0);
    await t.json('clear', { addresses: [promo.address] });
    await t.json('emptyDemoTrash', {});
    const emptied = await t.json('state');
    assert.ok(emptied.quota.used < usedBefore - pre.bytes * 0.99);
  } finally { await t.app.close(); }
});

test('after the scan the model sorts by itself, only the unclear senders, and only into known kinds', async () => {
  const ollama = await startFakeOllama((line) => (line.includes('mum@') ? 'promo' : line.includes('cloudbox') ? 'not-a-category' : 'newsletter'));
  const t = await boot(ollama);
  try {
    await t.json('connect', { demo: true });
    await t.json('scan', {});
    const s = await t.until((x) => x.scan.status === 'done' && x.sort.status === 'done');
    assert.deepEqual(s.ollama, { up: true, models: [{ name: 'tiny:1b', gb: 1.1 }] });
    assert.equal(s.sort.model, 'tiny:1b', 'the installed model ran without a click');
    const cb = s.senders.find((x) => x.address === 'no-reply@cloudbox.example');
    assert.equal(cb.by, 'rules', 'an answer outside the list is ignored');
    const asked = ollama.calls.filter((c) => c.path === '/api/chat').flatMap((c) => c.body.messages[0].content.split('\n').filter((l) => /^\d+\. sender:/.test(l)));
    assert.equal(asked.length, 5, 'only the senders the rules are unsure about go to the model');
    assert.ok(!asked.some((l) => l.includes('megamart') || l.includes('socialnet') || l.includes('bank.example')));
    assert.equal(s.sort.skipped, 15);
    const mum = s.senders.find((x) => x.address === 'mum@family.example');
    assert.equal(mum.category, 'promo');
    assert.equal(mum.suggested, true, 'every sender of an eatable kind is ticked');
    const chat = ollama.calls.find((c) => c.path === '/api/chat').body;
    assert.equal(chat.think, false);
    assert.equal(chat.format.properties.results.items.properties.category.enum.length, 8);
    await assert.rejects(() => t.json('sort', { model: 'not-installed' }), /installed/);
  } finally { await t.app.close(); await ollama.close(); }
});

test('real IMAP path: starred mail is never moved', async () => {
  const imap = await startImap();
  const t = await boot(null, { makeSource: (b) => new ImapSource({ user: b.email, pass: b.password, host: '127.0.0.1', port: imap.port, secure: false }) });
  try {
    await assert.rejects(() => t.json('connect', { email: 'me@gmail.example', password: 'bad', host: '127.0.0.1' }), /Sign-in failed/);
    await t.json('connect', { email: 'me@gmail.example', password: 'app-pass', host: '127.0.0.1' });
    await t.json('scan', {});
    await t.until((x) => x.scan.status === 'done');
    const r = await t.json('clear', { addresses: ['deals@mega.example'] });
    assert.equal(r.moved, 30);
    const s = await t.json('state');
    assert.equal(s.senders.find((x) => x.address === 'deals@mega.example').count, 1, 'the starred one stays');
  } finally { await t.app.close(); await imap.close(); }
});

test('a placeholder quota from Gmail (5 TB, 0 used) is ignored', async () => {
  class FakeQuota extends DemoSource { async quota() { return { used: 0, limit: 5 * 2 ** 40 }; } }
  const t = await boot(null, { makeSource: () => new FakeQuota() });
  try {
    await t.json('connect', { email: 'side@gmail.com', password: 'x' });
    await t.json('scan', {});
    const s = await t.until((x) => x.scan.status === 'done');
    assert.equal(s.quota, null, 'a quota smaller than the mail itself is not shown');
    assert.ok(s.mailBytes > 0);
  } finally { await t.app.close(); }
});

test('nothing connects anywhere but this computer', () => {
  assert.ok(hosts.size > 0);
  for (const h of hosts) assert.ok(['127.0.0.1', 'localhost', '::1'].includes(h), `connected to ${h}`);
});
