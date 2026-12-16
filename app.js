import { WIDTH, HEIGHT, TARGET_FPS, render, normalizedLoad, addWork } from './effects.js';

const $ = id => document.getElementById(id);
let current = null;
let generation = 0;
let requestId = 0;
let uiExpected = performance.now() + 50;
let uiWorst = 0;
let heartbeatFrame;

function setStatus(message, error = false) {
  $('status').textContent = message;
  $('status').classList.toggle('error', error);
}

function setState(text, className = '') {
  $('state').textContent = text;
  $('state').className = `badge ${className}`;
}

function replaceCanvas() {
  // A transferred canvas cannot be used again on the main thread, so each run
  // gets a fresh element. Dimensions are identical in both processing modes.
  const canvas = document.createElement('canvas');
  canvas.id = 'output';
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  canvas.setAttribute('aria-label', 'Processed video output');
  $('output').replaceWith(canvas);
  return canvas;
}

function active(session) { return current === session && session.active; }

function configureButtons(starting = false) {
  $('start-main').disabled = starting;
  $('start-worker').disabled = starting;
  $('source').disabled = starting;
  $('stop').disabled = !current;
  $('block-ui').disabled = !current || starting;
  $('start-main').classList.toggle('active', current?.mode === 'main');
  $('start-worker').classList.toggle('active', current?.mode === 'worker');
}

function resetMetrics() {
  uiWorst = 0;
  uiExpected = performance.now() + 50;
  $('ui-delay').textContent = '0';
  $('fps').textContent = '—';
  $('frames').textContent = '0';
}

function showStats(frames, fps) {
  $('frames').textContent = String(frames);
  $('fps').textContent = Math.max(0, fps).toFixed(1);
}

function request(session, type, payload = {}, transfer = [], timeout = 5000) {
  const id = ++requestId;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      session.pending.delete(id);
      reject(new Error(`Worker did not acknowledge ${type}.`));
    }, timeout);
    session.pending.set(id, { resolve, reject, timer });
    try { session.worker.postMessage({ type, id, ...payload }, transfer); }
    catch (error) {
      clearTimeout(timer);
      session.pending.delete(id);
      reject(error);
    }
  });
}

async function createWorker(session) {
  session.worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const helloTimer = setTimeout(() => reject(new Error('The worker did not start. Serve this page over HTTPS or localhost.')), 5000);
    session.helloTimer = helloTimer;
    session.rejectHello = reject;
    session.worker.onmessage = ({ data }) => {
      if (data.type === 'hello') { clearTimeout(helloTimer); session.rejectHello = null; resolve(data); return; }
      if (data.type === 'reply') {
        const pending = session.pending.get(data.id);
        if (!pending) return;
        clearTimeout(pending.timer);
        session.pending.delete(data.id);
        if (data.error) pending.reject(new Error(data.error));
        else pending.resolve(data);
        return;
      }
      if (!active(session)) return;
      if (data.type === 'stats') showStats(data.frames, data.fps);
      if (data.type === 'fatal') void fail(session, new Error(data.message));
      if (data.type === 'ended') void stop('The camera track ended. You can start another run.');
    };
    session.worker.onerror = event => {
      clearTimeout(helloTimer);
      const error = new Error(event.message || 'The worker could not run.');
      reject(error);
      if (active(session)) void fail(session, error);
    };
  });
}

async function release(session) {
  if (!session || session.releasing) return;
  session.releasing = true;
  session.active = false;
  clearTimeout(session.frameTimer);
  clearTimeout(session.helloTimer);
  session.rejectHello?.(new Error('Run stopped.'));
  session.rejectHello = null;
  clearInterval(session.statsTimer);
  if (session.videoCallback != null) $('preview').cancelVideoFrameCallback?.(session.videoCallback);
  if (session.animationFrame != null) cancelAnimationFrame(session.animationFrame);
  session.stream?.getTracks().forEach(track => track.stop());
  session.clones.forEach(track => track.stop());
  if (session.reader) {
    try { await session.reader.cancel(); } catch { /* input may already be closed */ }
  }
  if (session.worker) {
    try { await request(session, 'stop', {}, [], 350); } catch { /* terminate is the final cleanup */ }
    session.worker.terminate();
  }
  for (const pending of session.pending.values()) {
    clearTimeout(pending.timer);
    pending.reject(new Error('Run stopped.'));
  }
  session.pending.clear();
}

