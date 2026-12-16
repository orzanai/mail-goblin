#!/usr/bin/env node
// Starts Mail Goblin on this computer and opens it in the browser.
import { spawn } from 'node:child_process';
import { createApp } from './server.js';

const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const val = (n, d) => { const i = args.findIndex((a) => a === `--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };

if (flag('help') || flag('h')) {
  console.log(`Mail Goblin: a goblin that eats your old email, on your own computer.

  mail-goblin            start and open the browser
  mail-goblin --demo     open with a made-up mailbox to try it safely
  mail-goblin --port N   use another port (default 4747)
  mail-goblin --no-open  do not open the browser`);
  process.exit(0);
}

const openBrowser = (url) => {
  const [cmd, a] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]] : ['xdg-open', [url]];
  try { spawn(cmd, a, { stdio: 'ignore', detached: true, windowsVerbatimArguments: process.platform === 'win32' }).unref(); } catch {}
};

const app = createApp();
let port;
try { port = await app.listen(Number(val('port', 4747))); } catch (e) {
  if (e.code !== 'EADDRINUSE') throw e;
  port = await app.listen(0);
}
const url = `http://127.0.0.1:${port}/${flag('demo') ? '#demo' : ''}`;
console.log(`\n  👺 Mail Goblin is awake at ${url}\n  It only listens on this computer. Press Ctrl+C to stop.\n`);
if (!flag('no-open')) openBrowser(url);
const stop = async () => { await app.close(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
