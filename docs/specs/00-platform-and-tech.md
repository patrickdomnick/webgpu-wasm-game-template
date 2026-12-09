# Spec 00 — Platform, Device, and Technology Constraints

- **Status**: `Locked`

## 1. Target Hardware & Browsers
- **Apple First**: iPhone (`393×852` logical px, `3x` DPR, Safari 26+ WebGPU, Dynamic Island & Home Indicator safe areas, standalone PWA via Share → Add to Home Screen) + macOS Safari (File → Add to Dock).
- **Cross-Platform**: Android Chrome/Edge (native `beforeinstallprompt`, `navigator.vibrate`) and Desktop Chromium/Safari/Edge (responsive full-bleed adaptive camera framing + mouse & keyboard controls).

## 2. UX Shell Constraints
- Full-bleed `100dvh`, `viewport-fit=cover`, `touch-action: none`, `overscroll-behavior: none`, `user-select: none`.
- Dynamic DPR scaling (`<= 2.0` balanced, `<= 1.25` battery saver, `0.5` software fallback) + true 0-FPS idle loop when animations settle.

## 3. Non-Functional Budgets
- **Compiled WASM binary**: `< 250 KB` hard limit (target `< 100 KB`).
- **Simulation**: fixed-timestep `Step(dt)` in pure Go; zero heap allocations in the hot update loop.
- **Zero runtime errors**: zero console, page, HTTP `>= 400`, or WebGPU validation errors.