async function stop(message = 'Stopped. Choose another mode to compare.') {
  generation++;
  const old = current;
  current = null;
  $('preview').pause();
  $('preview').srcObject = null;
  $('preview').hidden = true;
  configureButtons();
  setState('Stopped');
  $('fps').textContent = '—';
  setStatus(message);
  await release(old);
}

async function fail(session, error) {
  if (!active(session)) return;
  const cleanup = stop();
  const stoppedGeneration = generation;
  await cleanup;
  // A user may already have started a new run while the old worker shut down.
  if (generation !== stoppedGeneration || current) return;
  setState('Unavailable', 'error');
  let detail = error.message || String(error);
  if (error.name === 'NotAllowedError') detail = 'Camera access was denied. Allow it in your browser settings, or select the animated sample.';
  if (error.name === 'NotFoundError') detail = 'No camera was found. Connect a camera, or select the animated sample.';
  setStatus(detail, true);
  $('path-short').textContent = 'Could not start';
  $('path-detail').textContent = 'No substitute camera or synthetic path was used. Change the input or try a browser with the required APIs.';
}

function mainStats(session) {
  let before = performance.now();
  let count = 0;
  session.statsTimer = setInterval(() => {
    if (!active(session)) return;
    const now = performance.now();
    showStats(session.frames, (session.frames - count) * 1000 / (now - before));
    before = now;
    count = session.frames;
  }, 1000);
}

function drawMain(session, source) {
  if (!active(session)) return;
  render(session.context, source, ++session.frames, 'MAIN THREAD', normalizedLoad($('load').value));
}

function runMainSample(session) {
  const tick = () => {
    if (!active(session)) return;
    const before = performance.now();
    try { drawMain(session, null); }
    catch (error) { void fail(session, error); return; }
    session.frameTimer = setTimeout(tick, Math.max(0, 1000 / TARGET_FPS - (performance.now() - before)));
  };
  tick();
}

