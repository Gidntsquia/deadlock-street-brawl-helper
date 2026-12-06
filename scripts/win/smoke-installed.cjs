// Smoke check of an INSTALLED or portable exe (run with Windows node, see AGENTS.md):
//   node scripts/win/smoke-installed.cjs "<exe>" [expected version]
// Starts the exe hidden (BRAWL_E2E=1: opacity 0, no focus, own dummy only) with a throwaway user-data folder and a
// DevTools port, then prints: the title strip text (must hold DEBUG for an -rc build), the name reader's
// `reader.ready` line from the app's own log, and the first test-mode draft's advised card. Exit 0 when all three show.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const exe = process.argv[2];
const wantVersion = process.argv[3] || null;
if (!exe || !fs.existsSync(exe)) {
  console.log(`smoke: exe not found: ${exe}`);
  process.exit(2);
}
const PORT = 9347;
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'dsbh-smoke-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = [];
const child = spawn(exe, [`--remote-debugging-port=${PORT}`, `--user-data-dir=${userData}`], {
  env: { ...process.env, BRAWL_E2E: '1' },
  stdio: ['ignore', 'pipe', 'pipe'],
});
const onData = (b) => out.push(...String(b).split(/\r?\n/).filter(Boolean));
child.stdout.on('data', onData);
child.stderr.on('data', onData);

async function waitFor(fn, ms, step = 150) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch {
      // not up yet
    }
    await sleep(step);
  }
  return null;
}

function connect(url) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url);
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => {
      const msg = JSON.parse(m.data);
      if (msg.id && pending.has(msg.id)) {
        pending.get(msg.id)(msg.result);
        pending.delete(msg.id);
      }
    };
    ws.onerror = reject;
    ws.onopen = () =>
      resolve({
        evaluate: (expression) =>
          new Promise((res) => {
            pending.set(++id, (r) => res(r?.result?.value));
            ws.send(
              JSON.stringify({
                id,
                method: 'Runtime.evaluate',
                params: { expression, returnByValue: true, awaitPromise: true },
              }),
            );
          }),
        close: () => ws.close(),
      });
  });
}

async function main() {
  const started = Date.now();
  const targets = await waitFor(async () => {
    const list = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
    return list.some((t) => t.type === 'page') && list;
  }, 30_000);
  if (!targets) throw new Error('no DevTools page target within 30 s');
  let page = null;
  for (const t of targets.filter((x) => x.type === 'page')) {
    const c = await connect(t.webSocketDebuggerUrl);
    if (await waitFor(() => c.evaluate(`!!document.querySelector('.titlebar')`), 10_000)) {
      page = c;
      break;
    }
    c.close();
  }
  if (!page) throw new Error('control window (.titlebar) not found');
  const title = await page.evaluate(`document.querySelector('.titlebar').innerText.replace(/\\s+/g, ' ').trim()`);
  const version = await page.evaluate(`window.brawlAPI?.version ?? null`);
  console.log(`smoke: exe ${exe}`);
  console.log(`smoke: title "${title}" debug=${/DEBUG/.test(title)}${version ? ` version=${version}` : ''}`);
  const ready = await waitFor(() => out.find((l) => l.includes('"reader.ready"')), 30_000);
  console.log(`smoke: ${ready ?? 'reader.ready not logged within 30 s'}`);
  const clicked = await waitFor(
    () =>
      page.evaluate(
        `(() => { const b = document.querySelector('.brawl-testmode button'); if (!b) return false; b.click(); return true; })()`,
      ),
    10_000,
  );
  const advised = clicked
    ? await waitFor(
        () =>
          page.evaluate(
            `(() => { const b = document.querySelector('.brawl-card.best'); if (!b) return null;
              const all = [...document.querySelectorAll('.brawl-card')].map((c) => c.innerText.replace(/\\s+/g, ' ').trim());
              return JSON.stringify({ best: b.innerText.replace(/\\s+/g, ' ').trim(), cards: all }); })()`,
          ),
        30_000,
      )
    : null;
  console.log(
    `smoke: test mode ${clicked ? 'started' : 'button not found'}; first draft advised: ${advised ?? 'none within 30 s'}`,
  );
  const accepted = out.find((l) => l.includes('"testmode.start"'));
  if (accepted) console.log(`smoke: ${accepted}`);
  const ok = /DEBUG/.test(title) && !!ready && !!advised && (!wantVersion || !version || version === wantVersion);
  console.log(`smoke: ${ok ? 'PASS' : 'FAIL'} in ${Date.now() - started} ms`);
  page.close();
  return ok;
}

main()
  .catch((err) => {
    console.log(`smoke: error ${err.message}`);
    console.log(out.slice(-15).join('\n'));
    return false;
  })
  .then(async (ok) => {
    child.kill();
    await sleep(1500);
    try {
      fs.rmSync(userData, { recursive: true, force: true });
    } catch {
      // the app may still hold a file for a moment; the folder is in the temp dir
    }
    process.exit(ok ? 0 : 1);
  });
