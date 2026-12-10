// js/db.js — Zero-cloud local database persistence (localStorage / IndexedDB), validation, CRUD, import/export

const DB_KEY = 'mtr_quiz_db_v1';
const META_KEY = 'mtr_quiz_db_meta_v1';
const IDB_NAME = 'mtr_quiz_idb';
const IDB_STORE = 'kv';

let activeDb = null;
let activeMeta = null;
let lastJsonBytes = 0;

// --- Persistent Storage Request (iOS Safari / PWA eviction mitigation) ---
async function requestPersistentStorage() {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Ignore if unsupported
  }
}

// --- IndexedDB Fallback Helpers ---
function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is not available'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open IndexedDB'));
  });
}

async function idbGet(key) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readonly');
    const store = tx.objectStore(IDB_STORE);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbSet(key, value) {
  const db = await openIdb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.put(value, key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(key) {
  try {
    const db = await openIdb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.delete(key);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    // Ignore if IDB unavailable
  }
}

function getTodayDateString() {
  return new Date().toISOString().slice(0, 10);
}

export function validateDatabasePayload(raw) {
  let candidate = raw;
  if (Array.isArray(raw)) {
    candidate = {
      schema_version: '1.1.0',
      title: 'MTR 規章溫書題庫 (自訂匯入)',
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
      typeof q.category === 'string' && q.category.trim() ? q.category.trim() : 'Uncategorized';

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

  return {
    ok: true,
    data: {
      schema_version: typeof candidate.schema_version === 'string' ? candidate.schema_version : '1.1.0',
      title: typeof candidate.title === 'string' ? candidate.title : 'MTR 規章溫書題庫 (RSR / SOP / TMO)',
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
      existingCatMap.set(q.category, {
        id: q.category,
        name_zh: q.category,
        name_en: q.category,
        count: 0,
      });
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
    title: db.title || 'MTR 規章溫書題庫 (RSR / SOP / TMO)',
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

// --- Persistence Layer ---
function readMeta() {
  try {
    const raw = localStorage.getItem(META_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

async function saveToStorage(db, metaOverrides = {}) {
  const normalized = recomputeStatsAndCategories(db);
  const json = JSON.stringify(normalized);
  lastJsonBytes = new Blob([json]).size;

  let storageBackend = 'localStorage';
  try {
    localStorage.setItem(DB_KEY, json);
    await idbDelete(DB_KEY);
  } catch {
    storageBackend = 'indexedDB';
    try {
      localStorage.removeItem(DB_KEY);
    } catch {
      // Ignore
    }
    await idbSet(DB_KEY, json);
  }

  const meta = {
    origin: metaOverrides.origin || activeMeta?.origin || 'uploaded',
    updatedAt: new Date().toISOString(),
    filename: metaOverrides.filename || activeMeta?.filename || 'mtr_quiz_db.json',
    storageBackend,
  };

  localStorage.setItem(META_KEY, JSON.stringify(meta));
  activeDb = normalized;
  activeMeta = meta;
  requestPersistentStorage();
  return { db: activeDb, meta: activeMeta };
}

export async function bootDatabase() {
  requestPersistentStorage();
  const meta = readMeta();
  let rawJson = null;

  if (meta?.storageBackend === 'indexedDB') {
    try {
      rawJson = await idbGet(DB_KEY);
    } catch {
      rawJson = null;
    }
  } else {
    try {
      rawJson = localStorage.getItem(DB_KEY);
    } catch {
      rawJson = null;
    }
  }

  if (rawJson) {
    try {
      const parsed = JSON.parse(rawJson);
      const validated = validateDatabasePayload(parsed);
      if (validated.ok) {
        const normalized = recomputeStatsAndCategories(validated.data);
        lastJsonBytes = new Blob([rawJson]).size;
        activeDb = normalized;
        activeMeta = meta || {
          origin: 'uploaded',
          updatedAt: new Date().toISOString(),
          filename: 'mtr_quiz_db.json',
          storageBackend: 'localStorage',
        };
        return { db: activeDb, meta: activeMeta };
      }
    } catch {
      // Corrupt cache -> fall through to empty state
    }
  }

  activeDb = null;
  activeMeta = null;
  lastJsonBytes = 0;
  return { db: null, meta: null };
}

// --- Public Accessors & CRUD ---
export function getDb() {
  return activeDb;
}

export function getMeta() {
  return activeMeta;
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
  await saveToStorage(check.data, { origin: 'edited' });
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
  await saveToStorage(check.data, { origin: 'edited' });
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
  await saveToStorage(
    { ...activeDb, questions: nextQuestions },
    { origin: 'edited' }
  );
}

export async function importDatabase(rawPayload, mode = 'replace', filename = 'custom_db.json') {
  const check = validateDatabasePayload(rawPayload);
  if (!check.ok) {
    throw new Error(check.error);
  }

  if (mode === 'replace' || !activeDb) {
    await saveToStorage(check.data, {
      origin: 'uploaded',
      filename,
    });
    return {
      added: check.data.questions.length,
      updated: 0,
      total: activeDb.questions.length,
    };
  }

  // Merge / Upsert by ID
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

  await saveToStorage(mergedDb, {
    origin: 'uploaded',
    filename,
  });

  return {
    added,
    updated,
    total: activeDb.questions.length,
  };
}

export function exportDatabase() {
  if (!activeDb) throw new Error('Database not initialized');
  const normalized = recomputeStatsAndCategories(activeDb);
  const yyyymmdd = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return {
    filename: `mtr_quiz_db_${yyyymmdd}.json`,
    content: JSON.stringify(normalized, null, 2),
  };
}

export async function clearLocalDatabase() {
  try {
    localStorage.removeItem(DB_KEY);
    localStorage.removeItem(META_KEY);
  } catch {
    // Ignore
  }
  await idbDelete(DB_KEY);
  activeDb = null;
  activeMeta = null;
  lastJsonBytes = 0;
}