async function runMainReader(session) {
  const reader = session.reader;
  try {
    while (active(session)) {
      const { value: frame, done } = await reader.read();
      if (done) {
        if (active(session)) void stop('The camera track ended. You can start another run.');
        break;
      }
      try { if (active(session)) drawMain(session, frame); }
      finally { frame.close(); }
      // A continuously nonempty frame queue must not starve stop/input tasks.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  } catch (error) {
    if (active(session)) void fail(session, error);
  } finally {
    try { reader.releaseLock(); } catch { /* cancellation may still be settling */ }
  }
}

function runMainVideo(session) {
  const video = $('preview');
  let lastTime = -Infinity;
  const tick = now => {
    if (!active(session)) return;
    try {
      if (now - lastTime >= 1000 / TARGET_FPS - 2 && video.readyState >= 2) {
        drawMain(session, video);
        lastTime = now;
      }
    } catch (error) { void fail(session, error); return; }
    if (video.requestVideoFrameCallback) session.videoCallback = video.requestVideoFrameCallback(tick);
    else session.animationFrame = requestAnimationFrame(tick);
  };
  if (video.requestVideoFrameCallback) session.videoCallback = video.requestVideoFrameCallback(tick);
  else session.animationFrame = requestAnimationFrame(tick);
}

async function start(mode) {
  const token = ++generation;
  const old = current;
  current = null;
  await release(old);
  if (token !== generation) return;
  const session = { active: true, mode, source: $('source').value, pending: new Map(), clones: [], frames: 0 };
  current = session;
  resetMetrics();
  configureButtons(true);
  setState('Starting');
  setStatus(session.source === 'camera' ? 'Requesting camera access. The video stays on this device.' : 'Starting the animated sample…');
  $('placeholder').style.display = 'none';
  const canvas = replaceCanvas();
  $('preview').srcObject = null;
  $('preview').hidden = true;
  try {
    if (session.source === 'camera') {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('Camera capture needs HTTPS or localhost and a browser with getUserMedia.');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { width: { ideal: WIDTH }, height: { ideal: HEIGHT }, frameRate: { ideal: TARGET_FPS, max: TARGET_FPS } } });
      if (!active(session)) { stream.getTracks().forEach(track => track.stop()); return; }
      session.stream = stream;
      stream.getVideoTracks()[0].addEventListener('ended', () => {
        if (active(session)) void stop('The camera ended or its permission was revoked.');
      }, { once: true });
      $('preview').srcObject = stream;
      $('preview').hidden = false;
      await $('preview').play();
      if (!active(session)) return;
    }

    if (mode === 'main') {
      session.context = canvas.getContext('2d', { willReadFrequently: true });
      if (!session.context) throw new Error('Canvas 2D rendering is unavailable.');
      $('path-short').textContent = 'Main-thread processing';
      if (session.source === 'synthetic') {
        $('path-detail').textContent = 'Animated sample → grayscale + added work → canvas. Everything runs on the main thread. No media track is involved.';
        runMainSample(session);
      } else if (typeof MediaStreamTrackProcessor === 'function') {
        const track = session.stream.getVideoTracks()[0].clone();
        session.clones.push(track);
        session.reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable.getReader();
        $('path-detail').textContent = 'Camera → main-thread processor → grayscale + added work → canvas. UI and custom processing share the main thread.';
        void runMainReader(session);
      } else {
        $('path-detail').textContent = 'Camera → video element → main-thread canvas effect. This browser exposes no main-thread MediaStreamTrackProcessor, so video-frame callbacks provide the baseline.';
        runMainVideo(session);
      }
      if (!active(session)) return;
      mainStats(session);
    } else {
      if (typeof Worker !== 'function' || !canvas.transferControlToOffscreen) throw new Error('This browser does not expose the Worker and OffscreenCanvas APIs needed for worker rendering.');
      const capabilities = await createWorker(session);
      if (!active(session)) return;
      if (!capabilities.offscreen) throw new Error('OffscreenCanvas is unavailable in this worker.');
      if (session.source === 'synthetic') {
        $('path-short').textContent = 'Worker · animated sample';
        $('path-detail').textContent = 'Sample generation + grayscale + added work + output all run in the worker. This demonstrates worker scheduling, not track transfer.';
      } else {
        let native = false;
        let nativeReason = capabilities.processor ? '' : 'The worker exposes no MediaStreamTrackProcessor.';
        if (capabilities.processor) {
          const track = session.stream.getVideoTracks()[0].clone();
          session.clones.push(track);
          try {
            await request(session, 'init-track', { track }, [track]);
            native = true;
            session.senderState = track.readyState;
          } catch (error) {
            track.stop();
            nativeReason = `${error.name}: ${error.message}`;
            // Ensure a rejected/partially initialized native path releases its
            // worker-owned track before attempting a different input transport.
            await request(session, 'stop', {}, [], 1000);
          }
          if (!active(session)) return;
        }
        if (native) {
          $('path-short').textContent = 'Worker · native track transfer';
          $('path-detail').textContent = `Camera track → worker processor → effect → worker canvas. Native transfer succeeded; sender track state: ${session.senderState}. Capture still belongs to the original page.`;
        } else {
          if (typeof MediaStreamTrackProcessor !== 'function') throw new Error(`Native track processing is unavailable (${nativeReason}) and this browser has no main-thread processor for the transferred-stream fallback. The animated sample can still demonstrate worker scheduling.`);
          const track = session.stream.getVideoTracks()[0].clone();
          session.clones.push(track);
          const readable = new MediaStreamTrackProcessor({ track, maxBufferSize: 1 }).readable;
          await request(session, 'init-stream', { readable }, [readable]);
          if (!active(session)) return;
          $('path-short').textContent = 'Worker · stream fallback';
          $('path-detail').textContent = `Camera → main-thread processor → transferred ReadableStream → worker effect + canvas. Native path unavailable: ${nativeReason} Input delivery can still depend on the main thread.`;
        }
      }
      const offscreen = canvas.transferControlToOffscreen();
      await request(session, 'run', { canvas: offscreen, load: normalizedLoad($('load').value), synthetic: session.source === 'synthetic' }, [offscreen]);
      if (!active(session)) return;
    }
    if (!active(session)) return;
    setState(mode === 'worker' ? 'Worker running' : 'Main thread running', 'running');
    setStatus(session.source === 'synthetic' ? 'Animated input is running. Compare the same added work in both modes, then try typing or the block button.' : 'Camera input is running locally. Read the active path below before interpreting the result.');
    configureButtons();
  } catch (error) {
    if (active(session)) await fail(session, error);
    else await release(session);
  }
}

