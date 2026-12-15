// js/ui.js — DOM rendering for Home, Quiz Stage, Settings, and Modals

import {
  getDb,
  getCategories,
  getAllQuestions,
  importDatabase,
  listDecks,
  getActiveDeckId,
  switchDeck,
} from './db.js';
import {
  getSettings,
  updateSettings,
  isBookmarked,
  toggleBookmark,
  getStreak,
  getWrongBookIds,
  getBookmarkedIds,
  getQuestionStats,
  exportProgress,
  importProgress,
  resetProgress,
} from './store.js';
import { CARD_STATUS } from './engine.js';

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function renderExplanationHtml(text) {
  const escaped = escapeHtml(text || '暫無註解。');
  return escaped
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\n/g, '<br>');
}

let toastTimer = null;
export function showToast(msg) {
  const el = document.getElementById('toast-root');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.classList.add('hidden');
  }, 2600);
}

export function isModalOpen() {
  const root = document.getElementById('modal-root');
  return Boolean(root && !root.classList.contains('hidden'));
}

export function closeModal() {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.classList.add('hidden');
  root.innerHTML = '';
}

export function openModal({ title, bodyHtml, footerHtml = '', onMount = null }) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  root.innerHTML = `
    <div class="modal-panel">
      <div class="modal-header">
        <h2 class="modal-title">${escapeHtml(title)}</h2>
        <button type="button" class="icon-btn" id="modal-close-x" aria-label="關閉">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>
  `;
  root.classList.remove('hidden');
  root.querySelector('#modal-close-x')?.addEventListener('click', closeModal);
  root.onclick = (e) => {
    if (e.target === root) closeModal();
  };
  if (onMount) onMount(root);
}

export function showScreen(name) {
  const screens = ['onboarding', 'home', 'quiz', 'results'];
  for (const s of screens) {
    const el = document.getElementById(`screen-${s}`);
    if (el) el.classList.toggle('hidden', s !== name);
  }
}

export function buildSampleDatabasePayload() {
  return {
    _README: [
      '*** 題庫 JSON 格式說明（匯入時系統會自動忽略 _README 等 _ 開頭說明欄） ***',
      '1. 支援格式：完整物件 { "title": "...", "categories": [...], "questions": [...] } 或純題目陣列 [ {...} ]',
      '2. 題庫名稱：title 欄位（若省略則自動使用匯入檔名）會作為該題庫的顯示名稱',
      '3. 必填欄位：id（題號）、question（題目）、options（含 A/B/C/D）、answer（"A"–"D"）、explanation（註解）',
      '4. 選填欄位：tier（"core" 核心 / "extended" 擴充）、source、source_num、category（分類 ID）、type（"single" / "combination"）、statements（組合題 i–iv 陣列）、refs（參考出處標籤陣列）',
      '5. 排版提示：explanation 支援 **粗體** 標記；組合題請於 statements 填入 i–iv 項目',
    ],
    schema_version: '1.1.0',
    title: '範例題庫（可修改或直接匯入測試）',
    generated_at: new Date().toISOString().slice(0, 10),
    categories: [
      {
        id: 'DEMO-General',
        name_zh: '範例分類：基本概念',
        name_en: 'Demo: General Concepts',
        count: 2,
      },
    ],
    questions: [
      {
        id: 'Q0001',
        tier: 'core',
        source: 'custom',
        source_num: 1,
        category: 'DEMO-General',
        type: 'single',
        question: '在進行日常安全檢查前，工作人員必須首先確認哪一項？',
        statements: [],
        options: {
          A: '已取得有效工作許可及確認環境安全',
          B: '無需通知控制中心即可開始',
          C: '只須口頭通知同事即可',
          D: '待作業完成後再補辦檢查記錄',
        },
        answer: 'A',
        explanation: '進行任何安全檢查或作業前，必須先確認**環境安全**並取得有效授權。',
        refs: ['Unit 1.1'],
      },
      {
        id: 'Q0002',
        tier: 'extended',
        source: 'custom',
        source_num: 2,
        category: 'DEMO-General',
        type: 'combination',
        question: '關於緊急情況下的標準應對步驟，下列哪些陳述正確？',
        statements: [
          { key: 'i', text: '保持冷靜並即時向上級報告位置及狀況' },
          { key: 'ii', text: '優先確保自身及現場人員安全' },
          { key: 'iii', text: '未經確認前可自行切斷所有設備電源' },
          { key: 'iv', text: '按規定記錄事件時間及處理經過' },
        ],
        options: {
          A: 'Only (i) and (ii)',
          B: 'Only (i), (ii) and (iii)',
          C: 'Only (i), (ii) and (iv)',
          D: 'Only (ii), (iii) and (iv)',
        },
        answer: 'C',
        explanation: '應對緊急情況時須即時報告、確保人員安全及做好記錄；切斷電源須按**授權程序**執行，不可擅自操作。',
        refs: ['Unit 2.3'],
      },
    ],
  };
}

