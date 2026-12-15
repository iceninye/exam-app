// js/app.js — App router, session controller, and keyboard shortcuts

import { bootDatabase, getDb } from './db.js';
import { buildDeck, QuizSession, CARD_STATUS } from './engine.js';
import { toggleBookmark, getSettings } from './store.js';
import {
  showScreen,
  renderOnboardingScreen,
  renderHome,
  renderQuizStage,
  openSettingsModal,
  openCategorySelectModal,
  openMockConfigModal,
  renderResultsScreen,
  getOfflineStatusInfo,
  isModalOpen,
  showToast,
} from './ui.js';
import { openDbManagerModal, openQuestionEditorModal } from './db_ui.js';
import { playCorrectSound, playWrongSound } from './sound.js';

let currentSession = null;
let currentScreen = 'home';
let timerInterval = null;
let swRegistration = null;

function updateOfflineBadge() {
  const info = getOfflineStatusInfo(swRegistration);
  const badge = document.getElementById('offline-status-badge');
  if (badge) badge.textContent = info.text;
  const settingsEl = document.getElementById('settings-offline-status');
  if (settingsEl) settingsEl.textContent = info.text;
}

function stopTimer() {
  if (timerInterval) {
    clearInterval(timerInterval);
    timerInterval = null;
  }
  const timerEl = document.getElementById('quiz-timer');
  if (timerEl) timerEl.classList.add('hidden');
}

function updateTimerDisplay(sec) {
  const timerEl = document.getElementById('quiz-timer');
  if (!timerEl) return;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  timerEl.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  timerEl.classList.remove('hidden');
  timerEl.classList.toggle('timer-pill--low', sec <= 60);
}

function startTimer(seconds) {
  stopTimer();
  if (!seconds || seconds <= 0) return;
  let remaining = seconds;
  updateTimerDisplay(remaining);
  timerInterval = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      stopTimer();
      showToast('⏰ 模擬考試時間到！');
      finishSession();
      return;
    }
    updateTimerDisplay(remaining);
  }, 1000);
}

function openManager() {
  openDbManagerModal(() => {
    if (!getDb() || currentScreen === 'home') {
      goHome();
    }
  });
}

function goHome() {
  stopTimer();
  currentSession = null;
  if (!getDb()) {
    currentScreen = 'onboarding';
    showScreen('onboarding');
    renderOnboardingScreen(() => goHome());
    return;
  }
  currentScreen = 'home';
  showScreen('home');
  renderHome({
    onSelectMode: handleSelectMode,
    onDeckChanged: goHome,
    onOpenManager: openManager,
  });
}

function finishSession() {
  stopTimer();
  if (!currentSession) return;
  const summary = currentSession.getSummary();
  currentScreen = 'results';
  showScreen('results');
  renderResultsScreen(summary, {
    onReviewWrong: (wrongIds) => {
      startSession({
        mode: 'custom',
        modeLabel: '錯題重溫',
        customIds: wrongIds,
      });
    },
    onHome: goHome,
  });
}

function startSession({ mode, modeLabel, categoryIds = [], mockCount = 30, timerSeconds = 0, customIds = null }) {
  const questions = buildDeck({ mode, categoryIds, mockCount, customIds });
  if (questions.length === 0) {
    const practiceModes = new Set(['core', 'all', 'categories', 'bookmarks']);
    if (getSettings().hideMastered && practiceModes.has(mode)) {
      showToast('目前題庫此範圍已全部做啱！（可於設定關閉「曾經做啱嘅題目不再顯示」）');
    } else {
      showToast('目前此模式沒有可用題目');
    }
    return;
  }
  currentSession = new QuizSession({ mode, modeLabel, questions, timerSeconds });
  currentScreen = 'quiz';
  showScreen('quiz');
  startTimer(timerSeconds);
  renderActiveQuiz();
}

function renderActiveQuiz() {
  if (!currentSession) return;
  renderQuizStage(currentSession, {
    onAnswer: handleAnswer,
    onExpandExplanation: () => {
      currentSession.expandExplanation();
      renderActiveQuiz();
    },
    onNext: handleNext,
  });
}

function handleAnswer(letter) {
  if (!currentSession) return;
  const result = currentSession.submitAnswer(letter);
  if (!result || result.ignored) return;
  if (result.isCorrect) playCorrectSound();
  else playWrongSound();
  renderActiveQuiz();
}

