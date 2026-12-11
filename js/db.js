// js/db.js — Multi-deck local database persistence (IndexedDB + localStorage), migration, validation, CRUD, import/export

import {
  setActiveDeckId,
  migrateLegacyProgressToDeck,
  deleteDeckProgress,
  clearAllDeckProgress,
} from './store.js';

const INDEX_KEY = 'quiz_hub_decks_index_v2';
const IDB_NAME = 'quiz_hub_idb';
const IDB_STORE = 'decks';
const LS_DECK_PREFIX = 'quiz_hub_deck_v2_';

// Legacy migration keys ONLY (used exclusively to migrate Phase 1–7 data losslessly)
const LEGACY_DB_KEY = 'mtr_quiz_db_v1';
const LEGACY_META_KEY = 'mtr_quiz_db_meta_v1';
const LEGACY_IDB_NAME = 'mtr_quiz_idb';
const LEGACY_IDB_STORE = 'kv';

let decksIndex = { activeDeckId: null, decks: [] };
let activeDb = null;
let lastJsonBytes = 0;

// --- Persistent Storage Request (non-blocking) ---
function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      navigator.storage.persist().catch(() => {});
    }
  } catch {
    // Ignore if unsupported
  }
}

// --- IndexedDB Helpers ---
function openIdb(dbName = IDB_NAME, storeName = IDB_STORE) {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(dbName, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(storeName)) {
        db.createObjectStore(storeName);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function idbGet(key, dbName = IDB_NAME, storeName = IDB_STORE) {
  const db = await openIdb(dbName, storeName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value, dbName = IDB_NAME, storeName = IDB_STORE) {
  const db = await openIdb(dbName, storeName);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key, dbName = IDB_NAME, storeName = IDB_STORE) {
  try {
    const db = await openIdb(dbName, storeName);
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore if IDB unavailable
  }
}

// --- Deck Payload Storage (IndexedDB Primary + localStorage Fallback) ---
async function saveDeckPayload(deckId, json) {
  const bytes = new Blob([json]).size;
  try {
    await idbSet(deckId, json, IDB_NAME, IDB_STORE);
    try {
      localStorage.removeItem(LS_DECK_PREFIX + deckId);
    } catch {
      // Ignore
    }
    return { storageBackend: 'indexedDB', bytes };
  } catch {
    localStorage.setItem(LS_DECK_PREFIX + deckId, json);
    return { storageBackend: 'localStorage', bytes };
  }
}

async function loadDeckPayload(deckId, preferredBackend = 'indexedDB') {
  if (preferredBackend === 'localStorage') {
    try {
      const ls = localStorage.getItem(LS_DECK_PREFIX + deckId);
      if (ls) return ls;
    } catch {
      // Ignore
    }
    try {
      return await idbGet(deckId, IDB_NAME, IDB_STORE);
    } catch {
      return null;
    }
  }

  try {
    const idbVal = await idbGet(deckId, IDB_NAME, IDB_STORE);
    if (idbVal) return idbVal;
  } catch {
    // Fallback to localStorage
  }
  try {
    return localStorage.getItem(LS_DECK_PREFIX + deckId);
  } catch {
    return null;
  }
}

async function deleteDeckPayload(deckId) {
  await idbDelete(deckId, IDB_NAME, IDB_STORE);
  try {
    localStorage.removeItem(LS_DECK_PREFIX + deckId);
  } catch {
    // Ignore
  }
}

// --- Utility Helpers ---
function getTodayDateString() {
  return new Date().toISOString().slice(0, 10);
}

function stripJsonExt(filename = '') {
  return String(filename || '').replace(/\.json$/i, '').trim();
}

function sanitizeSlug(str = '') {
  const cleaned = stripJsonExt(str)
    .replace(/\s+/g, '_')
    .replace(/[\\/:*?"<>|]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48);
  return cleaned || 'quiz_db';
}

function generateDeckId() {
  return `deck_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function saveRegistry() {
  localStorage.setItem(INDEX_KEY, JSON.stringify(decksIndex));
}

function readRegistry() {
  try {
    const raw = localStorage.getItem(INDEX_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.decks)) {
      return null;
    }
    return {
      activeDeckId: typeof parsed.activeDeckId === 'string' ? parsed.activeDeckId : null,
      decks: parsed.decks,
    };
  } catch {
    return null;
  }
}

function buildRegistryEntry({ id, name, filename, normalized, origin, storageBackend }) {
  return {
    id,
    name,
    filename,
    totalQuestions: normalized.stats.total_questions,
    coreQuestions: normalized.stats.core_questions,
    categoryCount: normalized.categories.length,
    updatedAt: new Date().toISOString(),
    origin,
    storageBackend,
  };
}

// --- Schema Validation & Stats Recompute ---
export function validateDatabasePayload(raw, fallbackFilename = '') {
  const derivedTitle = stripJsonExt(fallbackFilename) || '未命名題庫';
  let candidate = raw;
  if (Array.isArray(raw)) {
    candidate = {
      schema_version: '1.1.0',
      title: derivedTitle,
      generated_at: getTodayDateString(),
      categories: [],
      questions: raw,
    };
  }

  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, error: 'JSON 根結構必須為物件或題目陣列。' };
  }

  if (!Array.isArray(candidate.questions)) {
    return { ok: false, error: '缺少有效的 questions 陣列。' };
  }

  if (candidate.questions.length === 0) {
    return { ok: false, error: 'questions 陣列不可為空。' };
  }

  const seenIds = new Set();
  const normalizedQuestions = [];

  for (let i = 0; i < candidate.questions.length; i++) {
    const q = candidate.questions[i];
    const label = `第 ${i + 1} 題${q && q.id ? ` (${q.id})` : ''}`;

    if (!q || typeof q !== 'object' || Array.isArray(q)) {
      return { ok: false, error: `${label}：必須為物件。` };
    }

    if (typeof q.id !== 'string' || !q.id.trim()) {
      return { ok: false, error: `${label}：缺少有效的字串 id。` };
    }
    const id = q.id.trim();
    if (seenIds.has(id)) {
      return { ok: false, error: `${label}：題目 ID「${id}」重複。` };
    }
    seenIds.add(id);

    if (typeof q.question !== 'string' || !q.question.trim()) {
      return { ok: false, error: `${label}：question 題幹不可為空。` };
    }

    if (!q.options || typeof q.options !== 'object' || Array.isArray(q.options)) {
      return { ok: false, error: `${label}：缺少 options 物件。` };
    }

    const opts = {};
    for (const key of ['A', 'B', 'C', 'D']) {
      if (typeof q.options[key] !== 'string' || !q.options[key].trim()) {
        return { ok: false, error: `${label}：選項 ${key} 必須為非空字串。` };
      }
      opts[key] = q.options[key];
    }

    if (!['A', 'B', 'C', 'D'].includes(q.answer)) {
      return { ok: false, error: `${label}：answer 必須為 A、B、C 或 D。` };
    }

    if (typeof q.explanation !== 'string') {
      return { ok: false, error: `${label}：explanation 必須為字串。` };
    }

    let statements = [];
    if (q.statements !== undefined) {
      if (!Array.isArray(q.statements)) {
        return { ok: false, error: `${label}：statements 必須為陣列。` };
      }
      for (let sIdx = 0; sIdx < q.statements.length; sIdx++) {
        const st = q.statements[sIdx];
        if (!st || typeof st !== 'object' || typeof st.key !== 'string' || typeof st.text !== 'string') {
          return { ok: false, error: `${label}：statements[${sIdx}] 格式無效。` };
        }
        statements.push({ key: st.key, text: st.text });
      }
    }

    let refs = [];
    if (q.refs !== undefined) {
      if (!Array.isArray(q.refs) || q.refs.some((r) => typeof r !== 'string')) {
        return { ok: false, error: `${label}：refs 必須為字串陣列。` };
      }
      refs = q.refs.map((r) => r.trim()).filter(Boolean);
    }

    const tier = q.tier === 'core' ? 'core' : 'extended';
    const source = typeof q.source === 'string' && q.source.trim() ? q.source.trim() : 'custom';
    const sourceNum =
      q.source_num === null || q.source_num === undefined
        ? null
        : typeof q.source_num === 'number' && Number.isFinite(q.source_num)
          ? q.source_num
          : null;
    const category =
      typeof q.category === 'string' && q.category.trim() ? q.category.trim() : 'General';

    normalizedQuestions.push({
      id,
      tier,
      source,
      source_num: sourceNum,
      category,
      type: statements.length > 0 ? 'combination' : 'single',
      question: q.question,
      statements,
      options: opts,
      answer: q.answer,
      explanation: q.explanation,
      refs,
    });
  }

  const title =
    typeof candidate.title === 'string' && candidate.title.trim()
      ? candidate.title.trim()
      : derivedTitle;

  return {
    ok: true,
    data: {
      schema_version: typeof candidate.schema_version === 'string' ? candidate.schema_version : '1.1.0',
      title,
      generated_at: typeof candidate.generated_at === 'string' ? candidate.generated_at : getTodayDateString(),
      categories: Array.isArray(candidate.categories) ? candidate.categories : [],
      questions: normalizedQuestions,
    },
  };
}

export function recomputeStatsAndCategories(db) {
  const existingCatMap = new Map();
  for (const cat of db.categories || []) {
    if (cat && typeof cat.id === 'string' && cat.id.trim()) {
      existingCatMap.set(cat.id, {
        id: cat.id,
        name_zh: cat.name_zh || cat.id,
        name_en: cat.name_en || cat.id,
        count: 0,
      });
    }
  }

  let coreCount = 0;
  let extendedCount = 0;
  let withRefs = 0;
  let withoutRefs = 0;
  const bySource = {};
  const byType = { single: 0, combination: 0 };
  const byCategory = {};

  for (const q of db.questions) {
    q.type = Array.isArray(q.statements) && q.statements.length > 0 ? 'combination' : 'single';
    if (q.tier === 'core') coreCount++;
    else extendedCount++;

    if (Array.isArray(q.refs) && q.refs.length > 0) withRefs++;
    else withoutRefs++;

    bySource[q.source] = (bySource[q.source] || 0) + 1;
    byType[q.type] = (byType[q.type] || 0) + 1;
    byCategory[q.category] = (byCategory[q.category] || 0) + 1;

    if (!existingCatMap.has(q.category)) {
      if (q.category === 'General') {
        existingCatMap.set('General', {
          id: 'General',
          name_zh: '一般分類',
          name_en: 'General',
          count: 0,
        });
      } else {
        existingCatMap.set(q.category, {
          id: q.category,
          name_zh: q.category,
          name_en: q.category,
          count: 0,
        });
      }
    }
  }

  const categories = [];
  for (const [id, meta] of existingCatMap.entries()) {
    const count = byCategory[id] || 0;
    if (count > 0 || (db.categories || []).some((c) => c.id === id)) {
      categories.push({ ...meta, count });
    }
  }

  return {
    schema_version: db.schema_version || '1.1.0',
    title: db.title || '未命名題庫',
    generated_at: db.generated_at || getTodayDateString(),
    stats: {
      total_questions: db.questions.length,
      core_questions: coreCount,
      extended_questions: extendedCount,
      with_refs: withRefs,
      without_refs: withoutRefs,
      by_source: bySource,
      by_type: byType,
      by_category: byCategory,
    },
    categories,
    questions: db.questions,
  };
}

// --- Boot & Zero-Loss Migration ---
async function tryMigrateLegacyDatabase() {
  let legacyMeta = null;
  try {
    const rawMeta = localStorage.getItem(LEGACY_META_KEY);
    legacyMeta = rawMeta ? JSON.parse(rawMeta) : null;
  } catch {
    legacyMeta = null;
  }

  let legacyRaw = null;
  try {
    legacyRaw = localStorage.getItem(LEGACY_DB_KEY);
  } catch {
    legacyRaw = null;
  }

  if (!legacyRaw && legacyMeta?.storageBackend === 'indexedDB') {
    try {
      legacyRaw = await idbGet(LEGACY_DB_KEY, LEGACY_IDB_NAME, LEGACY_IDB_STORE);
    } catch {
      legacyRaw = null;
    }
  }

  if (!legacyRaw) return null;

  try {
    const parsed = JSON.parse(legacyRaw);
    const fallbackFile = legacyMeta?.filename || 'quiz_db.json';
    const validated = validateDatabasePayload(parsed, fallbackFile);
    if (!validated.ok) return null;

    const normalized = recomputeStatsAndCategories(validated.data);
    const deckId = generateDeckId();
    const deckName = normalized.title || stripJsonExt(fallbackFile) || '已匯入題庫';
    const json = JSON.stringify(normalized);
    const { storageBackend, bytes } = await saveDeckPayload(deckId, json);

    const entry = buildRegistryEntry({
      id: deckId,
      name: deckName,
      filename: fallbackFile,
      normalized,
      origin: legacyMeta?.origin || 'uploaded',
      storageBackend,
    });

    decksIndex = { activeDeckId: deckId, decks: [entry] };
    saveRegistry();

    migrateLegacyProgressToDeck(deckId);
    setActiveDeckId(deckId);

    // Clean up legacy DB keys only after successful save
    try {
      localStorage.removeItem(LEGACY_DB_KEY);
      localStorage.removeItem(LEGACY_META_KEY);
    } catch {
      // Ignore
    }
    if (legacyMeta?.storageBackend === 'indexedDB') {
      await idbDelete(LEGACY_DB_KEY, LEGACY_IDB_NAME, LEGACY_IDB_STORE);
    }

    activeDb = normalized;
    lastJsonBytes = bytes;
    return { db: activeDb, deck: entry };
  } catch {
    return null;
  }
}

export async function bootDatabase() {
  requestPersistentStorage();
  const existing = readRegistry();

  if (!existing) {
    const migrated = await tryMigrateLegacyDatabase();
    if (migrated) {
      return migrated;
    }
    decksIndex = { activeDeckId: null, decks: [] };
    activeDb = null;
    lastJsonBytes = 0;
    setActiveDeckId(null);
    return { db: null, deck: null };
  }

  decksIndex = existing;
  if (decksIndex.decks.length === 0) {
    decksIndex.activeDeckId = null;
    activeDb = null;
    lastJsonBytes = 0;
    setActiveDeckId(null);
    return { db: null, deck: null };
  }

  const targetId = decksIndex.decks.some((d) => d.id === decksIndex.activeDeckId)
    ? decksIndex.activeDeckId
    : decksIndex.decks[0].id;

  try {
    return await switchDeck(targetId);
  } catch {
    // Try remaining decks if target payload is unreadable
    for (const d of decksIndex.decks) {
      if (d.id === targetId) continue;
      try {
        return await switchDeck(d.id);
      } catch {
        // Continue
      }
    }
    activeDb = null;
    lastJsonBytes = 0;
    setActiveDeckId(null);
    return { db: null, deck: null };
  }
}

// --- Multi-Deck Management APIs ---
export function listDecks() {
  return [...decksIndex.decks];
}

export function getActiveDeckId() {
  return decksIndex.activeDeckId || null;
}

export function getActiveDeck() {
  if (!decksIndex.activeDeckId) return null;
  return decksIndex.decks.find((d) => d.id === decksIndex.activeDeckId) || null;
}

export async function switchDeck(deckId) {
  const entry = decksIndex.decks.find((d) => d.id === deckId);
  if (!entry) {
    throw new Error('找不到指定的題庫。');
  }
  const rawJson = await loadDeckPayload(deckId, entry.storageBackend);
  if (!rawJson) {
    throw new Error(`無法讀取題庫「${entry.name}」的本地資料。`);
  }
  const parsed = JSON.parse(rawJson);
  const validated = validateDatabasePayload(parsed, entry.filename);
  if (!validated.ok) {
    throw new Error(`題庫資料損毀：${validated.error}`);
  }
  const normalized = recomputeStatsAndCategories(validated.data);
  lastJsonBytes = new Blob([rawJson]).size;
  activeDb = normalized;
  decksIndex.activeDeckId = deckId;
  saveRegistry();
  setActiveDeckId(deckId);
  return { db: activeDb, deck: entry };
}

export async function renameDeck(deckId, newName) {
  const trimmed = String(newName || '').trim();
  if (!trimmed) {
    throw new Error('題庫名稱不可為空。');
  }
  const idx = decksIndex.decks.findIndex((d) => d.id === deckId);
  if (idx === -1) {
    throw new Error('找不到指定的題庫。');
  }

  const entry = decksIndex.decks[idx];
  entry.name = trimmed;
  entry.updatedAt = new Date().toISOString();

  if (deckId === decksIndex.activeDeckId && activeDb) {
    activeDb.title = trimmed;
    const json = JSON.stringify(activeDb);
    const { storageBackend, bytes } = await saveDeckPayload(deckId, json);
    entry.storageBackend = storageBackend;
    lastJsonBytes = bytes;
  } else {
    const rawJson = await loadDeckPayload(deckId, entry.storageBackend);
    if (rawJson) {
      const parsed = JSON.parse(rawJson);
      parsed.title = trimmed;
      const { storageBackend } = await saveDeckPayload(deckId, JSON.stringify(parsed));
      entry.storageBackend = storageBackend;
    }
  }

  saveRegistry();
  return { ...entry };
}

export async function deleteDeck(deckId, { clearProgress = false } = {}) {
  const idx = decksIndex.decks.findIndex((d) => d.id === deckId);
  if (idx === -1) {
    throw new Error('找不到指定的題庫。');
  }

  await deleteDeckPayload(deckId);
  decksIndex.decks.splice(idx, 1);

  if (clearProgress) {
    deleteDeckProgress(deckId);
  }

  if (decksIndex.decks.length === 0) {
    decksIndex.activeDeckId = null;
    saveRegistry();
    activeDb = null;
    lastJsonBytes = 0;
    setActiveDeckId(null);
    return { activeDeck: null };
  }

  if (decksIndex.activeDeckId === deckId) {
    const nextId = decksIndex.decks[0].id;
    const res = await switchDeck(nextId);
    return { activeDeck: res.deck };
  }

  saveRegistry();
  return { activeDeck: getActiveDeck() };
}

export async function clearAllDecks({ clearProgress = false } = {}) {
  for (const d of decksIndex.decks) {
    await deleteDeckPayload(d.id);
  }
  decksIndex = { activeDeckId: null, decks: [] };
  saveRegistry();
  activeDb = null;
  lastJsonBytes = 0;
  setActiveDeckId(null);
  if (clearProgress) {
    clearAllDeckProgress();
  }
}

// --- Active Deck Persistence & CRUD ---
async function saveActiveDeckDb(db, metaOverrides = {}) {
  const activeId = getActiveDeckId();
  if (!activeId) throw new Error('目前沒有使用中的題庫。');
  const idx = decksIndex.decks.findIndex((d) => d.id === activeId);
  if (idx === -1) throw new Error('找不到目前題庫的索引資料。');

  const normalized = recomputeStatsAndCategories(db);
  const json = JSON.stringify(normalized);
  const { storageBackend, bytes } = await saveDeckPayload(activeId, json);
  lastJsonBytes = bytes;

  const prevEntry = decksIndex.decks[idx];
  const updatedEntry = buildRegistryEntry({
    id: activeId,
    name: metaOverrides.name || prevEntry.name || normalized.title,
    filename: metaOverrides.filename || prevEntry.filename || 'quiz_db.json',
    normalized,
    origin: metaOverrides.origin || prevEntry.origin || 'edited',
    storageBackend,
  });

  decksIndex.decks[idx] = updatedEntry;
  saveRegistry();
  activeDb = normalized;
  requestPersistentStorage();
  return { db: activeDb, deck: updatedEntry };
}

export function getDb() {
  return activeDb;
}

export function getMeta() {
  return getActiveDeck();
}

export function getEstimatedSizeKB() {
  return Math.max(1, Math.round(lastJsonBytes / 1024));
}

export function getAllQuestions() {
  return activeDb ? activeDb.questions : [];
}

export function getCategories() {
  return activeDb ? activeDb.categories : [];
}

export function getQuestionById(id) {
  if (!activeDb) return null;
  return activeDb.questions.find((q) => q.id === id) || null;
}

export function generateNextQuestionId() {
  if (!activeDb) return 'Q0001';
  let maxNum = 0;
  for (const q of activeDb.questions) {
    const m = /^Q(\d+)$/i.exec(q.id);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n > maxNum) maxNum = n;
    }
  }
  return `Q${String(maxNum + 1).padStart(4, '0')}`;
}

export async function addQuestion(qInput) {
  if (!activeDb) throw new Error('Database not initialized');
  const id = (qInput.id && qInput.id.trim()) || generateNextQuestionId();
  const candidate = {
    ...qInput,
    id,
    source: qInput.source || 'custom',
    source_num: qInput.source_num ?? null,
  };
  const check = validateDatabasePayload({
    ...activeDb,
    questions: [...activeDb.questions, candidate],
  });
  if (!check.ok) throw new Error(check.error);
  await saveActiveDeckDb(check.data, { origin: 'edited' });
  return getQuestionById(id);
}

export async function updateQuestion(id, qInput) {
  if (!activeDb) throw new Error('Database not initialized');
  const idx = activeDb.questions.findIndex((q) => q.id === id);
  if (idx === -1) throw new Error(`找不到題目 ${id}`);

  const updated = {
    ...activeDb.questions[idx],
    ...qInput,
    id,
  };

  const nextQuestions = [...activeDb.questions];
  nextQuestions[idx] = updated;

  const check = validateDatabasePayload({
    ...activeDb,
    questions: nextQuestions,
  });
  if (!check.ok) throw new Error(check.error);
  await saveActiveDeckDb(check.data, { origin: 'edited' });
  return getQuestionById(id);
}

export async function deleteQuestion(id) {
  if (!activeDb) throw new Error('Database not initialized');
  const nextQuestions = activeDb.questions.filter((q) => q.id !== id);
  if (nextQuestions.length === activeDb.questions.length) {
    throw new Error(`找不到題目 ${id}`);
  }
  if (nextQuestions.length === 0) {
    throw new Error('不可刪除最後一題，題庫至少須保留一題。');
  }
  await saveActiveDeckDb(
    { ...activeDb, questions: nextQuestions },
    { origin: 'edited' }
  );
}

export async function importDatabase(rawPayload, mode = 'add', filename = 'quiz_db.json') {
  const check = validateDatabasePayload(rawPayload, filename);
  if (!check.ok) {
    throw new Error(check.error);
  }

  const hasExplicitTitle =
    rawPayload &&
    !Array.isArray(rawPayload) &&
    typeof rawPayload.title === 'string' &&
    rawPayload.title.trim().length > 0;

  if (mode === 'add' || !activeDb || !getActiveDeckId()) {
    const normalized = recomputeStatsAndCategories(check.data);
    const deckId = generateDeckId();
    const deckName = hasExplicitTitle
      ? check.data.title
      : stripJsonExt(filename) || check.data.title || '新題庫';
    const json = JSON.stringify(normalized);
    const { storageBackend, bytes } = await saveDeckPayload(deckId, json);

    const entry = buildRegistryEntry({
      id: deckId,
      name: deckName,
      filename,
      normalized,
      origin: 'uploaded',
      storageBackend,
    });

    decksIndex.decks.push(entry);
    decksIndex.activeDeckId = deckId;
    saveRegistry();

    activeDb = normalized;
    lastJsonBytes = bytes;
    migrateLegacyProgressToDeck(deckId);
    setActiveDeckId(deckId);
    requestPersistentStorage();

    return {
      deck: entry,
      added: normalized.questions.length,
      updated: 0,
      total: activeDb.questions.length,
    };
  }

  if (mode === 'replace') {
    const prevDeck = getActiveDeck();
    const nextName = hasExplicitTitle ? check.data.title : prevDeck?.name || check.data.title;
    const { deck } = await saveActiveDeckDb(check.data, {
      name: nextName,
      filename,
      origin: 'uploaded',
    });
    return {
      deck,
      added: check.data.questions.length,
      updated: 0,
      total: activeDb.questions.length,
    };
  }

  // Merge / Upsert by ID into current deck
  const existingMap = new Map(activeDb.questions.map((q) => [q.id, q]));
  let added = 0;
  let updated = 0;

  for (const incoming of check.data.questions) {
    if (existingMap.has(incoming.id)) {
      updated++;
    } else {
      added++;
    }
    existingMap.set(incoming.id, incoming);
  }

  const catMap = new Map((activeDb.categories || []).map((c) => [c.id, c]));
  for (const c of check.data.categories || []) {
    if (c && c.id && !catMap.has(c.id)) {
      catMap.set(c.id, c);
    }
  }

  const mergedDb = {
    ...activeDb,
    categories: Array.from(catMap.values()),
    questions: Array.from(existingMap.values()),
  };

  const { deck } = await saveActiveDeckDb(mergedDb, { origin: 'edited' });

  return {
    deck,
    added,
    updated,
    total: activeDb.questions.length,
  };
}

export function exportDatabase() {
  if (!activeDb) throw new Error('Database not initialized');
  const activeMeta = getActiveDeck();
  const normalized = recomputeStatsAndCategories(activeDb);
  const yyyymmdd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const slug = sanitizeSlug(activeMeta?.filename || activeMeta?.name || activeDb.title);
  return {
    filename: `${slug}_${yyyymmdd}.json`,
    content: JSON.stringify(normalized, null, 2),
  };
}

export async function exportDeckById(deckId) {
  if (deckId === getActiveDeckId() && activeDb) {
    return exportDatabase();
  }
  const meta = decksIndex.decks.find((d) => d.id === deckId);
  if (!meta) throw new Error('找不到指定的題庫。');
  const rawJson = await loadDeckPayload(deckId, meta.storageBackend);
  if (!rawJson) throw new Error(`無法讀取題庫「${meta.name}」的資料。`);
  const parsed = JSON.parse(rawJson);
  const validated = validateDatabasePayload(parsed, meta.filename);
  if (!validated.ok) throw new Error(validated.error);
  const normalized = recomputeStatsAndCategories(validated.data);
  const yyyymmdd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const slug = sanitizeSlug(meta.filename || meta.name || normalized.title);
  return {
    filename: `${slug}_${yyyymmdd}.json`,
    content: JSON.stringify(normalized, null, 2),
  };
}