export function renderOnboardingScreen(onImported) {
  const el = document.getElementById('screen-onboarding');
  if (!el) return;

  const sampleJsonText = JSON.stringify(buildSampleDatabasePayload(), null, 2);

  el.innerHTML = `
    <div class="onboarding-card">
      <h1 class="onboarding-title">本地題庫模式（資料僅存於本機）</h1>
      <p style="margin:0;color:var(--text-muted);font-size:0.92rem;">
        本程式不含任何雲端題庫，請從手機匯入題庫檔即可開始溫習。
      </p>
      <div class="onboarding-privacy">
        🔒 <strong>私隱與離線保證</strong>：您匯入的題庫 JSON 與所有溫書紀錄只會儲存在本機瀏覽器空間（<code>localStorage</code> / <code>IndexedDB</code>），<strong>絕不會上傳至任何伺服器</strong>，匯入後亦可完全離線使用。
      </div>
      <div id="onboarding-error" class="error-banner hidden" style="text-align:left;"></div>
      <div class="onboarding-actions">
        <label class="btn-primary" style="display:inline-flex;align-items:center;gap:8px;cursor:pointer;font-size:1rem;padding:12px 22px;">
          📂 從手機匯入題庫 JSON
          <input type="file" id="onboarding-file-input" accept=".json,application/json" style="display:none;" />
        </label>
        <button type="button" id="onboarding-download-sample" class="btn-secondary">
          ⬇️ 下載範例 JSON
        </button>
      </div>
    </div>
  `;

  el.querySelector('#onboarding-file-input')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const errEl = el.querySelector('#onboarding-error');
    errEl.classList.add('hidden');
    try {
      const parsed = JSON.parse(await file.text());
      const res = await importDatabase(parsed, 'add', file.name);
      showToast(`已成功匯入「${res.deck.name}」（${res.total} 題）！`);
      onImported?.();
    } catch (err) {
      errEl.textContent = `匯入失敗：${err.message}`;
      errEl.classList.remove('hidden');
    }
  });

  el.querySelector('#onboarding-download-sample')?.addEventListener('click', () => {
    const blob = new Blob([sampleJsonText], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_quiz_db.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('已下載範例 sample_quiz_db.json');
  });
}

