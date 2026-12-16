// A fake Gmail on localhost (hoodiecrow, an in-memory IMAP test server) and a fake Ollama.
import http from 'node:http';
import hoodiecrow from 'hoodiecrow-imap';

const raw = (from, subject, { unsub = false, kb = 1 } = {}) =>
  `From: ${from}\r\nTo: me@gmail.example\r\nSubject: ${subject}\r\nDate: Mon, 7 Dec 2026 10:00:00 +0000\r\n${unsub ? 'List-Unsubscribe: <mailto:u@x.example>\r\n' : ''}\r\n` + 'x'.repeat(kb * 1024);

export function fakeMailbox() {
  const all = [];
  for (let i = 0; i < 30; i++) all.push({ raw: raw('"Mega Deals" <deals@mega.example>', `${i}% off tonight`, { unsub: true, kb: 20 }), 'X-GM-LABELS': i < 5 ? ['\\Inbox'] : [] });
  for (let i = 0; i < 12; i++) all.push({ raw: raw('"Weekly News" <news@weekly.example>', `Issue ${i}`, { unsub: true, kb: 8 }) });
  for (let i = 0; i < 6; i++) all.push({ raw: raw('"Sam" <sam@friend.example>', `Photos ${i}`, { kb: 40 }), flags: i === 0 ? ['\\Flagged'] : [], 'X-GM-LABELS': ['\\Important', '\\Inbox'] });
  for (let i = 0; i < 4; i++) all.push({ raw: raw('"Shop" <orders@shop.example>', `Your receipt #${100 + i}`, { kb: 3 }) });
  // A newsletter with one starred issue: the starred one must never move.
  all.push({ raw: raw('"Mega Deals" <deals@mega.example>', 'Starred deal', { unsub: true, kb: 2 }), flags: ['\\Flagged'] });
  return {
    INBOX: { messages: [] },
    '': { separator: '/', folders: { '[Gmail]': { folders: { 'All Mail': { 'special-use': '\\All', messages: all }, Trash: { 'special-use': '\\Trash', messages: [] } } } } },
  };
}

export async function startImap(storage = fakeMailbox()) {
  const server = hoodiecrow({
    plugins: ['SPECIAL-USE', 'X-GM-EXT-1', 'MOVE', 'UIDPLUS', 'QUOTA', 'ID', 'ENABLE'],
    storage,
    quota: { root: 'User quota', STORAGE: 15 * 1024 * 1024 },
    users: { 'me@gmail.example': { password: 'app-pass' } },
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.server.address().port;
  return { port, close: () => new Promise((r) => server.close(r)), server };
}

/** A stand-in for Ollama: answers like a model that labels everything by a fixed table. */
export async function startFakeOllama(label = () => 'promo') {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    const j = body ? JSON.parse(body) : {};
    calls.push({ path: req.url, body: j });
    res.setHeader('content-type', 'application/json');
    if (req.url === '/api/tags') return res.end(JSON.stringify({ models: [{ name: 'tiny:1b', size: 1.1 * 2 ** 30 }] }));
    if (req.url === '/api/show') return res.end(JSON.stringify({ capabilities: ['completion', 'thinking'] }));
    if (req.url === '/api/chat') {
      const rows = j.messages[0].content.split('\n').filter((l) => /^\d+\. sender:/.test(l));
      const results = rows.map((l) => ({ i: Number(l.split('.')[0]), category: label(l) }));
      return res.end(JSON.stringify({ message: { content: JSON.stringify({ results }) } }));
    }
    res.statusCode = 404; res.end('{}');
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  return { url: `http://127.0.0.1:${srv.address().port}`, calls, close: () => new Promise((r) => srv.close(r)) };
}
