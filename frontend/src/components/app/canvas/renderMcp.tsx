import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { CanvasScene } from './CanvasScene';

// Bundled only by the independent MCP service. All requests are intercepted
// in the host, which serves only the exact assets authorized for this render.
document.body.style.margin = '0';
const root = createRoot(document.body.appendChild(document.createElement('div')));
async function renderCanvas(props: Parameters<typeof CanvasScene>[0]) {
  flushSync(() => root.render(<CanvasScene {...props} thumbnail />));
  const svg = document.querySelector('svg')!;
  svg.style.cssText = 'display:block;width:100vw;height:100vh;overflow:hidden';
  const urls = new Set(Array.from(svg.querySelectorAll('image'), el => el.getAttribute('href')!));
  await Promise.all(
    [...urls].map(async url => {
      const image = new Image();
      image.src = url;
      await image.decode();
    }),
  );
  await document.fonts.ready;
  await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}
Object.assign(window, { renderCanvas });