export function renderHome(handlers) {
  const db = getDb();
  if (!db) return;

  const decks = listDecks();
  const activeId = getActiveDeckId();
  const switcherEl = document.getElementById('home-deck-switcher');
  if (switcherEl) {
    const optionsHtml = decks
      .map(
        (d) =>
          `<option value="${escapeHtml(d.id)}" ${d.id === activeId ? 'selected' : ''}>${escapeHtml(d.name)} (${d.totalQuestions} 題)</option>`
      )
      .join('');

    switcherEl.innerHTML = `
      <select id="home-deck-select" class="form-select deck-switcher-select" aria-label="切換題庫">
        ${optionsHtml}
      </select>
      <div class="deck-switcher-actions">
        <label class="btn-secondary deck-switcher-btn" style="cursor:pointer;">
          ➕ 匯入新題庫
          <input type="file" id="home-import-new-input" accept=".json,application/json" style="display:none;" />
        </label>
        <button type="button" id="home-open-manager-btn" class="btn-secondary deck-switcher-btn">📂 管理</button>
      </div>
    `;

    switcherEl.querySelector('#home-deck-select')?.addEventListener('change', async (e) => {
      try {
        const res = await switchDeck(e.target.value);
        showToast(`已切換至「${res.deck.name}」`);
        handlers.onDeckChanged?.();
      } catch (err) {
        showToast(`切換失敗：${err.message}`);
      }
    });

    switcherEl.querySelector('#home-import-new-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const parsed = JSON.parse(await file.text());
        const res = await importDatabase(parsed, 'add', file.name);
        showToast(`已匯入新題庫「${res.deck.name}」（${res.total} 題）`);
        handlers.onDeckChanged?.();
      } catch (err) {
        showToast(`匯入失敗：${err.message}`);
      } finally {
        e.target.value = '';
      }
    });

    switcherEl.querySelector('#home-open-manager-btn')?.addEventListener('click', () => {
      handlers.onOpenManager?.();
    });
  }

  const wrongCount = getWrongBookIds().length;
  const bookmarkCount = getBookmarkedIds().length;
  const totalQ = db.stats.total_questions;
  const coreQ = db.stats.core_questions;
  const hasCoreSplit = coreQ > 0 && coreQ < totalQ;
  const hideMastered = Boolean(getSettings().hideMastered);

  const allQuestions = getAllQuestions();
  const isUnmastered = (q) => getQuestionStats(q.id).firstTryRight === 0;
  const unmasteredTotal = hideMastered
    ? allQuestions.filter(isUnmastered).length
    : totalQ;
  const unmasteredCore = hideMastered
    ? allQuestions.filter((q) => q.tier === 'core' && isUnmastered(q)).length
    : coreQ;
  const bookmarkSet = new Set(getBookmarkedIds());
  const unmasteredBookmarks = hideMastered
    ? allQuestions.filter((q) => bookmarkSet.has(q.id) && isUnmastered(q)).length
    : bookmarkCount;

  const statsBar = document.getElementById('home-stats-bar');
  if (statsBar) {
    statsBar.innerHTML = `
      <span class="home-stat-chip">總題數：<strong>${totalQ}</strong></span>
      ${hasCoreSplit ? `<span class="home-stat-chip">核心題：<strong>${coreQ}</strong></span>` : ''}
      <span class="home-stat-chip">錯題本：<strong>${wrongCount}</strong></span>
      <span class="home-stat-chip">收藏：<strong>${bookmarkCount}</strong></span>
      ${hideMastered ? `<span class="home-stat-chip" style="border-color:var(--cyan);color:var(--cyan);">未做啱：<strong>${unmasteredTotal}</strong></span>` : ''}
    `;
  }

  const modesEl = document.getElementById('home-modes');
  if (!modesEl) return;

  const mockPresets = [30, 50, 100].filter((n) => n <= totalQ);
  const mockCountLabel =
    totalQ < 30 ? `最多 ${totalQ} 題` : `${mockPresets.join(' / ')} 題`;

  const modes = [];
  if (hasCoreSplit) {
    modes.push({
      id: 'core',
      title: '🎯 必考核心模式',
      count: hideMastered ? `剩 ${unmasteredCore} / ${coreQ} 題` : `${coreQ} 題`,
      desc: '只溫習標記為 Core 的高頻必考題目',
      disabled: unmasteredCore === 0,
    });
  }

  modes.push(
    {
      id: 'all',
      title: '📚 全套題庫模式',
      count: hideMastered ? `剩 ${unmasteredTotal} / ${totalQ} 題` : `${totalQ} 題`,
      desc: '涵蓋目前題庫全部題目',
      disabled: unmasteredTotal === 0,
    },
    {
      id: 'categories',
      title: '🗂️ 分類專項模式',
      count: `${db.categories.length} 個分類`,
      desc: '自選一個或多個分類集中訓練',
      disabled: db.categories.length === 0 || (hideMastered && unmasteredTotal === 0),
    },
    {
      id: 'mock',
      title: '⏱️ 模擬考試模式',
      count: mockCountLabel,
      desc: '隨機抽題限時測試，附弱項分析報告',
      disabled: totalQ === 0,
    },
    {
      id: 'wrongBook',
      title: '📕 錯題攻堅模式',
      count: `${wrongCount} 題`,
      desc: '重溫曾答錯題目（連續兩次首答正確自動畢業）',
      disabled: wrongCount === 0,
    },
    {
      id: 'bookmarks',
      title: '⭐ 收藏題庫模式',
      count: hideMastered ? `剩 ${unmasteredBookmarks} / ${bookmarkCount} 題` : `${bookmarkCount} 題`,
      desc: '溫習已標記星號收藏的重點題目',
      disabled: unmasteredBookmarks === 0,
    }
  );

  modesEl.innerHTML = modes
    .map(
      (m) => `
      <button type="button" class="mode-card" data-mode="${m.id}" ${m.disabled ? 'disabled' : ''}>
        <div class="mode-card-title">
          <span>${escapeHtml(m.title)}</span>
          <span class="meta-badge">${escapeHtml(m.count)}</span>
        </div>
        <div class="mode-card-desc">${escapeHtml(m.desc)}</div>
      </button>
    `
    )
    .join('');

  modesEl.querySelectorAll('.mode-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onSelectMode(btn.dataset.mode);
    });
  });
}

