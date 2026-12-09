# ADR 0001 — TinyGo WASM Simulation + WebGPU WGSL Raytracer Split

- **Status**: Accepted

## Decision
1. **TinyGo WASM (`sim/`, `-target=wasip1 -buildmode=c-shared`)** owns 100% of game state, rules, procedural generation, and scene serialization into a flat `float32` linear-memory buffer.
2. **Raw `//go:wasmexport` entrypoints** avoid `syscall/js` overhead, keep WASM binaries ~30 KB, and enable zero-copy `Float32Array` reads.
3. **WebGPU WGSL (`src/renderer/raytrace.wgsl`)** executes hardware-accelerated raytracing directly on the GPU.
