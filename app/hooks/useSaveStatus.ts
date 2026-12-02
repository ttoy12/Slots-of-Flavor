import { useCallback, useRef, useState } from 'react';

const SLOW_SAVE_MS = 8000;

// Runs Firestore writes and reports the ones that fail. Offline writes don't
// reject, they wait for a connection, so a slow one gets a message too.
export default function useSaveStatus() {
    const [message, setMessage] = useState<string | null>(null);
    const latest = useRef(0);

    const save = useCallback(async (name: string, action: () => Promise<void>) => {
        const id = ++latest.current;
        setMessage(null);
        const slow = setTimeout(() => {
            if (id === latest.current) {
                setMessage(`Your change to ${name} hasn’t saved yet. Check your connection and keep this page open.`);
            }
        }, SLOW_SAVE_MS);
        try {
            await action();
            if (id === latest.current) setMessage(null);
        } catch (err) {
            console.error(err);
            setMessage(`Your change to ${name} didn’t save. Please try again.`);
        } finally {
            clearTimeout(slow);
        }
    }, []);

    return { message, save };
}
