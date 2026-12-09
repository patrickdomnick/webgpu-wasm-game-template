declare const __APP_BUILD_ID__: string | undefined;

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return Boolean(nav.standalone) || window.matchMedia('(display-mode: standalone)').matches;
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1;
}

export function isMacSafari(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return !isIosDevice() && /Macintosh/i.test(ua) && /Safari/i.test(ua) && !/Chrome|Chromium|Edg|Firefox/i.test(ua);
}

export function isTouchDevice(): boolean {
  if (typeof window === 'undefined') return false;
  return isIosDevice() || (navigator.maxTouchPoints ?? 0) > 0 || window.matchMedia('(pointer: coarse)').matches;
}

export interface InstallPromptController {
  canTriggerNativeInstall(): boolean;
  triggerNativeInstall(): Promise<boolean>;
}

export function setupInstallPrompt(onChange: () => void): InstallPromptController {
  let deferred: BeforeInstallPromptEvent | null = null;

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as BeforeInstallPromptEvent;
    onChange();
  });

  window.addEventListener('appinstalled', () => {
    deferred = null;
    onChange();
  });

  return {
    canTriggerNativeInstall: () => deferred !== null,
    triggerNativeInstall: async () => {
      if (!deferred) return false;
      try {
        await deferred.prompt();
        const choice = await deferred.userChoice;
        deferred = null;
        onChange();
        return choice.outcome === 'accepted';
      } catch {
        return false;
      }
    },
  };
}

export interface PwaUpdateController {
  hasUpdate(): boolean;
  checkForUpdate(force?: boolean): Promise<boolean>;
  applyUpdate(): Promise<void>;
  simulateUpdateAvailable(): void;
}

const UPDATE_CHECK_MIN_INTERVAL_MS = 20_000;

export function setupPwaUpdateManager(onUpdateAvailable: () => void): PwaUpdateController {
  const currentBuildId = typeof __APP_BUILD_ID__ === 'string' ? __APP_BUILD_ID__ : '';
  let registration: ServiceWorkerRegistration | null = null;
  let updateAvailable = false;
  let checking = false;
  let applying = false;
  let lastCheckedAt = 0;

  const markAvailable = (): void => {
    if (updateAvailable) return;
    updateAvailable = true;
    onUpdateAvailable();
  };

  const watchRegistration = (reg: ServiceWorkerRegistration): void => {
    registration = reg;
    if (reg.waiting && navigator.serviceWorker.controller) {
      markAvailable();
    }
    reg.addEventListener('updatefound', () => {
      const installing = reg.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed' && navigator.serviceWorker.controller) {
          markAvailable();
        }
      });
    });
  };

  if ('serviceWorker' in navigator && window.isSecureContext) {
    const registerSw = () => {
      navigator.serviceWorker
        .register('./sw.js', { scope: './', updateViaCache: 'none' })
        .then((reg) => {
          watchRegistration(reg);
          void reg.update().catch(() => undefined);
        })
        .catch(() => undefined);
    };
    if (document.readyState === 'complete') {
      registerSw();
    } else {
      window.addEventListener('load', registerSw, { once: true });
    }
  }

  async function probeVersionJson(): Promise<boolean> {
    if (!currentBuildId) return false;
    try {
      const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return false;
      const data = (await res.json()) as { buildId?: unknown };
      if (typeof data.buildId === 'string' && data.buildId !== currentBuildId) {
        if (registration) {
          await registration.update().catch(() => undefined);
        }
        markAvailable();
        return true;
      }
    } catch {
      // Offline
    }
    return false;
  }

  return {
    hasUpdate: () => updateAvailable,

    async checkForUpdate(force = false): Promise<boolean> {
      if (updateAvailable) return true;
      const now = Date.now();
      if (checking || (!force && now - lastCheckedAt < UPDATE_CHECK_MIN_INTERVAL_MS)) {
        return updateAvailable;
      }
      checking = true;
      lastCheckedAt = now;
      try {
        if (registration) {
          await registration.update().catch(() => undefined);
          if (registration.waiting && navigator.serviceWorker.controller) {
            markAvailable();
            return true;
          }
        }
        return await probeVersionJson();
      } finally {
        checking = false;
      }
    },

    async applyUpdate(): Promise<void> {
      if (applying) return;
      applying = true;

      if (registration?.waiting) {
        await new Promise<void>((resolve) => {
          const onCtrl = () => {
            navigator.serviceWorker.removeEventListener('controllerchange', onCtrl);
            resolve();
          };
          navigator.serviceWorker.addEventListener('controllerchange', onCtrl);
          registration?.waiting?.postMessage({ type: 'SKIP_WAITING' });
          setTimeout(resolve, 1800);
        });
      }
      window.location.reload();
    },

    simulateUpdateAvailable(): void {
      markAvailable();
    },
  };
}
