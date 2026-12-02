import { useCallback, useEffect, useState } from 'react';
import { Business, migrateLegacyArrays, PlaceList, watchPlaces } from '../firebase/firestore';

const LISTS: PlaceList[] = ['liked', 'disliked', 'visited'];
// Offline, Firestore waits rather than failing, so give up on the spinner here.
const LOAD_TIMEOUT_MS = 12000;
const NONE: Business[] = [];

type Lists = Partial<Record<PlaceList, Business[]>>;
interface State {
    userID: string;
    lists: Lists;
    // Lists confirmed by the server, as opposed to partial local data.
    synced: PlaceList[];
    failed: boolean;
}

const emptyState = (userID: string): State => ({ userID, lists: {}, synced: [], failed: false });

// The user's saved places, kept live: every like, dislike and visit shows up
// here straight away, wherever in the app it was made.
const useFetchLikedAndDislikedPlaces = (userID?: string | null) => {
    const [state, setState] = useState<State | null>(null);
    const [attempt, setAttempt] = useState(0);

    useEffect(() => {
        if (!userID) return;
        let active = true;
        const unsubscribes: (() => void)[] = [];
        const update = (change: (current: State) => State) => {
            if (active) setState((prev) => change(prev?.userID === userID ? prev : emptyState(userID)));
        };
        const fail = () => update((s) => ({ ...s, failed: true }));

        const start = async () => {
            // The one-time legacy migration runs first so its places are included.
            try {
                await migrateLegacyArrays(userID);
            } catch (err) {
                console.error(err);
            }
            if (!active) return;
            for (const list of LISTS) {
                unsubscribes.push(watchPlaces(userID, list, (places, fromServer) => {
                    update((s) => ({
                        ...s,
                        lists: { ...s.lists, [list]: places },
                        synced: fromServer && !s.synced.includes(list) ? [...s.synced, list] : s.synced,
                    }));
                }, (err) => {
                    console.error(err);
                    fail();
                }));
            }
        };

        start();
        const timer = setTimeout(fail, LOAD_TIMEOUT_MS);
        return () => {
            active = false;
            clearTimeout(timer);
            unsubscribes.forEach((unsubscribe) => unsubscribe());
        };
    }, [userID, attempt]);

    const retry = useCallback(() => {
        setState(null);
        setAttempt((n) => n + 1);
    }, []);

    const current = userID && state?.userID === userID ? state : null;
    const loaded = !!current && LISTS.every((list) => current.synced.includes(list));
    const failed = !!current?.failed && !loaded;

    return {
        likedPlaces: current?.lists.liked ?? NONE,
        dislikedPlaces: current?.lists.disliked ?? NONE,
        visitedPlaces: current?.lists.visited ?? NONE,
        loaded,
        failed,
        retry,
    };
};

export default useFetchLikedAndDislikedPlaces;
