import { QueryClient } from '@tanstack/react-query';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { AppState } from 'react-native';
import { focusManager, onlineManager } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';

/**
 * The data layer.
 *
 * Query keys MIRROR the web's cache keys (`src/lib/cache.ts`, and the
 * `client-cache-architecture` note) rather than inventing a second scheme — one mental model
 * for both clients, and the invalidation rules transfer directly.
 *
 *   web `route:dashboard`        -> ['dashboard']
 *   web `route:calendar`         -> ['events']
 *   web `route:classes`          -> ['classes']
 *   web `route:people`           -> ['people']
 *   web `route:flashcards`       -> ['flashcards','topics']
 *   web `route:flashcards:<slug>`-> ['flashcards','topic',slug]
 *   web `att:{eventId}:{date}`   -> ['attendance',eventId,date]
 *   web `evmat:{eventId}`        -> ['eventMaterials',eventId]
 */
export const qk = {
  bootstrap: ['bootstrap'] as const,
  dashboard: ['dashboard'] as const,
  events: ['events'] as const,
  classes: ['classes'] as const,
  people: ['people'] as const,
  students: ['students'] as const,
  /**
   * The web loads students, staff, parents and invites together under `route:people`. The phone
   * splits them so the People tabs, the class roster and the assessment picker can each fetch
   * only what they show — but they all stay under the same `['people', …]` prefix, so one
   * `invalidateQueries({ queryKey: ['people'] })` still refreshes the whole screen.
   */
  staff: ['people', 'staff'] as const,
  parents: ['people', 'parents'] as const,
  invites: ['people', 'invites'] as const,
  /** Per-student flashcard aggregates, for the student detail screen. */
  flashcardStudentStats: ['flashcards', 'studentStats'] as const,
  scores: ['assessments', 'scores'] as const,
  behavior: ['assessments', 'behavior'] as const,
  remarks: ['assessments', 'remarks'] as const,
  remarkCriteria: ['assessments', 'remarkCriteria'] as const,
  behaviorTypes: ['assessments', 'behaviorTypes'] as const,
  materials: ['materials'] as const,
  /** The calendar theme (`--cal-bg` and friends), from /api/settings/theme. */
  calTheme: ['calTheme'] as const,
  /**
   * UI preferences, from /api/settings/ui-prefs — this account's override if it has one, else
   * the school default. Only `mobileTabBar` means anything
   * here (`scrollbar` is a web setting) and the signed-in shell reads it on every render, so this
   * is one of the few queries mounted for students as well as staff.
   */
  uiPrefs: ['uiPrefs'] as const,
  assessmentTypes: ['assessmentTypes'] as const,
  subjects: ['subjects'] as const,
  feedback: ['feedback'] as const,
  assessments: ['assessments'] as const,
  profile: ['profile'] as const,
  flashcardTopics: ['flashcards', 'topics'] as const,
  flashcardTopic: (slug: string) => ['flashcards', 'topic', slug] as const,
  attendance: (eventId: string, date: string) => ['attendance', eventId, date] as const,
  eventMaterials: (eventId: string) => ['eventMaterials', eventId] as const,
  /**
   * `allClassMaterials` is a PREFIX of every per-class key, so invalidating ['classMaterials']
   * drops both the whole-table copy and each class's own.
   */
  classMaterials: (classId: string) => ['classMaterials', classId] as const,
  allClassMaterials: ['classMaterials'] as const,
  /** Per-occurrence, same reasoning as `attendance` — web `prev:{eventId}:{date}`. */
  eventPreview: (eventId: string, date: string) => ['eventPreview', eventId, date] as const,
  /**
   * The student's upcoming sessions. No web counterpart key: /my-schedule deliberately skips the
   * route cache because the list is computed against the server clock.
   */
  mySessions: ['mySessions'] as const,

  /**
   * The parent portal. `parentPortal` is the school-wide switch and is read by the signed-in
   * shell (it decides whether the Children tab exists), so like `uiPrefs` it is chrome rather
   * than data and carries a long staleTime. The rest are per-child, per-month reads.
   */
  parentPortal: ['parentPortal'] as const,
  parentHome: ['parent', 'home'] as const,
  parentAttendance: (studentId: string, month: string) =>
    ['parent', 'attendance', studentId, month] as const,
  parentReport: (studentId: string, month: string) =>
    ['parent', 'report', studentId, month] as const,
  parentTuition: (studentId: string, month: string) =>
    ['parent', 'tuition', studentId, month] as const,

  /**
   * The garden — web `route:garden` and `garden:{classId}`.
   *
   * The ICT day is part of the key, and that is load-bearing rather than decorative. A plant is
   * DERIVED on read: it wilts and drops stages at ICT midnight whether or not anything ran. But
   * this cache is written through to AsyncStorage (see `persister`), so without the day in the key
   * a phone opened the next morning would restore yesterday's healthy plant from disk and show it
   * as fact. With it, yesterday's entry sits under a key nothing reads again and `gcTime` reaps it.
   *
   * The album is exempt: a frozen month is frozen.
   */
  gardenPlant: (ictDay: string) => ['garden', 'plant', ictDay] as const,
  gardenClass: (classId: string, ictDay: string) => ['garden', 'class', classId, ictDay] as const,
  gardenSnapshots: (classId: string) => ['garden', 'album', classId] as const,
  gardenSnapshot: (classId: string, month: string) => ['garden', 'album', classId, month] as const,

  /**
   * Practice (Nhiệm vụ). Deliberately NOT keyed by the ICT day, unlike the garden: the response
   * carries the server's own `todayIct`, and the hook below never serves it stale, so a phone
   * opened the next morning refetches rather than restoring yesterday's list from disk.
   */
  practice: ['practice'] as const,
};

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      gcTime: 5 * 60_000,
      retry: 2,
      // React Native has no window focus. AppState drives it instead — see below.
      refetchOnWindowFocus: false,
    },
  },
});

