import { collection, deleteDoc, deleteField, doc, getDoc, getDocs, getDocsFromServer, onSnapshot, orderBy, query, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { db } from './firebaseConfig';
import { searchesRemaining, usageDayKey } from '@/lib/searchLimit';

// Normalized restaurant shape returned by /api/places and stored in Firestore.
// Places saved before the Google Places migration still have Yelp's shape
// (e.g. `location.display_address`), so read addresses via formatAddress.
export interface Business {
    id: string;
    name: string;
    url: string;
    website?: string | null;
    image_url: string | null;
    photo_attribution?: { name: string; uri: string } | null;
    address?: string;
    price: string;
    rating?: number | null;
    review_count?: number | null;
    [key: string]: any;
}

export const formatAddress = (business: Business): string => {
    if (business.address) return business.address;
    return business.location?.display_address?.join(', ') ?? '';
};

export const addUser = async (userID: string, email: string) => {
    await setDoc(doc(db, 'users', userID), {
        userID,
        email,
        createdAt: serverTimestamp(),
    });
    console.log("added user: ", email);
};

// Each saved place is its own doc at users/{uid}/{list}/{placeId}, so adds and
// removes only need the place id and never depend on the stored copy matching.
export type PlaceList = 'liked' | 'disliked' | 'visited';

const placeRef = (userID: string, list: PlaceList, placeID: string) =>
    doc(db, 'users', userID, list, placeID);

// Users created before subcollections kept `liked`/`disliked` arrays on their
// user doc. Copy those into the subcollections once, then drop the arrays.
export const migrateLegacyArrays = async (userID: string) => {
    const userRef = doc(db, 'users', userID);
    const userDoc = await getDoc(userRef);
    const data = userDoc.data();
    if (!data || (data.liked === undefined && data.disliked === undefined)) return;

    const batch = writeBatch(db);
    for (const list of ['liked', 'disliked'] as const) {
        for (const business of (data[list] ?? []) as Business[]) {
            if (business?.id) {
                batch.set(placeRef(userID, list, business.id), { ...business, savedAt: serverTimestamp() });
            }
        }
    }
    batch.update(userRef, { liked: deleteField(), disliked: deleteField() });
    await batch.commit();
};

const placesQuery = (userID: string, list: PlaceList) =>
    query(collection(db, 'users', userID, list), orderBy('savedAt', 'desc'));

// Reads from the server: offline, a cached read would look like an empty list
// instead of failing.
const getPlaces = async (userID: string, list: PlaceList): Promise<Business[]> => {
    await migrateLegacyArrays(userID);
    const snapshot = await getDocsFromServer(placesQuery(userID, list));
    return snapshot.docs.map((d) => {
        // savedAt is a Firestore Timestamp; keep it out of the plain Business object.
        const { savedAt: _savedAt, ...business } = d.data();
        return { ...business, id: d.id } as Business;
    });
};

// Calls `onChange` with the list now and after every change, including local
// writes the server hasn't confirmed yet (undone if it rejects them).
// Visited places keep when the visit was logged as `visitedAt` (ms).
export const watchPlaces = (
    userID: string,
    list: PlaceList,
    onChange: (places: Business[], fromServer: boolean) => void,
    onError: (error: Error) => void,
) =>
    // Metadata changes matter: an empty list confirmed by the server is otherwise silent.
    onSnapshot(placesQuery(userID, list), { includeMetadataChanges: true }, (snapshot) => {
        const places = snapshot.docs.map((d) => {
            const { savedAt, ...business } = d.data({ serverTimestamps: 'estimate' }) as Business;
            const place: Business = { ...business, id: d.id };
            return list === 'visited' ? { ...place, visitedAt: savedAt?.toMillis?.() ?? null } : place;
        });
        onChange(places, !snapshot.metadata.fromCache);
    }, onError);

const savePlace = async (userID: string, list: PlaceList, business: Business) => {
    await setDoc(placeRef(userID, list, business.id), { ...business, savedAt: serverTimestamp() });
};

const removePlace = async (userID: string, list: PlaceList, business: Business) => {
    await deleteDoc(placeRef(userID, list, business.id));
};

export const getLikedPlaces = (userID: string) => getPlaces(userID, 'liked');
export const getDislikedPlaces = (userID: string) => getPlaces(userID, 'disliked');

// Liking and disliking are opposites, so each moves the place in one write that
// can't be left half done.
const movePlace = async (userID: string, business: Business, from: PlaceList, to: PlaceList) => {
    const batch = writeBatch(db);
    batch.set(placeRef(userID, to, business.id), { ...business, savedAt: serverTimestamp() });
    batch.delete(placeRef(userID, from, business.id));
    await batch.commit();
};

export const addLikedPlace = (userID: string, business: Business) => movePlace(userID, business, 'disliked', 'liked');
export const addDislikedPlace = (userID: string, business: Business) => movePlace(userID, business, 'liked', 'disliked');
export const removedLikedPlace = (userID: string, business: Business) => removePlace(userID, 'liked', business);
export const removedDislikedPlace = (userID: string, business: Business) => removePlace(userID, 'disliked', business);

// Places the user confirmed they went to (the "Did you go?" prompt). One doc per
// place, so going again just moves it to the top with the new date.
export const addVisitedPlace = (userID: string, business: Business) => savePlace(userID, 'visited', business);
export const removedVisitedPlace = (userID: string, business: Business) => removePlace(userID, 'visited', business);

// Searches left today from the counters at usage/{day} and
// usage/{day}/users/{uid}, or null if they can't be read. The server enforces
// the limits; this is just for display.
export const getSearchesRemaining = async (userID: string, isGuest: boolean): Promise<number | null> => {
    try {
        const [total, user] = await Promise.all([
            getDoc(doc(db, 'usage', usageDayKey())),
            getDoc(doc(db, 'usage', usageDayKey(), 'users', userID)),
        ]);
        return searchesRemaining({ total: total.data()?.count ?? 0, user: user.data()?.count ?? 0 }, isGuest);
    } catch (error) {
        console.warn('Could not read search usage', error);
        return null;
    }
};

// Deletes everything stored for a user: their liked/disliked/visited places and user doc.
export const deleteUserData = async (userID: string) => {
    const batch = writeBatch(db);
    for (const list of ['liked', 'disliked', 'visited'] as const) {
        const snapshot = await getDocs(collection(db, 'users', userID, list));
        snapshot.docs.forEach((d) => batch.delete(d.ref));
    }
    batch.delete(doc(db, 'users', userID));
    await batch.commit();
};
