import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ImapSource } from '../src/mail/imap.js';
import { suggest } from '../src/sorter.js';

const fakeClient = (moveResult) => ({
  getMailboxLock: async () => ({ release() {} }),
  messageMove: async () => moveResult,
});

test('a move the server refuses is an error, never a success', async () => {
  const src = new ImapSource({ user: 'me@gmail.com', pass: 'x' });
  src.folders = { all: '[Gmail]/All Mail', trash: '[Gmail]/Trash', inbox: 'INBOX' };
  src.client = fakeClient(false);
  await assert.rejects(() => src.trash([1, 2, 3]), /refused/);
  await assert.rejects(() => src.restore([1]), /no longer in Trash/);
});

test('OLLAMA_HOST on another computer is refused', () => {
  const sorter = new URL('../src/sorter.js', import.meta.url).href;
  const run = (host) => execFileSync(process.execPath, ['--input-type=module', '-e', `const m = await import(${JSON.stringify(sorter)}); const r = await m.ollamaModels(async () => { throw new Error('no network in this test'); }); console.log(JSON.stringify(r));`], { env: { ...process.env, OLLAMA_HOST: host }, encoding: 'utf8', cwd: fileURLToPath(new URL('..', import.meta.url)) }).trim();
  assert.equal(JSON.parse(run('http://192.168.1.20:11434')).remote, true);
  assert.equal(JSON.parse(run('gpu-box.example:11434')).remote, true);
  assert.equal(JSON.parse(run('127.0.0.1:11500')).remote, undefined);
  assert.equal(JSON.parse(run('0.0.0.0')).remote, undefined);
});

test('the kind alone decides what is ticked', () => {
  const s = { count: 40, important: 30, unsub: 0, by: 'model', rule: 'person' };
  for (const category of ['promo', 'newsletter', 'social', 'notification']) assert.equal(suggest({ ...s, category }), true, category);
  for (const category of ['receipt', 'person', 'work', 'other']) assert.equal(suggest({ ...s, category, by: 'rules', important: 0, unsub: 40 }), false, category);
});