function getCategoryNameZh(catId) {
  const cat = getCategories().find((c) => c.id === catId);
  return cat ? cat.name_zh : catId;
}

const SOURCE_LABELS = {
  official: '官方題庫',
  real_test: '實戰真題',
  mock_a: '模擬 A',
  mock_b: '模擬 B',
  mock_c: '模擬 C',
  custom: '自訂',
};

export function renderQuizStage(session, handlers) {
  const card = session.card;
  if (!card) return;
  const q = card.question;
  const settings = getSettings();
  const db = getDb();
  const hasCoreSplit =
    (db?.stats?.core_questions ?? 0) > 0 &&
    (db?.stats?.core_questions ?? 0) < (db?.stats?.total_questions ?? 0);

  // Topbar
  document.getElementById('quiz-mode-label').textContent = session.modeLabel;
  document.getElementById('quiz-progress').textContent = `${session.index + 1} / ${session.questions.length}`;
  document.getElementById('quiz-streak').textContent = `🔥 ${getStreak()}`;

  const bmBtn = document.getElementById('btn-quiz-bookmark');
  if (bmBtn) {
    const active = isBookmarked(q.id);
    bmBtn.classList.toggle('icon-btn--active', active);
    bmBtn.textContent = active ? '⭐ 已收藏' : '⭐';
  }

  // Question Meta & Stem
  const metaEl = document.getElementById('question-meta');
  const tierLabel = q.tier === 'core' ? '核心 Core' : '延伸 Extended';
  const srcLabel = SOURCE_LABELS[q.source] || q.source;
  const showSourceBadge = q.source !== 'custom' || q.source_num !== null;

  metaEl.innerHTML = `
    <span class="meta-badge meta-badge--id">${escapeHtml(q.id)}</span>
    <span class="meta-badge">${escapeHtml(getCategoryNameZh(q.category))}</span>
    ${hasCoreSplit ? `<span class="meta-badge ${q.tier === 'core' ? 'meta-badge--core' : ''}">${escapeHtml(tierLabel)}</span>` : ''}
    ${showSourceBadge ? `<span class="meta-badge">${escapeHtml(srcLabel)}${q.source_num !== null && q.source_num !== undefined ? ` #${q.source_num}` : ''}</span>` : ''}
  `;

  document.getElementById('question-stem').textContent = q.question;

  const stmtEl = document.getElementById('statements-list');
  if (Array.isArray(q.statements) && q.statements.length > 0) {
    stmtEl.classList.remove('hidden');
    stmtEl.innerHTML = q.statements
      .map(
        (st) => `
        <li class="statement-item">
          <span class="statement-key">(${escapeHtml(st.key)})</span>
          <span>${escapeHtml(st.text)}</span>
        </li>
      `
      )
      .join('');
  } else {
    stmtEl.classList.add('hidden');
    stmtEl.innerHTML = '';
  }

  // 4 Options Grid (adaptive 2x2 vs 1x4 stack on narrow mobile if any option > 45 chars)
  const optionsGrid = document.getElementById('options-grid');
  const hasLongOption = Object.values(card.displayOptions).some((v) => String(v).length > 45);
  optionsGrid.classList.toggle('options-grid--stack', hasLongOption);

  const isSolved = card.status === CARD_STATUS.SOLVED;
  optionsGrid.innerHTML = ['A', 'B', 'C', 'D']
    .map((letter) => {
      const isWrong = card.wrongTried.has(letter);
      const isCorrect = isSolved && card.selectedCorrect === letter;
      const disabled = isSolved || isWrong;

      let cls = 'option-btn';
      let icon = '';
      if (isWrong) {
        cls += ' option-btn--wrong';
        icon = '<span class="option-status-icon">❌</span>';
      } else if (isCorrect) {
        cls += ' option-btn--correct';
        icon = '<span class="option-status-icon">✅</span>';
      }

      return `
        <button type="button" class="${cls}" data-option="${letter}" ${disabled ? 'disabled' : ''}>
          <span class="option-prefix">◆ ${letter}:</span>
          <span class="option-text">${escapeHtml(card.displayOptions[letter])}</span>
          ${icon}
        </button>
      `;
    })
    .join('');

  optionsGrid.querySelectorAll('.option-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      handlers.onAnswer(btn.dataset.option);
    });
  });

  // Explanation Box
  const expBox = document.getElementById('explanation-box');
  expBox.className = 'explanation-box';

  if (card.status === CARD_STATUS.IDLE) {
    expBox.innerHTML = `<div class="explanation-placeholder">請選擇 A、B、C 或 D 作答（支援鍵盤 A–D / 1–4）</div>`;
    return;
  }

  const isWrongState = card.status === CARD_STATUS.WRONG_TRY;
  expBox.classList.add(isWrongState ? 'explanation-box--wrong' : 'explanation-box--solved');

  const statusText = isWrongState
    ? '❌ 答錯了，可繼續嘗試其他選項或跳至下一題'
    : card.attempts === 1
      ? '✅ 首答正確！'
      : `✅ 答對了！（第 ${card.attempts} 次嘗試）`;

  const deckHasRefs = (db?.stats?.with_refs ?? 0) > 0;
  const refsHtml =
    Array.isArray(q.refs) && q.refs.length > 0
      ? `<div class="refs-row">${q.refs.map((r) => `<span class="ref-pill">📖 ${escapeHtml(r)}</span>`).join('')}</div>`
      : deckHasRefs
        ? `<div class="refs-row"><span class="ref-pill ref-pill--muted">⚠️ 未標示出處</span></div>`
        : '';

  const showFullExplanation = !isWrongState || settings.showExpOnWrong || card.expExpanded;
  const bodyHtml = showFullExplanation
    ? `<div class="explanation-body">${renderExplanationHtml(q.explanation)}</div>`
    : `<div><button type="button" id="btn-expand-exp" class="btn-secondary">點擊展開完整註解</button></div>`;

  const nextLabel = session.hasNext() ? '下一題 ▶' : '查看成績 ▶';

  expBox.innerHTML = `
    <div class="explanation-header">
      <span class="explanation-status ${isWrongState ? 'explanation-status--wrong' : 'explanation-status--solved'}">${statusText}</span>
      ${refsHtml}
    </div>
    ${bodyHtml}
    <div class="explanation-actions">
      <span style="font-size:0.78rem;color:var(--text-muted);">${isWrongState ? '此題已加入錯題本' : '按 Enter / Space 繼續'}</span>
      <button type="button" id="btn-next-question" class="btn-primary">${nextLabel}</button>
    </div>
  `;

  expBox.querySelector('#btn-expand-exp')?.addEventListener('click', () => {
    handlers.onExpandExplanation();
  });
  expBox.querySelector('#btn-next-question')?.addEventListener('click', () => {
    handlers.onNext();
  });
}

