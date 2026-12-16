// Both execution modes import these functions: the image effect and artificial
// workload are identical. Neither function uses DOM APIs.
export const WIDTH = 640;
export const HEIGHT = 360;
export const TARGET_FPS = 30;

export function drawSample(context, now) {
  const t = now / 1000;
  const w = WIDTH;
  const h = HEIGHT;
  context.fillStyle = '#183d55';
  context.fillRect(0, 0, w, h);
  const colors = ['#1ba4d0', '#63d4b9', '#f2bd60', '#ed795e'];
  colors.forEach((color, index) => {
    const x = 100 + index * 145 + Math.sin(t * 1.7 + index) * 25;
    const y = 155 + Math.sin(t * 2 + index * 1.3) * 70;
    context.fillStyle = color;
    context.beginPath();
    context.arc(x, y, 42 + index * 6, 0, Math.PI * 2);
    context.fill();
  });
  context.fillStyle = '#ffffff';
  context.font = '600 21px system-ui, sans-serif';
  context.fillText('Animated sample · generated locally', 25, 46);
}

export function grayscale(context) {
  const pixels = context.getImageData(0, 0, WIDTH, HEIGHT);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    const y = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
    data[i] = y;
    data[i + 1] = y;
    data[i + 2] = y;
  }
  context.putImageData(pixels, 0, 0);
}

export function addWork(milliseconds) {
  const until = performance.now() + milliseconds;
  // Per-frame callers normalize to 0–40 ms; the separate UI-block experiment
  // deliberately requests 500 ms. Neither is a measured real effect cost.
  while (performance.now() < until) { /* intentional CPU work */ }
}

export function normalizedLoad(value) {
  return Math.min(40, Math.max(0, Number(value) || 0));
}

export function drawCounter(context, count, mode) {
  context.fillStyle = 'rgba(5, 23, 35, .82)';
  context.fillRect(0, HEIGHT - 43, WIDTH, 43);
  context.fillStyle = '#e3f2f6';
  context.font = '14px ui-monospace, monospace';
  const clock = new Date().toISOString().slice(11, 23);
  context.fillText(`${mode}  |  frame ${count}  |  ${clock} UTC`, 19, HEIGHT - 16);
}

export function render(context, source, count, mode, load) {
  if (source) {
    context.drawImage(source, 0, 0, WIDTH, HEIGHT);
  } else {
    drawSample(context, performance.now());
  }
  grayscale(context);
  addWork(normalizedLoad(load));
  drawCounter(context, count, mode);
}
