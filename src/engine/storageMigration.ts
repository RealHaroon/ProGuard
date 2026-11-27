const LEGACY_PREFIX = 'propguard_';
const CURRENT_PREFIX = 'proguard_';

/** Preserve browser data created before the PropGuard -> ProGuard rename. */
export function migrateLegacyBrowserStorage(): void {
  if (typeof window === 'undefined') return;

  try {
    const legacyKeys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index += 1) {
      const key = window.localStorage.key(index);
      if (key?.startsWith(LEGACY_PREFIX)) legacyKeys.push(key);
    }

    for (const legacyKey of legacyKeys) {
      const currentKey = CURRENT_PREFIX + legacyKey.slice(LEGACY_PREFIX.length);
      if (window.localStorage.getItem(currentKey) !== null) continue;
      const value = window.localStorage.getItem(legacyKey);
      if (value !== null) window.localStorage.setItem(currentKey, value);
    }
  } catch {
    // Storage may be unavailable in private or restricted browser contexts.
  }
}
