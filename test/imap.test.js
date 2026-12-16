import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ImapSource, isoDate } from '../src/mail/imap.js';
import { groupBySender, sortRules } from '../src/sorter.js';
import { startImap, fakeMailbox } from './helpers.js';

const open = async (port) => {
  const src = new ImapSource({ user: 'me@gmail.example', pass: 'app-pass', host: '127.0.0.1', port, secure: false });
  await src.connect();
  return src;
};

test('finds All Mail and Trash by their special-use flags', async () => {
  const imap = await startImap();
  const src = await open(imap.port);
  try {
    assert.deepEqual(src.folders, { all: '[Gmail]/All Mail', trash: '[Gmail]/Trash', inbox: 'INBOX', gmail: true });
  } finally { await src.close(); await imap.close(); }
});

test('scans envelopes, sizes, stars, labels and the unsubscribe header', async () => {
  const imap = await startImap();
  const src = await open(imap.port);
  try {
    const msgs = await src.scan();
    assert.equal(msgs.length, 53);
    const deal = msgs.find((m) => m.address === 'deals@mega.example' && m.subject === '1% off tonight');
    assert.equal(deal.unsub, true);
    assert.ok(deal.size > 20 * 1024);
    const sam = msgs.filter((m) => m.address === 'sam@friend.example');
    assert.equal(sam.filter((m) => m.starred).length, 1);
    assert.ok(sam.every((m) => m.important && m.inbox));
    assert.equal(msgs.find((m) => m.address === 'orders@shop.example').unsub, false);
    const q = await src.quota();
    assert.equal(q.limit, 15 * 2 ** 30);
  } finally { await src.close(); await imap.close(); }
});

test('rules sort the fake mailbox sensibly', async () => {
  const imap = await startImap();
  const src = await open(imap.port);
  try {
    const senders = sortRules(groupBySender(await src.scan()));
    const cat = Object.fromEntries(senders.map((s) => [s.address, s.category]));
    assert.equal(cat['deals@mega.example'], 'promo');
    assert.equal(cat['news@weekly.example'], 'newsletter');
    assert.equal(cat['orders@shop.example'], 'receipt');
    assert.equal(cat['sam@friend.example'], 'person');
    const sug = Object.fromEntries(senders.map((s) => [s.address, s.suggested]));
    assert.deepEqual(sug, { 'deals@mega.example': true, 'news@weekly.example': true, 'orders@shop.example': false, 'sam@friend.example': false });
  } finally { await src.close(); await imap.close(); }
});

test('trash moves to Trash (nothing expunged for good), and restore brings it back', async () => {
  const imap = await startImap();
  const src = await open(imap.port);
  try {
    const msgs = await src.scan();
    const pick = msgs.filter((m) => m.address === 'news@weekly.example').map((m) => m.uid);
    const r = await src.trash(pick);
    assert.equal(r.moved, 12);
    assert.equal(r.map.length, 12);
    const after = await src.scan();
    assert.equal(after.length, 41);
    const t = await src.trashBytes();
    assert.equal(t.count, 12);
    assert.ok(t.bytes > 12 * 8 * 1024);
    const back = await src.restore(r.map.map(([, to]) => to));
    assert.equal(back.restored, 12);
    assert.equal((await src.trashBytes()).count, 0);
  } finally { await src.close(); await imap.close(); }
});

test('a wrong app password is refused', async () => {
  const imap = await startImap();
  const src = new ImapSource({ user: 'me@gmail.example', pass: 'wrong', host: '127.0.0.1', port: imap.port, secure: false });
  try { await assert.rejects(() => src.connect()); } finally { await src.close(); await imap.close(); }
});

test('an email with a broken Date header does not stop the scan', async () => {
  assert.equal(isoDate('not a date'), null);
  assert.equal(isoDate(undefined), null);
  assert.equal(isoDate('Mon, 7 Dec 2026 10:00:00 +0000'), '2026-12-07T10:00:00.000Z');
  const box = fakeMailbox();
  const all = box[''].folders['[Gmail]'].folders['All Mail'].messages;
  for (const date of ['not a date', 'Thu, 32 Foo 99999 99:99:99 +9999', ''])
    all.push({ raw: `From: "Odd" <odd@weird.example>\r\nTo: me@gmail.example\r\nSubject: broken date\r\nDate: ${date}\r\n\r\nhello` });
  const imap = await startImap(box);
  const src = new ImapSource({ user: 'me@gmail.example', pass: 'app-pass', host: '127.0.0.1', port: imap.port, secure: false });
  try {
    await src.connect();
    const msgs = await src.scan();
    const odd = msgs.filter((m) => m.address === 'odd@weird.example');
    assert.equal(odd.length, 3);
    for (const m of odd) assert.ok(m.date === null || !Number.isNaN(Date.parse(m.date)), `kept a usable date: ${m.date}`);
    assert.equal(groupBySender(msgs).find((s) => s.address === 'odd@weird.example').count, 3);
  } finally { await src.close(); await imap.close(); }
});
