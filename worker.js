import { WIDTH, HEIGHT, TARGET_FPS, render, normalizedLoad } from './effects.js';

let reader = null;
let ownedTrack = null;
let running = false;
let context = null;
let load = 0;
let count = 0;
let frameTimer = null;
let statsTimer = null;
let lastStatsTime = 0;
let lastStatsCount = 0;

function reply(id, data = {}) { self.postMessage({ type: 'reply', id, ...data }); }

async function cleanup() {
  running = false;
  clearTimeout(frameTimer);
  clearInterval(statsTimer);
  ownedTrack?.stop();
  ownedTrack = null;
  if (reader) {
    const oldReader = reader;
    reader = null;
    try { await oldReader.cancel(); } catch { /* source may already be closed */ }
    try { oldReader.releaseLock(); } catch { /* an in-flight read owns the lock */ }
  }
}

function fatal(error) {
  self.postMessage({ type: 'fatal', message: `${error.name || 'Error'}: ${error.message || error}` });
  void cleanup();
}

function tickSample() {
  if (!running) return;
  const started = performance.now();
  try { render(context, null, ++count, 'WORKER', load); }
  catch (error) { fatal(error); return; }
  frameTimer = setTimeout(tickSample, Math.max(0, 1000 / TARGET_FPS - (performance.now() - started)));
}

async function readFrames() {
  const activeReader = reader;
  try {
    while (running) {
      const { value: frame, done } = await activeReader.read();
      if (done) {
        if (running) self.postMessage({ type: 'ended' });
        break;
      }
      try {
        if (running) render(context, frame, ++count, 'WORKER', load);
      } finally { frame.close(); }
      // Let control messages run even when processing is slower than capture.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  } catch (error) {
    if (running) fatal(error);
  } finally {
    if (running) await cleanup();
    try { activeReader.releaseLock(); } catch { /* cleanup may already have released */ }
  }
}

self.onmessage = async ({ data }) => {
  const { type, id } = data;
  try {
    if (type === 'init-track') {
      // A successful sender postMessage is not enough. Validate the received
      // track by actually constructing the processor in this worker.
      ownedTrack = data.track;
      if (typeof MediaStreamTrackProcessor !== 'function') throw new Error('Worker MediaStreamTrackProcessor is unavailable.');
      if (!ownedTrack || ownedTrack.kind !== 'video' || ownedTrack.readyState !== 'live') throw new Error('The worker did not receive a live video track.');
      const processor = new MediaStreamTrackProcessor({ track: ownedTrack, maxBufferSize: 1 });
      reader = processor.readable.getReader();
      reply(id, { readyState: ownedTrack.readyState });
    } else if (type === 'init-stream') {
      // Compatibility path: the source processor was created on the Window.
      // Transferring a ReadableStream does NOT prove its source moved here.
      reader = data.readable.getReader();
      reply(id);
    } else if (type === 'run') {
      context = data.canvas.getContext('2d', { willReadFrequently: true });
      if (!context) throw new Error('Worker canvas 2D rendering is unavailable.');
      data.canvas.width = WIDTH;
      data.canvas.height = HEIGHT;
      load = normalizedLoad(data.load);
      running = true;
      count = 0;
      lastStatsTime = performance.now();
      lastStatsCount = 0;
      statsTimer = setInterval(() => {
        const now = performance.now();
        self.postMessage({ type: 'stats', frames: count, fps: (count - lastStatsCount) * 1000 / (now - lastStatsTime) });
        lastStatsTime = now;
        lastStatsCount = count;
      }, 1000);
      reply(id);
      if (data.synthetic) tickSample();
      else void readFrames();
    } else if (type === 'load') {
      load = normalizedLoad(data.load);
    } else if (type === 'stop') {
      await cleanup();
      reply(id);
    }
  } catch (error) {
    await cleanup();
    if (id) reply(id, { error: `${error.name || 'Error'}: ${error.message}` });
    else fatal(error);
  }
};

self.postMessage({ type: 'hello', processor: typeof MediaStreamTrackProcessor === 'function', offscreen: typeof OffscreenCanvas === 'function' });
