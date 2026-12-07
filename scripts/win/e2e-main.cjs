// Windows-only Electron test harness. Run by real electron.exe (never Linux Electron): sets BRAWL_E2E=1,
// requires the REAL electron-dist/main.js (not a stub), drives it via executeJavaScript, and writes one
// JSON report. Filter cases with --only <name1,name2,...>. Everything runs against the app's own Test mode
// dummy window; a real Deadlock may stay open and is never found, captured or moved. Hard timeout 40 s; a full run takes ~25 s. The ability panel lasts TIP_MS here (BRAWL_TIP_MS, 1.2 s) instead of the real 15 s.
'use strict';
process.env.BRAWL_E2E = '1';
const TIP_MS = 1200;
process.env.BRAWL_TIP_MS = String(TIP_MS);
// The loading-name probe resends every LOADING_SEND_MS (real 2.5 s) and the black-capture hint needs BLACK_MS of unbroken
// black (real 10 s): both scaled down here so the run stays under 30 s; the ratios match the real ones.
const LOADING_SEND_MS = 250;
process.env.BRAWL_LOADING_SEND_MS = String(LOADING_SEND_MS);
const BLACK_MS = 2000;
process.env.BRAWL_BLACK_MS = String(BLACK_MS);
// Advice on choice 1 must land within this (the wait itself runs longer so a miss reports its real time).
const ADVICE_LIMIT_MS = 1_000;

const path = require('node:path');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const { app } = require('electron');
// A dummy window sitting under other windows must keep rendering (and being capturable): no occlusion throttling.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion,AllowWgcWindowCapturer');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

const ROOT = path.join(__dirname, '..', '..');
const REPORT_PATH = path.join(ROOT, 'logs', 'win-e2e.json');

const onlyArg = process.argv.find((a) => a.startsWith('--only'));
const only = onlyArg
  ? (onlyArg.includes('=') ? onlyArg.split('=')[1] : process.argv[process.argv.indexOf(onlyArg) + 1])
      .split(',')
      .map((s) => s.trim())
  : null;

const slowArg = process.argv.indexOf('--slow');
const SLOW = slowArg >= 0 ? Math.max(1, Number(process.argv[slowArg + 1]) || 4) : 1;
// advice limit: 1 s at full speed; at xN the plan's 400 ms real-speed target scaled (x4 = 1.6 s)
const ADVICE_LIMIT = Math.max(ADVICE_LIMIT_MS, 400 * SLOW);
// 40 s at full speed; a throttled run does the same work on a quarter of a core, so its bound grows with the throttle
const HARD_TIMEOUT_MS = SLOW > 1 ? 40_000 + 25_000 * SLOW : 40_000;
const throttle = { cpuThrottle: SLOW, cpuThrottleMethod: SLOW > 1 ? 'pending' : 'none' };

const checks = [];
function check(name, pass, detail) {
  checks.push({ name, pass: !!pass, detail: detail ?? null });
  console.log(`[${pass ? 'PASS' : 'FAIL'}] ${name}${detail ? ' — ' + detail : ''}`);
}