$('start-main').addEventListener('click', () => void start('main'));
$('start-worker').addEventListener('click', () => void start('worker'));
$('stop').addEventListener('click', () => void stop());
$('source').addEventListener('change', () => void stop('Input changed. Choose a processing mode to begin.'));
$('load').addEventListener('input', () => {
  const load = normalizedLoad($('load').value);
  $('load-value').textContent = String(load);
  if (current?.worker) current.worker.postMessage({ type: 'load', load });
});
$('block-ui').addEventListener('click', () => {
  if (!current) return;
  const session = current;
  setStatus('Blocking the main thread for 500 ms. Watch the frame counter inside the output.');
  setTimeout(() => {
    if (!active(session)) return;
    addWork(500);
    setStatus('Main-thread block finished. Worker output can continue only when its input delivery is independent. UI counters update after the block.');
  }, 70);
});

function measureUI() {
  const now = performance.now();
  const delay = Math.max(0, now - uiExpected);
  if (current) {
    uiWorst = Math.max(uiWorst, delay);
    $('ui-delay').textContent = String(Math.round(uiWorst));
  }
  uiExpected = now + 50;
}
let uiTimer = setInterval(measureUI, 50);

function heartbeat(now) {
  const track = $('heartbeat-dot').parentElement;
  const travel = Math.max(0, track.clientWidth - 23);
  $('heartbeat-dot').style.transform = `translateX(${(Math.sin(now / 500) + 1) / 2 * travel}px)`;
  heartbeatFrame = requestAnimationFrame(heartbeat);
}
heartbeatFrame = requestAnimationFrame(heartbeat);

window.addEventListener('pagehide', () => {
  generation++;
  const session = current;
  current = null;
  if (session) {
    session.active = false;
    session.stream?.getTracks().forEach(track => track.stop());
    session.clones.forEach(track => track.stop());
    session.worker?.terminate();
    clearTimeout(session.frameTimer);
    clearInterval(session.statsTimer);
  }
  clearInterval(uiTimer);
  cancelAnimationFrame(heartbeatFrame);
});

window.addEventListener('pageshow', event => {
  if (!event.persisted) return;
  // Back/forward cache restores this script without reloading it. Captures were
  // stopped on pagehide; restart only the UI indicators, never the camera.
  $('preview').srcObject = null;
  $('preview').hidden = true;
  replaceCanvas();
  $('placeholder').style.display = 'grid';
  $('path-short').textContent = 'Not running';
  $('path-detail').textContent = 'The previous run was stopped when you left the page. Choose a mode to begin again.';
  resetMetrics();
  configureButtons();
  setState('Ready');
  setStatus('Welcome back. Start another run when you are ready.');
  uiTimer = setInterval(measureUI, 50);
  heartbeatFrame = requestAnimationFrame(heartbeat);
});
