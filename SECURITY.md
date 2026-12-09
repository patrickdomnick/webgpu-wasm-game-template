# Security Policy

## Supported Versions

Only the latest release on `main` is actively maintained and patched.

| Version | Supported |
| :--- | :--- |
| Latest release on `main` | Yes |
| Older tags / stale PWA caches | No (use in-app update or reload) |

## Reporting a Vulnerability

**Please do not report security vulnerabilities through public GitHub issues or pull requests.**

Please report security issues privately via GitHub Private Vulnerability Reporting on this repository's **Security** tab (`Security -> Advisories -> New draft security advisory`).

Include reproduction steps, affected URL or file path, and potential impact. You can expect an initial acknowledgment within 7 days and coordinated disclosure once a fix is verified and deployed.

## Security Architecture Overview

- **Client PWA (Zero Trackers / Zero Third-Party Ads)**: Runs locally via TinyGo WebAssembly (`sim/`) and WebGPU (`src/renderer/`) with `localStorage` persistence and optional anonymous leaderboard participation.
- **Cloudflare Worker & D1 Backend (`workers/api/`)**:
  - Enforces strict `ALLOWED_ORIGINS` CORS.
  - Stores only **SHA-256 hashes** of random 256-bit device bearer tokens (`device_tokens.token_hash`) and single-use expiring Sync Codes (`link_codes.code_hash`); plaintext secrets are never persisted in D1.
  - Uses parameterized D1 SQL statements, display-name sanitization, per-user rate limiting, and server-side score bounds validation (`level_bounds`).
- **Supply Chain & CI Hardening**:
  - CodeQL static analysis across Go and JavaScript/TypeScript.
  - All GitHub Actions pinned to immutable commit SHAs with least-privilege permissions.
  - Dependabot configured with a 7-day supply-chain cooldown and CI-gated auto-merge for minor/patch updates.
