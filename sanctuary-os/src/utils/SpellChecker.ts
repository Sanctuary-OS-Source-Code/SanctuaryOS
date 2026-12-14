import nspell from 'nspell';

const CUSTOM_DICT_STORAGE_KEY = 'sanctuary_custom_spell_dict_v1';

class SpellChecker {
    private spell: any = null;
    public initialized = false;
    private initializationPromise: Promise<void> | null = null;
    private customWords = new Set<string>();

    constructor() {
        this.loadCustomWords();
        const isAutomatedTestEnv =
            typeof import.meta !== 'undefined' && Boolean((import.meta as any).env?.VITEST);
        const hasHttpOrigin =
            typeof window !== 'undefined' &&
            typeof window.location?.origin === 'string' &&
            /^https?:\/\//i.test(window.location.origin) &&
            window.location.hostname !== 'localhost';
        if (
            typeof window !== 'undefined' &&
            typeof fetch === 'function' &&
            !isAutomatedTestEnv &&
            (hasHttpOrigin || typeof (window as any).__TAURI_INTERNALS__ !== 'undefined' || window.location?.port !== '')
        ) {
            const schedule =
                typeof (window as any).requestIdleCallback === 'function'
                    ? (cb: () => void) => (window as any).requestIdleCallback(cb, { timeout: 1500 })
                    : (cb: () => void) => window.setTimeout(cb, 400);
            schedule(() => {
                this.initialize().catch(() => {});
            });
        }
    }

    private loadCustomWords() {
        if (typeof window === 'undefined') return;
        try {
            const raw = window.localStorage.getItem(CUSTOM_DICT_STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                for (const w of parsed) {
                    if (typeof w === 'string' && w.trim()) {
                        this.customWords.add(w.trim().toLowerCase());
                    }
                }
            }
        } catch {
            // Ignore localStorage parse errors
        }
    }

    private normalizeWord(word: string): string {
        return String(word || '')
            .replace(/[’‘]/g, "'")
            .replace(/^'+|'+$/g, '')
            .trim();
    }

    async initialize() {
        if (this.initialized && this.spell) return;
        if (this.initializationPromise) return this.initializationPromise;

        this.initializationPromise = (async () => {
            try {
                const [affRes, dicRes] = await Promise.all([
                    fetch('/dict/en_US.aff'),
                    fetch('/dict/en_US.dic')
                ]);
                if (!affRes.ok || !dicRes.ok) {
                    throw new Error(`Dictionary fetch failed (${affRes.status}/${dicRes.status})`);
                }
                const [aff, dic] = await Promise.all([affRes.text(), dicRes.text()]);
                if (!aff || !dic || aff.trimStart().startsWith('<!DOCTYPE')) {
                    throw new Error('Invalid dictionary payload');
                }
                const instance = nspell(aff, dic);
                for (const custom of this.customWords) {
                    instance.add(custom);
                }
                this.spell = instance;
                this.initialized = true;
            } catch (err) {
                this.initializationPromise = null;
                console.error('Failed to initialize spell checker', err);
            }
        })();

        return this.initializationPromise;
    }

    addWord(word: string) {
        const clean = this.normalizeWord(word);
        if (!clean) return;
        this.customWords.add(clean.toLowerCase());
        if (this.spell) {
            this.spell.add(clean);
            this.spell.add(clean.toLowerCase());
        }
        if (typeof window !== 'undefined') {
            try {
                window.localStorage.setItem(
                    CUSTOM_DICT_STORAGE_KEY,
                    JSON.stringify(Array.from(this.customWords))
                );
            } catch {
                // Ignore quota errors
            }
        }
    }

    isCorrect(word: string): boolean {
        const clean = this.normalizeWord(word);
        if (!this.initialized || !this.spell || clean.length < 2) return true;
        if (this.customWords.has(clean.toLowerCase())) return true;
        // Only spell-check alphabetic words (with optional internal apostrophes)
        if (!/^[a-zA-Z]+(?:'[a-zA-Z]+)*$/.test(clean)) return true;
        // Skip all-caps acronyms (2-6 letters like DMCA, UUID, JSON, NCMEC)
        if (clean.length <= 6 && clean === clean.toUpperCase()) return true;
        return this.spell.correct(clean);
    }

    suggest(word: string): string[] {
        const clean = this.normalizeWord(word);
        if (!this.initialized || !this.spell || clean.length < 2) return [];
        return this.spell.suggest(clean);
    }
}

export const spellChecker = new SpellChecker();