/**
 * The web's `clientAction` does a coarse `invalidate('route:')` after nearly every mutation,
 * because classes and students appear in almost every loader. Keep that coarseness: a blanket
 * invalidate costs one round trip on a screen the user is already looking at, and is far safer
 * than hand-maintaining a dependency graph that silently rots.
 *
 * Narrow it only where the web already narrows it (flashcards).
 */
export function invalidateAll() {
  return queryClient.invalidateQueries();
}

export function invalidateFlashcards() {
  return queryClient.invalidateQueries({ queryKey: ['flashcards'] });
}

/**
 * Every garden read shares the `['garden', …]` prefix — the plant, the class garden and the album —
 * so one call covers a harvest, a rename, and a round that grew something.
 */
export function invalidateGarden() {
  return queryClient.invalidateQueries({ queryKey: ['garden'] });
}

/**
 * Survives an app restart, so a cold start on a bad connection shows last-known data instead
 * of spinners.
 *
 * NOT an offline mode. Phase 3's offline study needs a durable store of its own plus an
 * outbox — this is groundwork, and treating it as sufficient would lose a student's results.
 */
export const persister = createAsyncStoragePersister({
  storage: AsyncStorage,
  key: 'mochi_query_cache_v1',
  throttleTime: 2_000,
});

/** Call once, from the root layout. Idempotent. */
export function wireAppStateToQueries(): () => void {
  const appStateSub = AppState.addEventListener('change', (state) => {
    focusManager.setFocused(state === 'active');
  });

  // onlineManager.setEventListener returns void; the unsubscribe is the one NetInfo hands back
  // from inside the callback, so capture it there.
  let unsubscribeNet: (() => void) | undefined;
  onlineManager.setEventListener((setOnline) => {
    unsubscribeNet = NetInfo.addEventListener((state) => setOnline(!!state.isConnected));
    return unsubscribeNet;
  });

  return () => {
    appStateSub.remove();
    unsubscribeNet?.();
  };
}
