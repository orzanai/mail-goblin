<p align="center"><img src="public/goblin.svg" width="140" alt="Mail Goblin, a green goblin in a yellow hard hat"></p>

<h1 align="center">Mail Goblin</h1>

<p align="center"><b>A goblin that eats your old email, on your own computer.</b><br>
Get your 15 GB of Google storage back without handing your inbox to anyone.</p>

---

Gmail, Google Drive and Google Photos share one 15 GB allowance. When it fills up, new email stops arriving. Most of that space goes to a few senders you never read: newsletters, shops, app notifications.

Mail Goblin weighs every sender in your mailbox, sorts them with simple rules and, if you like, a local AI model through [Ollama](https://ollama.com). It then moves the senders you pick to Trash.

![Mail Goblin weighing a made-up mailbox: 14.4 of 15 GB used, with the senders it would clear](docs/desktop.png)

**Your email never leaves your computer.** Mail Goblin connects straight from your machine to Gmail over IMAP. There is no server, no account, no tracking, and no cloud AI. The page it opens runs on `127.0.0.1` and answers nothing else.

## What it does, and what it never does

| It does | It never does |
|---|---|
| Reads each email's sender, subject, size, star and labels | Read the message text or attachments |
| Groups mail by sender and ranks senders by how much space they take | Delete anything for good (it only moves mail to Trash) |
| Suggests newsletters, promos, notifications and social mail | Pick receipts, people or work mail for you |
| Shows how much it will move before it moves anything | Touch starred mail |
| Puts the last batch back with Undo | Send your mail, your password or any statistics anywhere |

Trash still counts against your 15 GB until it is emptied. Gmail empties it by itself after 30 days, or you can empty it in Gmail yourself. Mail Goblin never empties it for you.

## Quick start

You need [Node.js](https://nodejs.org) 20 or newer. It is plain Node with no system-specific code, so it should run on macOS, Windows and Linux. So far it has been run on macOS; the CI workflow runs the tests on all three.

```bash
git clone https://github.com/orzanai/mail-goblin.git
cd mail-goblin
npm install
npm start
```

Your browser opens Mail Goblin. Want to look around first? Run `npm run demo` instead: it opens a made-up mailbox, so nothing real is touched.

### 1. Make a Google app password

Gmail does not accept your normal password from apps like this one. It needs an app password:

1. Turn on [2-Step Verification](https://myaccount.google.com/signinoptions/twosv) if it is not on yet.
2. Open [App passwords](https://myaccount.google.com/apppasswords), type a name such as `Mail Goblin`, and click **Create**.
3. Copy the 16 letters. Paste them into Mail Goblin with your Gmail address.

Mail Goblin keeps the app password in memory only and forgets it when you sign out or stop the app. You can delete the app password on the same Google page at any time.

Mail Goblin is built and tested for Gmail. It also recognises Outlook, Hotmail, iCloud and Yahoo addresses, but those have not been tried yet (Microsoft may not accept app passwords over IMAP for personal accounts). For any other provider, open **Not Gmail?** and type its IMAP server.

### 2. Optional: smarter sorting with a local model

Mail Goblin sorts senders with rules on its own: unsubscribe links, `no-reply` addresses and words like *receipt* or *% off*. A small local model sorts them more accurately, and it still runs on your computer:

```bash
# install Ollama from https://ollama.com/download, then:
ollama pull qwen3:4b
```

Mail Goblin finds Ollama by itself and sorts with the model right after the scan (qwen3:4b if you have it). The line above the sender list always says which sort you are looking at: simple rules, or your model. It only asks the model about senders the rules can't place, such as people, no-reply alerts and unknown senders. Clear cases like mailing lists with an unsubscribe link, social networks and receipts are skipped, so a run stays short even with a bigger model. The model only sees each sender's name, address and a few subject lines, and it can only answer with one of eight categories. The code, not the model, decides what gets suggested.

## How to use it

1. **Weigh.** Mail Goblin scans your mailbox and shows the storage scale: Drive and Photos, mail by kind, what is in Trash, and what is free.
2. **Pick.** Every sender under Promos, Newsletters, Social and Notifications is ticked; Receipts, People and Work never are. Untick any you want to keep, or tick more yourself.
3. **Preview, then move to Trash.** The preview says how many emails will move and how much space they take. Nothing moves until you click **Move to Trash**.
4. **Empty Trash in Gmail.** Open Gmail's Trash, click **Empty Trash now**, then click **Weigh again** and watch the scale drop.

## Privacy and safety, in detail

- The server listens on `127.0.0.1` only. Every request needs a random token created when the app starts, and requests from other websites or other host names are refused.
- The page loads nothing from the internet: no fonts, scripts or images from other sites.
- Mail is read over IMAP with TLS, straight from your computer to your mail provider.
- Only headers are fetched (sender, subject, date, size, flags, labels, `List-Unsubscribe`). Message bodies are never downloaded.
- Clearing is an IMAP `MOVE` to the Trash folder. Mail Goblin never sends `EXPUNGE`.
- A test (`test/server.test.js`) fails if the app opens a connection to anything other than this computer.

## Commands

```bash
npm start              # start and open the browser
npm run demo           # a made-up mailbox to try it safely
node src/cli.js --port 5000 --no-open
npm test               # tests against an in-memory IMAP server and a fake Ollama
```

## Questions

**Why did my storage not go down?** Trash still counts. Empty Trash in Gmail, wait a minute, then click **Weigh again**.

**Will it work with 50,000 emails?** It reads headers only, so it should get through a large mailbox in a few minutes. Large real mailboxes have not been timed yet. If you try one, please open an issue with how long it took.

**Can I get my mail back?** Yes, for 30 days. **Undo** puts the last batch back in your Inbox (also the ones that were archived), and anything else can be restored from Gmail's Trash.

**Does Google see that I used it?** Google sees an IMAP sign-in with your app password, the same as any mail app.

## Status

Version 0.1. It is tested against an in-memory IMAP server that imitates Gmail's folders, labels and quota, on macOS. Sorting was tried with `qwen3:4b` on an Apple M5 Pro: about 1 second per unclear sender. It has not yet been tried on a real Gmail account or on Windows. Please report anything odd.

## License

MIT, see [LICENSE](LICENSE). The display font is [Big Shoulders Display](https://github.com/xotypeco/big_shoulders), under the SIL Open Font License ([public/fonts/OFL.txt](public/fonts/OFL.txt)).
