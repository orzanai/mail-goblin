// The real mailbox: any IMAP server, tuned for Gmail.
// Reads only envelopes, sizes, flags and one header. Never reads message bodies.
// Clearing is a MOVE to the Trash folder: nothing is ever expunged or deleted for good.
import { ImapFlow } from 'imapflow';

const UNSUB = /^list-unsubscribe:/im;

/** Known providers, so people only type their address and an app password. */
export const PROVIDERS = {
  'gmail.com': { host: 'imap.gmail.com', port: 993 },
  'googlemail.com': { host: 'imap.gmail.com', port: 993 },
  'outlook.com': { host: 'outlook.office365.com', port: 993 },
  'hotmail.com': { host: 'outlook.office365.com', port: 993 },
  'live.com': { host: 'outlook.office365.com', port: 993 },
  'icloud.com': { host: 'imap.mail.me.com', port: 993 },
  'me.com': { host: 'imap.mail.me.com', port: 993 },
  'yahoo.com': { host: 'imap.mail.yahoo.com', port: 993 },
};

export const providerFor = (email) => PROVIDERS[String(email).split('@')[1]?.toLowerCase()] || null;

/** An ISO date, or null when the value is missing or not a real date. */
export function isoDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

export class ImapSource {
  /** @param {{user: string, pass: string, host?: string, port?: number, secure?: boolean}} opts */
  constructor(opts) {
    const p = providerFor(opts.user) || {};
    this.opts = { host: opts.host || p.host, port: opts.port || p.port || 993, secure: opts.secure ?? true, user: opts.user, pass: opts.pass };
    if (!this.opts.host) throw new Error('Unknown mail provider: give the IMAP host.');
    this.kind = 'imap';
    this.client = null;
    this.folders = null;
  }

  get label() { return this.opts.user; }

  async connect() {
    this.client = new ImapFlow({
      host: this.opts.host, port: this.opts.port, secure: this.opts.secure,
      auth: { user: this.opts.user, pass: this.opts.pass },
      logger: false, emitLogs: false,
      // The test server has no TLS; a real provider always uses it.
      ...(this.opts.secure ? {} : { doSTARTTLS: false }),
    });
    this.client.on('error', () => {});
    await this.client.connect();
    const list = await this.client.list();
    const by = (use) => list.find((m) => m.specialUse === use)?.path;
    // Gmail keeps every message once in "All Mail"; other providers keep them in INBOX.
    this.folders = { all: by('\\All') || 'INBOX', trash: by('\\Trash') || null, inbox: 'INBOX', gmail: !!by('\\All') };
    if (!this.folders.trash) throw new Error('This mailbox has no Trash folder, so Mail Goblin will not touch it.');
    return this.folders;
  }

  async close() { try { await this.client?.logout(); } catch {} this.client = null; }

  /** Used and total storage in bytes, from the server's QUOTA answer. Null when the server has none. */
  async quota() {
    if (!this.client.capabilities.has('QUOTA')) return null;
    try {
      const q = await this.client.getQuota(this.folders.inbox);
      if (q?.storage?.limit) return { used: q.storage.usage, limit: q.storage.limit };
    } catch {}
    return null;
  }

  /** Every message's envelope, size and flags, in the folder that holds them all. */
  async scan(onProgress = () => {}) {
    const lock = await this.client.getMailboxLock(this.folders.all, { readOnly: true });
    const out = [];
    try {
      const total = this.client.mailbox.exists || 0;
      if (!total) return out;
      const gm = this.client.capabilities.has('X-GM-EXT-1');
      for await (const m of this.client.fetch('1:*', { uid: true, envelope: true, internalDate: true, size: true, flags: true, labels: gm, headers: ['list-unsubscribe'] })) {
        const f = m.envelope?.from?.[0] || {};
        out.push({
          uid: m.uid,
          address: String(f.address || '').toLowerCase(),
          name: f.name || '',
          subject: m.envelope?.subject || '',
          // Senders can write any Date header, so fall back to when the server received the email.
          date: isoDate(m.envelope?.date) || isoDate(m.internalDate),
          size: m.size || 0,
          unsub: UNSUB.test(m.headers ? m.headers.toString('utf8') : ''),
          starred: !!m.flags?.has('\\Flagged'),
          important: !!m.labels?.has('\\Important'),
          inbox: gm ? !!m.labels?.has('\\Inbox') : this.folders.all === 'INBOX',
        });
        if (out.length % 250 === 0) onProgress(out.length, total);
      }
      onProgress(out.length, total);
    } finally { lock.release(); }
    return out;
  }

  /** Move these messages to Trash. Returns where each one went, so it can be put back. */
  async trash(uids) {
    if (!uids.length) return { moved: 0, map: [] };
    const lock = await this.client.getMailboxLock(this.folders.all);
    try {
      const r = await this.client.messageMove(uids, this.folders.trash, { uid: true });
      // imapflow answers false (it does not throw) when the server refuses the move.
      if (!r) throw new Error('The mail server refused to move these emails. Nothing was moved.');
      const map = r.uidMap ? [...r.uidMap.entries()] : [];
      return { moved: map.length, map, unmapped: !r.uidMap };
    } finally { lock.release(); }
  }

  /** Put messages back from Trash into the Inbox. */
  async restore(trashUids) {
    if (!trashUids.length) return { restored: 0 };
    const lock = await this.client.getMailboxLock(this.folders.trash);
    try {
      const r = await this.client.messageMove(trashUids, this.folders.inbox, { uid: true });
      if (!r) throw new Error('Those emails are no longer in Trash (it may have been emptied), so they could not be put back.');
      return { restored: r.uidMap ? r.uidMap.size : 0 };
    } finally { lock.release(); }
  }

  /** Size of what is sitting in Trash: it still counts against the quota until emptied. */
  async trashBytes() {
    const lock = await this.client.getMailboxLock(this.folders.trash, { readOnly: true });
    let bytes = 0, count = 0;
    try {
      if (!this.client.mailbox.exists) return { bytes, count };
      for await (const m of this.client.fetch('1:*', { size: true })) { bytes += m.size || 0; count++; }
    } finally { lock.release(); }
    return { bytes, count };
  }
}