export function getOfflineStatusInfo(swReg = null) {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { text: '✈️ 離線運作中', ready: true };
  }
  const hasSw =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.serviceWorker?.controller || swReg?.active);
  if (hasSw) {
    return { text: '✅ 離線模式已就緒', ready: true };
  }
  return { text: '⏳ 離線快取準備中', ready: false };
}

export function openSettingsModal(onChanged, swReg = null) {
  const s = getSettings();
  const offlineInfo = getOfflineStatusInfo(swReg);
  openModal({
    title: '⚙️ 設定與進度備份',
    bodyHtml: `
      <div class="toggle-row">
        <span id="settings-offline-status" style="font-size:0.86rem;font-weight:600;color:var(--cyan);">${escapeHtml(offlineInfo.text)}</span>
        <button type="button" id="btn-check-sw-update" class="btn-secondary" style="padding:5px 10px;font-size:0.82rem;">🔄 檢查程式更新</button>
      </div>
      <div class="toggle-row">
        <label for="set-smart-shuffle">選項智能隨機排列（保留「以上皆是」在 D；含字母參照不洗牌）</label>
        <input id="set-smart-shuffle" type="checkbox" ${s.smartShuffle ? 'checked' : ''} />
      </div>
      <div class="toggle-row">
        <label for="set-show-exp-wrong">答錯時直接顯示完整註解</label>
        <input id="set-show-exp-wrong" type="checkbox" ${s.showExpOnWrong ? 'checked' : ''} />
      </div>
      <div class="toggle-row">
        <label for="set-auto-graduate">錯題本連續兩次首答正確自動畢業</label>
        <input id="set-auto-graduate" type="checkbox" ${s.autoGraduateWrongBook ? 'checked' : ''} />
      </div>
      <div class="toggle-row">
        <label for="set-hide-mastered">曾經做啱嘅題目不再顯示</label>
        <input id="set-hide-mastered" type="checkbox" ${s.hideMastered ? 'checked' : ''} />
      </div>
      <div style="font-size:0.78rem;color:var(--text-muted);margin-top:-6px;padding:0 4px;line-height:1.45;">
        ℹ️ 至少一次首答正確（<code>firstTryRight &gt; 0</code>）的題目會視為已掌握，於「必考核心 / 全套題庫 / 分類專項 / 收藏題庫」中隱藏。
      </div>
      <div class="toggle-row">
        <label for="set-sound">啟用答題音效（Web Audio）</label>
        <input id="set-sound" type="checkbox" ${s.soundEnabled ? 'checked' : ''} />
      </div>

      <hr style="border:none;border-top:1px solid var(--border-subtle);width:100%;margin:4px 0;" />
      <div style="font-weight:700;color:var(--gold-bright);font-size:0.92rem;">💾 學習進度備份與還原（全部題庫進度）</div>
      <div class="db-toolbar">
        <button type="button" id="prog-export" class="btn-secondary">⬇️ 匯出進度 JSON</button>
        <label class="btn-secondary" style="cursor:pointer;">
          ⬆️ 匯入進度 JSON
          <input type="file" id="prog-import" accept=".json,application/json" style="display:none;" />
        </label>
        <button type="button" id="prog-reset" class="btn-danger">🗑️ 清除目前題庫進度</button>
      </div>
    `,
    footerHtml: `<button type="button" class="btn-primary" id="btn-settings-done">完成</button>`,
    onMount(root) {
      root.querySelector('#btn-check-sw-update')?.addEventListener('click', async () => {
        if (!navigator.onLine) {
          showToast('目前處於離線狀態，無法檢查更新');
          return;
        }
        if (!swReg) {
          showToast('此環境未啟用離線 Service Worker');
          return;
        }
        try {
          await swReg.update();
          const installing = swReg.installing || swReg.waiting;
          if (installing) {
            showToast('發現新版本，正在更新...');
            if (swReg.waiting) {
              window.location.reload();
            } else {
              installing.addEventListener('statechange', () => {
                if (installing.state === 'activated') {
                  window.location.reload();
                }
              });
            }
          } else {
            showToast('目前已是最新版本');
          }
        } catch {
          showToast('檢查更新失敗，請稍後再試');
        }
      });
      root.querySelector('#set-smart-shuffle')?.addEventListener('change', (e) => {
        updateSettings({ smartShuffle: e.target.checked });
        onChanged?.();
      });
      root.querySelector('#set-show-exp-wrong')?.addEventListener('change', (e) => {
        updateSettings({ showExpOnWrong: e.target.checked });
        onChanged?.();
      });
      root.querySelector('#set-auto-graduate')?.addEventListener('change', (e) => {
        updateSettings({ autoGraduateWrongBook: e.target.checked });
        onChanged?.();
      });
      root.querySelector('#set-hide-mastered')?.addEventListener('change', (e) => {
        updateSettings({ hideMastered: e.target.checked });
        onChanged?.();
      });
      root.querySelector('#set-sound')?.addEventListener('change', (e) => {
        updateSettings({ soundEnabled: e.target.checked });
        onChanged?.();
      });

      root.querySelector('#prog-export')?.addEventListener('click', () => {
        const { filename, content } = exportProgress();
        const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        URL.revokeObjectURL(url);
        showToast(`已匯出進度 ${filename}`);
      });

      root.querySelector('#prog-import')?.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const parsed = JSON.parse(await file.text());
          importProgress(parsed);
          showToast('學習進度已成功匯入！');
          onChanged?.();
        } catch (err) {
          showToast(`匯入失敗：${err.message}`);
        }
      });

      root.querySelector('#prog-reset')?.addEventListener('click', () => {
        if (window.confirm('確定要清除目前題庫的學習紀錄、錯題本與收藏嗎？（不會影響題庫內容及其他題庫進度）')) {
          resetProgress('current');
          showToast('已清除目前題庫進度');
          onChanged?.();
        }
      });

      root.querySelector('#btn-settings-done')?.addEventListener('click', closeModal);
    },
  });
}

