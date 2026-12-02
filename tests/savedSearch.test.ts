import { describe, expect, it } from 'vitest';
import { parseFilters, parseResults, RESULTS_TTL_MS } from '../lib/savedSearch';

const results = {
    businesses: [{ id: 'a', name: 'A', url: '', image_url: null, price: '' }],
    pickId: 'a',
    seen: ['a'],
    searchedAt: 1000,
};

describe('parseResults', () => {
    it('restores recent results and drops old ones', () => {
        expect(parseResults(JSON.stringify(results), 1000 + RESULTS_TTL_MS)).toEqual(results);
        expect(parseResults(JSON.stringify(results), 1001 + RESULTS_TTL_MS)).toBeNull();
    });

    it('ignores missing or damaged data', () => {
        for (const raw of [null, '{', '{}', JSON.stringify({ ...results, pickId: 'gone' })]) {
            expect(parseResults(raw, 1000)).toBeNull();
        }
    });
});

describe('parseFilters', () => {
    it('keeps only the known filters', () => {
        const filters = { location: 'Austin, TX', distance: '', term: 'tacos', price: ['1'] };
        expect(parseFilters(JSON.stringify({ ...filters, coords: 'x' }))).toEqual(filters);
        expect(parseFilters(JSON.stringify({ ...filters, price: 'x' }))).toBeNull();
        expect(parseFilters(null)).toBeNull();
    });
});
