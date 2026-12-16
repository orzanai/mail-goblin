// Mail Goblin page. Talks only to the local server it was served from.
'use strict';

const TOKEN = document.querySelector('meta[name=goblin-token]').content;
const $ = (id) => document.getElementById(id);
const NAMES = { newsletter: 'Newsletters', promo: 'Promos', notification: 'Notifications', social: 'Social', receipt: 'Receipts', person: 'People', work: 'Work', other: 'Other' };
const ONE = { newsletter: 'Newsletter', promo: 'Promo', notification: 'Notification', social: 'Social', receipt: 'Receipt', person: 'Person', work: 'Work', other: 'Other' };
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

let state = null;
let selected = new Set();
let pickedOnce = false;
let userTouched = false; // the person changed ticks themselves, so a finished model sort does not overwrite them
let lastSortStatus = 'idle';
let tab = 'suggested';
let sortKey = 'bytes', sortDir = -1;
let previewOk = null;
let pollTimer = null;

const api = async (name, body) => {
  const r = await fetch(`/api/${name}`, {
    method: body === undefined ? 'GET' : 'POST',
    headers: { 'x-goblin-token': TOKEN, ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `The goblin tripped (${r.status}).`);
  return j;
};

const gb = (b) => (b >= 2 ** 30 ? `${(b / 2 ** 30).toFixed(b >= 10 * 2 ** 30 ? 1 : 2)} GB` : b >= 2 ** 20 ? `${Math.round(b / 2 ** 20)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const num = (n) => n.toLocaleString('en-US');
const ago = (iso) => {
  if (!iso) return '';
  const d = (Date.now() - Date.parse(iso)) / 864e5;
  if (!Number.isFinite(d)) return '';
  if (d < 1) return 'today';
  if (d < 31) return `${Math.round(d)} d ago`;
  if (d < 365) return `${Math.round(d / 30.4)} mo ago`;
  return `${(d / 365).toFixed(1)} y ago`;
};
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const icon = (id) => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('class', 'icon'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', `#${id}`); s.append(u); return s; };

let toastTimer;
const toast = (msg) => { const t = $('toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastTimer); toastTimer = setTimeout(() => (t.hidden = true), 5000); };

// ───── the readout counts to its value, like a scale settling ─────
let shownUsed = 0, rafId;
function settle(target) {
  cancelAnimationFrame(rafId);
  const from = shownUsed, t0 = performance.now(), dur = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 900;
  const step = (now) => {
    const k = dur ? Math.min(1, (now - t0) / dur) : 1;
    shownUsed = from + (target - from) * (1 - Math.pow(1 - k, 4));
    $('readout-used').textContent = shownUsed.toFixed(1);
    if (k < 1) rafId = requestAnimationFrame(step);
  };
  rafId = requestAnimationFrame(step);
}

function chomp() {
  for (const id of ['feed-goblin']) { const g = $(id); g.classList.remove('chomping'); void g.getBoundingClientRect(); g.classList.add('chomping'); }
}

// ───── render ─────
function renderScale(s) {
  const limit = s.quota?.limit || 0;
  const used = s.quota?.used ?? s.mailBytes + s.trash.bytes;
  const mailInScan = s.mailBytes;
  const byCat = {};
  for (const x of s.senders) byCat[x.category] = (byCat[x.category] || 0) + x.bytes;
  const listed = Object.values(byCat).reduce((a, b) => a + b, 0);
  if (mailInScan > listed) byCat.other = (byCat.other || 0) + (mailInScan - listed);
  const drive = Math.max(0, used - mailInScan - s.trash.bytes);
  const total = limit || used || 1;
  const segs = [];
  const weighed = s.scan.status === 'done';
  // Until the mail is weighed, nothing can be split into mail and Drive & Photos.
  if (!weighed) segs.push({ cls: 'seg-drive', v: used, label: 'Used', color: css('--other') });
  else if (limit) segs.push({ cls: 'seg-drive', v: drive, label: 'Drive & Photos', color: css('--other') });
  if (weighed) for (const c of s.categories) if (byCat[c]) segs.push({ cls: '', v: byCat[c], label: NAMES[c], color: css(`--c-${c}`) });
  if (weighed && s.trash.bytes) segs.push({ cls: 'seg-skip', v: s.trash.bytes, label: 'In Trash, still counts', skip: true });
  if (limit) segs.push({ cls: 'seg-free', v: Math.max(0, limit - used), label: 'Free', free: true });

  const bar = $('bar'); bar.replaceChildren();
  const legend = $('legend'); legend.replaceChildren();
  for (const g of segs) {
    const d = el('div', `seg ${g.cls}`);
    d.style.flexGrow = String(g.v / total);
    if (g.color) d.style.background = g.color;
    d.title = `${g.label}: ${gb(g.v)}`;
    bar.append(d);
    const li = el('li'); const sw = el('i');
    if (g.skip) sw.className = 'skip-swatch'; else if (g.free) { sw.style.background = '#fff'; sw.style.border = '1.5px solid ' + css('--ink-3'); } else sw.style.background = g.color;
    li.append(sw, document.createTextNode(`${g.label} `), el('b', '', gb(g.v)));
    legend.append(li);
  }
  bar.setAttribute('aria-label', segs.map((g) => `${g.label} ${gb(g.v)}`).join(', '));
  settle(used / 2 ** 30);
  $('readout-of').textContent = limit ? ` / ${Math.round(limit / 2 ** 30)} GB` : ' GB of mail';

  const note = $('scale-note'); note.replaceChildren();
  if (!limit && s.scan.status === 'done') note.append(el('b', '', gb(mailInScan)), ` of mail in ${num(s.messages)} emails. Your provider did not report its storage total, so this shows mail only.`);
  else if (!limit) note.textContent = 'Weighing your mail…';
  else if (s.trash.bytes) note.append(s.kind === 'demo' ? 'Empty the demo Trash and this drops to ' : 'Empty Trash in Gmail and this drops to ', el('b', '', `${(Math.max(0, used - s.trash.bytes) / 2 ** 30).toFixed(1)} GB`), '.');
  else if (s.scan.status === 'done') note.append(el('b', '', gb(mailInScan)), ` of mail in ${num(s.messages)} emails from ${num(s.senders.length)}${s.senders.length >= 400 ? '+' : ''} senders.`);
  else note.textContent = 'Gmail, Drive and Photos share this space.';
}

function counts(s) {
  const c = { all: s.senders.length, suggested: s.senders.filter((x) => x.suggested).length };
  for (const k of s.categories) c[k] = s.senders.filter((x) => x.category === k).length;
  return c;
}

function renderTabs(s) {
  const c = counts(s);
  const wrap = $('tabs'); wrap.replaceChildren();
  const list = [['suggested', 'Goblin picks'], ['all', 'All'], ...s.categories.filter((k) => c[k]).map((k) => [k, NAMES[k]])];
  for (const [k, label] of list) {
    const b = el('button', 'tab'); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(tab === k));
    if (s.categories.includes(k)) { const dot = el('i'); dot.style.background = css(`--c-${k}`); b.append(dot); }
    b.append(document.createTextNode(label + ' '), el('span', 'n', num(c[k])));
    b.addEventListener('click', () => { tab = k; renderTabs(state); renderRows(state); });
    wrap.append(b);
  }
}

function visible(s) {
  const q = $('search').value.trim().toLowerCase();
  return s.senders
    .filter((x) => tab === 'all' || (tab === 'suggested' ? x.suggested : x.category === tab))
    .filter((x) => !q || x.address.includes(q) || x.name.toLowerCase().includes(q))
    .sort((a, b) => sortDir * ((a[sortKey] ?? '') > (b[sortKey] ?? '') ? 1 : (a[sortKey] ?? '') < (b[sortKey] ?? '') ? -1 : 0));
}

function renderRows(s) {
  const rows = visible(s);
  const max = Math.max(1, ...s.senders.map((x) => x.bytes));
  const body = $('rows'); body.replaceChildren();
  for (const x of rows) {
    const tr = el('tr'); tr.className = selected.has(x.address) ? 'on' : '';
    const c = css(`--c-${x.category}`);
    const td0 = el('td', 'c-check'); const cb = el('input'); cb.type = 'checkbox'; cb.checked = selected.has(x.address); cb.setAttribute('aria-label', `Tick ${x.name || x.address}`);
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => toggle(x.address, cb.checked));
    td0.append(cb);
    const td1 = el('td', 'c-sender'); const who = el('div', 'who'); const nm = el('b', '', x.name || x.address);
    if (x.starred) { const st = el('span', 'star'); st.title = `${x.starred} starred: never moved`; st.append(icon('i-star'), document.createTextNode(String(x.starred))); nm.append(st); }
    who.append(nm, el('span', '', x.address)); td1.append(who);
    const td2 = el('td', 'c-cat'); const chip = el('span', 'chip'); chip.style.setProperty('--c', c); chip.append(el('i'), document.createTextNode(ONE[x.category] + ' '));
    if (x.by === 'model') { const ai = el('span', 'ai', '· model'); ai.title = 'Sorted by your local model'; chip.append(ai); }
    td2.append(chip);
    const td3 = el('td', 'c-num', num(x.count));
    const td4 = el('td', 'c-size'); const sz = el('div', 'size'); const tr0 = el('div', 'size-track'); const fill = el('div', 'size-fill');
    fill.style.width = `${Math.max(1.5, (100 * x.bytes) / max)}%`; fill.style.setProperty('--c', c); tr0.append(fill); sz.append(tr0, el('b', '', gb(x.bytes))); td4.append(sz);
    const td5 = el('td', 'c-date', ago(x.newest));
    tr.append(td0, td1, td2, td3, td4, td5);
    tr.addEventListener('click', () => toggle(x.address, !selected.has(x.address)));
    body.append(tr);
  }
  const em = $('empty');
  em.textContent = $('search').value.trim() ? 'No sender matches that search.' : tab === 'suggested' ? (s.senders.length ? 'Nothing left that the goblin would pick. Look under All if you want to feed it more.' : 'No senders yet.') : 'No sender in this group.';
  em.hidden = rows.length > 0;
  const all = $('check-all');
  all.checked = rows.length > 0 && rows.every((x) => selected.has(x.address));
  all.indeterminate = !all.checked && rows.some((x) => selected.has(x.address));
}

function renderFeed(s) {
  const pick = s.senders.filter((x) => selected.has(x.address));
  const bytes = pick.reduce((n, x) => n + x.bytes, 0);
  const emails = pick.reduce((n, x) => n + x.eatable, 0);
  const starred = pick.reduce((n, x) => n + x.starred, 0);
  $('sel-gb').textContent = pick.length ? gb(bytes) : '0 MB';
  $('sel-meta').textContent = s.sort.status === 'running' ? 'Wait a moment: the goblin is still sorting with your model.' : pick.length ? `${num(emails)} emails from ${num(pick.length)} sender${pick.length > 1 ? 's' : ''}${starred ? `, ${starred} starred stay` : ''}` : 'Tick senders to weigh them.';
  const sorting = s.sort.status === 'running';
  $('preview-btn').disabled = !pick.length || s.busy || sorting;
  // One button: the first click shows what will move, the second click moves it.
  const eat = $('eat-btn');
  eat.disabled = !pick.length || s.busy || sorting;
  eat.replaceChildren(icon('i-trash'), previewOk ? `Yes, move ${num(previewOk.count)} emails` : 'Move to Trash');
  $('trash-gb').textContent = s.trash.bytes ? gb(s.trash.bytes) : 'empty';
  $('skip').classList.toggle('is-empty', !s.trash.bytes);
  $('empty-demo').hidden = !(s.kind === 'demo' && s.trash.count);
  $('gmail-trash').hidden = s.kind === 'demo';
  $('undo-btn').hidden = !s.last;
}

function renderModel(s) {
  const sel = $('model-select'); const status = $('model-status'); const btn = $('sort-btn');
  const names = s.ollama.models.map((m) => m.name);
  if (sel.dataset.names !== names.join(',')) {
    sel.replaceChildren(...s.ollama.models.map((m) => { const o = el('option', '', `${m.name} (${m.gb} GB)`); o.value = m.name; return o; }));
    sel.dataset.names = names.join(',');
  }
  sel.hidden = btn.hidden = !names.length;
  status.replaceChildren();
  if (s.ollama.remote) status.textContent = 'OLLAMA_HOST points to another computer, so Mail Goblin sorts by rules only.';
  else if (!s.ollama.up) status.append(el('b', '', 'Sorted by simple rules only. '), 'For a smarter sort, start ', link('Ollama', 'https://ollama.com/download'), '.');
  else if (!names.length) status.append(el('b', '', 'Sorted by simple rules only. '), 'For a smarter sort, run ', el('b', '', 'ollama pull qwen3:4b'), '.');
  else if (s.sort.status === 'running') status.append(el('b', '', `Sorting with ${s.sort.model}… `), s.sort.total ? `${s.sort.done} of ${s.sort.total} unclear senders` : 'waking the model');
  else if (s.sort.status === 'done') status.append(el('b', '', `Sorted by ${s.sort.model}. `), `It checked ${s.sort.sorted} unclear senders`, s.sort.skipped ? `; ${s.sort.skipped} were already clear.` : '.');
  else if (s.sort.status === 'failed') status.append(el('b', '', 'Sorted by simple rules only. '), `The model failed: ${s.sort.error}`);
  else if (s.scan.status === 'done') status.append(el('b', '', 'Sorted by simple rules only. '), 'Click Sort with this model for a smarter sort.');
  btn.disabled = s.sort.status === 'running' || s.scan.status !== 'done';
  btn.textContent = s.sort.status === 'running' ? 'Sorting…' : s.sort.status === 'done' ? 'Sort again' : 'Sort with this model';
  $('model').classList.toggle('is-working', s.sort.status === 'running');
}
const link = (t, href) => { const a = el('a', '', t); a.href = href; a.target = '_blank'; a.rel = 'noreferrer'; return a; };

function render() {
  const s = state;
  $('connect').hidden = s.connected;
  $('work').hidden = !s.connected;
  $('account').hidden = !s.connected;
  if (!s.connected) return;
  $('account-label').textContent = s.kind === 'demo' ? 'Made-up demo mailbox' : s.label;
  const scanning = s.scan.status === 'running' || s.scan.status === 'idle';
  $('scan').hidden = !scanning && s.scan.status !== 'failed';
  if (s.scan.status === 'failed') $('scan-text').textContent = `The scan stopped: ${s.scan.error}`;
  else if (scanning) {
    $('scan-fill').style.width = s.scan.total ? `${(100 * s.scan.done) / s.scan.total}%` : '4%';
    $('scan-text').textContent = s.scan.total ? `Weighing ${num(s.scan.done)} of ${num(s.scan.total)} emails. Only sender, subject and size are read.` : 'Opening your mailbox…';
  }
  const pickSuggested = () => { selected = new Set(s.senders.filter((x) => x.suggested).map((x) => x.address)); previewOk = null; $('confirm').hidden = true; };
  if (s.scan.status === 'done' && !pickedOnce) { pickedOnce = true; pickSuggested(); }
  // When the model finishes, its kinds replace the rules' first guess, and so do the ticks.
  if (s.sort.status === 'done' && lastSortStatus === 'running' && !userTouched) pickSuggested();
  lastSortStatus = s.sort.status;
  const known = new Set(s.senders.map((x) => x.address));
  for (const a of [...selected]) if (!known.has(a)) selected.delete(a);
  renderScale(s); renderTabs(s); renderRows(s); renderFeed(s); renderModel(s);
}

async function refresh() {
  state = await api('state');
  render();
  const live = state.scan.status === 'running' || state.sort.status === 'running' || state.busy;
  clearTimeout(pollTimer);
  if (live) pollTimer = setTimeout(() => refresh().catch(() => {}), 500);
}

function toggle(addr, on) {
  userTouched = true;
  if (on) selected.add(addr); else selected.delete(addr);
  previewOk = null; $('confirm').hidden = true;
  renderRows(state); renderFeed(state);
}

// ───── actions ─────
$('connect-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('connect-error'); err.hidden = true;
  const btn = $('connect-btn'); btn.disabled = true; btn.textContent = 'Connecting…';
  try {
    await api('connect', { email: $('email').value.trim(), password: $('password').value.replace(/\s+/g, ''), host: $('host').value.trim() });
    $('password').value = '';
    await startScan();
  } catch (x) { err.textContent = x.message; err.hidden = false; } finally { btn.disabled = false; btn.textContent = 'Connect and weigh my mail'; }
});
$('demo-btn').addEventListener('click', async () => { await api('connect', { demo: true }); await startScan(); });
async function startScan() { pickedOnce = false; userTouched = false; selected = new Set(); previewOk = null; await api('scan', {}); await refresh(); }
$('disconnect').addEventListener('click', async () => { await api('disconnect', {}); selected = new Set(); await refresh(); });
$('refresh').addEventListener('click', async () => { try { await api('scan', {}); pickedOnce = true; userTouched = true; await refresh(); } catch (x) { toast(x.message); } });
$('search').addEventListener('input', () => renderRows(state));
$('check-all').addEventListener('change', (e) => { for (const x of visible(state)) toggle(x.address, e.target.checked); });
for (const b of document.querySelectorAll('.sort')) b.addEventListener('click', () => {
  const k = b.dataset.sort; sortDir = sortKey === k ? -sortDir : -1; sortKey = k;
  for (const o of document.querySelectorAll('.sort')) o.removeAttribute('aria-sort');
  b.setAttribute('aria-sort', sortDir < 0 ? 'descending' : 'ascending');
  renderRows(state);
});
$('sort-btn').addEventListener('click', async () => { try { await api('sort', { model: $('model-select').value }); await refresh(); } catch (x) { toast(x.message); } });

async function preview() {
  try {
    const p = await api('clear', { addresses: [...selected], preview: true });
    previewOk = p;
    const c = $('confirm'); c.replaceChildren('Move ', el('b', '', `${num(p.count)} emails`), ` (${gb(p.bytes)}) from ${num(p.senders)} sender${p.senders > 1 ? 's' : ''} to Trash? Starred mail stays.`); c.hidden = false;
    renderFeed(state);
  } catch (x) { toast(x.message); }
}
$('preview-btn').addEventListener('click', preview);
$('eat-btn').addEventListener('click', async () => {
  if (!previewOk) return preview();
  const btn = $('eat-btn'); btn.disabled = true;
  try {
    chomp();
    const r = await api('clear', { addresses: [...selected] });
    selected = new Set(); previewOk = null; $('confirm').hidden = true;
    const res = $('result'); res.replaceChildren('The goblin ate ', el('b', '', `${num(r.moved)} emails`), ` (${gb(r.bytes)}). They are in Trash until you empty it.`); res.hidden = false;
    await refresh();
  } catch (x) { toast(x.message); await refresh(); }
});
$('undo-btn').addEventListener('click', async () => {
  try { const r = await api('undo', {}); $('result').hidden = true; toast(`Put ${num(r.restored)} emails back in your Inbox.`); await refresh(); } catch (x) { toast(x.message); }
});
$('empty-demo').addEventListener('click', async () => { try { await api('emptyDemoTrash', {}); $('result').hidden = true; await refresh(); } catch (x) { toast(x.message); } });

// Start. "#demo" in the address opens the made-up mailbox straight away (mail-goblin --demo).
(async () => {
  try {
    await refresh();
    if (!state.connected && location.hash === '#demo') { await api('connect', { demo: true }); await startScan(); }
  } catch (x) { toast(x.message); }
})();