function wantsCase(name) {
  return !only || only.includes(name);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const DEBUG_LOG = path.join(ROOT, 'logs', 'win-e2e-debug.log');
try {
  fs.mkdirSync(path.dirname(DEBUG_LOG), { recursive: true });
  fs.writeFileSync(DEBUG_LOG, `${new Date().toISOString()} --- run start ---\n`);
} catch {
  /* best effort */
}
function dbg(msg) {
  try {
    fs.appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${msg}\n`);
  } catch {
    /* best effort */
  }
  process.stdout.write(msg + '\n'); // not console.log: console.log is wrapped below to call dbg()
}

async function waitFor(fn, timeoutMs, stepMs = 200) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await sleep(stepMs);
  }
  return null;
}

// main.ts's own unhandledRejection handler filters exactly one known Electron artifact to debug and logs
// everything else via src/log.ts's console.error(JSON...) — count those (main process, not renderer).
// Also mirrors every main-process console.log/console.error line into the debug log file.
let mainProcessUnhandledCount = 0;
const realConsoleError = console.error.bind(console);
console.error = (...args) => {
  if (typeof args[0] === 'string' && args[0].includes('"msg":"unhandled.rejection"')) mainProcessUnhandledCount++;
  dbg('main-process stderr: ' + args.map(String).join(' '));
  realConsoleError(...args);
};
// main's own log lines the testmode pass counts (the loading-name sends and the black-capture probe)
const mainEvents = [];
for (const level of ['info', 'warn']) {
  const real = console[level].bind(console);
  console[level] = (...args) => {
    const line = args.map(String).join(' ');
    if (/"msg":"loading\.name\.sent"/.test(line)) mainEvents.push('loading.name.sent');
    if (/"msg":"probe\.black"/.test(line)) mainEvents.push(line);
    dbg(`main-process ${level}: ` + line);
    real(...args);
  };
}
const realConsoleLog = console.log.bind(console);
console.log = (...args) => {
  dbg('main-process stdout: ' + args.map(String).join(' '));
  realConsoleLog(...args);
};

// Sets React-controlled selects the way a person would (native value setter + change event).
const SET_SELECT_JS = `
  function __setSelect(sel, value) {
    const el = document.querySelector(sel);
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value === String(value); // false when no option has that value
  }
  function __setHero(name) {
    const el = document.querySelector('.hero-select');
    if (!el) return false;
    const opt = [...el.options].find((o) => o.textContent.includes(name));
    if (!opt) return false;
    return __setSelect('.hero-select', opt.value);
  }
`;

// Clicks the control window's test-mode button (the same one a person presses).
const CLICK_TEST_MODE_JS = `(() => { const b = document.querySelector('.brawl-testmode button'); if (!b) return false; b.click(); return true; })()`;

// Uncaught main-process exceptions (what surfaces as the "A JavaScript error occurred in the main process"
// dialog for a person) are counted here instead of showing a dialog.
let uncaughtCount = 0;
process.on('uncaughtException', (err) => {
  uncaughtCount++;
  dbg('main-process uncaughtException: ' + (err && err.stack ? err.stack : String(err)));
});

// Pids of windows titled exactly "Deadlock" that this harness did not start (a real game). They are left alone: under
// BRAWL_E2E the app only ever finds and captures its own test-mode dummy (findTarget in electron/main.ts), so a game
// may stay open during a run. Reported once, for the record.
function foreignDeadlockPids() {
  const ps = spawnSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-Command',
      "Get-Process | Where-Object { $_.MainWindowTitle -eq 'Deadlock' } | Select-Object -ExpandProperty Id",
    ],
    { encoding: 'utf8', windowsHide: true },
  );
  return (ps.stdout || '')
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean)
    .map(Number);
}

let foreignAtStart = [];

async function main() {
  const timeout = setTimeout(() => {
    console.log('HARNESS TIMEOUT');
    finish(1);
  }, HARD_TIMEOUT_MS);

  const foreign = foreignDeadlockPids();
  if (foreign.length > 0) console.log(`[INFO] real Deadlock open (pid ${foreign.join(',')}), left alone`);
  foreignAtStart = foreign;

  await app.whenReady();
  check('platform', process.platform === 'win32', `process.platform=${process.platform}`);

  if (only && only.includes('selftest-fail')) {
    // Deliberately failing check, proving the harness itself can fail. Only runs when explicitly requested.
    check('selftest-fail', false, 'intentional failure to prove the harness can fail');
  }

  // main.js is built as ESM ("type": "module"), so a plain require() fails -- use import().
  await import(require('node:url').pathToFileURL(path.join(ROOT, 'electron-dist', 'main.js')).href);
  const e2e = await waitFor(() => globalThis.__brawlE2E, 10_000);
  if (!e2e) {
    check('app-boot', false, 'globalThis.__brawlE2E never appeared -- main.js did not finish whenReady');
    return finish(1);
  }
  const control = await waitFor(() => e2e.getControl(), 10_000);
  const overlay = await waitFor(() => e2e.getOverlay(), 10_000);
  if (!control) {
    check('app-boot', false, 'control window never created');
    return finish(1);
  }

  let captureAttempts = 0;
  let detectMisses = 0;
  const trackEvents = [];
  control.webContents.on('console-message', (_e, _level, message) => {
    dbg('control console: ' + message);
    if (/"msg":"capture\.attempt"/.test(message)) captureAttempts++;
    if (/"msg":"detect\.manual","outcome":"miss"/.test(message)) detectMisses++;
    if (/"msg":"round\.start"/.test(message)) trackEvents.push('round.start');
    if (/"msg":"draft\.read","shop":true,"seen":2/.test(message)) trackEvents.push('two-up');
    if (/"msg":"card\.name","slot":\d,"itemId":\d+\}/.test(message)) trackEvents.push('card.name');
    if (/"msg":"hero\.loading","text":"[^"]+","hero":\d+,"score":[\d.]+/.test(message))
      trackEvents.push('hero.loading');
    if (/"msg":"draft\.warm","from":"loading"/.test(message)) trackEvents.push('draft.warm');
  });
  overlay?.webContents.on('console-message', (_e, _level, message) => dbg('overlay console: ' + message));
  let preloadError = false;
  control.webContents.on('preload-error', () => (preloadError = true));
  overlay?.webContents.on('preload-error', () => (preloadError = true));

  await waitFor(() => control.webContents.executeJavaScript('document.readyState === "complete"'), 10_000);
  const js = (w, code) => w.webContents.executeJavaScript(code);
  const labels = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts', 'win', 'frames', 'labels.json'), 'utf8'));
  const verdicts = JSON.parse(fs.readFileSync(path.join(ROOT, 'logs', 'win-e2e-verdicts.json'), 'utf8'));

  if (wantsCase('boot')) {
    check('preload', (await js(control, 'typeof window.brawlAPI')) === 'object', 'control window brawlAPI');
    let bodyLen = 0;
    const rendered = await waitFor(async () => {
      bodyLen = await js(control, 'document.body.innerText.length');
      return bodyLen > 50;
    }, 10_000);
    check('render', !!rendered, `body.innerText.length=${bodyLen}`);
    check('no-preload-error', !preloadError);
  }

  if (wantsCase('capture-denied')) {
    // No Deadlock window: capture is denied, the status says so, and nothing retries in a loop.
    await waitFor(
      async () =>
        captureAttempts >= 1 &&
        (await js(control, 'document.querySelector(".brawl-status")?.textContent ?? ""')).includes(
          'Deadlock window not found',
        ),
      4_000,
      100,
    );
    const status = await js(control, 'document.querySelector(".brawl-status")?.textContent ?? ""');
    check(
      'capture-denied-status',
      captureAttempts >= 1 && status === 'Waiting for Deadlock',
      `attempts=${captureAttempts} status="${status}"`,
    );
    const before = captureAttempts;
    mainProcessUnhandledCount = 0;
    await sleep(1000);
    check('no-retry-loop', captureAttempts - before <= 1, `attempts in 1s: ${captureAttempts - before}`);
    check('no-unhandled', mainProcessUnhandledCount === 0, `count=${mainProcessUnhandledCount}`);
    check('overlay-hidden-without-game', !overlay || !overlay.isVisible(), `overlayVisible=${overlay?.isVisible()}`);
  }

  if (wantsCase('testmode')) {
    // Debug panel: hidden at launch, Ctrl+Shift+D toggles it, the tray entry toggles the same state.
    const hasDebug = () => js(control, '!!document.querySelector("[aria-label=\\"Debug panel\\"]")');
    // First-run panel: three lines and Show me; Got it dismisses it and it stays dismissed.
    // userData keeps the dismissal between runs, so start from a first run.
    await js(control, `localStorage.removeItem('brawl.firstRunDone'); setTimeout(() => location.reload(), 0)`);
    await waitFor(() => js(control, `document.querySelectorAll('.brawl-firstrun li').length === 3`), 6_000, 100);
    const firstRun = await js(control, `document.querySelectorAll('.brawl-firstrun li').length`);
    check('first-run-shown', firstRun === 3, `lines=${firstRun}`);
    await js(control, `[...document.querySelectorAll('button')].find((b) => b.textContent === 'Got it')?.click()`);
    await sleep(200);
    // Debug starts off in a final version and on in an -rc (or dev) one (src/brawl/debugMode.ts); the main view itself has
    // no capture buttons. Whichever way it starts, the checks below end with the panel shown, so test mode is reachable.
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    const wantOn = /^\d+\.\d+\.\d+-[0-9A-Za-z]/.test(version);
    const startedOn = !!(await hasDebug());
    check(
      'debug-on-by-default',
      startedOn === wantOn,
      `version ${version}: expected ${wantOn ? 'on' : 'off'}, started ${startedOn ? 'on' : 'off'}`,
    );
    const key = `window.dispatchEvent(new KeyboardEvent('keydown', { key: 'D', ctrlKey: true, shiftKey: true }))`;
    if (startedOn) {
      await js(control, key);
      await waitFor(async () => !(await hasDebug()), 3000, 100);
    }
    const mainBtns = await js(control, `/Start capture|Stop capture|Detect now/.test(document.body.innerText)`);
    check('main-view-no-buttons', !(await hasDebug()) && !mainBtns, `buttons=${mainBtns}`);
    await js(control, key);
    const dbgShown = await waitFor(hasDebug, 3000, 100);
    const dbgParts = await js(
      control,
      `(() => ['Round','Choice','Enemy 1'].every((l) => !!document.querySelector('select[aria-label="' + l + '"]')) && !!document.querySelector('.brawl-testmode button') && !!document.querySelector('.brawl-capture') && document.body.innerText.includes('Owned'))()`,
    );
    check(
      'debug-shortcut-shows',
      !!dbgShown && dbgParts,
      'Ctrl+Shift+D shows test mode/round/choice/enemies/owned/capture',
    );
    e2e.toggleDebugFromTray();
    await waitFor(async () => !(await hasDebug()), 3000, 100);
    e2e.toggleDebugFromTray();
    const trayShown = await waitFor(hasDebug, 3000, 100);
    check('debug-tray-toggle', !!trayShown, 'tray entry handler hides then shows the panel');
    const c1 = labels.choice1;
    await js(
      control,
      `(() => { ${SET_SELECT_JS}
      __setHero(${JSON.stringify(c1.hero)});
      __setSelect('select[aria-label="Round"]', ${c1.round});
      __setSelect('select[aria-label="Choice"]', ${c1.choice}); })()`,
    );
    await sleep(300);
    // The screenshot select renders only after main broadcasts the test state, which can trail getTestWindow():
    // wait for it and fail loudly if the switch did not happen (it once silently left the previous frame up).
    const setFrame = async (name) => {
      const ok = await waitFor(
        () =>
          js(
            control,
            `(() => { ${SET_SELECT_JS} return __setSelect('select[aria-label="Test screenshot"]', ${JSON.stringify(name)}); })()`,
          ),
        3_000 * SLOW,
        50,
      );
      if (!ok) check(`set-frame-${name}`, false, 'Test screenshot select missing or option not found');
      return !!ok;
    };
    const readOverlay = () =>
      js(
        overlay,
        `({
        drawn: window.__overlayDrawn ?? [],
        reading: !!window.__overlayReading,
        head: window.__overlayAdvice ? window.__overlayAdvice.hero + ' · round ' + window.__overlayAdvice.round + ', choice ' + window.__overlayAdvice.choice : '',
        panel: !!window.__overlayAdvice,
        ap: !!document.querySelector('.ap'),
        now: [...document.querySelectorAll('.ap-col')].flatMap((c) => [
          ...[...c.querySelectorAll('.ap-pill[data-state="now"]')].map(
            (p) => c.dataset.ability + '|' + ({ 5: 'tier3', 2: 'tier2', 1: 'tier1' })[p.dataset.cost],
          ),
        ]).sort(),
        done: document.querySelectorAll('.ap-pill[data-state="done"]').length,
        cards: (window.__overlayAdvice?.ranked ?? []).map((r) => r.name).join(' | '),
        scores: (window.__overlayAdvice?.ranked ?? []).map((r) => r.score.toFixed(2)),
      })`,
      );

    // --- blank before any draft: test mode on with the in-round frame -> nothing drawn (before advice) ---
    const clicked = await js(control, CLICK_TEST_MODE_JS);
    e2e.roundStart(1); // what the round banner probe's hit sends; the banner shows seconds before the first card
    const win = await waitFor(() => e2e.getTestWindow(), 8_000);
    check(
      'testmode-on',
      clicked && !!win && win.getTitle() === 'Deadlock',
      `clicked=${clicked} title=${win?.getTitle()}`,
    );
    if (!win) return finish(1);
    // Frameless control window with its own 32 px strip, no menu; a drag region that buttons are excluded from.
    const strip = await js(
      control,
      `(() => { const t = document.querySelector('.titlebar'); if (!t) return null; const cs = getComputedStyle(t);
        const b = document.querySelector('.titlebar-btn');
        return { h: t.getBoundingClientRect().height, drag: cs.webkitAppRegion, btn: getComputedStyle(b).webkitAppRegion,
          name: t.textContent, sel: getComputedStyle(document.body).userSelect }; })()`,
    );
    const cb = control.getBounds(),
      cc = control.getContentBounds();
    check(
      'titlebar-frameless',
      !!strip &&
        strip.h === 32 &&
        strip.drag === 'drag' &&
        strip.btn === 'no-drag' &&
        strip.name.includes('Deadlock Street Brawl Helper') &&
        strip.sel === 'none' &&
        Math.abs(cb.width - cc.width) <= 2 &&
        Math.abs(cb.height - cc.height) <= 2 &&
        !control.isMenuBarVisible(),
      `strip=${JSON.stringify(strip)} bounds=${JSON.stringify(cb)} content=${JSON.stringify(cc)} menu=${control.isMenuBarVisible()}`,
    );
    if (SLOW > 1) {
      // CDP throttling cannot reach Web Workers ("only supported for pages"), and the recogniser runs in one.
      // So: pin this app's whole process tree to one logical core and start (SLOW - 1) busy processes pinned to
      // the same core. Equal-priority threads then share that core, so every app thread, workers included,
      // gets about 1/SLOW of it (and no parallelism), like a weak PC.
      const { spawn, execFileSync } = require('node:child_process');
      const burners = [];
      let method;
      try {
        for (let i = 1; i < SLOW; i++) {
          burners.push(
            spawn(process.execPath, ['-e', 'for(;;){}'], {
              env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
              stdio: 'ignore',
            }),
          );
        }
        process.on('exit', () =>
          burners.forEach((b) => {
            try {
              b.kill();
            } catch {}
          }),
        );
        const ps =
          `$r=@(${process.pid});$all=Get-CimInstance Win32_Process;$q=@(${process.pid});` +
          `while($q.Count){$n=@();foreach($x in $q){$n+=$all|?{$_.ParentProcessId -eq $x}|%{$_.ProcessId}};$r+=$n;$q=$n};` +
          `$r+=@(${burners.map((b) => b.pid).join(',')});$c=0;` +
          `foreach($i in $r){try{(Get-Process -Id $i -ErrorAction Stop).ProcessorAffinity=[IntPtr]1;$c++}catch{}};Write-Output $c`;
        const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim();
        method = `1 core shared with ${SLOW - 1} busy processes (processor affinity): ${out} processes pinned`;
      } catch (e) {
        method = `failed(${e.message})`;
      }
      throttle.cpuThrottleMethod = `x${SLOW}: ${method}`;
      console.log(`cpu throttle ${throttle.cpuThrottleMethod}`);
      await sleep(500);
    }
    const namesOf = (l) => Object.values(l.cards);
    const waitAdvice = async (label, round, choice, timeoutMs, from = Date.now()) => {
      let last = null;
      let sawReading = false;
      const start = from;
      const ok = await waitFor(
        async () => {
          last = await readOverlay();
          if (last.reading && last.drawn.length === 0) sawReading = true;
          return last.panel &&
            last.head.includes(`round ${round}, choice ${choice}`) &&
            namesOf(label).every((n) => last.cards.includes(n))
            ? last
            : null;
        },
        timeoutMs,
        50,
      );
      return { ok: !!ok, ms: Date.now() - start, last, sawReading };
    };
    // Warm up on the in-round frame (capture start-up is not what the 2 s bound measures); nothing may be
    // drawn.
    await setFrame('gameplay');
    await waitFor(
      () => captureAttempts >= 1 && js(control, '!!document.querySelector("video")?.videoWidth'),
      6_000,
      100,
    );
    await sleep(600);
    // --- lobby status dot (non-draft frame), hover line, detect-miss ---
    {
      const dot = await waitFor(() => js(overlay, 'window.__overlayDot ?? null'), 3_000, 100);
      const ow = overlay.getBounds();
      if (dot) {
        overlay.webContents.sendInputEvent({ type: 'mouseMove', x: Math.round(dot.cx), y: Math.round(dot.cy) });
        await waitFor(() => js(overlay, `window.__overlayDotTip ?? null`), 1_000, 10);
        overlay.webContents.sendInputEvent({
          type: 'mouseMove',
          x: Math.round(ow.width / 2),
          y: Math.round(ow.height / 2),
        });
        const gone = await waitFor(() => js(overlay, `!document.querySelector('.overlay-dot-tip')`), 1_000, 10);
        check(
          'dot-hover-leaves-clickthrough',
          !!gone && !!e2e.overlayIgnoresMouseEvents,
          `gone=${!!gone} ignoresMouse=${e2e.overlayIgnoresMouseEvents}`,
        );
      }
      // Detect now on a non-draft frame: "No draft found" within the limit, capture ends off, nothing drawn.
      const statusText = () =>
        js(control, `document.querySelector('.brawl-controls [role=status]')?.textContent ?? ''`);
      const captureBtn = () => js(control, `document.querySelector('.brawl-capture')?.textContent ?? ''`);
      e2e.forceCaptureOff();
      await waitFor(async () => (await captureBtn()) === 'Start capture', 4_000, 50);
      const m0 = Date.now();
      const missesBefore = detectMisses;
      e2e.detectNow();
      const missed = await waitFor(() => detectMisses > missesBefore, 4_000, 20);
      const missMs = Date.now() - m0;
      await sleep(400);
      const after = await readOverlay();
      check(
        'detect-miss',
        !!missed &&
          missMs <= 2_000 * SLOW &&
          (await captureBtn()) === 'Start capture' &&
          after.drawn.length === 0 &&
          !after.panel,
        `status=${JSON.stringify(await statusText())} ${missMs}ms (limit ${2_000 * SLOW}ms) btn=${await captureBtn()} drawn=${after.drawn.length}`,
      );
      e2e.forceCaptureOff(); // stay off; setFrame below releases the hold
    }
    const attemptsBefore = captureAttempts;
    // The game lays the cards down one at a time, so by the time the third lands the round, hero bar, grid and the first
    // two names have been read. Show the set with two cards up, let those reads happen, then land the third: the advice
    // time is measured from that last card.
    await setFrame('_choice1-two');
    await waitFor(
      () => captureAttempts > attemptsBefore && js(control, '!!document.querySelector("video")?.videoWidth'),
      4_000,
      25,
    );
    await waitFor(() => trackEvents.includes('two-up'), 10_000, 50);
    // the hero bar and grid reads of the two-card frames; the Reading sign shows while the third card is missing
    let readingEarly = false;
    // the two cards' name reads must have landed: a real third card arrives 0.5 to 1.5 s after the second
    await waitFor(() => trackEvents.filter((e) => e === 'card.name').length >= 2, 6_000 * SLOW, 50);
    await sleep(150 * SLOW);
    {
      const o = await readOverlay(); // one look: polling here would take CPU from the code under test
      if (o.reading && o.drawn.length === 0) readingEarly = true;
    }
    const switchAt = Date.now();
    await setFrame('choice1');
    const first = await waitAdvice(c1, c1.round, c1.choice, 2_500, switchAt);
    first.sawReading ||= readingEarly;
    check('reading-before-plates', first.sawReading, `sawReading=${first.sawReading}`);
    console.log(`advice.time ${first.ms}ms`);
    console.log(`advice ${first.ms} ms (limit ${ADVICE_LIMIT} ms, cpu x${SLOW})`);
    check(
      'advice-choice1',
      first.ok && first.ms <= ADVICE_LIMIT && (first.last?.scores?.length ?? 0) === 3,
      `${first.ms}ms (limit ${ADVICE_LIMIT}ms, cpu x${SLOW}) scores=${first.last?.scores} head="${first.last?.head}" cards="${first.last?.cards}"`,
    );

    // The state machine: round.start came before the first card read, each of the three slots was read once, and a
    // locked set is not read again over the next 2 s.
    {
      // The icon at the fixed square lets the advice land before the name reads do; the reads still happen once each.
      await waitFor(() => trackEvents.filter((e) => e === 'card.name').length >= 3, 8_000, 50);
      const firstName = trackEvents.indexOf('card.name');
      const reads0 = trackEvents.filter((e) => e === 'card.name').length;
      await sleep(2_000);
      const reads1 = trackEvents.filter((e) => e === 'card.name').length;
      check(
        'round-start-warms-first',
        trackEvents.includes('round.start') && trackEvents.indexOf('round.start') < firstName,
        `events=${trackEvents.slice(0, 6).join(',')}`,
      );
      check('slots-read-once', reads0 === 3 && reads1 === 3, `name reads at advice=${reads0} 2s later=${reads1}`);
    }

    // Overlay geometry + click-through while the draft is up.
    const bounds = win.getBounds();
    const ob = overlay.getBounds();
    const near = (a, b, t) => Math.abs(a - b) <= t;
    check(
      'overlay-on-draft',
      overlay.isVisible() &&
        overlay.isAlwaysOnTop() &&
        near(ob.x, bounds.x, 3) &&
        near(ob.y, bounds.y, 3) &&
        near(ob.width, bounds.width, 3) &&
        near(ob.height, bounds.height, 3),
      `overlay=${JSON.stringify(ob)} dummy=${JSON.stringify(bounds)} visible=${overlay.isVisible()}`,
    );
    check(
      'click-through',
      !!e2e.overlayIgnoresMouseEvents,
      `overlayIgnoresMouseEvents=${e2e.overlayIgnoresMouseEvents}`,
    );

    // Boxes vs the hand-measured labels, scores vs the panel, plus real canvas pixels.
    const vid = await js(
      control,
      '(() => { const v = document.querySelector("video"); return v ? { w: v.videoWidth, h: v.videoHeight } : null; })()',
    );
    const expected = verdicts.choice1?.verdict ?? null;
    const bestPos = Object.entries(c1.cards).find(([, n]) => n === expected)?.[0] ?? null;
    let boxesOk = !!vid && !!bestPos;
    const detail = [];
    const cur = await readOverlay();
    if (vid) {
      const scale = vid.w / 2000;
      for (const k of ['left', 'top', 'right']) {
        const lb = scaleBox(c1.circles[k], scale);
        const d = cur.drawn.find((r) => r.card === k);
        const s = d ? iou(lb, d) : 0;
        const kindOk = !!d && d.kind === (k === bestPos ? 'best' : 'card');
        const scoreOk = !!d && typeof d.score === 'number' && cur.scores.includes(d.score.toFixed(2));
        detail.push(`${k}:iou=${s.toFixed(2)},kind=${d?.kind ?? 'none'},score=${d?.score ?? 'none'}`);
        if (s < 0.5 || !kindOk || !scoreOk) boxesOk = false;
      }
    }
    check('boxes-choice1', boxesOk, detail.join(' '));
    if (vid && bestPos) {
      await js(overlay, 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))');
      const cards = cur.drawn.filter((d) => d.plate && (d.kind === 'best' || d.kind === 'card'));
      const px = await checkPixels(overlay, { cards, frameW: vid.w, frameH: vid.h }, bestPos);
      check('pixels-choice1', px.pass, px.detail);

      // Hover: a mouse move over the best plate opens the score breakdown within 150 ms; leaving closes it. The overlay
      // keeps ignoring mouse events (click-through) throughout.
      const bestDrawn = cards.find((d) => d.card === bestPos);
      const ovSize = await js(overlay, '({ w: window.innerWidth, h: window.innerHeight })');
      const hx = Math.round(((bestDrawn.plate.x0 + bestDrawn.plate.x1) / 2) * (ovSize.w / vid.w));
      const hy = Math.round(((bestDrawn.plate.y0 + bestDrawn.plate.y1) / 2) * (ovSize.h / vid.h));
      const t0 = Date.now();
      overlay.webContents.sendInputEvent({ type: 'mouseMove', x: hx, y: hy });
      const tip = await waitFor(
        () =>
          js(
            overlay,
            `document.querySelector('.overlay-tip') ? [...document.querySelectorAll('.overlay-tip .tip-head, .overlay-tip .tip-row')].map((e) => e.textContent) : null`,
          ),
        1_000 * SLOW,
        10,
      );
      const tipMs = Date.now() - t0;
      const tipRows = tip ?? [];
      const tipTotal = Number((tipRows[tipRows.length - 1] ?? '').replace('Score', '').trim());
      check(
        'tooltip-on-hover',
        !!tip &&
          tipMs <= 150 * SLOW &&
          tipRows.length >= 3 &&
          tipRows[0].includes(c1.cards[bestPos]) &&
          tipRows.some((r) => r.startsWith('Score')) &&
          cur.scores.includes(tipTotal.toFixed(2)),
        `${tipMs}ms (limit ${150 * SLOW}ms) rows=${JSON.stringify(tipRows)}`,
      );
      overlay.webContents.sendInputEvent({ type: 'mouseMove', x: 1, y: 1 });
      const tipGone = await waitFor(() => js(overlay, `!document.querySelector('.overlay-tip')`), 1_000, 10);
      check(
        'tooltip-leaves',
        !!tipGone && !!e2e.overlayIgnoresMouseEvents,
        `gone=${!!tipGone} ignoresMouse=${e2e.overlayIgnoresMouseEvents}`,
      );
    }

    // Forced re-roll box (no frame naturally verdicts RE-ROLL).
    if (e2e.forceReroll()) {
      await waitFor(async () => (await readOverlay()).drawn.some((r) => r.kind === 'reroll'), 3_000, 100);
      const d = (await readOverlay()).drawn.find((r) => r.kind === 'reroll');
      const s = d && vid ? iou(scaleBox(c1.boxes.reroll, vid.w / 2000), d) : 0;
      check('reroll-box', s >= 0.5, `iou=${s.toFixed(2)}`);
      // next real state replaces the forced one (advice re-sent on change only): switch frame below re-syncs
    }

    // --- the ability order editor drives the panel: build an order by clicking its pills (Start from empty, then
    // round button + pill for each of the 12), and the panel shown after this draft must highlight that order's pills ---
    const nowOf = `(sel) => [...document.querySelectorAll(sel + ' .ap-col')].flatMap((c) =>
        [...c.querySelectorAll('.ap-pill[data-state="now"]')].map(
          (p) => c.dataset.ability + '|' + ({ 5: 'tier3', 2: 'tier2', 1: 'tier1' })[p.dataset.cost],
        )).sort()`;
    const standardNow = await js(control, `(${nowOf})('.ap-control')`);
    const editor = await js(
      control,
      `(async () => {
        const plan = [1, 1, 3, 1, 2, 4, 1, 2, 5, 1, 2, 5]; // round per pill, bar order, tier 1/2/3
        const btn = (t) => [...document.querySelectorAll('.brawl-my-order button')].find((b) => b.textContent === t);
        // one click per task, like a person: React renders the new order before the next click reads it
        const tick = () => new Promise((r) => setTimeout(r, 0));
        btn('Start from empty')?.click();
        await tick();
        for (const r of [1, 2, 3, 4, 5])
          for (let k = 0; k < 12; k++) {
            if (plan[k] !== r) continue;
            btn('Round ' + r).click();
            await tick();
            const col = document.querySelectorAll('.ap-editor .ap-col')[Math.floor(k / 3)];
            col.querySelector('.ap-pill[data-cost="' + [1, 2, 5][k % 3] + '"]').click();
            await tick();
          }
        return {
          summary: document.querySelector('.brawl-my-order summary')?.textContent ?? '',
          round: Number(document.querySelector('.ap-control')?.dataset.round ?? 0),
          plan,
        };
      })()`,
    );
    await sleep(100);
    const customNow = await js(control, `(${nowOf})('.ap-control')`);
    const planNow = await js(
      control,
      `(() => {
        const cols = [...document.querySelectorAll('.ap-editor .ap-col')].map((c) => c.dataset.ability);
        return ${JSON.stringify(editor.plan)}.flatMap((at, k) => at === ${editor.round} ? [cols[Math.floor(k / 3)] + '|tier' + (k % 3 + 1)] : []).sort();
      })()`,
    );
    check(
      'editor-drives-panel',
      / yours$/.test(editor.summary) && customNow.length > 0 && JSON.stringify(customNow) === JSON.stringify(planNow),
      `summary=${JSON.stringify(editor.summary)} round=${editor.round} panel=${JSON.stringify(customNow)} order=${JSON.stringify(planNow)} standard=${JSON.stringify(standardNow)}`,
    );

    // --- leave the draft: gameplay frame -> ability panel with this round's points highlighted, then gone ---
    const expectedNow = await js(
      control,
      `(() => {
        // the control window's own panel for this round: the overlay must show the same pills and the round's points
        return [...document.querySelectorAll('.ap-control .ap-col')].flatMap((c) =>
          [...c.querySelectorAll('.ap-pill[data-state="now"]')].map(
            (p) => c.dataset.ability + '|' + ({ 5: 'tier3', 2: 'tier2', 1: 'tier1' })[p.dataset.cost],
          ),
        ).sort();
      })()`,
    );
    await setFrame('gameplay');
    let pollAt = 0;
    const tipSeen = await waitFor(
      async () => {
        pollAt = Date.now();
        const s = await readOverlay();
        dbg(`panel-poll ap=${s.ap} panel=${s.panel} drawn=${s.drawn.length} head=${s.head}`);
        return s.ap && !s.panel ? s : null;
      },
      SLOW > 1 ? 12_000 : 6_000, // the draft counts as closed after a few frames spread over 1.5 s: slower on a starved core
      100,
    );
    const tipStart = pollAt; // when the poll that saw the panel began (a poll costs seconds on a starved core)
    check(
      'ability-panel-appears',
      !!tipSeen && tipSeen.now.length > 0 && JSON.stringify(tipSeen.now) === JSON.stringify(expectedNow),
      `expected=${JSON.stringify(expectedNow)} highlighted=${JSON.stringify(tipSeen?.now ?? null)}`,
    );
    check(
      'ability-panel-no-drawing',
      !!tipSeen && tipSeen.drawn.length === 0,
      JSON.stringify(tipSeen?.drawn.map((r) => r.kind)),
    );
    check('ability-panel-overlay-visible', overlay.isVisible(), `visible=${overlay.isVisible()}`);
    // pictures for the by-eye check that the editor has the panel's layout (logs/e2e-editor.png, logs/e2e-panel.png)
    try {
      await js(
        control,
        `(() => { const d = document.querySelector('details.brawl-my-order'); d.open = true; d.scrollIntoView(); })()`,
      );
      // let the opened editor paint before the grab (an immediate capturePage still showed it closed)
      await js(control, `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`);
      await sleep(100);
      // a hidden window's capturePage never resolves (the panel can expire first on a slow core): bound each grab
      const grab = (w) => Promise.race([w.webContents.capturePage(), sleep(1500).then(() => null)]);
      const [ed, pn] = await Promise.all([grab(control), overlay.isVisible() ? grab(overlay) : null]);
      if (ed) fs.writeFileSync(path.join(ROOT, 'logs', 'e2e-editor.png'), ed.toPNG());
      if (pn) fs.writeFileSync(path.join(ROOT, 'logs', 'e2e-panel.png'), pn.toPNG());
      if (!ed || !pn) dbg(`editor picture skipped: editor=${!!ed} panel=${!!pn}`);
      await js(control, `document.querySelector('details.brawl-my-order').open = false`);
    } catch (e) {
      dbg(`editor picture failed: ${e.message}`);
    }
    let goneAt = 0;
    const gone = await waitFor(
      async () => {
        goneAt = Date.now();
        return !(await readOverlay()).ap;
      },
      TIP_MS + 2_000 * SLOW,
      100,
    );
    const shown = goneAt - tipStart;
    check(
      'ability-panel-expires',
      !!gone && shown >= TIP_MS - 800 && shown <= TIP_MS + 2_500 * SLOW,
      `shown ~${shown}ms (harness duration ${TIP_MS}ms)`,
    );
    await sleep(400);
    const after = await readOverlay();
    await js(
      control,
      `[...document.querySelectorAll('.brawl-my-order button')].find((b) => b.textContent === 'Reset to default order')?.click()`,
    );
    check(
      'blank-after-panel',
      after.drawn.length === 0 && !after.panel && !after.ap && !overlay.isVisible(),
      `drawn=${after.drawn.length} panel=${after.panel} ap=${after.ap} overlayVisible=${overlay.isVisible()}`,
    );

    // --- detect-hit: capture forced off on a draft frame, Detect now brings the plates up; dot gone in the match ---
    {
      await setFrame('choice1');
      e2e.forceCaptureOff();
      await waitFor(
        async () =>
          (await js(control, `document.querySelector('.brawl-capture')?.textContent ?? ''`)) === 'Start capture',
        4_000,
        50,
      );
      const l = labels.choice1;
      const t0 = Date.now();
      e2e.detectNow();
      const r = await waitAdvice(l, l.round, l.choice, 4_000);
      const dotNow = await js(overlay, 'window.__overlayDot ?? null');
      const f8 = await waitFor(
        async () =>
          /Resynced to round 1 choice 1/.test(
            await js(control, `document.querySelector('.brawl-controls [role=status]')?.textContent ?? ''`),
          ),
        4_000,
        50,
      );
      check('f8-resync', !!f8, `status after Detect now = Resynced to round 1 choice 1: ${!!f8}`);
      check('detect-hit', r.ok && !dotNow, `${Date.now() - t0}ms (target ~2000ms) dot=${JSON.stringify(dotNow)}`);
      check(
        'f8-registered',
        e2e.getF8().registered === true || e2e.getF8().inUse === true,
        JSON.stringify(e2e.getF8()),
      );
    }
    // --- resync: F8 re-reads the tracked place, and a frame at another round resyncs to it ---
    {
      const status = () => js(control, `document.querySelector('.brawl-controls [role=status]')?.textContent ?? ''`);
      await setFrame('draft-r2c1');
      const jumped = await waitFor(async () => /Resynced to round 2 choice 1/.test(await status()), 6_000, 50);
      check('frame-switch-resync', !!jumped, `status=${JSON.stringify(await status())}`);
      await setFrame('choice1');
      await waitAdvice(c1, c1.round, c1.choice, 4_000);
    }
    // --- the control window stays where it is put (capture on, test mode on, draft showing) ---
    {
      const spots = [
        { x: 40, y: 50, width: 460, height: 640 },
        { x: 220, y: 120, width: 520, height: 600 },
        { x: 80, y: 30, width: 400, height: 500 },
      ];
      const reads = [];
      let same = true;
      for (const sp of spots) {
        control.setBounds(sp);
        await sleep(250);
        const b = control.getBounds();
        reads.push(b);
        if (
          Math.abs(b.x - sp.x) > 2 ||
          Math.abs(b.y - sp.y) > 2 ||
          Math.abs(b.width - sp.width) > 2 ||
          Math.abs(b.height - sp.height) > 2
        )
          same = false;
      }
      await sleep(3_000);
      const last = control.getBounds();
      // DIP->physical rounding at fractional display scale (125%) moves values by 1-2 px; what matters is no drift afterwards.
      const first = reads[2];
      const stable =
        last.x === first.x && last.y === first.y && last.width === first.width && last.height === first.height;
      check(
        'window-bounds-stable',
        same && stable,
        `set=${JSON.stringify(spots)} read=${JSON.stringify(reads)} after3s=${JSON.stringify(last)} scale=${require('electron').screen.getPrimaryDisplay().scaleFactor}`,
      );
    }

    // --- loading screen: the hero name box is sent more than 3 times on one screen and read with text and score ---
    const loadingEv0 = trackEvents.length;
    {
      const sent0 = mainEvents.filter((e) => e === 'loading.name.sent').length;
      const reads0 = trackEvents.filter((e) => e === 'hero.loading').length;
      await setFrame('_loading');
      // real timing 2.5 s per send, 12 sends; here LOADING_SEND_MS: 4 sends inside 8 send periods
      const many = await waitFor(
        () => mainEvents.filter((e) => e === 'loading.name.sent').length - sent0 > 3,
        LOADING_SEND_MS * 8 + 1_000,
        50,
      );
      const read = await waitFor(
        () => trackEvents.filter((e) => e === 'hero.loading').length > reads0,
        3_000 * SLOW,
        50,
      );
      check(
        'loading-name-resent',
        !!many && !!read,
        `sent=${mainEvents.filter((e) => e === 'loading.name.sent').length - sent0} heroLoadingReads=${trackEvents.filter((e) => e === 'hero.loading').length - reads0}`,
      );
    }
    // --- the loading read warms the draft reader: draft.warm after hero.loading and before the next draft's card.name ---
    {
      const warmed = await waitFor(() => trackEvents.indexOf('draft.warm', loadingEv0) >= 0, 2_000 * SLOW, 50);
      const t0 = trackEvents.length;
      await setFrame('choice1');
      const named = await waitFor(() => trackEvents.indexOf('card.name', t0) >= 0, 4_000 * SLOW, 50);
      const seq = trackEvents.slice(loadingEv0);
      const iLoad = seq.indexOf('hero.loading');
      const iWarm = seq.indexOf('draft.warm');
      const iName = seq.indexOf('card.name', Math.max(iWarm, 0));
      check(
        'loading-warms-draft',
        !!warmed && !!named && iLoad >= 0 && iWarm > iLoad && iName > iWarm,
        `events=${seq.filter((e) => e !== 'two-up').join(',')}`,
      );
    }
    // --- black capture: a short black screen gives no hint, BLACK_MS of black does, the next draft clears it ---
    {
      const black0 = mainEvents.length;
      const hintShown = () => !!e2e.getEnv()?.black;
      const firstRunHint = () =>
        js(control, `document.querySelector('.brawl-firstrun')?.innerText.includes('Capture reads black') ?? null`);
      await setFrame('_black');
      let early = false;
      const tEnd = Date.now() + BLACK_MS / 2;
      while (Date.now() < tEnd) {
        if (hintShown()) early = true;
        await sleep(100);
      }
      await setFrame('choice1');
      await sleep(400 * SLOW);
      const afterShort = hintShown();
      await setFrame('_black');
      const t0 = Date.now();
      const on = await waitFor(() => hintShown(), BLACK_MS + 2_000, 50);
      const onMs = Date.now() - t0;
      const domOn = await firstRunHint();
      await setFrame('choice1');
      const off = await waitFor(() => !hintShown(), 3_000 * SLOW, 50);
      const logged = mainEvents.slice(black0).filter((e) => e.includes('probe.black')).length;
      check(
        'black-hint',
        !early && !afterShort && !!on && onMs >= BLACK_MS - 300 && domOn !== false && !!off && logged >= 2,
        `shortRun=${early || afterShort ? 'hint' : 'none'} longRun=${on ? onMs + 'ms' : 'none'} (BLACK_MS ${BLACK_MS}) firstRunLine=${domOn} clearedByDraft=${!!off} probe.black lines=${logged}`,
      );
    }

    // --- pick recording (0.7.0): choice1 advised, then choice2, whose inventory grid shows Extended Magazine (a choice1
    // card): the choice1 draft's draft.json gains that pick and the session report says `Agreed N of M` ---
    {
      const cardsOf = async () => (await readOverlay()).cards;
      const one = await waitFor(async () => /Extended Magazine/.test(await cardsOf()), 6_000 * SLOW, 100);
      await setFrame('choice2');
      const two = await waitFor(async () => /Swift Striker/.test(await cardsOf()), 6_000 * SLOW, 100);
      const rec = await waitFor(
        async () => {
          const list = (await js(control, 'window.brawlAPI.sessionList()')) || [];
          for (const m of list)
            for (const d of m.drafts) if (d.round === 1 && d.choice === 1 && d.picked) return { match: m, d };
          return null;
        },
        5_000 * SLOW,
        200,
      );
      const line = rec
        ? await waitFor(
            () =>
              js(
                control,
                `(async () => {
                  [...document.querySelectorAll('.session-report button')].find((b) => b.textContent === 'Refresh')?.click();
                  await new Promise((r) => setTimeout(r, 150));
                  const t = [...document.querySelectorAll('.session-agreement b')].map((b) => b.textContent)[0] ?? null;
                  return t && !/ of 0$/.test(t) ? t : null; // the report reloads a beat after the pick is stored
                })()`,
              ),
            4_000 * SLOW,
            200,
          )
        : null;
      const took = rec ? rec.d.shown.plates.find((p) => p.itemId === rec.d.shown.takeId) : null;
      check(
        'pick-recorded',
        !!one &&
          !!two &&
          !!rec &&
          rec.d.picked.name === 'Extended Magazine' &&
          /^Agreed \d+ of [1-9]\d*$/.test(line || ''),
        `choice1=${!!one} choice2=${!!two} picked=${JSON.stringify(rec?.d.picked ?? null)} advisedId=${took?.itemId ?? null} report=${JSON.stringify(line)}`,
      );
      // choice1 is spent now (picked from), so it is not advised again: no wait for plates here
      await setFrame('choice1');
      await sleep(300);
    }

    // --- the name reader killed twice: restarted once, then down; the status says so, a new draft shows grey `?`, no crash ---
    {
      const exits0 = uncaughtCount;
      const pid1 = e2e.readerPid();
      if (pid1) process.kill(pid1);
      const pid2 = await waitFor(
        () => e2e.readerState() === 'ready' && e2e.readerPid() !== pid1 && e2e.readerPid(),
        8_000 * SLOW,
        50,
      );
      if (pid2) process.kill(pid2);
      const failed = await waitFor(() => e2e.readerState() === 'failed', 4_000 * SLOW, 50);
      const said = await waitFor(
        () => js(control, `document.body.innerText.includes('Name reader not running')`),
        3_000,
        50,
      );
      await setFrame('choice2');
      const grey = await waitFor(
        async () => {
          const d = (await js(overlay, 'window.__overlayDrawn ?? []')) || [];
          return d.filter((r) => r.kind === 'unknown').length === 3 && d;
        },
        6_000 * SLOW,
        100,
      );
      check(
        'reader-down',
        !!pid1 && !!pid2 && !!failed && !!said && !!grey && uncaughtCount === exits0 && !control.isDestroyed(),
        `pids=${pid1},${pid2} state=${e2e.readerState()} status=${!!said} unknownPlates=${grey ? 3 : 0} uncaught=${uncaughtCount - exits0}`,
      );
    }

    // --- off ---
    await js(control, CLICK_TEST_MODE_JS);
    const closed = await waitFor(() => !e2e.getTestWindow(), 6_000);
    await sleep(300);
    check(
      'testmode-off',
      !!closed && !overlay.isVisible() && !control.isDestroyed(),
      `dummy=${e2e.getTestWindow() ? 'open' : 'closed'} overlayVisible=${overlay.isVisible()}`,
    );
  }

  if (wantsCase('overlay-closed')) {
    // Closing the overlay window must not leave anything that throws later: test mode on/off still works.
    uncaughtCount = 0;
    overlay?.close();
    await sleep(300);
    await js(control, CLICK_TEST_MODE_JS);
    const win = await waitFor(() => e2e.getTestWindow(), 8_000);
    await sleep(400);
    const ov2 = e2e.getOverlay();
    await js(control, CLICK_TEST_MODE_JS);
    await waitFor(() => !e2e.getTestWindow(), 6_000);
    check(
      'overlay-closed-no-error',
      uncaughtCount === 0 && !!win && !!ov2,
      `uncaught=${uncaughtCount} dummy=${win ? 'opened' : 'none'} overlayRecreated=${!!ov2}`,
    );
  }

  clearTimeout(timeout);
  finish(checks.every((c) => c.pass) ? 0 : 1);
}

// Intersection-over-union of two {x0,y0,x1,y1} rects in the same coordinate space.
function iou(a, b) {
  const x0 = Math.max(a.x0, b.x0),
    y0 = Math.max(a.y0, b.y0);
  const x1 = Math.min(a.x1, b.x1),
    y1 = Math.min(a.y1, b.y1);
  const inter = Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
  const areaA = (a.x1 - a.x0) * (a.y1 - a.y0);
  const areaB = (b.x1 - b.x0) * (b.y1 - b.y0);
  const union = areaA + areaB - inter;
  return union > 0 ? inter / union : 0;
}

function scaleBox(box, scale) {
  return { x0: box.x0 * scale, y0: box.y0 * scale, x1: box.x1 * scale, y1: box.y1 * scale };
}

// Reads the overlay canvas's own pixels (alpha-aware, unlike capturePage on a transparent window) and checks: the best
// plate is filled teal, the other plates are not, the best card has a teal outline, the others have none.
async function checkPixels(overlay, drawn, bestPos) {
  const px = await overlay.webContents.executeJavaScript(
    `(() => {
      const c = document.querySelector('canvas');
      const ctx = c.getContext('2d');
      const at = (x, y) => Array.from(ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data);
      const sx = c.width / ${JSON.stringify(drawn.frameW)}, sy = c.height / ${JSON.stringify(drawn.frameH)};
      return ${JSON.stringify(drawn.cards)}.map((d) => ({
        card: d.card,
        // inside the plate, 4 px from its right end, vertically centred: the fill, clear of the text
        fill: at(d.plate.x1 * sx - 4, ((d.plate.y0 + d.plate.y1) / 2) * sy),
        // on the card's outline: left edge of the card box, vertically centred
        edge: [-1, 0, 1].map((dx) => at(d.x0 * sx + dx, ((d.y0 + d.y1) / 2) * sy)),
      }));
    })()`,
  );
  const isTeal = (p) => p[3] > 200 && p[1] >= 150 && p[2] >= 140 && p[0] <= 90;
  const best = px.find((p) => p.card === bestPos);
  const others = px.filter((p) => p.card !== bestPos);
  const pass =
    !!best &&
    isTeal(best.fill) &&
    best.edge.some(isTeal) &&
    others.length > 0 &&
    others.every((o) => !isTeal(o.fill) && !o.edge.some(isTeal));
  return { pass, detail: `best=${JSON.stringify(best)} others=${JSON.stringify(others)}` };
}

function finish(code) {
  if (foreignAtStart.length > 0) {
    // The real game was open: it must still be open, with its title, after the run.
    const now = foreignDeadlockPids();
    const kept = foreignAtStart.every((p) => now.includes(p));
    check(
      'real-game-left-alone',
      kept,
      `pid(s) ${foreignAtStart.join(',')} at start, ${now.join(',') || 'none'} at end`,
    );
    if (!kept) code = 1;
  }
  const report = { platform: process.platform, electron: process.versions.electron, ...throttle, checks };
  fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
  fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
  app.exit(code);
}

main().catch((err) => {
  console.error('HARNESS ERROR', err);
  check('harness-error', false, err.message);
  finish(1);
});