function handleNext() {
  if (!currentSession) return;
  if (currentSession.next()) {
    renderActiveQuiz();
  } else {
    finishSession();
  }
}

function handleSelectMode(mode) {
  const labels = {
    core: '必考核心模式',
    all: '全套題庫模式',
    categories: '分類專項模式',
    mock: '模擬考試模式',
    wrongBook: '錯題攻堅模式',
    bookmarks: '收藏題庫模式',
  };
  if (mode === 'categories') {
    openCategorySelectModal((selectedIds) => {
      startSession({
        mode: 'categories',
        modeLabel: `分類專項 (${selectedIds.length}類)`,
        categoryIds: selectedIds,
      });
    });
    return;
  }
  if (mode === 'mock') {
    openMockConfigModal(({ count, timerSeconds }) => {
      startSession({
        mode: 'mock',
        modeLabel: `模擬考試 (${count}題)`,
        mockCount: count,
        timerSeconds,
      });
    });
    return;
  }
  startSession({ mode, modeLabel: labels[mode] || mode });
}

function setupGlobalEvents() {
  document.getElementById('btn-quiz-home')?.addEventListener('click', goHome);

  document.getElementById('btn-quiz-bookmark')?.addEventListener('click', () => {
    if (!currentSession?.card) return;
    const bookmarked = toggleBookmark(currentSession.card.question.id);
    showToast(bookmarked ? '已加入收藏 ⭐' : '已取消收藏');
    renderActiveQuiz();
  });

  const openQuickEdit = () => {
    if (!currentSession?.card) return;
    openQuestionEditorModal({
      questionId: currentSession.card.question.id,
      onSaved: () => {
        currentSession.refreshCurrentCard();
        renderActiveQuiz();
      },
    });
  };

  document.getElementById('btn-quiz-edit')?.addEventListener('click', openQuickEdit);

  document.getElementById('btn-open-db-manager')?.addEventListener('click', openManager);

  const openSettings = () => {
    openSettingsModal(() => {
      if (currentScreen === 'quiz' && currentSession) {
        renderActiveQuiz();
      } else if (currentScreen === 'home') {
        goHome();
      }
    }, swRegistration);
  };
  document.getElementById('btn-open-settings')?.addEventListener('click', openSettings);
  document.getElementById('btn-quiz-settings')?.addEventListener('click', openSettings);

  window.addEventListener('online', updateOfflineBadge);
  window.addEventListener('offline', updateOfflineBadge);

  // Refinement #3: Ignore global shortcuts when modal is open or focus is inside INPUT/TEXTAREA/SELECT
  document.addEventListener('keydown', (e) => {
    if (isModalOpen()) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (currentScreen !== 'quiz' || !currentSession?.card) return;

    const key = e.key.toUpperCase();
    const map = { '1': 'A', '2': 'B', '3': 'C', '4': 'D', A: 'A', B: 'B', C: 'C', D: 'D' };
    if (map[key]) {
      e.preventDefault();
      handleAnswer(map[key]);
      return;
    }

    if (e.key === 'Enter' || e.key === ' ') {
      if (currentSession.card.status !== CARD_STATUS.IDLE) {
        e.preventDefault();
        handleNext();
      }
      return;
    }

    if (key === 'S') {
      e.preventDefault();
      const bookmarked = toggleBookmark(currentSession.card.question.id);
      showToast(bookmarked ? '已加入收藏 ⭐' : '已取消收藏');
      renderActiveQuiz();
      return;
    }

    if (key === 'E') {
      e.preventDefault();
      openQuickEdit();
    }
  });
}

async function init() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker
      .register('./sw.js')
      .then((reg) => {
        swRegistration = reg;
        updateOfflineBadge();
      })
      .catch(() => {});
    navigator.serviceWorker.addEventListener('controllerchange', updateOfflineBadge);
  }
  try {
    await bootDatabase();
    setupGlobalEvents();
    goHome();
    updateOfflineBadge();
    window.__QUIZ_DEBUG__ = {
      getSession: () => currentSession,
      startSession,
      goHome,
    };
  } catch (err) {
    console.error(err);
    const statsBar = document.getElementById('home-stats-bar');
    if (statsBar) statsBar.textContent = `載入失敗：${err.message}`;
  }
}

init();
