export type AppLocale = 'en';
export type LanguagePref = 'auto' | AppLocale;

export const SUPPORTED_LOCALES: readonly AppLocale[] = ['en'];

const EN_TRANSLATIONS = {
  'app.eyebrow': 'WEBGPU RAYTRACED STARTER',
  'app.title': 'Prism Pulse',
  'app.subtitle': 'Align every crystal prism to ignite the board.',

  'common.on': 'On',
  'common.off': 'Off',
  'common.auto': 'Auto',
  'common.close': 'Close',
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.copy': 'Copy',
  'common.copied': 'Copied',
  'common.retry': 'Retry',
  'common.play': 'Play',
  'common.replay': 'Replay',
  'common.next': 'Next Level',
  'common.undo': 'Undo',
  'common.hint': 'Hint',
  'common.menu': 'Menu',
  'common.settings': 'Settings',
  'common.profile': 'Profile',
  'common.ranks': 'Ranks',
  'common.feedback': 'Feedback',
  'common.send': 'Send',
  'common.you': 'YOU',

  'menu.campaignTitle': 'Starter Campaign',
  'menu.campaignSub': 'Level {pos} of {total} · {grid}×{grid}',
  'menu.dailyTitle': 'Daily Resonance',
  'menu.dailySub': 'Today · {date}',
  'menu.dailyDone': 'Cleared today ({score} pts)',
  'menu.randomTitle': 'Endless Random',
  'menu.randomSub': 'Guaranteed solvable 4×4 boards',
  'menu.installTitle': 'Install App',
  'menu.installIos': 'In Safari tap Share -> Add to Home Screen for full-screen offline play.',
  'menu.installMac': 'In Safari choose File -> Add to Dock for desktop app mode.',
  'menu.installCta': 'Install PWA',

  'hud.level': 'Level {n}',
  'hud.daily': 'Daily',
  'hud.random': 'Random',
  'hud.moves': 'Moves {moves}/{par}',
  'hud.lit': '{lit}/{total} Lit',
  'hud.score': 'Score',
  'hud.streak': '×{streak}',

  'complete.title': 'Resonance Complete',
  'complete.score': '{score} pts',
  'complete.stats': '{moves} moves (Par {par}) · Max streak ×{streak}',

  'update.title': 'Update Ready',
  'update.sub': 'Tap to activate new build',
  'update.cta': 'Update',

  'settings.title': 'Settings',
  'settings.theme': 'Visual Theme',
  'settings.audio': 'Soundscape',
  'settings.haptics': 'Haptics',
  'settings.battery': 'Battery Saver (DPR cap)',
  'settings.solarAuto': '24h Solar Clock Sync',
  'settings.solarHour': 'Solar Hour ({hour}:00)',
  'settings.language': 'Language',

  'profile.title': 'Player & Cross-Device Sync',
  'profile.name': 'Display Name',
  'profile.avatar': 'Badge Color',
  'profile.syncTitle': 'Sync Code (No Password)',
  'profile.syncDesc': 'Generate a single-use code to link another device, or enter a code from your other device.',
  'profile.genCode': 'Generate Sync Code',
  'profile.redeemPlaceholder': 'PP-XXXX-XX',
  'profile.redeemCta': 'Link Device',

  'leaderboard.title': 'Leaderboard',
  'leaderboard.mockNote': 'Offline / Mock mode active. Connect Cloudflare D1 for global ranks.',
  'leaderboard.empty': 'No scores recorded for this board yet.',
  'leaderboard.outbox': '{count} queued score(s) will sync when online.',

  'feedback.title': 'Send Feedback or Bug',
  'feedback.category': 'Category',
  'feedback.catBug': 'Bug',
  'feedback.catIdea': 'Idea',
  'feedback.catFeedback': 'Feedback',
  'feedback.placeholder': 'Tell us what worked or what broke…',
  'feedback.sent': 'Thanks! Queued for GitHub Issues sync.',

  'unsupported.title': 'WebGPU Required',
  'unsupported.body': 'This raytraced app requires a WebGPU-capable browser (iOS/macOS Safari 26+, Chrome, or Edge).',

  'theme.0': 'Jewel Atelier',
  'theme.1': 'Cyber Arcade',
  'theme.2': 'Sunlit Studio',
  'theme.3': 'Cathedral Glass',
} as const;

export type TranslationKey = keyof typeof EN_TRANSLATIONS;

export const TRANSLATIONS: Record<AppLocale, Record<TranslationKey, string>> = {
  en: EN_TRANSLATIONS,
};

let currentPref: LanguagePref = 'auto';

export function resolveLocale(pref: LanguagePref): AppLocale {
  if (pref !== 'auto' && pref in TRANSLATIONS) return pref;
  if (typeof navigator !== 'undefined') {
    const lang = (navigator.language || 'en').toLowerCase().slice(0, 2);
    if (lang in TRANSLATIONS) return lang as AppLocale;
  }
  return 'en';
}

export function setLanguagePref(pref: LanguagePref): AppLocale {
  currentPref = pref;
  return resolveLocale(pref);
}

export function getLanguagePref(): LanguagePref {
  return currentPref;
}

export function getLocale(): AppLocale {
  return resolveLocale(currentPref);
}

export function t(key: TranslationKey, params?: Record<string, string | number>): string {
  const locale = getLocale();
  let text = TRANSLATIONS[locale][key] ?? EN_TRANSLATIONS[key] ?? key;
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

/** Hydrates all `[data-i18n]` text nodes and `[data-i18n-placeholder]` attributes in the DOM. */
export function hydrateI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((node) => {
    const key = node.dataset.i18n as TranslationKey | undefined;
    if (key) node.textContent = t(key);
  });
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((node) => {
    const key = node.dataset.i18nPlaceholder as TranslationKey | undefined;
    if (key) node.placeholder = t(key);
  });
}
