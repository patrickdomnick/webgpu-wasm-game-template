/**
 * Zero-throw client crash telemetry: sends JS exceptions, unhandled rejections,
 * WebGPU validation/device-loss, boot, and WASM failures to `POST /api/client-error`
 * with an `X-Request-Id` correlation ID for end-to-end Cloudflare Workers Tracing.
 */

export type ClientErrorKind = 'error' | 'rejection' | 'gpu-validation' | 'gpu-device-lost' | 'boot' | 'wasm';

export interface ClientErrorPayload {
  kind: ClientErrorKind;
  message: string;
  stack: string;
  appVersion: string;
  platform: string;
  screen: string;
  requestId: string;
}

const MAX_REPORTS_PER_SESSION = 5;
const MAX_QUEUED_BEFORE_CONFIG = 10;

const IGNORED_MESSAGE_RE = /^(?:Script error\.?|ResizeObserver loop|Load failed$|AbortError|The operation was aborted)/i;
const IGNORED_STACK_RE = /(?:chrome|moz|safari(?:-web)?)-extension:\/\//i;

let apiBaseUrl = '';
let appVersion = '';
let enabled = false;
let configured = false;
let sentCount = 0;
let getScreen: () => string = () => 'boot';
let fetchImpl: typeof fetch | null = typeof fetch === 'function' ? fetch.bind(globalThis) : null;
const seen = new Set<string>();
const queued: ClientErrorPayload[] = [];

export function generateRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID();
    }
  } catch {
    // Fallback below
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function detectPlatformTag(): string {
  if (typeof navigator === 'undefined') return 'web';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1)) {
    return 'ios-pwa';
  }
  if (/Android/i.test(ua)) return 'android-pwa';
  return 'desktop-pwa';
}

function isReportingEnvironment(): boolean {
  if (typeof location === 'undefined' || typeof navigator === 'undefined') return false;
  if (navigator.webdriver) return false;
  return !/^(?:localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0)$/.test(location.hostname);
}

function describeError(value: unknown): { message: string; stack: string } {
  if (value instanceof Error) {
    return { message: `${value.name}: ${value.message}`, stack: value.stack ?? '' };
  }
  if (typeof value === 'string') return { message: value, stack: '' };
  try {
    return { message: JSON.stringify(value) ?? String(value), stack: '' };
  } catch {
    return { message: String(value), stack: '' };
  }
}

function send(payload: ClientErrorPayload): void {
  if (!fetchImpl || !apiBaseUrl) return;
  try {
    void fetchImpl(`${apiBaseUrl}/api/client-error`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Request-Id': payload.requestId,
      },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => undefined);
  } catch {
    // Never surface telemetry errors
  }
}

export function initErrorReporter(opts: {
  apiBaseUrl: string;
  appVersion: string;
  enabled: boolean;
  getScreen: () => string;
  fetchFn?: typeof fetch;
  forceEnable?: boolean;
}): void {
  apiBaseUrl = opts.apiBaseUrl.trim().replace(/\/$/, '');
  appVersion = opts.appVersion;
  if (opts.fetchFn) fetchImpl = opts.fetchFn;
  enabled = opts.enabled && Boolean(apiBaseUrl) && (Boolean(opts.forceEnable) || isReportingEnvironment());
  getScreen = opts.getScreen;
  configured = true;

  if (!enabled) {
    queued.length = 0;
    return;
  }
  while (queued.length > 0 && sentCount < MAX_REPORTS_PER_SESSION) {
    const next = queued.shift();
    if (next) {
      sentCount++;
      send(next);
    }
  }
  queued.length = 0;
}

export function resetErrorReporterForTests(): void {
  apiBaseUrl = '';
  appVersion = '';
  enabled = false;
  configured = false;
  sentCount = 0;
  getScreen = () => 'boot';
  fetchImpl = typeof fetch === 'function' ? fetch.bind(globalThis) : null;
  seen.clear();
  queued.length = 0;
}

export function reportClientError(kind: ClientErrorKind, value: unknown): void {
  const { message, stack } = describeError(value);
  const cleanMsg = message.trim().slice(0, 600);
  const cleanStack = stack.trim().slice(0, 2000);
  if (!cleanMsg || IGNORED_MESSAGE_RE.test(cleanMsg) || IGNORED_STACK_RE.test(cleanStack)) {
    return;
  }
  const dedupeKey = `${kind}:${cleanMsg.slice(0, 120)}`;
  if (seen.has(dedupeKey)) return;
  seen.add(dedupeKey);

  const payload: ClientErrorPayload = {
    kind,
    message: cleanMsg,
    stack: cleanStack,
    appVersion,
    platform: detectPlatformTag(),
    screen: getScreen(),
    requestId: generateRequestId(),
  };

  if (!configured) {
    if (queued.length < MAX_QUEUED_BEFORE_CONFIG) queued.push(payload);
    return;
  }
  if (!enabled || sentCount >= MAX_REPORTS_PER_SESSION) return;
  sentCount++;
  send(payload);
}

export function installGlobalErrorListeners(): void {
  if (typeof window === 'undefined') return;
  window.addEventListener('error', (event) => {
    reportClientError('error', event.error ?? event.message);
  });
  window.addEventListener('unhandledrejection', (event) => {
    reportClientError('rejection', event.reason);
  });
}