export function openCategorySelectModal(onStart) {
  const categories = getCategories();
  const allQuestions = getAllQuestions();

  const masteryByCat = new Map();
  for (const q of allQuestions) {
    if (!masteryByCat.has(q.category)) masteryByCat.set(q.category, { total: 0, mastered: 0 });
    const entry = masteryByCat.get(q.category);
    entry.total += 1;
    if (getQuestionStats(q.id).firstTryRight > 0) {
      entry.mastered += 1;
    }
  }

  const listHtml = categories
    .map((c) => {
      const m = masteryByCat.get(c.id) || { total: c.count || 0, mastered: 0 };
      const pct = m.total > 0 ? Math.round((m.mastered / m.total) * 100) : 0;
      return `
        <label class="cat-select-item">
          <div style="flex:1;min-width:0;">
            <div style="font-weight:600;font-size:0.92rem;">${escapeHtml(c.name_zh)}</div>
            <div style="font-size:0.78rem;color:var(--text-muted);">${escapeHtml(c.name_en)} · 已掌握 ${m.mastered}/${m.total} (${pct}%)</div>
            <div class="cat-mastery-bar"><div class="cat-mastery-fill" style="width:${pct}%;"></div></div>
          </div>
          <input type="checkbox" class="cat-checkbox" value="${escapeHtml(c.id)}" checked />
        </label>
      `;
    })
    .join('');

  openModal({
    title: '🗂️ 分類專項模式 — 選擇分類',
    bodyHtml: `
      <div class="db-toolbar">
        <button type="button" id="cat-select-all" class="btn-secondary">全選</button>
        <button type="button" id="cat-clear-all" class="btn-secondary">全不選</button>
      </div>
      <div class="cat-select-list">${listHtml}</div>
    `,
    footerHtml: `
      <button type="button" class="btn-secondary" id="cat-cancel">取消</button>
      <button type="button" class="btn-primary" id="cat-start">開始練習 ▶</button>
    `,
    onMount(root) {
      root.querySelector('#cat-select-all')?.addEventListener('click', () => {
        root.querySelectorAll('.cat-checkbox').forEach((cb) => (cb.checked = true));
      });
      root.querySelector('#cat-clear-all')?.addEventListener('click', () => {
        root.querySelectorAll('.cat-checkbox').forEach((cb) => (cb.checked = false));
      });
      root.querySelector('#cat-cancel')?.addEventListener('click', closeModal);
      root.querySelector('#cat-start')?.addEventListener('click', () => {
        const selected = [...root.querySelectorAll('.cat-checkbox')]
          .filter((cb) => cb.checked)
          .map((cb) => cb.value);
        if (selected.length === 0) {
          showToast('請至少選擇一個分類');
          return;
        }
        closeModal();
        onStart(selected);
      });
    },
  });
}

