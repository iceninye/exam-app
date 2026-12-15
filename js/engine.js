// js/engine.js — Deck filtering, smart option shuffle, and strict IDLE/WRONG_TRY/SOLVED state machine

import { getAllQuestions, getQuestionById } from './db.js';
import {
  getSettings,
  getWrongBookIds,
  getBookmarkedIds,
  getQuestionStats,
  recordQuestionAttempt,
} from './store.js';

export const CARD_STATUS = {
  IDLE: 'IDLE',
  WRONG_TRY: 'WRONG_TRY',
  SOLVED: 'SOLVED',
};

const LETTERS = ['A', 'B', 'C', 'D'];

// Refinement #1: Never shuffle if any option explicitly references option letters (e.g. "Both A and B")
const EXPLICIT_LETTER_REF_RE = /\bBoth\s+[A-D]\s+and\s+[A-D]\b|\b(?:[A-D]\s+(?:and|or)\s+[A-D]|options?\s+[A-D])\b/i;

// D-pinning pattern for "All the options" / "All of the above" / "以上皆是" / "全部皆是"
const PIN_D_RE = /all\s+(?:the\s+)?options|all\s+of\s+the\s+above|以上皆是|全部皆是|以上皆對|全部皆對/i;

function fisherYates(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function prepareDisplayOptions(question, useSmartShuffle = true) {
  const canonicalOptions = question.options;
  const canonicalAnswer = question.answer;

  if (!useSmartShuffle) {
    return {
      displayOptions: { ...canonicalOptions },
      displayAnswer: canonicalAnswer,
      shuffled: false,
    };
  }

  const values = LETTERS.map((k) => canonicalOptions[k]);
  if (values.some((v) => EXPLICIT_LETTER_REF_RE.test(v))) {
    return {
      displayOptions: { ...canonicalOptions },
      displayAnswer: canonicalAnswer,
      shuffled: false,
    };
  }

  const entries = LETTERS.map((key) => ({
    origKey: key,
    text: canonicalOptions[key],
    isCorrect: key === canonicalAnswer,
  }));

  const pinIndex = entries.findIndex((e) => PIN_D_RE.test(e.text));
  let arranged;

  if (pinIndex !== -1) {
    const pinned = entries[pinIndex];
    const others = fisherYates(entries.filter((_, i) => i !== pinIndex));
    arranged = [...others, pinned];
  } else {
    arranged = fisherYates(entries);
  }

  const displayOptions = {};
  let displayAnswer = canonicalAnswer;
  LETTERS.forEach((letter, idx) => {
    displayOptions[letter] = arranged[idx].text;
    if (arranged[idx].isCorrect) {
      displayAnswer = letter;
    }
  });

  return {
    displayOptions,
    displayAnswer,
    shuffled: true,
  };
}

export function buildDeck({ mode, categoryIds = [], mockCount = 30, customIds = null }) {
  const all = getAllQuestions();
  let list = [];

  if (mode === 'core') {
    list = all.filter((q) => q.tier === 'core');
  } else if (mode === 'all') {
    list = [...all];
  } else if (mode === 'categories') {
    const set = new Set(categoryIds);
    list = all.filter((q) => set.has(q.category));
  } else if (mode === 'wrongBook') {
    const set = new Set(getWrongBookIds());
    list = all.filter((q) => set.has(q.id));
  } else if (mode === 'bookmarks') {
    const set = new Set(getBookmarkedIds());
    list = all.filter((q) => set.has(q.id));
  } else if (mode === 'mock') {
    list = fisherYates(all).slice(0, Math.min(mockCount, all.length));
  } else if (mode === 'custom' && Array.isArray(customIds)) {
    const set = new Set(customIds);
    list = all.filter((q) => set.has(q.id));
  }

  const practiceModes = new Set(['core', 'all', 'categories', 'bookmarks']);
  if (getSettings().hideMastered && practiceModes.has(mode)) {
    list = list.filter((q) => getQuestionStats(q.id).firstTryRight === 0);
  }

  // Shuffle order for study decks (except when reviewing specific small lists, still fine to shuffle or keep order)
  if (mode !== 'mock') {
    list = fisherYates(list);
  }

  return list;
}

export class QuizSession {
  constructor({ mode, modeLabel, questions, timerSeconds = 0 }) {
    this.mode = mode;
    this.modeLabel = modeLabel;
    this.questions = questions;
    this.index = 0;
    this.timerSeconds = timerSeconds;
    this.remainingSeconds = timerSeconds;
    this.startedAt = Date.now();
    this.finished = false;

    // Per-question session outcome for results summary
    this.outcomes = new Map(); // id -> { firstTryCorrect: boolean, wrongAttempts: number, solved: boolean }
    this.card = null;

    if (this.questions.length > 0) {
      this.loadCard(0);
    }
  }

  loadCard(idx) {
    this.index = idx;
    const q = this.questions[idx];
    const settings = getSettings();
    const { displayOptions, displayAnswer, shuffled } = prepareDisplayOptions(q, settings.smartShuffle);
    this.card = {
      question: q,
      displayOptions,
      displayAnswer,
      shuffled,
      status: CARD_STATUS.IDLE,
      wrongTried: new Set(),
      attempts: 0,
      selectedCorrect: null,
      expExpanded: false,
    };
    return this.card;
  }

  refreshCurrentCard() {
    if (!this.card) return null;
    const fresh = getQuestionById(this.card.question.id);
    if (!fresh) return this.card;
    this.questions[this.index] = fresh;
    const settings = getSettings();
    const { displayOptions, displayAnswer, shuffled } = prepareDisplayOptions(fresh, settings.smartShuffle);
    this.card = {
      ...this.card,
      question: fresh,
      displayOptions,
      displayAnswer,
      shuffled,
      // Reset card interaction if answer/options changed during edit so state stays consistent
      status: CARD_STATUS.IDLE,
      wrongTried: new Set(),
      attempts: 0,
      selectedCorrect: null,
      expExpanded: false,
    };
    return this.card;
  }

  submitAnswer(letter) {
    if (!this.card) return null;
    if (this.card.status === CARD_STATUS.SOLVED) return { ignored: true };
    if (this.card.wrongTried.has(letter)) return { ignored: true };

    this.card.attempts += 1;
    const isFirstAttempt = this.card.attempts === 1;
    const isCorrect = letter === this.card.displayAnswer;
    const qId = this.card.question.id;

    if (isCorrect) {
      this.card.status = CARD_STATUS.SOLVED;
      this.card.selectedCorrect = letter;
      recordQuestionAttempt(qId, true, isFirstAttempt);

      const prevOutcome = this.outcomes.get(qId);
      if (!prevOutcome) {
        this.outcomes.set(qId, {
          firstTryCorrect: true,
          wrongAttempts: 0,
          solved: true,
        });
      } else {
        this.outcomes.set(qId, { ...prevOutcome, solved: true });
      }
      return { isCorrect: true, isFirstAttempt, status: this.card.status };
    }

    // WRONG_TRY
    this.card.status = CARD_STATUS.WRONG_TRY;
    this.card.wrongTried.add(letter);
    recordQuestionAttempt(qId, false, isFirstAttempt);

    const prevOutcome = this.outcomes.get(qId) || {
      firstTryCorrect: false,
      wrongAttempts: 0,
      solved: false,
    };
    this.outcomes.set(qId, {
      ...prevOutcome,
      firstTryCorrect: false,
      wrongAttempts: prevOutcome.wrongAttempts + 1,
    });

    return { isCorrect: false, isFirstAttempt, status: this.card.status };
  }

  expandExplanation() {
    if (this.card) {
      this.card.expExpanded = true;
    }
  }

  hasNext() {
    return this.index + 1 < this.questions.length;
  }

  next() {
    if (this.hasNext()) {
      this.loadCard(this.index + 1);
      return true;
    }
    this.finished = true;
    return false;
  }

  getSummary() {
    const total = this.questions.length;
    let firstTryRight = 0;
    const wrongIds = [];
    const byCategory = new Map();

    for (const q of this.questions) {
      const out = this.outcomes.get(q.id);
      const isRight = Boolean(out?.firstTryCorrect);
      if (isRight) {
        firstTryRight += 1;
      } else {
        wrongIds.push(q.id);
      }

      if (!byCategory.has(q.category)) {
        byCategory.set(q.category, { category: q.category, total: 0, right: 0 });
      }
      const catStat = byCategory.get(q.category);
      catStat.total += 1;
      if (isRight) catStat.right += 1;
    }

    const elapsedSec = Math.round((Date.now() - this.startedAt) / 1000);
    return {
      mode: this.mode,
      modeLabel: this.modeLabel,
      total,
      firstTryRight,
      wrongCount: wrongIds.length,
      accuracy: total > 0 ? Math.round((firstTryRight / total) * 100) : 0,
      wrongIds,
      byCategory: Array.from(byCategory.values()).sort(
        (a, b) => a.right / a.total - b.right / b.total
      ),
      elapsedSec,
    };
  }
}
