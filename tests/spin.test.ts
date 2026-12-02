import { describe, expect, it } from 'vitest';
import { pickUnseen } from '../lib/spin';

const place = (id: string) => ({ id, name: id, url: '', image_url: null, price: '' });
const list = ['a', 'b', 'c', 'd'].map(place);

describe('pickUnseen', () => {
    it('shows every place once per round and never the same one twice in a row', () => {
        let seen: string[] = [];
        let current: ReturnType<typeof place> | null = null;
        for (let round = 0; round < 20; round++) {
            const ids: string[] = [];
            for (let i = 0; i < list.length; i++) {
                const next = pickUnseen(list, seen, current)!;
                expect(next.pick.id).not.toBe(current?.id);
                ids.push(next.pick.id);
                ({ seen } = next);
                current = next.pick as ReturnType<typeof place>;
            }
            expect(ids.sort()).toEqual(['a', 'b', 'c', 'd']);
        }
    });

    it('handles empty and single-place pools', () => {
        expect(pickUnseen([], [])).toBeNull();
        expect(pickUnseen([list[0]], ['a'], list[0])?.pick.id).toBe('a');
    });
});
