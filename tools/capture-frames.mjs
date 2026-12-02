import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { join, resolve, extname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';

const root = resolve(new URL('..', import.meta.url).pathname);
const gameFile = join(root, 'game', 'index.html');
const captureDir = resolve(process.env.CAPTURE_DIR || join(tmpdir(), 'paperwing-frames'));
const port = 4173;
const browserPort = 9222;
const chromePath = process.env.CHROME_BIN || '/home/hatch/.cache/ms-playwright/chromium-1148/chrome-linux/chrome';
const browserProfile = join(tmpdir(), `paperwing-chrome-${process.pid}`);
const localPrefix = `http://127.0.0.1:${port}`;
const frameCount = 200;
const framesPerShot = 6;
const networkRequests = [];
const nonLocalRequests = [];
const runtimeErrors = [];

let browser;
let socket;
let server;
let requestId = 0;
const pending = new Map();
let targetSession;

function wait(milliseconds) {
  return new Promise((resolveWait) => setTimeout(resolveWait, milliseconds));
}

async function browserReady() {
  try {
    const response = await fetch(`http://127.0.0.1:${browserPort}/json/version`);
    if (!response.ok) return false;
    return await response.json();
  } catch {
    return false;
  }
}

async function startBrowser() {
  browser = spawn(chromePath, [
    '--headless=new',
    '--no-sandbox',
    '--disable-gpu',
    '--disable-dev-shm-usage',
    '--disable-background-networking',
    '--disable-default-apps',
    '--no-first-run',
    '--disable-features=LocalNetworkAccessChecks,LocalNetworkAccessChecksForNavigations',
    `--remote-debugging-port=${browserPort}`,
    `--user-data-dir=${browserProfile}`,
    'about:blank'
  ], { stdio: 'ignore', detached: true });

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const version = await browserReady();
    if (version) return version;
    if (browser.exitCode !== null) throw new Error(`Chrome exited with ${browser.exitCode}`);
    await wait(100);
  }
  throw new Error('Chrome did not open its CDP port');
}

function send(method, params = {}, sessionId) {
  const id = ++requestId;
  const message = { id, method, params };
  if (sessionId) message.sessionId = sessionId;
  return new Promise((resolveSend, rejectSend) => {
    pending.set(id, { resolve: resolveSend, reject: rejectSend });
    socket.send(JSON.stringify(message));
  });
}

async function connectCdp(version) {
  socket = new WebSocket(version.webSocketDebuggerUrl);
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const action = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) action.reject(new Error(JSON.stringify(message.error)));
      else action.resolve(message.result);
      return;
    }
    if (message.method === 'Network.requestWillBeSent') {
      const url = message.params.request.url;
      networkRequests.push(url);
      console.log(`REQUEST ${url}`);
      if (!url.startsWith(localPrefix)) nonLocalRequests.push(url);
    }
    if (message.method === 'Runtime.exceptionThrown') runtimeErrors.push(message.params.exceptionDetails);
  });
  await new Promise((resolveOpen, rejectOpen) => {
    socket.addEventListener('open', resolveOpen, { once: true });
    socket.addEventListener('error', rejectOpen, { once: true });
  });

  const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
  const attached = await send('Target.attachToTarget', { targetId, flatten: true });
  targetSession = attached.sessionId;
  await send('Page.enable', {}, targetSession);
  await send('Runtime.enable', {}, targetSession);
  await send('Network.enable', {}, targetSession);
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1080,
    height: 1920,
    screenWidth: 1080,
    screenHeight: 1920,
    deviceScaleFactor: 1,
    mobile: true
  }, targetSession);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 }, targetSession);
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: 'window.__captureManual = true;'
  }, targetSession);
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true
  }, targetSession);
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.text || 'Browser evaluation failed');
  return result.result.value;
}

async function waitForReady() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    try {
      if (await evaluate('Boolean(window.__shotReady)')) return;
    } catch {}
    await wait(50);
  }
  throw new Error('The game did not set window.__shotReady');
}

async function navigate(url) {
  await evaluate('window.__shotReady = false');
  await send('Page.navigate', { url }, targetSession);
  await waitForReady();
}

async function captureFrame(filePath) {
  const shot = await send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false
  }, targetSession);
  const buffer = Buffer.from(shot.data, 'base64');
  await writeFile(filePath, buffer);
  return createHash('sha256').update(buffer).digest('hex');
}

async function dispatchKey(type, key, code, keyCode) {
  await send('Input.dispatchKeyEvent', {
    type,
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode
  }, targetSession);
}

