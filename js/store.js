// js/store.js — Per-deck study progress, Wrong Book, bookmarks, settings, and backup/restore

const PROGRESS_KEY = 'quiz_hub_progress_v2';
const LEGACY_PROGRESS_KEY = 'mtr_quiz_progress_v1';

const DEFAULT_SETTINGS = {
  smartShuffle: true,
  showExpOnWrong: true,
  autoGraduateWrongBook: true,
  hideMastered: false,
  soundEnabled: false,
};

function createEmptyDeckBucket() {
  return {
    streak: 0,
    bestStreak: 0,
    statsById: {},
  };
}

function createDefaultProgress() {
  return {
    version: 2,
    settings: { ...DEFAULT_SETTINGS },
    byDeck: {},
  };
}

let currentDeckId = null;
let state = null;
state = loadProgress();

function getDeckBucket(deckId = currentDeckId, createIfMissing = false) {
  if (!deckId) return createEmptyDeckBucket();
  if (!state.byDeck[deckId]) {
    if (!createIfMissing) return createEmptyDeckBucket();
    state.byDeck[deckId] = createEmptyDeckBucket();
  }
  return state.byDeck[deckId];
}

export function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) {
      state = createDefaultProgress();
      return state;
    }
    const parsed = JSON.parse(raw);
    const byDeck = {};
    if (parsed.byDeck && typeof parsed.byDeck === 'object' && !Array.isArray(parsed.byDeck)) {
      for (const [dId, bucket] of Object.entries(parsed.byDeck)) {
        if (bucket && typeof bucket === 'object') {
          byDeck[dId] = {
            streak: typeof bucket.streak === 'number' ? bucket.streak : 0,
            bestStreak: typeof bucket.bestStreak === 'number' ? bucket.bestStreak : 0,
            statsById:
              bucket.statsById && typeof bucket.statsById === 'object' ? bucket.statsById : {},
          };
        }
      }
    }
    state = {
      version: 2,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}),
      },
      byDeck,
    };
    return state;
  } catch {
    state = createDefaultProgress();
    return state;
  }
}

function saveProgress() {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(state));
  } catch (err) {
    console.error('Failed to save progress:', err);
  }
}

export function setActiveDeckId(deckId) {
  currentDeckId = deckId || null;
}

export function getActiveProgressDeckId() {
  return currentDeckId;
}

