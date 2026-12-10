// js/store.js — Study progress, Wrong Book, bookmarks, settings, and backup/restore

const PROGRESS_KEY = 'mtr_quiz_progress_v1';

const DEFAULT_SETTINGS = {
  smartShuffle: true,
  showExpOnWrong: true,
  autoGraduateWrongBook: true,
  soundEnabled: false,
};

function createDefaultProgress() {
  return {
    version: 1,
    streak: 0,
    bestStreak: 0,
    statsById: {},
    settings: { ...DEFAULT_SETTINGS },
  };
}

let state = null;
state = loadProgress();

export function loadProgress() {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY);
    if (!raw) {
      state = createDefaultProgress();
      return state;
    }
    const parsed = JSON.parse(raw);
    state = {
      version: 1,
      streak: typeof parsed.streak === 'number' ? parsed.streak : 0,
      bestStreak: typeof parsed.bestStreak === 'number' ? parsed.bestStreak : 0,
      statsById: parsed.statsById && typeof parsed.statsById === 'object' ? parsed.statsById : {},
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings && typeof parsed.settings === 'object' ? parsed.settings : {}),
      },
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
  return (
    state.statsById[id] || {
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
  const prev = getQuestionStats(id);
  const next = { ...prev, lastAt: new Date().toISOString() };

  if (isFirstAttempt) {
    next.seen += 1;
    if (isCorrect) {
      next.firstTryRight += 1;
      next.consecutiveRight += 1;
      state.streak += 1;
      if (state.streak > state.bestStreak) {
        state.bestStreak = state.streak;
      }
      if (state.settings.autoGraduateWrongBook && next.inWrongBook && next.consecutiveRight >= 2) {
        next.inWrongBook = false;
      }
    } else {
      next.wrong += 1;
      next.consecutiveRight = 0;
      next.inWrongBook = true;
      state.streak = 0;
    }
  }

  state.statsById[id] = next;
  saveProgress();
  return next;
}

export function toggleBookmark(id) {
  const prev = getQuestionStats(id);
  const next = { ...prev, bookmarked: !prev.bookmarked };
  state.statsById[id] = next;
  saveProgress();
  return next.bookmarked;
}

export function isBookmarked(id) {
  return Boolean(state.statsById[id]?.bookmarked);
}

export function getWrongBookIds() {
  return Object.entries(state.statsById)
    .filter(([, s]) => s.inWrongBook)
    .map(([id]) => id);
}

export function getBookmarkedIds() {
  return Object.entries(state.statsById)
    .filter(([, s]) => s.bookmarked)
    .map(([id]) => id);
}

export function getStreak() {
  return state.streak;
}

export function getBestStreak() {
  return state.bestStreak;
}

export function exportProgress() {
  const yyyymmdd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return {
    filename: `mtr_quiz_progress_${yyyymmdd}.json`,
    content: JSON.stringify(state, null, 2),
  };
}

export function importProgress(rawPayload) {
  if (!rawPayload || typeof rawPayload !== 'object' || typeof rawPayload.statsById !== 'object') {
    throw new Error('學習進度檔案格式無效。');
  }
  state = {
    version: 1,
    streak: typeof rawPayload.streak === 'number' ? rawPayload.streak : 0,
    bestStreak: typeof rawPayload.bestStreak === 'number' ? rawPayload.bestStreak : 0,
    statsById: rawPayload.statsById,
    settings: {
      ...DEFAULT_SETTINGS,
      ...(rawPayload.settings && typeof rawPayload.settings === 'object' ? rawPayload.settings : {}),
    },
  };
  saveProgress();
  return state;
}

export function resetProgress() {
  state = createDefaultProgress();
  saveProgress();
  return state;
}
