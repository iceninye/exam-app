// js/db_ui.js — DB Manager UI & Question Editor Modal

import {
  getDb,
  getMeta,
  getCategories,
  getAllQuestions,
  getQuestionById,
  getEstimatedSizeKB,
  generateNextQuestionId,
  addQuestion,
  updateQuestion,
  deleteQuestion,
  importDatabase,
  exportDatabase,
  clearLocalDatabase,
} from './db.js';
import { escapeHtml, openModal, closeModal, showToast } from './ui.js';

const PAGE_SIZE = 30;
const ROMAN_KEYS = ['i', 'ii', 'iii', 'iv'];

function downloadJson(filename, content) {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function openQuestionEditorModal({ questionId = null, onSaved }) {
  const isEdit = Boolean(questionId);
  const canonical = isEdit ? getQuestionById(questionId) : null;
  if (isEdit && !canonical) {
    showToast(`找不到題目 ${questionId}`);
    return;
  }

  const nextId = isEdit ? canonical.id : generateNextQuestionId();
  const categories = getCategories();
  const initialStatements = isEdit
    ? (canonical.statements || []).map((s) => ({ ...s }))
    : [];

  let workingStatements = [...initialStatements];

  const catOptionsHtml = categories
    .map(
      (c) =>
        `<option value="${escapeHtml(c.id)}" ${
          (isEdit ? canonical.category : categories[0]?.id) === c.id ? 'selected' : ''
        }>${escapeHtml(c.name_zh)} (${escapeHtml(c.id)})</option>`
    )
    .join('');

  const bodyHtml = `
    <div id="qe-error" class="error-banner hidden"></div>
    <div class="form-grid-2">
      <div class="form-row">
        <label class="form-label" for="qe-id">題目 ID</label>
        <input id="qe-id" class="form-input" value="${escapeHtml(nextId)}" ${isEdit ? 'readonly' : ''} />
      </div>
      <div class="form-row">
        <label class="form-label" for="qe-tier">難度層級 (Tier)</label>
        <select id="qe-tier" class="form-select">
          <option value="core" ${(isEdit ? canonical.tier : 'extended') === 'core' ? 'selected' : ''}>core (必考核心)</option>
          <option value="extended" ${(isEdit ? canonical.tier : 'extended') === 'extended' ? 'selected' : ''}>extended (延伸題庫)</option>
        </select>
      </div>
      <div class="form-row">
        <label class="form-label" for="qe-category">分類 (Category)</label>
        <select id="qe-category" class="form-select">
          ${catOptionsHtml}
          <option value="__new__">+ 新增自訂分類...</option>
        </select>
        <input id="qe-category-new" class="form-input hidden" placeholder="輸入新分類 ID (例如 RSR-K-Custom)" />
      </div>
      <div class="form-row">
        <label class="form-label" for="qe-source">來源 (Source)</label>
        <select id="qe-source" class="form-select">
          ${['official', 'real_test', 'mock_a', 'mock_b', 'mock_c', 'custom']
            .map(
              (src) =>
                `<option value="${src}" ${(isEdit ? canonical.source : 'custom') === src ? 'selected' : ''}>${src}</option>`
            )
            .join('')}
        </select>
      </div>
    </div>

    <div class="form-row">
      <label class="form-label" for="qe-question">題幹 (Question)</label>
      <textarea id="qe-question" class="form-textarea" rows="3">${escapeHtml(isEdit ? canonical.question : '')}</textarea>
    </div>

    <div class="form-row">
      <div style="display:flex;justify-content:space-between;align-items:center;">
        <label class="form-label">組合陳述句 Statements（非空時自動設為 combination）</label>
        <button type="button" id="qe-add-stmt" class="btn-secondary" style="padding:4px 10px;font-size:0.8rem;">➕ 新增陳述句</button>
      </div>
      <div id="qe-stmts-container" style="display:flex;flex-direction:column;gap:6px;"></div>
    </div>

    <div class="form-grid-2">
      ${['A', 'B', 'C', 'D']
        .map(
          (letter) => `
        <div class="form-row">
          <label class="form-label" for="qe-opt-${letter}">選項 ${letter}</label>
          <input id="qe-opt-${letter}" class="form-input" value="${escapeHtml(isEdit ? canonical.options[letter] : '')}" />
        </div>
      `
        )
        .join('')}
    </div>

    <div class="form-grid-2">
      <div class="form-row">
        <label class="form-label" for="qe-answer">標準答案 (Canonical Answer)</label>
        <select id="qe-answer" class="form-select">
          ${['A', 'B', 'C', 'D']
            .map(
              (letter) =>
                `<option value="${letter}" ${(isEdit ? canonical.answer : 'A') === letter ? 'selected' : ''}>${letter}</option>`
            )
            .join('')}
        </select>
      </div>
      <div class="form-row">
        <label class="form-label" for="qe-refs">規章出處 Refs（以逗號分隔）</label>
        <input id="qe-refs" class="form-input" placeholder="例如：RSR C9.2.1, SOP 3.1" value="${escapeHtml(
          isEdit ? (canonical.refs || []).join(', ') : ''
        )}" />
      </div>
    </div>

    <div class="form-row">
      <label class="form-label" for="qe-explanation">註解 Explanation（支援 **粗體**）</label>
      <textarea id="qe-explanation" class="form-textarea" rows="3">${escapeHtml(isEdit ? canonical.explanation : '')}</textarea>
    </div>
  `;

  const footerHtml = `
    <button type="button" class="btn-secondary" id="qe-cancel">取消</button>
    <button type="button" class="btn-primary" id="qe-save">💾 儲存題目</button>
  `;

  openModal({
    title: isEdit ? `✏️ 編輯題目 ${canonical.id}` : '➕ 新增題目',
    bodyHtml,
    footerHtml,
    onMount(root) {
      root.querySelector('.modal-panel')?.classList.add('modal-panel--wide');

      const stmtsContainer = root.querySelector('#qe-stmts-container');
      const renderStatements = () => {
        if (workingStatements.length === 0) {
          stmtsContainer.innerHTML = `<span style="font-size:0.8rem;color:var(--text-muted);">（單選題無需陳述句）</span>`;
          return;
        }
        stmtsContainer.innerHTML = workingStatements
          .map(
            (st, idx) => `
          <div class="stmt-edit-row">
            <span style="min-width:30px;color:var(--gold-bright);font-weight:700;">(${escapeHtml(st.key)})</span>
            <input class="form-input qe-stmt-input" data-idx="${idx}" value="${escapeHtml(st.text)}" />
            <button type="button" class="btn-danger qe-stmt-del" data-idx="${idx}" style="padding:6px 10px;">✕</button>
          </div>
        `
          )
          .join('');

        stmtsContainer.querySelectorAll('.qe-stmt-input').forEach((inp) => {
          inp.addEventListener('input', (e) => {
            workingStatements[Number(e.target.dataset.idx)].text = e.target.value;
          });
        });
        stmtsContainer.querySelectorAll('.qe-stmt-del').forEach((btn) => {
          btn.addEventListener('click', () => {
            workingStatements.splice(Number(btn.dataset.idx), 1);
            workingStatements = workingStatements.map((s, i) => ({
              key: ROMAN_KEYS[i] || String(i + 1),
              text: s.text,
            }));
            renderStatements();
          });
        });
      };
      renderStatements();

      root.querySelector('#qe-add-stmt')?.addEventListener('click', () => {
        if (workingStatements.length >= 4) {
          showToast('最多支援 4 項陳述句 (i–iv)');
          return;
        }
        workingStatements.push({
          key: ROMAN_KEYS[workingStatements.length] || String(workingStatements.length + 1),
          text: '',
        });
        renderStatements();
      });

      const catSelect = root.querySelector('#qe-category');
      const catNew = root.querySelector('#qe-category-new');
      catSelect?.addEventListener('change', () => {
        catNew.classList.toggle('hidden', catSelect.value !== '__new__');
      });

      root.querySelector('#qe-cancel')?.addEventListener('click', closeModal);
      root.querySelector('#qe-save')?.addEventListener('click', async () => {
        const errEl = root.querySelector('#qe-error');
        errEl.classList.add('hidden');
        try {
          const categoryVal =
            catSelect.value === '__new__' ? catNew.value.trim() : catSelect.value;
          if (!categoryVal) throw new Error('請選擇或輸入分類 ID。');

          const cleanedStatements = workingStatements
            .map((s, i) => ({ key: ROMAN_KEYS[i] || s.key, text: s.text.trim() }))
            .filter((s) => s.text.length > 0);

          const payload = {
            id: root.querySelector('#qe-id').value.trim(),
            tier: root.querySelector('#qe-tier').value,
            category: categoryVal,
            source: root.querySelector('#qe-source').value,
            question: root.querySelector('#qe-question').value.trim(),
            statements: cleanedStatements,
            options: {
              A: root.querySelector('#qe-opt-A').value.trim(),
              B: root.querySelector('#qe-opt-B').value.trim(),
              C: root.querySelector('#qe-opt-C').value.trim(),
              D: root.querySelector('#qe-opt-D').value.trim(),
            },
            answer: root.querySelector('#qe-answer').value,
            refs: root
              .querySelector('#qe-refs')
              .value.split(',')
              .map((r) => r.trim())
              .filter(Boolean),
            explanation: root.querySelector('#qe-explanation').value,
          };

          const saved = isEdit
            ? await updateQuestion(canonical.id, payload)
            : await addQuestion(payload);

          closeModal();
          showToast(isEdit ? `已更新題目 ${saved.id}` : `已新增題目 ${saved.id}`);
          onSaved?.(saved);
        } catch (err) {
          errEl.textContent = err.message;
          errEl.classList.remove('hidden');
        }
      });
    },
  });
}

export function openDbManagerModal(onDbChanged) {
  let searchQuery = '';
  let filterCategory = 'ALL';
  let filterTier = 'ALL';
  let filterSource = 'ALL';
  let filterRefs = 'ALL';
  let page = 1;

  const originLabelMap = {
    bundled: '預設題庫快取',
    edited: '已本地修改',
    uploaded: '本地匯入',
  };

  const renderManager = () => {
    const db = getDb();
    if (!db) {
      closeModal();
      onDbChanged?.();
      return;
    }
    const meta = getMeta();
    const categories = getCategories();

    const bodyHtml = `
      <div class="db-status-card">
        <div class="db-status-item">狀態：<strong>${escapeHtml(originLabelMap[meta?.origin] || meta?.origin || '本地')}</strong></div>
        <div class="db-status-item">總題數：<strong>${db.stats.total_questions}</strong>（核心 ${db.stats.core_questions} / 延伸 ${db.stats.extended_questions}）</div>
        <div class="db-status-item">條文引用：<strong>有 ${db.stats.with_refs ?? 0}</strong> / <strong>無 ${db.stats.without_refs ?? 0}</strong></div>
        <div class="db-status-item">儲存空間：<strong>${getEstimatedSizeKB()} KB / ${escapeHtml(meta?.storageBackend || 'localStorage')}</strong></div>
      </div>

      <div class="db-toolbar">
        <button type="button" id="db-btn-add" class="btn-primary">➕ 新增題目</button>
        <button type="button" id="db-btn-export" class="btn-secondary">⬇️ 匯出目前題庫 JSON（儲存至手機檔案）</button>
        <button type="button" id="db-btn-clear" class="btn-danger">🗑️ 清空本地題庫</button>
      </div>

      <div id="db-dropzone" class="dropzone">
        <div style="margin-bottom:8px;font-weight:600;color:var(--gold-bright);">📤 上傳 JSON 題庫（支援拖放或選擇檔案）</div>
        <div style="display:flex;gap:12px;justify-content:center;align-items:center;flex-wrap:wrap;margin-bottom:8px;font-size:0.85rem;">
          <label><input type="radio" name="db-import-mode" value="replace" checked /> 覆蓋現有題庫 (Replace All)</label>
          <label><input type="radio" name="db-import-mode" value="merge" /> 按 ID 合併更新 (Merge / Upsert)</label>
        </div>
        <input type="file" id="db-file-input" accept=".json,application/json" style="font-size:0.85rem;" />
        <div id="db-upload-error" class="error-banner hidden" style="margin-top:8px;text-align:left;"></div>
      </div>

      <div class="db-filter-grid" style="grid-template-columns: 2fr 1fr 1fr 1fr 1fr;">
        <input id="db-search" class="form-input" placeholder="搜尋 ID、題目、選項、註解、Ref..." value="${escapeHtml(searchQuery)}" />
        <select id="db-filter-cat" class="form-select">
          <option value="ALL">全部分類</option>
          ${categories.map((c) => `<option value="${escapeHtml(c.id)}" ${filterCategory === c.id ? 'selected' : ''}>${escapeHtml(c.name_zh)}</option>`).join('')}
        </select>
        <select id="db-filter-tier" class="form-select">
          <option value="ALL">全部層級</option>
          <option value="core" ${filterTier === 'core' ? 'selected' : ''}>Core 核心</option>
          <option value="extended" ${filterTier === 'extended' ? 'selected' : ''}>Extended 延伸</option>
        </select>
        <select id="db-filter-source" class="form-select">
          <option value="ALL">全部來源</option>
          ${['official', 'real_test', 'mock_a', 'mock_b', 'mock_c', 'custom']
            .map((s) => `<option value="${s}" ${filterSource === s ? 'selected' : ''}>${s}</option>`)
            .join('')}
        </select>
        <select id="db-filter-refs" class="form-select">
          <option value="ALL" ${filterRefs === 'ALL' ? 'selected' : ''}>全部條文狀態</option>
          <option value="with_refs" ${filterRefs === 'with_refs' ? 'selected' : ''}>有條文引用 (With Refs)</option>
          <option value="without_refs" ${filterRefs === 'without_refs' ? 'selected' : ''}>未標示條文 (No Refs)</option>
        </select>
      </div>

      <div id="db-list-container" class="db-list"></div>
      <div id="db-pagination" class="pagination-bar"></div>
    `;

    openModal({
      title: '🗄️ 題庫管理 (DB Manager)',
      bodyHtml,
      onMount(root) {
        root.querySelector('.modal-panel')?.classList.add('modal-panel--wide');

        const refreshList = () => {
          const all = getAllQuestions();
          const kw = searchQuery.trim().toLowerCase();
          const filtered = all.filter((q) => {
            if (filterCategory !== 'ALL' && q.category !== filterCategory) return false;
            if (filterTier !== 'ALL' && q.tier !== filterTier) return false;
            if (filterSource !== 'ALL' && q.source !== filterSource) return false;
            if (filterRefs === 'with_refs' && (!Array.isArray(q.refs) || q.refs.length === 0)) return false;
            if (filterRefs === 'without_refs' && Array.isArray(q.refs) && q.refs.length > 0) return false;
            if (kw) {
              const hay = [
                q.id,
                q.question,
                q.options.A,
                q.options.B,
                q.options.C,
                q.options.D,
                q.explanation,
                ...(q.refs || []),
              ]
                .join(' ')
                .toLowerCase();
              if (!hay.includes(kw)) return false;
            }
            return true;
          });

          const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
          if (page > totalPages) page = totalPages;
          const start = (page - 1) * PAGE_SIZE;
          const slice = filtered.slice(start, start + PAGE_SIZE);

          const listEl = root.querySelector('#db-list-container');
          if (slice.length === 0) {
            listEl.innerHTML = `<div style="text-align:center;color:var(--text-muted);padding:16px;">沒有符合條件的題目</div>`;
          } else {
            listEl.innerHTML = slice
              .map(
                (q) => `
              <div class="db-row">
                <div class="db-row-main">
                  <div style="display:flex;gap:6px;flex-wrap:wrap;">
                    <span class="meta-badge meta-badge--id">${escapeHtml(q.id)}</span>
                    <span class="meta-badge">${escapeHtml(q.category)}</span>
                    <span class="meta-badge">${escapeHtml(q.tier)}</span>
                    <span class="meta-badge">${escapeHtml(q.source)}</span>
                  </div>
                  <div class="db-row-title">${escapeHtml(q.question)}</div>
                </div>
                <div class="db-row-actions">
                  <button type="button" class="btn-secondary db-row-edit" data-id="${escapeHtml(q.id)}" style="padding:5px 10px;font-size:0.82rem;">✏️ 編輯</button>
                  <button type="button" class="btn-danger db-row-del" data-id="${escapeHtml(q.id)}" style="padding:5px 10px;font-size:0.82rem;">🗑️</button>
                </div>
              </div>
            `
              )
              .join('');

            listEl.querySelectorAll('.db-row-edit').forEach((btn) => {
              btn.addEventListener('click', () => {
                openQuestionEditorModal({
                  questionId: btn.dataset.id,
                  onSaved: () => {
                    onDbChanged?.();
                    renderManager();
                  },
                });
              });
            });

            listEl.querySelectorAll('.db-row-del').forEach((btn) => {
              btn.addEventListener('click', () => {
                const qid = btn.dataset.id;
                openModal({
                  title: '🗑️ 確認刪除題目',
                  bodyHtml: `<p>確定要從本地題庫永久刪除 <strong>${escapeHtml(qid)}</strong> 嗎？此操作不會影響學習進度。</p>`,
                  footerHtml: `
                    <button type="button" class="btn-secondary" id="del-cancel">取消</button>
                    <button type="button" class="btn-danger" id="del-confirm">確認刪除</button>
                  `,
                  onMount(confirmRoot) {
                    confirmRoot.querySelector('#del-cancel')?.addEventListener('click', renderManager);
                    confirmRoot.querySelector('#del-confirm')?.addEventListener('click', async () => {
                      try {
                        await deleteQuestion(qid);
                        showToast(`已刪除 ${qid}`);
                        onDbChanged?.();
                        renderManager();
                      } catch (err) {
                        showToast(err.message);
                      }
                    });
                  },
                });
              });
            });
          }

          const pagEl = root.querySelector('#db-pagination');
          pagEl.innerHTML = `
            <span>共 ${filtered.length} 題（第 ${page} / ${totalPages} 頁）</span>
            <div style="display:flex;gap:6px;">
              <button type="button" id="db-prev-page" class="btn-secondary" style="padding:4px 10px;" ${page <= 1 ? 'disabled' : ''}>◀ 上一頁</button>
              <button type="button" id="db-next-page" class="btn-secondary" style="padding:4px 10px;" ${page >= totalPages ? 'disabled' : ''}>下一頁 ▶</button>
            </div>
          `;
          pagEl.querySelector('#db-prev-page')?.addEventListener('click', () => {
            if (page > 1) {
              page--;
              refreshList();
            }
          });
          pagEl.querySelector('#db-next-page')?.addEventListener('click', () => {
            if (page < totalPages) {
              page++;
              refreshList();
            }
          });
        };

        refreshList();

        // Filter bindings
        root.querySelector('#db-search')?.addEventListener('input', (e) => {
          searchQuery = e.target.value;
          page = 1;
          refreshList();
        });
        root.querySelector('#db-filter-cat')?.addEventListener('change', (e) => {
          filterCategory = e.target.value;
          page = 1;
          refreshList();
        });
        root.querySelector('#db-filter-tier')?.addEventListener('change', (e) => {
          filterTier = e.target.value;
          page = 1;
          refreshList();
        });
        root.querySelector('#db-filter-source')?.addEventListener('change', (e) => {
          filterSource = e.target.value;
          page = 1;
          refreshList();
        });
        root.querySelector('#db-filter-refs')?.addEventListener('change', (e) => {
          filterRefs = e.target.value;
          page = 1;
          refreshList();
        });

        // Add, Export, Clear Local DB
        root.querySelector('#db-btn-add')?.addEventListener('click', () => {
          openQuestionEditorModal({
            questionId: null,
            onSaved: () => {
              onDbChanged?.();
              renderManager();
            },
          });
        });

        root.querySelector('#db-btn-export')?.addEventListener('click', () => {
          const { filename, content } = exportDatabase();
          downloadJson(filename, content);
          showToast(`已匯出 ${filename}`);
        });

        root.querySelector('#db-btn-clear')?.addEventListener('click', () => {
          openModal({
            title: '⚠️ 確認清空本地題庫 (1/2)',
            bodyHtml: `<p>這會清空儲存於本機的題庫資料，並返回「從手機匯入題庫」畫面。<br><strong>您的學習進度、錯題本與收藏將完整保留。</strong></p>`,
            footerHtml: `
              <button type="button" class="btn-secondary" id="clr-cancel-1">取消</button>
              <button type="button" class="btn-danger" id="clr-next-1">繼續</button>
            `,
            onMount(r1) {
              r1.querySelector('#clr-cancel-1')?.addEventListener('click', renderManager);
              r1.querySelector('#clr-next-1')?.addEventListener('click', () => {
                openModal({
                  title: '⚠️ 最終確認清空 (2/2)',
                  bodyHtml: `<p>確定立即清空本地題庫嗎？清空後需重新從手機匯入 JSON 題庫檔。</p>`,
                  footerHtml: `
                    <button type="button" class="btn-secondary" id="clr-cancel-2">取消</button>
                    <button type="button" class="btn-danger" id="clr-confirm-2">確認清空</button>
                  `,
                  onMount(r2) {
                    r2.querySelector('#clr-cancel-2')?.addEventListener('click', renderManager);
                    r2.querySelector('#clr-confirm-2')?.addEventListener('click', async () => {
                      await clearLocalDatabase();
                      closeModal();
                      showToast('已清空本地題庫');
                      onDbChanged?.();
                    });
                  },
                });
              });
            },
          });
        });

        // File upload & drag-drop
        const processFile = async (file) => {
          const errEl = root.querySelector('#db-upload-error');
          errEl.classList.add('hidden');
          try {
            const text = await file.text();
            const parsed = JSON.parse(text);
            const mode = root.querySelector('input[name="db-import-mode"]:checked')?.value || 'replace';
            const res = await importDatabase(parsed, mode, file.name);
            showToast(`匯入成功！新增 ${res.added} 題、更新 ${res.updated} 題（共 ${res.total} 題）`);
            onDbChanged?.();
            renderManager();
          } catch (err) {
            errEl.textContent = `匯入失敗（未覆蓋現有題庫）：${err.message}`;
            errEl.classList.remove('hidden');
          }
        };

        root.querySelector('#db-file-input')?.addEventListener('change', (e) => {
          const file = e.target.files?.[0];
          if (file) processFile(file);
        });

        const dropzone = root.querySelector('#db-dropzone');
        dropzone?.addEventListener('dragover', (e) => {
          e.preventDefault();
          dropzone.classList.add('dropzone--active');
        });
        dropzone?.addEventListener('dragleave', () => {
          dropzone.classList.remove('dropzone--active');
        });
        dropzone?.addEventListener('drop', (e) => {
          e.preventDefault();
          dropzone.classList.remove('dropzone--active');
          const file = e.dataTransfer?.files?.[0];
          if (file) processFile(file);
        });
      },
    });
  };

  renderManager();
}
