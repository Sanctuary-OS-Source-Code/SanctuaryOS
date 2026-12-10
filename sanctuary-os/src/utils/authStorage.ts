const LEGACY_CORE_LEXICON_CACHE_KEY = "sanctuary_cached_core_lexicons_v1";
const MAX_SPARSE_CORE_LEXICON_CACHE_CHARS = 65_536;

const EVICTABLE_CACHE_PREFIXES = [
  "sanctuary_radar_cache_",
  "sanctuary_cached_core_lexicons",
  "sanctuary_cached_spoke_lexicons_",
  "sanctuary_cached_directives",
  "sanctuary_cached_core_themes",
  "sanctuary_cached_spoke_themes",
];

function isEvictableCacheKey(key: string): boolean {
  if (!key) return false;
  if (key.endsWith("_lexicon_registry")) return true;
  return EVICTABLE_CACHE_PREFIXES.some((prefix) => key.startsWith(prefix));
}

/**
 * Supabase auth storage adapter that never throws on QuotaExceededError.
 * Prunes oversized legacy core lexicon dumps proactively and evicts rebuildable
 * caches before retrying writes, while maintaining an in-memory fallback map.
 */
export function createQuotaResilientAuthStorage(backingStorage?: Storage | null) {
  const memoryFallback = new Map<string, string>();
  const resolveStorage = (): Storage | null => {
    if (backingStorage !== undefined) return backingStorage;
    try {
      return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
    } catch {
      return null;
    }
  };

  try {
    const initial = resolveStorage();
    if (initial) {
      const legacyCoreLex = initial.getItem(LEGACY_CORE_LEXICON_CACHE_KEY);
      if (legacyCoreLex && legacyCoreLex.length > MAX_SPARSE_CORE_LEXICON_CACHE_CHARS) {
        initial.removeItem(LEGACY_CORE_LEXICON_CACHE_KEY);
      }
    }
  } catch {
    // Ignore storage inspection restrictions
  }

  return {
    getItem(key: string): string | null {
      const storage = resolveStorage();
      if (storage) {
        try {
          const persisted = storage.getItem(key);
          if (persisted !== null) {
            memoryFallback.set(key, persisted);
            return persisted;
          }
        } catch {
          // Fall back to memory map
        }
      }
      return memoryFallback.get(key) ?? null;
    },

    setItem(key: string, value: string): void {
      memoryFallback.set(key, value);
      const storage = resolveStorage();
      if (!storage) return;
      try {
        storage.setItem(key, value);
      } catch {
        try {
          const candidates: string[] = [];
          for (let i = 0; i < storage.length; i++) {
            const candidate = storage.key(i);
            if (candidate && candidate !== key && isEvictableCacheKey(candidate)) {
              candidates.push(candidate);
            }
          }
          for (const victim of candidates) {
            storage.removeItem(victim);
          }
          storage.setItem(key, value);
        } catch {
          // Retain value in memoryFallback so session persistence never aborts GoTrue
        }
      }
    },

    removeItem(key: string): void {
      memoryFallback.delete(key);
      const storage = resolveStorage();
      if (!storage) return;
      try {
        storage.removeItem(key);
      } catch {
        // Ignore storage removal failure
      }
    },
  };
}
