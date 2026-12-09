/**
 * DOM-only juice helpers: floating callouts and rolling counters.
 * Runs exclusively in DOM/CSS so the WebGPU canvas stays at 0 FPS when settled.
 */
export function spawnCallout(layer: HTMLElement, text: string, xPx: number, yPx: number, positive = true): void {
  const el = document.createElement('div');
  el.className = `fx-callout ${positive ? 'fx-positive' : 'fx-neutral'}`;
  el.textContent = text;
  el.style.left = `${Math.round(xPx)}px`;
  el.style.top = `${Math.round(yPx)}px`;
  layer.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, 780);
}

export function updateRollingScore(el: HTMLElement, currentDisplayed: number, target: number): number {
  if (currentDisplayed === target) return target;
  const step = Math.ceil(Math.abs(target - currentDisplayed) * 0.35);
  const next = target > currentDisplayed ? Math.min(target, currentDisplayed + step) : Math.max(target, currentDisplayed - step);
  el.textContent = String(next);
  return next;
}
