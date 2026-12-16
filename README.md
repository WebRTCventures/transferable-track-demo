# Video processing without a busy UI

A small, dependency-free browser demo for the WebRTC.ventures blog. Compare the
same grayscale effect and optional artificial processing work on the main thread
and in a dedicated worker. A camera run reports the actual transport path instead
of assuming every browser can transfer a `MediaStreamTrack`.

[Open the live demo](https://agonza1.github.io/demos/transferable-track/) ·
[Original source (pinned)](https://github.com/agonza1/agonza1.github.io/tree/25e2eb68e862fa21e0730f0b743b3fa4b89a7aef/demos/transferable-track)

## Run locally

```sh
python3 -m http.server 8000
```

Open <http://localhost:8000>. A static HTTPS host such as GitHub Pages works too.
No package install or build is required. Module workers need an HTTP(S) origin;
opening `index.html` directly as a local file is not supported.

## Try it

1. Keep **Animated sample** selected. Run on the main thread, then in the worker
   with the same added processing work. Type in the field and watch the UI marker.
2. Use **Block the main thread for 500 ms**. The UI always stops briefly. The
   worker's own output counter can continue when its input is independent.
3. Select **My camera** and run in the worker. Grant camera access when prompted.
   Read the path label: successful native track transfer and a stream fallback
   have different implications.
4. Stop when finished. Mode changes stop the previous session and begin a fresh
   measurement. All frames are processed locally; no recording, media upload,
   analytics, or peer connection is used.

## What the demo proves

**The main benefit of worker processing** is giving substantial custom JavaScript
media work its own execution context, which can leave more time for interaction
on the main thread. This benefit predates transferable tracks.

**The additional benefit of native track transfer** is handing a live track to a
worker so its processor can be constructed there. That can remove a main-thread
frame pump from the processing path. It does not guarantee lower total CPU usage,
higher throughput, lower end-to-end latency, or better network quality. The
original capture context and its permission lifecycle still matter.

Three paths are deliberately identified:

| Path | Input and processing | What it establishes |
| --- | --- | --- |
| Native track transfer | A cloned camera track is transferred; the worker constructs its processor and renders to an OffscreenCanvas. | This browser successfully transferred and consumed a live camera track in a worker. |
| Transferred-stream fallback | The Window constructs a processor, then transfers its ReadableStream. The worker consumes frames, applies the effect, and renders. | Worker computation works; input delivery may still depend on the main thread. This is not native track transfer. |
| Animated sample | Frames are generated in the chosen execution context. No camera or MediaStreamTrack is involved. | Scheduling behavior is visible without permissions. This is not a track-transfer compatibility result. |

For the camera main-thread baseline, a Window processor is used if available;
otherwise a video element and video-frame callback supply the canvas. The active
path explains this difference. Browser API exposure is checked in its actual
context, and native transfer is validated by constructing a worker processor.

## Design choices and measurement limits

- Both modes import the same effect and synthetic-input code from `effects.js`.
- Output is 640 × 360; synthetic input targets 30 fps. Camera capture requests
  these settings as preferences (camera capabilities can differ).
- Added work is an intentional busy loop, configurable from 0–40 ms per frame.
  It makes scheduling pressure easy to see and is not a measured AI-model cost.
- A worker renders directly into a transferred canvas. Unlike the initial
  prototype, it does not return every bitmap to the main thread or wait for an
  acknowledgement there before reading another frame.
- The UI-delay metric is the worst lateness of a 50 ms main-thread timer during
  this run. It is not input latency, media latency, or a standardized benchmark.
- FPS counts completed processed frames over an approximately one-second window.
  Worker measurement messages cannot update DOM counters while the main thread
  is blocked; the counter drawn inside the worker canvas is the useful visual.
- Background tabs, thermal limits, CPU scheduling, hardware, and browser-specific
  media implementations affect results. Compare foreground runs on the same
  device, at the same workload. No measured performance improvements are claimed.
- `VideoFrame` objects are closed after use. Stop cancels readers, stops tracks,
  and shuts down workers. Unsupported camera APIs are reported, never disguised
  by silently switching to synthetic input.

This is an educational processing demo, not a full WebRTC call, noise suppression
implementation, background-capture workaround, or production SDK.

## Files

- `index.html`: accessible controls, output, and explanation.
- `styles.css`: responsive UI.
- `app.js`: capture, execution-mode selection, detection, UI metrics, lifecycle.
- `worker.js`: worker-native/stream input, frame processing, direct canvas output.
- `effects.js`: common effect, sample generation, and simulated workload.

## References

- [Media Capture and Streams](https://www.w3.org/TR/mediacapture-streams/)
- [MediaStreamTrack Insertable Media Processing using Streams](https://www.w3.org/TR/mediacapture-transform/)
- [MDN: MediaStreamTrackProcessor](https://developer.mozilla.org/en-US/docs/Web/API/MediaStreamTrackProcessor)
- [MDN: transferControlToOffscreen](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/transferControlToOffscreen)

## Suggested validation

Verify synthetic main/worker modes, camera permission denial, native-vs-fallback
path labels, repeated mode changes, stopping while permissions are pending, and
camera release on Stop. Test browser versions separately; successful source
syntax checks do not establish camera compatibility.
