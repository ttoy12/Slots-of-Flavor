"use client";
import React, { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Dices, Heart, History, RotateCw, SlidersHorizontal, UserPlus, X } from 'lucide-react';
import AuthWrapper from './components/AuthWrapper';
import useFetchLikedAndDislikedPlaces from './hooks/useFetchLikedAndDislikedPlaces';
import { Business, getDislikedPlaces, getLikedPlaces, getSearchesRemaining } from './firebase/firestore';
import type { User } from 'firebase/auth';
import { auth } from './firebase/firebaseConfig';
import LocationAutocomplete, { Coordinates } from './components/LocationAutocomplete';
import SlotMachine, { MachineStatus, Spin, SpinSource } from './components/SlotMachine';
import VisitPrompt from './components/VisitPrompt';
import { saveLastPick } from '@/lib/lastPick';
import { buildSpin, pickUnseen, settledSpin } from '@/lib/spin';
import { clearResults, readCoords, readFilters, readResults, rememberCoords, saveFilters, saveResults } from '@/lib/savedSearch';
import { Button, buttonClasses, Card, Chip, Field, Input } from './components/ui';
import useIsMobile from './hooks/useIsMobile';
import { cn } from '@/lib/utils';
import { SearchError, USER_DAILY_SEARCH_LIMIT } from '@/lib/searchLimit';

const CRAVINGS = ['Pizza', 'Sushi', 'Tacos', 'Burgers', 'Ramen', 'Thai', 'Brunch', 'Bar'];

const DISTANCES = [
  { label: 'Any', value: '' },
  { label: '1 mi', value: '1610' },
  { label: '5 mi', value: '8047' },
  { label: '10 mi', value: '16094' },
  { label: '25 mi', value: '40234' },
];

const PRICES = ['1', '2', '3', '4'];

const networkError = (): SearchError => ({
  code: 'NETWORK',
  title: navigator.onLine ? 'Couldn’t reach Slots of Flavor' : 'You’re offline',
  hint: 'Check your connection and try again.',
  retryable: true,
});

const unknownError = (): SearchError => ({
  code: 'UPSTREAM',
  title: 'Something went wrong',
  hint: 'The search failed for an unexpected reason. Try again in a moment.',
  retryable: true,
});

const withoutDisliked = (list: Business[], disliked: Business[]) =>
  list.filter((b) => !disliked.some((d) => d.id === b.id));