export function migrateLegacyProgressToDeck(deckId) {
  if (!deckId) return false;
  try {
    const raw = localStorage.getItem(LEGACY_PROGRESS_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return false;

    if (parsed.settings && typeof parsed.settings === 'object') {
      state.settings = { ...state.settings, ...parsed.settings };
    }

    if (!state.byDeck[deckId]) {
      state.byDeck[deckId] = {
        streak: typeof parsed.streak === 'number' ? parsed.streak : 0,
        bestStreak: typeof parsed.bestStreak === 'number' ? parsed.bestStreak : 0,
        statsById:
          parsed.statsById && typeof parsed.statsById === 'object' ? parsed.statsById : {},
      };
    }

    saveProgress();
    localStorage.removeItem(LEGACY_PROGRESS_KEY);
    return true;
  } catch {
    return false;
  }
}

export function deleteDeckProgress(deckId) {
  if (!deckId || !state.byDeck[deckId]) return;
  delete state.byDeck[deckId];
  saveProgress();
}

export function clearAllDeckProgress() {
  state.byDeck = {};
  saveProgress();
}

export function getProgressState() {
  return state;
}

export function getSettings() {
  return state.settings;
}

export function updateSettings(partial) {
  state.settings = { ...state.settings, ...partial };
  saveProgress();
  return state.settings;
}

export function getQuestionStats(id) {
  const bucket = getDeckBucket(currentDeckId, false);
  return (
    bucket.statsById[id] || {
      seen: 0,
      firstTryRight: 0,
      wrong: 0,
      consecutiveRight: 0,
      inWrongBook: false,
      bookmarked: false,
      lastAt: null,
    }
  );
}

export function recordQuestionAttempt(id, isCorrect, isFirstAttempt) {
  if (!currentDeckId) return getQuestionStats(id);
  const bucket = getDeckBucket(currentDeckId, true);
  const prev = getQuestionStats(id);
  const next = { ...prev, lastAt: new Date().toISOString() };

  if (isFirstAttempt) {
    next.seen += 1;
    if (isCorrect) {
      next.firstTryRight += 1;
      next.consecutiveRight += 1;
      bucket.streak += 1;
      if (bucket.streak > bucket.bestStreak) {
        bucket.bestStreak = bucket.streak;
      }
      if (state.settings.autoGraduateWrongBook && next.inWrongBook && next.consecutiveRight >= 2) {
        next.inWrongBook = false;
      }
    } else {
      next.wrong += 1;
      next.consecutiveRight = 0;
      next.inWrongBook = true;
      bucket.streak = 0;
    }
  }

  bucket.statsById[id] = next;
  saveProgress();
  return next;
}

export function toggleBookmark(id) {
  if (!currentDeckId) return false;
  const bucket = getDeckBucket(currentDeckId, true);
  const prev = getQuestionStats(id);
  const next = { ...prev, bookmarked: !prev.bookmarked };
  bucket.statsById[id] = next;
  saveProgress();
  return next.bookmarked;
}

export function isBookmarked(id) {
  const bucket = getDeckBucket(currentDeckId, false);
  return Boolean(bucket.statsById[id]?.bookmarked);
}

export function getWrongBookIds() {
  const bucket = getDeckBucket(currentDeckId, false);
  return Object.entries(bucket.statsById)
    .filter(([, s]) => s.inWrongBook)
    .map(([id]) => id);
}

export function getBookmarkedIds() {
  const bucket = getDeckBucket(currentDeckId, false);
  return Object.entries(bucket.statsById)
    .filter(([, s]) => s.bookmarked)
    .map(([id]) => id);
}

export function getStreak() {
  return getDeckBucket(currentDeckId, false).streak;
}

export function getBestStreak() {
  return getDeckBucket(currentDeckId, false).bestStreak;
}

export function exportProgress() {
  const yyyymmdd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return {
    filename: `quiz_hub_progress_${yyyymmdd}.json`,
    content: JSON.stringify(state, null, 2),
  };
}

export function importProgress(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new Error('學習進度檔案格式無效。');
  }

  if (
    rawPayload.version === 2 &&
    rawPayload.byDeck &&
    typeof rawPayload.byDeck === 'object' &&
    !Array.isArray(rawPayload.byDeck)
  ) {
    const byDeck = {};
    for (const [dId, bucket] of Object.entries(rawPayload.byDeck)) {
      if (bucket && typeof bucket === 'object') {
        byDeck[dId] = {
          streak: typeof bucket.streak === 'number' ? bucket.streak : 0,
          bestStreak: typeof bucket.bestStreak === 'number' ? bucket.bestStreak : 0,
          statsById:
            bucket.statsById && typeof bucket.statsById === 'object' ? bucket.statsById : {},
        };
      }
    }
    state = {
      version: 2,
      settings: {
        ...DEFAULT_SETTINGS,
        ...(rawPayload.settings && typeof rawPayload.settings === 'object'
          ? rawPayload.settings
          : {}),
      },
      byDeck,
    };
    saveProgress();
    return state;
  }

  if (rawPayload.statsById && typeof rawPayload.statsById === 'object') {
    if (!currentDeckId) {
      throw new Error('請先匯入或選擇一個題庫，再匯入舊版進度檔案。');
    }
    state.settings = {
      ...state.settings,
      ...(rawPayload.settings && typeof rawPayload.settings === 'object'
        ? rawPayload.settings
        : {}),
    };
    state.byDeck[currentDeckId] = {
      streak: typeof rawPayload.streak === 'number' ? rawPayload.streak : 0,
      bestStreak: typeof rawPayload.bestStreak === 'number' ? rawPayload.bestStreak : 0,
      statsById: rawPayload.statsById,
    };
    saveProgress();
    return state;
  }

  throw new Error('學習進度檔案格式無效。');
}

export function resetProgress(scope = 'current') {
  if (scope === 'all') {
    state.byDeck = {};
    saveProgress();
    return state;
  }
  if (currentDeckId) {
    delete state.byDeck[currentDeckId];
    saveProgress();
  }
  return state;
}