async function run() {
  await mkdir(captureDir, { recursive: true });
  server = createServer(async (request, response) => {
    const url = new URL(request.url || '/', localPrefix);
    const file = url.pathname === '/' || url.pathname === '/index.html' ? gameFile : null;
    const address = `${localPrefix}${url.pathname}`;
    console.log(`SERVER_REQUEST ${request.method} ${address}`);
    if (!file || extname(file) !== '.html') {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      response.end('not found');
      return;
    }
    try {
      const { readFile } = await import('node:fs/promises');
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      response.end(await readFile(file));
    } catch (error) {
      response.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      response.end(String(error));
    }
  });
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(port, '127.0.0.1', resolveListen);
  });

  const version = await startBrowser();
  await connectCdp(version);
  await navigate(`${localPrefix}/?demo=1`);
  const demoStates = [];
  let referenceHash;
  for (let index = 0; index < frameCount; index += 1) {
    if (index > 0) await evaluate(`window.__stepFrames(${framesPerShot})`);
    demoStates.push(await evaluate('window.__gameSnapshot()'));
    const hash = await captureFrame(join(captureDir, `frame-${String(index).padStart(4, '0')}.png`));
    if (index === 100) referenceHash = hash;
  }
  await writeFile(join(captureDir, 'states.json'), JSON.stringify(demoStates, null, 2));
  const sawRing = demoStates.some((state) => state.rings > 0);
  const sawCrash = demoStates.some((state) => state.mode === 'over');
  const sawRestart = demoStates.some((state) => state.run === 1 && state.mode === 'playing');
  const lastDemoState = demoStates.at(-1);
  console.log(`DEMO_CAPTURE_FRAMES=${frameCount}`);
  console.log(`DEMO_LAST_STATE=${JSON.stringify(lastDemoState)}`);
  console.log(`DEMO_EVENTS ring=${sawRing} crash=${sawCrash} restart=${sawRestart}`);

  await navigate(`${localPrefix}/?demo=1&frame=600`);
  const frameState = await evaluate('window.__gameSnapshot()');
  const frameHash = await captureFrame(join(captureDir, 'determinism-frame-600.png'));
  const deterministicState = JSON.stringify(frameState) === JSON.stringify(demoStates[100]);
  const deterministicPixels = frameHash === referenceHash;
  const deterministic = deterministicState && deterministicPixels;
  console.log(`DETERMINISTIC_STATE=${deterministicState}`);
  console.log(`DETERMINISTIC_PIXELS=${deterministicPixels}`);
  console.log(`DETERMINISTIC_FRAME_600=${deterministic}`);

  await navigate(localPrefix);
  const initial = await evaluate('window.__gameSnapshot()');
  await captureFrame(join(captureDir, 'live-title.png'));
  await dispatchKey('keyDown', ' ', 'Space', 32);
  const started = await evaluate('window.__gameSnapshot()');
  await evaluate('window.__stepFrames(165)');
  const ringState = await evaluate('window.__gameSnapshot()');
  await evaluate('window.__stepFrames(14)');
  await dispatchKey('keyUp', ' ', 'Space', 32);
  await evaluate('window.__stepFrames(80)');
  const glideState = await evaluate('window.__gameSnapshot()');
  await dispatchKey('keyDown', ' ', 'Space', 32);
  await evaluate('window.__stepFrames(140)');
  await dispatchKey('keyUp', ' ', 'Space', 32);
  await evaluate('window.__stepFrames(50)');
  await dispatchKey('keyDown', ' ', 'Space', 32);
  await evaluate('window.__stepFrames(100)');
  const crashed = await evaluate('window.__gameSnapshot()');
  await captureFrame(join(captureDir, 'live-crash.png'));
  await dispatchKey('keyUp', ' ', 'Space', 32);
  await dispatchKey('keyDown', 'r', 'KeyR', 82);
  const restarted = await evaluate('window.__gameSnapshot()');
  await dispatchKey('keyUp', 'r', 'KeyR', 82);
  const glideWorks = glideState.y > ringState.y;
  console.log(`PLAYTEST title=${initial.mode} start=${started.mode} ringCount=${ringState.rings} glide=${glideWorks} crash=${crashed.mode} restart=${restarted.mode} run=${restarted.run}`);

  await navigate(localPrefix);
  await send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 540, y: 1200 }] }, targetSession);
  await evaluate('window.__stepFrames(165)');
  const touchState = await evaluate('window.__gameSnapshot()');
  await send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }, targetSession);
  await evaluate('window.__stepFrames(80)');
  const touchGlide = await evaluate('window.__gameSnapshot()');
  const touchWorks = touchState.mode === 'playing' && touchState.rings >= 1 && touchGlide.y > touchState.y;
  console.log(`TOUCH_PLAYTEST=${touchWorks}`);

  await navigate(localPrefix);
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 540, y: 1200, button: 'left', clickCount: 1 }, targetSession);
  await evaluate('window.__stepFrames(165)');
  const mouseState = await evaluate('window.__gameSnapshot()');
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 540, y: 1200, button: 'left', clickCount: 1 }, targetSession);
  const mouseWorks = mouseState.mode === 'playing' && mouseState.rings >= 1;
  console.log(`MOUSE_PLAYTEST=${mouseWorks}`);
  console.log(`NETWORK_REQUEST_COUNT=${networkRequests.length}`);
  console.log(`NETWORK_NONLOCAL_COUNT=${nonLocalRequests.length}`);
  const subresources = networkRequests.filter((url) => !['/', '/index.html'].includes(new URL(url).pathname));
  console.log(`NETWORK_SUBRESOURCE_COUNT=${subresources.length}`);
  console.log(`BROWSER_RUNTIME_ERRORS=${runtimeErrors.length}`);
  console.log(`CAPTURE_DIR=${captureDir}`);

  if (!sawRing || !sawCrash || !sawRestart) throw new Error('The demo did not show a ring, crash, and restart');
  if (initial.mode !== 'title' || started.mode !== 'playing' || ringState.rings < 1 || crashed.mode !== 'over' || restarted.mode !== 'playing' || !glideWorks || !touchWorks || !mouseWorks) {
    throw new Error('The live input play test failed');
  }
  if (nonLocalRequests.length !== 0) throw new Error(`Non-local requests detected: ${nonLocalRequests.join(', ')}`);
  if (subresources.length || runtimeErrors.length || !deterministic) throw new Error('Network, runtime, or deterministic frame verification failed');
}

try {
  await run();
} finally {
  if (socket) socket.close();
  if (browser && browser.exitCode === null) {
    try { process.kill(-browser.pid, 'SIGTERM'); } catch { browser.kill('SIGTERM'); }
    await Promise.race([
      new Promise((resolveClose) => browser.once('close', resolveClose)),
      wait(1500)
    ]);
  }
  if (server) await new Promise((resolveClose) => server.close(resolveClose));
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      await rm(browserProfile, { recursive: true, force: true });
      break;
    } catch {
      await wait(250);
    }
  }
}
