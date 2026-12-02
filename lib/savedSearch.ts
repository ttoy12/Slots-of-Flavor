import type { Business } from '@/app/firebase/firestore';
import type { Coordinates } from '@/app/components/LocationAutocomplete';

// Keeps the spin page's filters (this browser) and last search results (this
// tab) so a reload or a trip to My spots doesn't throw away a counted search.
export interface SavedFilters {
    location: string;
    distance: string;
    term: string;
    price: string[];
}

export interface SavedResults {
    // Everything the search returned; disliked places are filtered when spinning.
    businesses: Business[];
    pickId: string;
    // Places already shown, so "Spin again" keeps skipping them.
    seen: string[];
    searchedAt: number;
}

// Results are only places open at search time, so don't bring back old ones.
export const RESULTS_TTL_MS = 60 * 60 * 1000;

const filtersKey = (userID: string) => `sof:filters:${userID}`;
const resultsKey = (userID: string) => `sof:results:${userID}`;

const isStringArray = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every((item) => typeof item === 'string');

export const parseFilters = (raw: string | null): SavedFilters | null => {
    try {
        const f = JSON.parse(raw ?? 'null');
        const valid = f && [f.location, f.distance, f.term].every((v) => typeof v === 'string') && isStringArray(f.price);
        return valid ? { location: f.location, distance: f.distance, term: f.term, price: f.price } : null;
    } catch {
        return null;
    }
};

export const parseResults = (raw: string | null, now: number): SavedResults | null => {
    try {
        const r = JSON.parse(raw ?? 'null');
        if (!r || !Array.isArray(r.businesses) || !isStringArray(r.seen) || typeof r.searchedAt !== 'number') return null;
        if (now - r.searchedAt > RESULTS_TTL_MS) return null;
        return r.businesses.some((b: Business) => b?.id === r.pickId) ? r : null;
    } catch {
        return null;
    }
};

// Storage can be unavailable (private windows, blocked site data). Saving is a
// nicety, so every failure just means nothing is restored.
const attempt = <T>(action: () => T): T | null => {
    try {
        return action();
    } catch {
        return null;
    }
};

export const readFilters = (userID: string) =>
    attempt(() => parseFilters(localStorage.getItem(filtersKey(userID))));

export const saveFilters = (userID: string, filters: SavedFilters) => {
    attempt(() => localStorage.setItem(filtersKey(userID), JSON.stringify(filters)));
};

export const readResults = (userID: string) =>
    attempt(() => parseResults(sessionStorage.getItem(resultsKey(userID)), Date.now()));

export const saveResults = (userID: string, results: SavedResults) => {
    attempt(() => sessionStorage.setItem(resultsKey(userID), JSON.stringify(results)));
};

export const clearResults = (userID: string) => {
    attempt(() => sessionStorage.removeItem(resultsKey(userID)));
};

// The device's coordinates stay in memory only: they survive moving between
// pages but, as the privacy policy says, not a reload.
let remembered: { userID: string; coords: Coordinates } | null = null;

export const readCoords = (userID: string) => (remembered?.userID === userID ? remembered.coords : null);

export const rememberCoords = (userID: string, coords: Coordinates | null) => {
    remembered = coords && { userID, coords };
};

// On sign-out and account deletion.
export const clearSavedSearch = (userID: string) => {
    remembered = null;
    clearResults(userID);
    attempt(() => localStorage.removeItem(filtersKey(userID)));
};
