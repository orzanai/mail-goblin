// A made-up mailbox for trying Mail Goblin (and for screenshots) without touching real mail.
// Every sender here is invented.

const SENDERS = [
  // [name, address, kind, messages, average KB, has unsubscribe link]
  ['Pixel & Pine Weekly', 'news@pixelpine.example', 'newsletter', 412, 380, true],
  ['MegaMart Deals', 'deals@megamart.example', 'promo', 1260, 210, true],
  ['CloudBox', 'no-reply@cloudbox.example', 'notification', 940, 95, false],
  ['Photo Prints Co', 'offers@photoprints.example', 'promo', 330, 2600, true],
  ['Runway Fashion', 'hello@runway.example', 'promo', 780, 450, true],
  ['DevDigest', 'digest@devdigest.example', 'newsletter', 520, 160, true],
  ['Social Network', 'notify@socialnet.example', 'social', 2210, 48, true],
  ['Video Club', 'team@videoclub.example', 'newsletter', 205, 5400, true],
  ['Flight Finder', 'alerts@flightfinder.example', 'promo', 640, 120, true],
  ['Sam Rivera', 'sam.rivera@mail.example', 'person', 96, 1900, false],
  ['Studio Payroll', 'payroll@studio.example', 'receipt', 48, 310, false],
  ['Corner Bookshop', 'orders@cornerbooks.example', 'receipt', 72, 140, false],
  ['Game Store', 'newsletter@gamestore.example', 'promo', 455, 690, true],
  ['Mum', 'mum@family.example', 'person', 310, 3100, false],
  ['Recipe Box', 'recipes@recipebox.example', 'newsletter', 288, 520, true],
  ['Bank of Somewhere', 'statements@bank.example', 'receipt', 60, 220, false],
  ['Job Board', 'jobs@jobboard.example', 'notification', 870, 85, true],
  ['Conference Tickets', 'events@confticket.example', 'promo', 150, 1400, true],
  ['Project Tracker', 'notifications@tracker.example', 'notification', 1540, 40, false],
  ['Alex (work)', 'alex@company.example', 'person', 180, 2400, false],
];

const SUBJECTS = {
  newsletter: ['This week in design', 'Issue #{n}: what we read', 'Your Sunday reading list', 'The {n} links worth your time'],
  promo: ['{n}% off everything ends tonight', 'Last chance: free shipping', 'New arrivals picked for you', 'Your cart misses you'],
  notification: ['Your weekly summary', 'New sign-in on your account', 'Storage almost full', '{n} new updates'],
  social: ['You have {n} new notifications', 'Someone mentioned you', 'See what you missed', 'New follower'],
  person: ['Photos from the weekend', 'Re: dinner plans', 'The slides for Monday', 'Quick question'],
  receipt: ['Your receipt #{n}', 'Payslip for this month', 'Order {n} has shipped', 'Your statement is ready'],
};

const rng = (seed) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);

export class DemoSource {
  constructor() {
    this.kind = 'demo';
    const r = rng(42);
    this.all = [];
    this.trashBox = [];
    let uid = 1;
    const now = Date.parse('2026-12-01T12:00:00Z');
    for (const [name, address, kind, count, kb, unsub] of SENDERS) {
      for (let i = 0; i < count; i++) {
        const subj = SUBJECTS[kind][Math.floor(r() * 4)].replace('{n}', String(Math.floor(r() * 90) + 10));
        this.all.push({
          uid: uid++, address, name, subject: subj,
          date: new Date(now - Math.floor(r() * 9 * 365) * 864e5).toISOString(),
          size: Math.round(kb * 1024 * (0.4 + r() * 1.2)),
          unsub, starred: kind === 'person' && r() < 0.08, important: kind === 'person' || (kind === 'receipt' && r() < 0.5),
          inbox: r() < 0.3,
        });
      }
    }
    this.nextTrashUid = 1;
    // The rest of the 15 GB is Drive and Photos, which share the same quota.
    this.otherBytes = 9.1 * 2 ** 30;
  }

  get label() { return 'demo@mailgoblin.example'; }
  async connect() { return { all: 'All Mail', trash: 'Trash', inbox: 'INBOX', gmail: true }; }
  async close() {}
  async quota() {
    const mail = [...this.all, ...this.trashBox].reduce((s, m) => s + m.size, 0);
    return { used: this.otherBytes + mail, limit: 15 * 2 ** 30 };
  }
  async scan(onProgress = () => {}) {
    const out = this.all.map((m) => ({ ...m }));
    for (let i = 0; i <= out.length; i += 500) { onProgress(Math.min(i, out.length), out.length); await new Promise((r) => setTimeout(r, 25)); }
    return out;
  }
  async trash(uids) {
    const want = new Set(uids), map = [];
    this.all = this.all.filter((m) => {
      if (!want.has(m.uid)) return true;
      const t = this.nextTrashUid++;
      this.trashBox.push({ ...m, trashUid: t });
      map.push([m.uid, t]);
      return false;
    });
    return { moved: map.length, map };
  }
  async restore(trashUids) {
    const want = new Set(trashUids);
    let restored = 0;
    this.trashBox = this.trashBox.filter((m) => {
      if (!want.has(m.trashUid)) return true;
      const { trashUid, ...rest } = m;
      this.all.push({ ...rest, inbox: true });
      restored++;
      return false;
    });
    return { restored };
  }
  async trashBytes() { return { bytes: this.trashBox.reduce((s, m) => s + m.size, 0), count: this.trashBox.length }; }
  /** Demo only: what Gmail does when you empty Trash yourself. */
  async emptyTrash() { this.trashBox = []; }
}