export function openMockConfigModal(onStart) {
  const total = getAllQuestions().length;
  const presetLabels = {
    30: '30 題（標準小測）',
    50: '50 題（進階模擬）',
    100: '100 題（全真模擬）',
  };

  let options = [];
  if (total <= 30) {
    for (const n of [10, 20]) {
      if (n < total) options.push({ value: n, label: `${n} 題`, selected: false });
    }
    options.push({ value: total, label: `${total} 題（全部題目）`, selected: true });
  } else {
    const validPresets = [30, 50, 100].filter((n) => n <= total);
    options = validPresets.map((n) => ({
      value: n,
      label: presetLabels[n] || `${n} 題`,
      selected: n === 30,
    }));
    if (total < 100 && !validPresets.includes(total)) {
      options.push({ value: total, label: `${total} 題（全部題目）`, selected: false });
    }
  }

  const countOptionsHtml = options
    .map(
      (o) =>
        `<option value="${o.value}" ${o.selected ? 'selected' : ''}>${escapeHtml(o.label)}</option>`
    )
    .join('');

  openModal({
    title: '⏱️ 模擬考試設定',
    bodyHtml: `
      ${
        getSettings().hideMastered
          ? `<div style="font-size:0.82rem;color:var(--cyan);background:rgba(56,189,248,0.1);border:1px solid rgba(56,189,248,0.3);border-radius:8px;padding:8px 10px;">ℹ️ 已開啟「曾經做啱嘅題目不再顯示」，模擬考試仍會從全部題庫隨機抽題。</div>`
          : ''
      }
      <div class="form-row">
        <label class="form-label" for="mock-count">題數</label>
        <select id="mock-count" class="form-select">
          ${countOptionsHtml}
        </select>
      </div>
      <div class="form-row">
        <label class="form-label" for="mock-timer">限時倒數（可選）</label>
        <select id="mock-timer" class="form-select">
          <option value="0" selected>不限時</option>
          <option value="900">15 分鐘</option>
          <option value="1800">30 分鐘</option>
          <option value="3600">60 分鐘</option>
        </select>
      </div>
    `,
    footerHtml: `
      <button type="button" class="btn-secondary" id="mock-cancel">取消</button>
      <button type="button" class="btn-primary" id="mock-start">開始模擬考試 ▶</button>
    `,
    onMount(root) {
      root.querySelector('#mock-cancel')?.addEventListener('click', closeModal);
      root.querySelector('#mock-start')?.addEventListener('click', () => {
        const count = Number(root.querySelector('#mock-count').value);
        const timerSeconds = Number(root.querySelector('#mock-timer').value);
        closeModal();
        onStart({ count, timerSeconds });
      });
    },
  });
}