// Only rendered in the browser once the user is known, so it's safe to read
// saved filters and results from storage up front.
function SpinPage({ user }: { user: User }) {
  const [savedFilters] = useState(() => readFilters(user.uid));
  const [savedResults] = useState(() => readResults(user.uid));
  // Everything the last search (or liked list) returned. Spins draw from `pool` below.
  const [businesses, setBusinesses] = useState<Business[]>(savedResults?.businesses ?? []);
  const [seen, setSeen] = useState<string[]>(savedResults?.seen ?? []);
  const [searchedAt, setSearchedAt] = useState<number>(savedResults?.searchedAt ?? 0);
  const [location, setLocation] = useState<string>(savedFilters?.location ?? "");
  // Set while the user is searching from their device's location instead of a city.
  const [coords, setCoords] = useState<Coordinates | null>(() => readCoords(user.uid));
  const [distance, setDistance] = useState<string>(savedFilters?.distance ?? "");
  const [term, setTerm] = useState<string>(savedFilters?.term ?? "");
  const [price, setPrice] = useState<string[]>(savedFilters?.price ?? []);
  const [spin, setSpin] = useState<Spin | null>(() => {
    const pick = savedResults?.businesses.find((b) => b.id === savedResults.pickId);
    return pick ? settledSpin(pick) : null;
  });
  const [status, setStatus] = useState<MachineStatus>(spin ? 'result' : 'idle');
  // `action` is what the machine was last asked to do; `poolSource` is where the
  // places in `businesses` came from. They differ when a request fails and the
  // earlier results are kept for "Spin again".
  const [action, setAction] = useState<SpinSource>('search');
  const [poolSource, setPoolSource] = useState<SpinSource>('search');
  const [error, setError] = useState<SearchError | null>(null);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const isMobile = useIsMobile();
  // On phones the machine lives in a full-screen sheet so the reel is always in view.
  const showSheet = isMobile && sheetOpen;

  useEffect(() => {
    if (!showSheet) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSheetOpen(false);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [showSheet]);
  const { likedPlaces, dislikedPlaces, loaded } = useFetchLikedAndDislikedPlaces(user.uid);
  // Read after a search returns, when the list may have changed since it started.
  const dislikedRef = useRef(dislikedPlaces);
  useEffect(() => { dislikedRef.current = dislikedPlaces; }, [dislikedPlaces]);

  // Derived from the live lists, so a dislike drops out of the pool and undoing
  // it puts the place back. (Unliking does the same for liked spins.)
  const pool = poolSource === 'search'
    ? withoutDisliked(businesses, dislikedPlaces)
    : loaded ? businesses.filter((b) => likedPlaces.some((l) => l.id === b.id)) : businesses;
  const outOfSearches = remaining === 0;
  const isGuest = user.isAnonymous;

  useEffect(() => {
    getSearchesRemaining(user.uid, user.isAnonymous).then(setRemaining);
  }, [user]);

  useEffect(() => {
    saveFilters(user.uid, { location, distance, term, price });
  }, [user.uid, location, distance, term, price]);

  useEffect(() => {
    rememberCoords(user.uid, coords);
  }, [user.uid, coords]);

  const hasWhere = !!coords || !!location.trim();

  // Lands the reel on `pick` and remembers it so the app can ask "Did you go?" later.
  const showSpin = (pool: Business[], pick: Business) => {
    setSpin(buildSpin(pool, pick));
    setStatus('result');
    saveLastPick(user.uid, pick);
  };

  const getBusinessList = async () => {
    const params = new URLSearchParams(
      coords ? { lat: String(coords.latitude), lng: String(coords.longitude) } : { location: location.trim() }
    );
    if (term.trim()) params.set('term', term.trim());
    if (price.length) params.set('price', price.join(','));
    if (distance) params.set('distance', distance);

    setAction('search');
    setStatus('loading');
    setError(null);

    // Without the disliked list, places the user ruled out could come up. Get it
    // before searching, so a failure here doesn't use up a search.
    let disliked: Business[] | null = null;
    if (!loaded) {
      try {
        disliked = await getDislikedPlaces(user.uid);
      } catch (err) {
        console.error(err);
        setError(networkError());
        setStatus('error');
        return;
      }
    }

    let response: Response;
    try {
      response = await fetch(`/api/places?${params}`, {
        headers: { Authorization: `Bearer ${await user.getIdToken()}` },
      });
    } catch (err) {
      console.error(err);
      setError(networkError());
      setStatus('error');
      return;
    }

    // A crashed or timed-out function can return HTML instead of JSON.
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) {
      const searchError: SearchError = data?.error?.title ? data.error : unknownError();
      if (searchError.code === 'DAILY_LIMIT' || searchError.code === 'GUEST_LIMIT') setRemaining(0);
      // Keep any earlier results so "Spin again" still works.
      setError(searchError);
      setStatus('error');
      return;
    }

    if (typeof data.remaining === 'number') setRemaining(data.remaining);
    // Signed out while searching: don't put back what sign-out just cleared.
    if (auth.currentUser?.uid !== user.uid) return;
    const places = data.places as Business[];
    const spinnable = withoutDisliked(places, [...(disliked ?? []), ...dislikedRef.current]);
    const now = Date.now();
    setBusinesses(places);
    setPoolSource('search');
    setSearchedAt(now);
    const next = pickUnseen(spinnable, []);
    if (next) {
      setSeen(next.seen);
      showSpin(spinnable, next.pick);
      saveResults(user.uid, { businesses: places, pickId: next.pick.id, seen: next.seen, searchedAt: now });
    } else {
      setSeen([]);
      clearResults(user.uid);
      setSpin(null);
      setStatus('empty');
    }
  };

  // Spins from the user's liked spots. No Google call, so it doesn't use a search.
  const spinLikedSpots = async () => {
    setSheetOpen(true);
    setAction('liked');
    setStatus('loading');
    setError(null);

    let liked: Business[];
    try {
      liked = loaded ? likedPlaces : await getLikedPlaces(user.uid);
    } catch (err) {
      console.error(err);
      setError({ ...networkError(), title: 'Couldn’t load your liked spots' });
      setStatus('error');
      return;
    }

    setBusinesses(liked);
    setPoolSource('liked');
    const next = pickUnseen(liked, [], spin?.business);
    if (next) {
      setSeen(next.seen);
      showSpin(liked, next.pick);
    } else {
      setSeen([]);
      setSpin(null);
      setStatus('empty');
    }
  };

  const handleSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (hasWhere && !outOfSearches) {
      setSheetOpen(true);
      getBusinessList();
    }
  };

  const handleSpinAgain = () => {
    const next = pickUnseen(pool, seen, spin?.business);
    if (next) {
      setSeen(next.seen);
      showSpin(pool, next.pick);
      if (poolSource === 'search') {
        saveResults(user.uid, { businesses, pickId: next.pick.id, seen: next.seen, searchedAt });
      }
    }
    // The reel is at the top of the sheet; scroll back up so the spin is visible.
    sheetRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // After a failed search the last results are kept, so any of them is fair game.
  const canSpinAgain = status === 'error' ? pool.length > 0 : pool.some(b => b.id !== spin?.business.id);
  const canRetry = status === 'error' && !!error?.retryable;
  const handleRetry = () => {
    if (action === 'liked') spinLikedSpots();
    else if (hasWhere) getBusinessList();
  };

  const togglePrice = (value: string) => {
    setPrice((prev) =>
      prev.includes(value) ? prev.filter(item => item !== value) : [...prev, value].sort()
    );
  };

  return (
    <div className="pt-4">
      <div className="mb-8 text-white">
        <p className="text-sm text-white/70">Hey {user.displayName?.split(' ')[0] ?? user.email?.split('@')[0] ?? 'there'} 👋</p>
        <h1 className="mt-1 text-4xl font-extrabold sm:text-5xl text-balance">Where are we eating tonight?</h1>
      </div>

      <VisitPrompt key={user.uid} userID={user.uid} />

      <div className="grid items-start gap-6 lg:grid-cols-[380px_1fr]">
        <Card className="p-5 sm:p-6">
          <form onSubmit={handleSubmit} className="space-y-6">
            <Field label="Where" htmlFor="location">
              <LocationAutocomplete id="location" location={location} setLocation={setLocation} coords={coords} setCoords={setCoords} />
            </Field>

            <Field label="Craving" htmlFor="term">
              <Input
                id="term"
                placeholder="Anything (or type a cuisine)"
                value={term}
                onChange={(e) => setTerm(e.target.value)}
              />
              <div className="flex flex-wrap gap-1.5 pt-1">
                {CRAVINGS.map((craving) => (
                  <Chip
                    key={craving}
                    selected={term.toLowerCase() === craving.toLowerCase()}
                    onClick={() => setTerm(term.toLowerCase() === craving.toLowerCase() ? '' : craving)}
                    className="h-8 px-3 text-xs"
                  >
                    {craving}
                  </Chip>
                ))}
              </div>
            </Field>

            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-sm font-semibold">How far</legend>
              <div className="grid grid-cols-5 gap-1 rounded-full bg-secondary p-1">
                {DISTANCES.map(({ label, value }) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={distance === value}
                    onClick={() => setDistance(value)}
                    className={`h-8 rounded-full text-xs font-semibold transition-colors ${distance === value ? 'bg-white text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </fieldset>

            <fieldset className="space-y-1.5">
              <legend className="mb-1.5 text-sm font-semibold">
                Price <span className="font-normal text-muted-foreground">{price.length ? '' : '· any'}</span>
              </legend>
              <div className="grid grid-cols-4 gap-1.5">
                {PRICES.map((value) => (
                  <Chip key={value} selected={price.includes(value)} onClick={() => togglePrice(value)}>
                    {'$'.repeat(Number(value))}
                  </Chip>
                ))}
              </div>
            </fieldset>

            <div className="space-y-2">
              {isGuest && outOfSearches ? (
                <Link href="/sign-up" className={buttonClasses('primary', 'lg', 'w-full')}>
                  <UserPlus className="h-5 w-5" aria-hidden /> Sign up to keep spinning
                </Link>
              ) : (
                <Button type="submit" size="lg" className="w-full" loading={status === 'loading'} disabled={outOfSearches}>
                  {status !== 'loading' && <Dices className="h-5 w-5" aria-hidden />}
                  {status === 'loading' ? 'Spinning…' : outOfSearches ? 'Out of searches today' : 'Pull the lever'}
                </Button>
              )}
              {remaining !== null && (
                <p className={cn('text-center text-xs', outOfSearches && !isGuest ? 'text-destructive' : 'text-muted-foreground')} aria-live="polite">
                  {isGuest
                    ? outOfSearches
                      ? `That was your free search. A free account gets ${USER_DAILY_SEARCH_LIMIT} a day, and you can still use "Spin again" on these results.`
                      : `You get ${remaining === 1 ? 'a free search' : `${remaining} free searches`} as a guest. No account needed.`
                    : outOfSearches
                      ? 'Searches reset at midnight Pacific. You can still use "Spin again" on results you already have.'
                      : `${remaining} of ${USER_DAILY_SEARCH_LIMIT} searches left today`}
                </p>
              )}
            </div>
            <div className="space-y-2 border-t border-border pt-5">
              <Button type="button" variant="outline" className="w-full" onClick={spinLikedSpots} disabled={status === 'loading'}>
                <Heart className="h-4 w-4" aria-hidden /> Spin my liked spots
              </Button>
              <p className="text-center text-xs text-muted-foreground">
                Picks from places you&rsquo;ve liked. Doesn&rsquo;t use a search.
              </p>
            </div>
            {isMobile && status !== 'idle' && (
              <Button type="button" variant="ghost" className="-mt-3 w-full" onClick={() => setSheetOpen(true)}>
                <History className="h-4 w-4" aria-hidden /> Back to your last spin
              </Button>
            )}
          </form>
        </Card>

        <div
          ref={sheetRef}
          role={showSheet ? 'dialog' : undefined}
          aria-modal={showSheet || undefined}
          aria-label={showSheet ? 'Your spin' : undefined}
          className={cn(
            isMobile && !sheetOpen && 'hidden',
            showSheet && 'fixed inset-0 z-40 flex flex-col overflow-y-auto bg-background/95 backdrop-blur-md animate-in fade-in slide-in-from-bottom-10 duration-300'
          )}
        >
          {showSheet && (
            <div className="sticky top-0 z-10 flex items-center justify-between bg-background/80 px-4 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-sm">
              <span className="font-display text-lg font-bold text-white">Your spin</span>
              <button
                ref={closeRef}
                onClick={() => setSheetOpen(false)}
                aria-label="Close"
                className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          )}
          <div className={cn(showSheet && 'flex-1 px-3 pb-3')}>
            <SlotMachine
              status={status}
              error={error}
              spin={spin}
              source={status === 'result' ? poolSource : action}
              likedPlaces={likedPlaces}
              dislikedPlaces={dislikedPlaces}
              poolSize={pool.length}
              canSpinAgain={canSpinAgain && !isMobile}
              onSpinAgain={handleSpinAgain}
              onRetry={isMobile ? undefined : handleRetry}
            />
          </div>
          {showSheet && (
            <div className="sticky bottom-0 grid grid-cols-2 gap-2 bg-background/90 px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-sm">
              <Button variant="glass" size="lg" onClick={() => setSheetOpen(false)}>
                <SlidersHorizontal className="h-4 w-4" aria-hidden /> Edit search
              </Button>
              {canRetry ? (
                <Button size="lg" onClick={handleRetry}>
                  <RotateCw className="h-4 w-4" aria-hidden /> Try again
                </Button>
              ) : (
                <Button size="lg" onClick={handleSpinAgain} disabled={status === 'loading' || !canSpinAgain}>
                  <Dices className="h-5 w-5" aria-hidden /> Spin again
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function Home() {
  return (
    <AuthWrapper>
      {(user) => <SpinPage key={user.uid} user={user} />}
    </AuthWrapper>
  );
}
