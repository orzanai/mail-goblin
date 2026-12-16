// The local web app. It listens on 127.0.0.1 only, so nothing outside this computer can reach it.
// Every /api call needs the per-run token printed into the page, and the Host and Origin must be this server,
// so another website open in the browser cannot drive it.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { ImapSource, providerFor } from './mail/imap.js';
import { DemoSource } from './mail/demo.js';
import { groupBySender, sortRules, sortWithModel, ollamaModels, CATEGORIES } from './sorter.js';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2' };
const MAX_BODY = 64 * 1024;

export function createApp({ fetchImpl = fetch, makeSource } = {}) {
  const token = crypto.randomBytes(24).toString('hex');
  let port = 0;
  const S = {
    source: null, folders: null, quota: null, trash: { bytes: 0, count: 0 },
    messages: [], senders: [], categoryOf: new Map(),
    scan: { status: 'idle', done: 0, total: 0, error: null },
    sort: { status: 'idle', done: 0, total: 0, model: null, error: null, sorted: 0, failed: 0, skipped: 0 },
    last: null, busy: false, error: null, sortCtl: null,
  };

  const mkSource = makeSource || ((body) => (body.demo ? new DemoSource() : new ImapSource({ user: body.email, pass: body.password, host: body.host || undefined, port: body.port ? Number(body.port) : undefined })));

  const regroup = () => {
    S.senders = groupBySender(S.messages);
    sortRules(S.senders);
    for (const s of S.senders) {
      const c = S.categoryOf.get(s.address);
      if (c) { s.category = c.category; s.by = c.by; s.suggested = c.suggested; }
    }
  };
  const remember = () => { for (const s of S.senders) if (s.by === 'model') S.categoryOf.set(s.address, { category: s.category, by: s.by, suggested: s.suggested }); };

  const refreshCounts = async () => {
    S.quota = await S.source.quota();
    S.trash = await S.source.trashBytes();
  };

  function startSort(model) {
    if (S.sort.status === 'running') return;
    S.model = model;
    S.sortCtl = new AbortController();
    S.sort = { status: 'running', done: 0, total: 0, model, error: null, sorted: 0, failed: 0, skipped: 0 };
    (async () => {
      try {
        const r = await sortWithModel(S.senders, model, { fetchImpl, signal: S.sortCtl.signal, onProgress: (d, t) => { S.sort.done = d; S.sort.total = t; } });
        remember();
        Object.assign(S.sort, r, { status: S.sortCtl.signal.aborted ? 'stopped' : 'done' });
      } catch (e) { S.sort = { ...S.sort, status: 'failed', error: e.message }; }
    })();
  }

  // Gmail sometimes answers the IMAP quota question with a placeholder (5 TB, 0 used).
  // A quota that is smaller than the mail we just weighed cannot be true, so the scale then shows mail only.
  const trustQuota = (q, weighed) => (q && q.limit > 0 && q.used > 0 && q.used >= weighed * 0.95 ? q : null);

  const view = async () => {
    const mailBytes = S.messages.reduce((n, m) => n + m.size, 0);
    return {
      connected: !!S.source, kind: S.source?.kind || null, label: S.source?.label || null, folders: S.folders,
      quota: trustQuota(S.quota, mailBytes + S.trash.bytes), trash: S.trash, mailBytes, messages: S.messages.length,
      scan: S.scan, sort: { ...S.sort }, busy: S.busy, error: S.error, last: S.last ? { moved: S.last.moved, bytes: S.last.bytes, senders: S.last.senders.length } : null,
      categories: CATEGORIES,
      senders: S.senders.slice(0, 400).map(({ uids, ...s }) => ({ ...s, eatable: s.count - s.starred })),
      ollama: await ollamaModels(fetchImpl),
    };
  };

  const actions = {
    async connect(body) {
      if (S.source) await S.source.close();
      Object.assign(S, { source: null, messages: [], senders: [], categoryOf: new Map(), last: null, error: null });
      S.scan = { status: 'idle', done: 0, total: 0, error: null };
      S.sort = { status: 'idle', done: 0, total: 0, model: null, error: null, sorted: 0, failed: 0, skipped: 0 };
      if (!body.demo) {
        if (!/^[^@\s]+@[^@\s]+$/.test(String(body.email || ''))) throw new Error('Type your email address.');
        if (!body.password) throw new Error('Paste your app password.');
        if (!body.host && !providerFor(body.email)) throw new Error('Mail Goblin does not know this provider: add its IMAP server.');
      }
      const src = mkSource(body);
      try { S.folders = await src.connect(); } catch (e) {
        await src.close?.();
        throw new Error(/auth|credential|login|invalid/i.test(e.message || '') || e.authenticationFailed ? 'Sign-in failed. Check the address and the app password (your normal password will not work).' : `Could not connect: ${e.message}`);
      }
      S.source = src;
      await refreshCounts();
      return { ok: true };
    },
    async disconnect() {
      S.sortCtl?.abort();
      if (S.source) await S.source.close();
      Object.assign(S, { source: null, folders: null, quota: null, trash: { bytes: 0, count: 0 }, messages: [], senders: [], categoryOf: new Map(), last: null });
      S.scan = { status: 'idle', done: 0, total: 0, error: null };
      S.sort = { status: 'idle', done: 0, total: 0, model: null, error: null, sorted: 0, failed: 0, skipped: 0 };
      return { ok: true };
    },
    async scan() {
      need();
      if (S.scan.status === 'running') return { ok: true };
      S.scan = { status: 'running', done: 0, total: 0, error: null };
      (async () => {
        try {
          S.messages = await S.source.scan((done, total) => { S.scan.done = done; S.scan.total = total; });
          regroup();
          await refreshCounts();
          S.scan.status = 'done';
        } catch (e) { S.scan = { ...S.scan, status: 'failed', error: e.message }; return; }
        // With a model installed, the goblin sorts with it straight away: the rules are only the first guess.
        try {
          const { models } = await ollamaModels(fetchImpl);
          const names = models.map((m) => m.name);
          const model = [S.model, 'qwen3:4b'].find((n) => n && names.includes(n)) || names[0];
          if (model) startSort(model);
        } catch {}
      })();
      return { ok: true };
    },
    async sort(body) {
      need();
      if (!S.senders.length) throw new Error('Scan first.');
      if (S.sort.status === 'running') return { ok: true };
      const { models } = await ollamaModels(fetchImpl);
      const model = String(body.model || '');
      if (!models.some((m) => m.name === model)) throw new Error('Pick a model that is installed in Ollama.');
      startSort(model);
      return { ok: true };
    },
    async stopSort() { S.sortCtl?.abort(); return { ok: true }; },
    /** Move every non-starred email from these senders to Trash. preview: true only counts. */
    async clear(body) {
      need();
      const want = new Set((Array.isArray(body.addresses) ? body.addresses : []).map(String));
      if (!want.size) throw new Error('Tick at least one sender.');
      const pick = S.messages.filter((m) => want.has(m.address) && !m.starred);
      const bytes = pick.reduce((n, m) => n + m.size, 0);
      if (body.preview) return { preview: true, count: pick.length, bytes, senders: want.size };
      if (S.busy) throw new Error('Still working on the last request.');
      S.busy = true;
      try {
        const r = await S.source.trash(pick.map((m) => m.uid));
        // Without UIDPLUS the server does not say which emails moved: weigh the mailbox again instead of guessing.
        if (r.unmapped) { S.messages = await S.source.scan(); regroup(); await refreshCounts(); S.last = null; return { ok: true, moved: pick.length, bytes, noUndo: true }; }
        const gone = new Set(r.map.map(([from]) => from));
        S.messages = S.messages.filter((m) => !gone.has(m.uid));
        S.last = { moved: gone.size, bytes: pick.filter((m) => gone.has(m.uid)).reduce((n, m) => n + m.size, 0), senders: [...want], trashUids: r.map.map(([, to]) => to) };
        regroup();
        await refreshCounts();
        return { ok: true, moved: S.last.moved, bytes: S.last.bytes };
      } finally { S.busy = false; }
    },
    async undo() {
      need();
      if (!S.last?.trashUids?.length) throw new Error('Nothing to put back.');
      S.busy = true;
      try {
        const r = await S.source.restore(S.last.trashUids).finally(() => { S.last = null; });
        S.messages = await S.source.scan();
        regroup();
        await refreshCounts();
        return { ok: true, restored: r.restored };
      } finally { S.busy = false; }
    },
    async refresh() { need(); await refreshCounts(); return { ok: true }; },
    async emptyDemoTrash() {
      need();
      if (S.source.kind !== 'demo') throw new Error('Empty Trash in Gmail itself: Mail Goblin never deletes mail for good.');
      await S.source.emptyTrash(); S.last = null; await refreshCounts(); return { ok: true };
    },
  };
  const need = () => { if (!S.source) throw new Error('Connect a mailbox first.'); };

  const allowedHost = (h) => h === `127.0.0.1:${port}` || h === `localhost:${port}`;
  const send = (res, code, body, type = 'application/json; charset=utf-8') => {
    res.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const readBody = (req) => new Promise((resolve, reject) => {
    let n = 0; const chunks = [];
    req.on('data', (c) => { n += c.length; if (n > MAX_BODY) { reject(new Error('Too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch { reject(new Error('Bad JSON')); } });
    req.on('error', reject);
  });

  const server = http.createServer(async (req, res) => {
    try {
      if (!allowedHost(req.headers.host || '')) return send(res, 421, { error: 'Wrong host' });
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (url.pathname.startsWith('/api/')) {
        if (req.headers['x-goblin-token'] !== token) return send(res, 403, { error: 'Bad token' });
        const origin = req.headers.origin;
        if (origin && !allowedHost(origin.replace(/^http:\/\//, ''))) return send(res, 403, { error: 'Bad origin' });
        const name = url.pathname.slice(5);
        if (req.method === 'GET' && name === 'state') return send(res, 200, await view());
        if (req.method !== 'POST' || !Object.hasOwn(actions, name)) return send(res, 404, { error: 'No such action' });
        if (!/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 415, { error: 'JSON only' });
        const body = await readBody(req);
        try { return send(res, 200, await actions[name](body)); } catch (e) { return send(res, 400, { error: e.message }); }
      }
      if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
      const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
      const file = path.resolve(PUBLIC, rel);
      if (!file.startsWith(PUBLIC + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', 'text/plain');
      let data = fs.readFileSync(file);
      if (rel === 'index.html') data = data.toString('utf8').replace('__GOBLIN_TOKEN__', token);
      return send(res, 200, data, TYPES[path.extname(file)] || 'application/octet-stream');
    } catch (e) { return send(res, 500, { error: 'Something broke: ' + e.message }); }
  });

  return {
    token, state: S, actions,
    listen: (p = 4747) => new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(p, '127.0.0.1', () => { port = server.address().port; resolve(port); });
    }),
    close: async () => { S.sortCtl?.abort(); if (S.source) await S.source.close(); await new Promise((r) => server.close(r)); },
  };
}