export function renderResultsScreen(summary, { onReviewWrong, onHome }) {
  const el = document.getElementById('screen-results');
  if (!el) return;

  const mins = Math.floor(summary.elapsedSec / 60);
  const secs = summary.elapsedSec % 60;
  const timeStr = `${mins}分${String(secs).padStart(2, '0')}秒`;

  const catRows = summary.byCategory
    .map((c) => {
      const pct = c.total > 0 ? Math.round((c.right / c.total) * 100) : 0;
      const color = pct < 60 ? '#fca5a5' : pct < 85 ? 'var(--gold-bright)' : '#6ee7b7';
      return `
        <div class="results-cat-row">
          <span>${escapeHtml(getCategoryNameZh(c.category))}</span>
          <span style="font-weight:700;color:${color};">${c.right} / ${c.total} (${pct}%)</span>
        </div>
      `;
    })
    .join('');

  el.innerHTML = `
    <div class="results-card">
      <div style="text-align:center;">
        <div class="mode-pill" style="display:inline-block;margin-bottom:6px;">${escapeHtml(summary.modeLabel)}</div>
        <h2 style="margin:0;color:var(--text-main);">練習／模擬成績報告</h2>
      </div>

      <div class="results-score-big">${summary.firstTryRight} / ${summary.total} (${summary.accuracy}%)</div>
      <div style="text-align:center;color:var(--text-muted);font-size:0.9rem;">
        用時：${timeStr} · 錯題數：${summary.wrongCount} 題
      </div>

      <div>
        <div style="font-weight:700;color:var(--cyan);margin-bottom:6px;">📊 分類強弱分析（由最弱排列）</div>
        <div class="results-cat-table">${catRows}</div>
      </div>

      <div style="display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin-top:6px;">
        ${
          summary.wrongIds.length > 0
            ? `<button type="button" id="res-review-wrong" class="btn-primary">📕 一鍵重溫錯題 (${summary.wrongIds.length} 題)</button>`
            : ''
        }
        <button type="button" id="res-go-home" class="btn-secondary">◀ 返回目錄</button>
      </div>
    </div>
  `;

  el.querySelector('#res-review-wrong')?.addEventListener('click', () => {
    onReviewWrong(summary.wrongIds);
  });
  el.querySelector('#res-go-home')?.addEventListener('click', onHome);
}
