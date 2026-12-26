// ==================== 网址导航模块：分类与书签 ====================

function getTopCategories() {
  return state.categories
    .filter((c) => !c.parent_id)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
}

function getSubCategories(topCategoryId) {
  if (!topCategoryId || topCategoryId === 'all') return [];
  const topId = Number(topCategoryId);
  return state.categories
    .filter((c) => c.parent_id === topId)
    .sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
}

function getCategoryFamilyIds(topCategoryId) {
  const topId = Number(topCategoryId);
  const ids = new Set([topId]);
  state.categories.forEach((c) => {
    if (c.parent_id === topId) ids.add(c.id);
  });
  return ids;
}

function renderCategoryPills() {
  if (!elements.categoryPills) return;

  const topCats = getTopCategories();
  if (topCats.length === 0) {
    state.selectedTopCatId = 'all';
    state.selectedSubCatId = 'all';
    elements.categoryPills.innerHTML = '';
    return;
  }

  // 不显示「全部」按钮：若未选中或原选中分类不存在，默认自动选中第一个一级分类
  const hasSelected = topCats.some((c) => String(c.id) === String(state.selectedTopCatId));
  if (!hasSelected || state.selectedTopCatId === 'all') {
    state.selectedTopCatId = topCats[0].id;
    state.selectedSubCatId = 'all';
    chrome.storage.local.set({
      selectedTopCatId: state.selectedTopCatId,
      selectedSubCatId: state.selectedSubCatId,
    });
  }

  let html = '';
  topCats.forEach((cat) => {
    const familyIds = getCategoryFamilyIds(cat.id);
    const count = state.bookmarks.filter((b) => b.category_id && familyIds.has(b.category_id)).length;
    const isActive = String(state.selectedTopCatId) === String(cat.id);

    html += `<button class="pill ${isActive ? 'active' : ''}" data-id="${cat.id}">
      <span>${escapeHtml(cat.name)}</span>
      <span class="text-[10px] opacity-75">(${count})</span>
    </button>`;
  });

  elements.categoryPills.innerHTML = html;

  elements.categoryPills.querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const catId = btn.dataset.id;
      state.selectedTopCatId = Number(catId);
      state.selectedSubCatId = 'all';

      chrome.storage.local.set({
        selectedTopCatId: state.selectedTopCatId,
        selectedSubCatId: state.selectedSubCatId,
      });

      renderCategoryPills();
      renderSubCategoryPills();
      renderBookmarks();
    });
  });
}

function renderSubCategoryPills() {
  if (!elements.subcategoryContainer || !elements.subcategoryPills) return;

  if (state.selectedTopCatId === 'all') {
    elements.subcategoryContainer.classList.add('hidden');
    elements.subcategoryPills.innerHTML = '';
    return;
  }

  const subs = getSubCategories(state.selectedTopCatId);
  if (subs.length === 0) {
    elements.subcategoryContainer.classList.add('hidden');
    elements.subcategoryPills.innerHTML = '';
    return;
  }

  elements.subcategoryContainer.classList.remove('hidden');

  const familyIds = getCategoryFamilyIds(state.selectedTopCatId);
  const totalInTop = state.bookmarks.filter((b) => b.category_id && familyIds.has(b.category_id)).length;

  let html = `<button class="sub-pill ${state.selectedSubCatId === 'all' ? 'active' : ''}" data-subid="all">
    <span>全部子项</span>
    <span class="text-[9px] opacity-75">(${totalInTop})</span>
  </button>`;

  subs.forEach((sub) => {
    const count = state.bookmarks.filter((b) => b.category_id === sub.id).length;
    const isActive = String(state.selectedSubCatId) === String(sub.id);

    html += `<button class="sub-pill ${isActive ? 'active' : ''}" data-subid="${sub.id}">
      <span>${escapeHtml(sub.name)}</span>
      <span class="text-[9px] opacity-75">(${count})</span>
    </button>`;
  });

  elements.subcategoryPills.innerHTML = html;

  elements.subcategoryPills.querySelectorAll('.sub-pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const subId = btn.dataset.subid;
      state.selectedSubCatId = subId === 'all' ? 'all' : Number(subId);

      chrome.storage.local.set({
        selectedSubCatId: state.selectedSubCatId,
      });

      renderSubCategoryPills();
      renderBookmarks();
    });
  });
}

function renderBookmarks() {
  if (!elements.bookmarkList) return;

  const query = state.searchQuery.trim().toLowerCase();

  // 有搜索词时全局搜索所有分类书签；无搜索词时展示当前选中分类
  let allowedCatIds = null;
  if (!query && state.selectedTopCatId !== 'all') {
    if (state.selectedSubCatId !== 'all') {
      allowedCatIds = new Set([Number(state.selectedSubCatId)]);
    } else {
      allowedCatIds = getCategoryFamilyIds(state.selectedTopCatId);
    }
  }

  const filtered = state.bookmarks.filter((bm) => {
    if (allowedCatIds && (!bm.category_id || !allowedCatIds.has(bm.category_id))) {
      return false;
    }
    if (query) {
      const matchTitle = (bm.title || '').toLowerCase().includes(query);
      const matchDesc = (bm.description || '').toLowerCase().includes(query);
      const matchUrl = (bm.url || '').toLowerCase().includes(query);
      if (!matchTitle && !matchDesc && !matchUrl) return false;
    }
    return true;
  });

  if (state.activeModule === 'nav' && elements.statCount) {
    elements.statCount.textContent = filtered.length === state.bookmarks.length
      ? `${state.bookmarks.length}`
      : `${filtered.length}/${state.bookmarks.length}`;
    elements.statCount.title = `共 ${state.bookmarks.length} 个书签 (当前显示 ${filtered.length})`;
  }

  if (filtered.length === 0) {
    elements.bookmarkList.innerHTML = '';
    if (elements.emptyState) elements.emptyState.classList.remove('hidden');
    return;
  }

  if (elements.emptyState) elements.emptyState.classList.add('hidden');

  const catMap = new Map();
  state.categories.forEach((c) => catMap.set(c.id, c.name));

  let html = '';
  const renderList = filtered.slice(0, 100);

  renderList.forEach((bm) => {
    const catName = catMap.get(bm.category_id) || '未归类';
    let iconSrc = bm.favicon || '';
    if (iconSrc && iconSrc.startsWith('/') && !iconSrc.startsWith('//')) {
      iconSrc = `${state.serverUrl}${iconSrc}`;
    } else if (iconSrc && !isSafeHttpUrl(iconSrc) && !/^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(iconSrc)) {
      iconSrc = '';
    }
    if (!iconSrc && bm.url && isSafeHttpUrl(bm.url)) {
      iconSrc = `${state.serverUrl}/api/favicon?url=${encodeURIComponent(bm.url)}`;
    }
    if (!iconSrc) iconSrc = 'icons/icon16.png';

    const safeBmUrl = toSafeHttpUrl(bm.url);
    html += `
      <div class="bookmark-card" data-url="${escapeHtml(safeBmUrl)}" title="${escapeHtml(bm.title)}\n${escapeHtml(safeBmUrl || bm.url)}">
        <div class="bm-icon-wrapper">
          <img class="bm-icon" src="${escapeHtml(iconSrc)}" loading="lazy" alt="" />
        </div>
        <div class="bm-main">
          <div class="bm-title-row">
            <span class="bm-title">${escapeHtml(bm.title || '无标题')}</span>
            <span class="bm-tag">${escapeHtml(catName)}</span>
            ${bm.is_private ? '<span class="bm-private-badge" title="私密书签">🔒</span>' : ''}
          </div>
          <span class="bm-desc">${escapeHtml(bm.description || bm.url)}</span>
        </div>
        <div class="bm-actions">
          <button class="action-btn btn-edit-bm" title="编辑书签" data-id="${Number(bm.id) || 0}">
            <svg class="icon-sm" viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
          </button>
          <button class="action-btn btn-copy" title="复制链接" data-copy="${escapeHtml(safeBmUrl)}">
            <svg class="icon-sm" viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
          </button>
          <button class="action-btn btn-open" title="在新标签页打开" data-open="${escapeHtml(safeBmUrl)}">
            <svg class="icon-sm" viewBox="0 0 24 24"><path d="M19 19H5V5h7V3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14c1.1 0 2-.9 2-2v-7h-2v7zM14 3v2h3.59l-9.83 9.83 1.41 1.41L19 6.41V10h2V3h-7z"/></svg>
          </button>
        </div>
      </div>
    `;
  });

  if (filtered.length > 100) {
    html += `<div class="text-center py-2 text-[10px] text-muted-foreground">余下 ${filtered.length - 100} 条请在上方输入关键词搜索</div>`;
  }

  elements.bookmarkList.innerHTML = html;

  elements.bookmarkList.querySelectorAll('.bm-icon').forEach((img) => {
    img.addEventListener('error', () => {
      if (!img.dataset.fallback) {
        img.dataset.fallback = '1';
        img.src = 'icons/icon16.png';
      }
    });
  });

  elements.bookmarkList.querySelectorAll('.bookmark-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.action-btn')) return;
      const url = card.dataset.url;
      if (isSafeHttpUrl(url)) chrome.tabs.create({ url });
    });
  });

  elements.bookmarkList.querySelectorAll('.btn-edit-bm').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const bmId = Number(btn.dataset.id);
      const target = state.bookmarks.find((b) => b.id === bmId);
      if (target) openAddBookmarkView(target, true);
    });
  });

  elements.bookmarkList.querySelectorAll('.btn-copy').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const text = btn.dataset.copy;
      if (text) {
        navigator.clipboard.writeText(text).then(() => {
          showToast('已复制网址到剪贴板');
        }).catch(() => {
          showToast('复制失败，请手动复制');
        });
      }
    });
  });

  elements.bookmarkList.querySelectorAll('.btn-open').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const url = btn.dataset.open;
      if (isSafeHttpUrl(url)) chrome.tabs.create({ url });
    });
  });
}

// ==================== 在线笔记模块 ====================

function renderNoteCategoryPills() {
  if (!elements.noteCategoryPills) return;
  const totalCount = state.notes.length;
  const uncatCount = state.notes.filter((n) => !n.category_id).length;

  let cur = String(state.selectedNoteCatId || 'all');
  if (
    cur !== 'all' &&
    cur !== 'uncategorized' &&
    !state.noteCategories.some((c) => String(c.id) === cur)
  ) {
    cur = 'all';
    state.selectedNoteCatId = 'all';
  }

  let html = `<button class="pill ${cur === 'all' ? 'active' : ''}" data-id="all">全部 (${totalCount})</button>`;
  state.noteCategories.forEach((cat) => {
    const count = state.notes.filter((n) => Number(n.category_id) === Number(cat.id)).length;
    const isActive = cur === String(cat.id);
    html += `<button class="pill ${isActive ? 'active' : ''}" data-id="${escapeHtml(String(cat.id))}">
      ${cat.icon && isEmoji(cat.icon) ? `<span class="pill-emoji">${escapeHtml(cat.icon)}</span>` : ''}
      <span>${escapeHtml(cat.name)} (${count})</span>
    </button>`;
  });
  if (uncatCount > 0) {
    html += `<button class="pill ${cur === 'uncategorized' ? 'active' : ''}" data-id="uncategorized">未分类 (${uncatCount})</button>`;
  }

  elements.noteCategoryPills.innerHTML = html;

  elements.noteCategoryPills.querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      const cid = btn.dataset.id || 'all';
      state.selectedNoteCatId = cid === 'all' || cid === 'uncategorized' ? cid : Number(cid);
      Promise.resolve(chrome.storage.local.set({ selectedNoteCatId: state.selectedNoteCatId })).catch(() => {});
      renderNoteCategoryPills();
      renderNotes();
    });
  });
}

function renderNotes() {
  if (!elements.notesList) return;

  const query = state.notesSearchQuery.trim().toLowerCase();
  const catFilter = String(state.selectedNoteCatId || 'all');
  const noteCatMap = new Map(state.noteCategories.map((c) => [Number(c.id), c.name]));

  const filtered = state.notes.filter((note) => {
    if (catFilter === 'uncategorized') {
      if (note.category_id) return false;
    } else if (catFilter !== 'all') {
      if (Number(note.category_id) !== Number(catFilter)) return false;
    }
    if (!query) return true;
    const matchTitle = (note.title || '').toLowerCase().includes(query);
    const matchContent = (note.content || '').toLowerCase().includes(query);
    const matchCat = note.category_id && noteCatMap.get(Number(note.category_id))
      ? String(noteCatMap.get(Number(note.category_id))).toLowerCase().includes(query)
      : false;
    const matchTags = Array.isArray(note.tags) ? note.tags.some(t => String(t).toLowerCase().includes(query)) : false;
    return matchTitle || matchContent || matchCat || matchTags;
  });

  if (state.activeModule === 'notes' && elements.statCount) {
    elements.statCount.textContent = filtered.length === state.notes.length
      ? `${state.notes.length}`
      : `${filtered.length}/${state.notes.length}`;
    elements.statCount.title = `共 ${state.notes.length} 篇笔记 (当前显示 ${filtered.length})`;
  }

  if (filtered.length === 0) {
    elements.notesList.innerHTML = '';
    if (elements.notesEmptyState) elements.notesEmptyState.classList.remove('hidden');
    return;
  }

  if (elements.notesEmptyState) elements.notesEmptyState.classList.add('hidden');

  let html = '';
  filtered.forEach((note) => {
    const tags = Array.isArray(note.tags) ? note.tags : [];
    const dateStr = note.updated_at ? new Date(note.updated_at).toLocaleDateString() : '';
    const cleanSnippet = (note.content || '').replace(/[#*`~>[\]]/g, '').trim().slice(0, 90);
    const catName = note.category_id ? noteCatMap.get(Number(note.category_id)) : '';

    html += `
      <div class="note-card" data-note-id="${note.id}">
        <div class="note-header-row">
          <div class="note-title-wrap">
            ${note.is_pinned ? '<span class="note-pin-badge" title="置顶笔记">📌</span>' : ''}
            <span class="note-title">${escapeHtml(note.title || '无标题笔记')}</span>
          </div>
          <span class="note-date">${escapeHtml(dateStr)}</span>
        </div>
        <p class="note-snippet">${escapeHtml(cleanSnippet || '暂无详细内容...')}</p>
        <div class="note-footer-row">
          <div class="note-tags-list">
            ${catName ? `<span class="note-cat-badge">${escapeHtml(catName)}</span>` : ''}
            ${tags.map(t => `<span class="note-tag">#${escapeHtml(t)}</span>`).join('')}
          </div>
          <div class="note-actions">
            <button class="action-btn btn-edit-note" title="编辑笔记" data-id="${note.id}">
              <svg class="icon-sm" viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
            </button>
            <button class="action-btn btn-copy-note" title="复制正文" data-id="${note.id}">
              <svg class="icon-sm" viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  });

  elements.notesList.innerHTML = html;

  elements.notesList.querySelectorAll('.note-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('.action-btn')) return;
      const noteId = card.dataset.noteId;
      openNoteEditView(Number(noteId));
    });
  });

  elements.notesList.querySelectorAll('.btn-edit-note').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const noteId = btn.dataset.id;
      openNoteEditView(Number(noteId));
    });
  });

  elements.notesList.querySelectorAll('.btn-copy-note').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const noteId = Number(btn.dataset.id);
      const target = state.notes.find(n => n.id === noteId);
      if (target && target.content) {
        navigator.clipboard.writeText(target.content).then(() => {
          showToast('已复制笔记正文');
        }).catch(() => {
          showToast('复制失败，请手动复制');
        });
      }
    });
  });
}

function openNoteEditView(noteId = null) {
  state.editingNoteId = noteId;
  switchView('noteEdit');
  if (elements.noteEditAlert) elements.noteEditAlert.classList.add('hidden');

  renderNoteCategoryOptions(noteId);

  if (noteId) {
    if (elements.noteEditHeaderTitle) elements.noteEditHeaderTitle.textContent = '编辑笔记';
    setSubmitButtonLabel(elements.btnSubmitNote, '更新笔记');
    const note = state.notes.find(n => n.id === noteId);
    if (note) {
      if (elements.noteTitleInput) elements.noteTitleInput.value = note.title || '';
      if (elements.noteTagsInput) elements.noteTagsInput.value = Array.isArray(note.tags) ? note.tags.join(', ') : '';
      if (elements.noteContentInput) elements.noteContentInput.value = note.content || '';
      if (elements.notePinnedInput) elements.notePinnedInput.checked = !!note.is_pinned;
      if (elements.noteCategoryInput && note.category_id) {
        elements.noteCategoryInput.value = String(note.category_id);
      }
    }
  } else {
    if (elements.noteEditHeaderTitle) elements.noteEditHeaderTitle.textContent = '新建笔记';
    setSubmitButtonLabel(elements.btnSubmitNote, '保存笔记');
    if (elements.noteTitleInput) elements.noteTitleInput.value = '';
    if (elements.noteTagsInput) elements.noteTagsInput.value = '';
    if (elements.noteContentInput) elements.noteContentInput.value = '';
    if (elements.notePinnedInput) elements.notePinnedInput.checked = false;
    if (elements.noteCategoryInput) elements.noteCategoryInput.value = '';
  }

  scheduleDraftSave(true);

  setTimeout(() => {
    if (elements.noteTitleInput) elements.noteTitleInput.focus();
  }, 80);
}

function restoreNoteEditDraft(draft) {
  if (!draft || typeof draft !== 'object') return;
  const noteId = draft.editingNoteId ? Number(draft.editingNoteId) : null;
  state.editingNoteId = noteId;
  switchView('noteEdit');
  if (elements.noteEditAlert) elements.noteEditAlert.classList.add('hidden');

  renderNoteCategoryOptions(noteId);

  if (elements.noteEditHeaderTitle) {
    elements.noteEditHeaderTitle.textContent = noteId ? '编辑笔记' : '新建笔记';
  }
  setSubmitButtonLabel(elements.btnSubmitNote, noteId ? '更新笔记' : '保存笔记');

  if (elements.noteTitleInput) elements.noteTitleInput.value = draft.title || '';
  if (elements.noteTagsInput) elements.noteTagsInput.value = draft.tags || '';
  if (elements.noteContentInput) elements.noteContentInput.value = draft.content || '';
  if (elements.notePinnedInput) elements.notePinnedInput.checked = !!draft.isPinned;
  const noteCatVal = draft.categoryId != null ? String(draft.categoryId) : '';
  draftState.pendingNoteCategoryId = noteCatVal;
  if (elements.noteCategoryInput) {
    elements.noteCategoryInput.value = noteCatVal;
    if (elements.noteCategoryInput.value) draftState.pendingNoteCategoryId = '';
  }
}

function renderNoteCategoryOptions(noteId) {
  if (!elements.noteCategoryInput) return;
  let options = '<option value="">默认分类 (未归类)</option>';
  if (Array.isArray(state.noteCategories)) {
    state.noteCategories.forEach((cat) => {
      options += `<option value="${cat.id}">📁 ${escapeHtml(cat.name)}</option>`;
    });
  }
  elements.noteCategoryInput.innerHTML = options;
}

function insertMarkdownToEditor(type) {
  const textarea = elements.noteContentInput;
  if (!textarea) return;

  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const val = textarea.value;
  const selected = val.substring(start, end);

  let replacement = '';
  let cursorOffset = 0;

  switch (type) {
    case 'bold':
      replacement = `**${selected || '粗体文字'}**`;
      cursorOffset = selected ? replacement.length : 2;
      break;
    case 'italic':
      replacement = `*${selected || '斜体文字'}*`;
      cursorOffset = selected ? replacement.length : 1;
      break;
    case 'heading':
      replacement = `\n### ${selected || '标题'}\n`;
      cursorOffset = replacement.length;
      break;
    case 'code':
      replacement = `\n\`\`\`\n${selected || '代码内容'}\n\`\`\`\n`;
      cursorOffset = replacement.length;
      break;
    case 'quote':
      replacement = `\n> ${selected || '引用内容'}\n`;
      cursorOffset = replacement.length;
      break;
    case 'list':
      replacement = `\n- ${selected || '列表项'}\n`;
      cursorOffset = replacement.length;
      break;
    case 'task':
      replacement = `\n- [ ] ${selected || '待办清单'}\n`;
      cursorOffset = replacement.length;
      break;
    case 'link':
      replacement = `[${selected || '链接说明'}](https://)`;
      cursorOffset = replacement.length;
      break;
  }

  textarea.value = val.substring(0, start) + replacement + val.substring(end);
  textarea.focus();
  textarea.setSelectionRange(start + cursorOffset, start + cursorOffset);
  scheduleDraftSave(true);
}

// AI 智能分析笔记正文生成标题与标签
let aiChatAbortController = null;
let aiNoteMetaAbortController = null;
let aiNoteSummaryAbortController = null;

function abortActiveAiStreams() {
  if (aiChatAbortController) {
    try { aiChatAbortController.abort(); } catch {}
    aiChatAbortController = null;
  }
  if (aiNoteMetaAbortController) {
    try { aiNoteMetaAbortController.abort(); } catch {}
    aiNoteMetaAbortController = null;
  }
  if (aiNoteSummaryAbortController) {
    try { aiNoteSummaryAbortController.abort(); } catch {}
    aiNoteSummaryAbortController = null;
  }
}

async function handleAiGenerateNoteMeta() {
  const content = elements.noteContentInput ? elements.noteContentInput.value.trim() : '';
  if (!content) {
    showToast('请先输入或剪藏笔记正文，再使用 AI 生成标题与标签');
    return;
  }

  if (aiNoteMetaAbortController) {
    try { aiNoteMetaAbortController.abort(); } catch {}
  }
  const ctrl = new AbortController();
  aiNoteMetaAbortController = ctrl;
  const timeoutTimer = setTimeout(() => ctrl.abort(), 45000);

  const btn = elements.btnAiGenerateNoteMeta;
  setButtonLoading(btn, true, 'AI 分析中...');

  try {
    const prompt = `你是一个知识管理助手。请根据以下笔记正文内容，提炼生成一个精准简洁的笔记标题（15字以内）和2至4个最相关的分类标签。
请严格仅以纯 JSON 格式输出，不要包含任何 Markdown 语法标记或前缀后缀：
{"title": "精炼标题", "tags": ["标签1", "标签2"]}

笔记正文：
${content.slice(0, 2500)}`;

    const response = await fetch(`${state.serverUrl}/api/ai/chat`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${state.token}`,
      },
      body: JSON.stringify({
        message: prompt,
        stream: true,
        is_private: true,
        model: state.selectedAiModel || (state.aiSettings && (state.aiSettings.writing_model || state.aiSettings.model)) || undefined,
      }),
      signal: ctrl.signal,
    });

    if (response.status === 401) {
      showToast('登录已过期，请重新登录');
      Promise.resolve(handleLogout()).catch(() => {});
      return;
    }
    if (!response.ok || !response.body) {
      throw new Error(`请求失败 (${response.status})`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullOutput = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.replace(/^data:\s*/, '');
        if (dataStr === '[DONE]') break;
        try {
          const parsed = JSON.parse(dataStr);
          if (parsed.text) fullOutput += parsed.text;
        } catch {}
      }
    }

    const match = fullOutput.match(/\{[\s\S]*\}/);
    if (match) {
      const result = JSON.parse(match[0]);
      if (result.title && elements.noteTitleInput) {
        elements.noteTitleInput.value = result.title;
      }
      if (Array.isArray(result.tags) && elements.noteTagsInput) {
        elements.noteTagsInput.value = result.tags.join(', ');
      }
      scheduleDraftSave(true);
      showToast('✨ AI 已成功提炼标题与标签');
    } else {
      throw new Error('未能提取结构化数据');
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    if (err && err.message && /Failed to fetch|NetworkError/i.test(err.message)) {
      const hasPerm = await checkServerOriginPermission();
      showToast(hasPerm ? 'AI 请求网络异常，请检查服务端连接' : '缺少服务端域名权限，请点击顶部「重新授权」');
      return;
    }
    showToast(`AI 生成提示: ${err.message || '请手动输入标题'}`);
  } finally {
    clearTimeout(timeoutTimer);
    if (aiNoteMetaAbortController === ctrl) aiNoteMetaAbortController = null;
    setButtonLoading(btn, false, 'AI 生成标题/标签');
  }
}

// 获取当前浏览器中用户正在查看的真实活动标签页 (排除扩展自身页面)
async function getActiveWebTab() {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (tab && tab.url && !tab.url.startsWith('chrome-extension://')) {
      return tab;
    }
  } catch (e) {}

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (tab && tab.url && !tab.url.startsWith('chrome-extension://')) {
      return tab;
    }
  } catch (e) {}

  try {
    const tabs = await chrome.tabs.query({ active: true });
    const webTab = tabs.find((t) => t.url && !t.url.startsWith('chrome-extension://'));
    if (webTab) return webTab;
  } catch (e) {}

  return state.activeTab;
}

// 网页智能剪藏 (支持划选截取、论坛帖子正文与主流博客文章提取)
async function handleQuickClipNote() {
  const tab = await getActiveWebTab();

  if (!tab || !tab.id) {
    openNoteEditView();
    showToast('未能定位网页，已开启空白笔记');
    return;
  }

  // 内部系统页面防护
  if (/^(chrome|edge|about|devtools):/i.test(tab.url || '')) {
    openNoteEditView();
    if (elements.noteTitleInput) elements.noteTitleInput.value = tab.title || '网页笔记';
    if (elements.noteContentInput) {
      elements.noteContentInput.value = `> 来源网页: [${tab.title || tab.url}](${tab.url})\n\n> (浏览器系统内部页面受安全策略限制无法读取正文，可在下方直接记录笔记)`;
    }
    scheduleDraftSave(true);
    showToast('系统内部页面已载入网址，请直接记录');
    return;
  }

  showToast('正在智能抓取网页正文内容...');

  let extractedContent = '';

  // 1. 优先通过已注入的 content.js 进行提取
  try {
    const response = await new Promise((resolve) => {
      chrome.tabs.sendMessage(tab.id, { action: 'CLIP_PAGE_CONTENT' }, (res) => {
        if (chrome.runtime.lastError || !res) {
          resolve(null);
        } else {
          resolve(res);
        }
      });
    });
    if (response && response.success && response.data && response.data.content) {
      extractedContent = response.data.content.trim();
    }
  } catch (e) {}

  // 2. 备用方案：若 content.js 未就绪，通过 scripting.executeScript 动态注入提取
  if (!extractedContent) {
    try {
      const [result] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        func: () => {
          // 2.1 检查用户划选文本
          const sel = window.getSelection ? window.getSelection().toString().trim() : '';
          if (sel && sel.length > 5) return sel;

          // 2.2 匹配主流文章与论坛帖子容器 (包含 NodeSeek, V2EX 等论坛和主流博客)
          const selectors = [
            '.post-content', '.post-message', '.topic-content',
            'article', '.article-content', '.entry-content',
            '#article-content', '.markdown-body', '.rich_media_content',
            '.content-body', 'main', '#content', '.content'
          ];
          let container = null;
          for (const s of selectors) {
            const el = document.querySelector(s);
            if (el) {
              const txt = (el.innerText || el.textContent || '').trim();
              if (txt.length > 10) {
                container = el;
                break;
              }
            }
          }
          if (!container) container = document.body;

          const clone = container.cloneNode(true);
          const junk = [
            'script', 'style', 'noscript', 'nav', 'header', 'footer', 
            'iframe', 'aside', '.sidebar', '.ad', '.advertisement'
          ];
          if (clone === document.body) junk.push('.comment', '.comments', '#comments');
          junk.forEach((sel) => clone.querySelectorAll(sel).forEach((el) => el.remove()));

          const blocks = clone.querySelectorAll('h1, h2, h3, h4, h5, h6, p, pre, blockquote, ul, ol, div');
          const lines = [];
          blocks.forEach((el) => {
            const hasBlockChildren = el.querySelector('h1, h2, h3, h4, h5, h6, p, pre, blockquote, ul, ol');
            if (hasBlockChildren) return;
            const t = (el.innerText || el.textContent || '').trim();
            if (!t) return;
            const tag = el.tagName.toLowerCase();
            if (tag === 'h1') lines.push(`\n# ${t}\n`);
            else if (tag === 'h2') lines.push(`\n## ${t}\n`);
            else if (tag === 'h3') lines.push(`\n### ${t}\n`);
            else if (tag === 'pre') lines.push(`\n\`\`\`\n${t}\n\`\`\`\n`);
            else if (tag === 'blockquote') lines.push(`\n> ${t}\n`);
            else lines.push(`${t}\n`);
          });

          if (lines.length >= 1) return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
          return (clone.innerText || clone.textContent || '').trim();
        },
      });

      if (result && result.result && typeof result.result === 'string') {
        extractedContent = result.result.trim();
      }
    } catch (err) {
      console.warn('动态脚本提取网页正文失败:', err);
    }
  }

  openNoteEditView();

  const title = (tab.title || '网页剪藏').replace(/\s*[-_–|].*$/, '').trim() || tab.title;
  if (elements.noteTitleInput) elements.noteTitleInput.value = title;
  if (elements.noteTagsInput) elements.noteTagsInput.value = '网页剪藏, 阅读';

  let clipMarkdown = `> 来源网页: [${tab.title || tab.url}](${tab.url})\n> 剪藏时间: ${new Date().toLocaleString()}\n\n`;
  if (extractedContent) {
    clipMarkdown += `### 正文内容\n\n${extractedContent.slice(0, 20000)}\n`;
    showToast('🎉 已抓取网页正文至笔记');
  } else {
    clipMarkdown += `> (未在当前页面提取到成段正文，可在下方直接记录笔记)\n`;
    showToast('已载入网址，请直接记录');
  }

  if (elements.noteContentInput) {
    elements.noteContentInput.value = clipMarkdown;
  }
  state.lastClippedSourceUrl = tab.url || '';
  scheduleDraftSave(true);

  const autoTransfer = elements.clipOptTransferImg ? elements.clipOptTransferImg.checked : true;
  const autoSummary = elements.clipOptAiSummary ? elements.clipOptAiSummary.checked : true;

  if (autoTransfer && extractedContent) {
    await handleTransferNoteImages({ silentIfEmpty: true, referer: tab.url || '' });
  }
  if (autoSummary && extractedContent && extractedContent.length >= 60) {
    await handleGenerateNoteAiSummary({ silentEmpty: true });
  }
}

function extractRemoteMarkdownImageUrls(markdown, serverUrl) {
  if (!markdown) return [];
  let serverOrigin = '';
  try {
    serverOrigin = serverUrl ? new URL(serverUrl).origin.toLowerCase() : '';
  } catch {}
  const re = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi;
  const found = [];
  const seen = new Set();
  let m;
  while ((m = re.exec(markdown)) !== null) {
    const rawUrl = m[1];
    if (!rawUrl || seen.has(rawUrl)) continue;
    try {
      const parsed = new URL(rawUrl);
      if (serverOrigin && parsed.origin.toLowerCase() === serverOrigin && parsed.pathname.startsWith('/api/imgbed/')) {
        continue;
      }
      seen.add(rawUrl);
      found.push(rawUrl);
    } catch {}
  }
  return found.slice(0, 20);
}

async function handleTransferNoteImages(options = {}) {
  const { silentIfEmpty = false, referer = '' } = options || {};
  const textarea = elements.noteContentInput;
  if (!textarea || !state.serverUrl || !state.token) return;

  const content = textarea.value || '';
  const urls = extractRemoteMarkdownImageUrls(content, state.serverUrl);
  if (urls.length === 0) {
    if (!silentIfEmpty) {
      showToast('当前正文中没有需要转存的外链图片');
    }
    return;
  }

  const btn = elements.btnNoteTransferImages;
  const origLabel = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = `⏳ 正在转存 ${urls.length} 张外链图...`;
  }

  try {
    const resp = await fetch(`${state.serverUrl}/api/imgbed/transfer-url`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.token}`,
      },
      body: JSON.stringify({
        urls,
        referer: referer || state.lastClippedSourceUrl || (state.activeTab && state.activeTab.url) || undefined,
      }),
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) {
      throw new Error(data.error || `转存请求失败 (${resp.status})`);
    }

    const base = state.serverUrl.replace(/\/+$/, '');
    let nextContent = textarea.value;
    let replaced = 0;
    for (const item of data.results || []) {
      if (item.success && item.failoverUrl) {
        const fullUrl = /^https?:\/\//i.test(item.failoverUrl)
          ? item.failoverUrl
          : `${base}${item.failoverUrl}`;
        nextContent = nextContent.split(item.originalUrl).join(fullUrl);
        replaced++;
      }
    }

    if (replaced > 0) {
      textarea.value = nextContent;
      scheduleDraftSave(true);
      showToast(`🖼 已将 ${replaced}/${urls.length} 张外链图转存至自有图床`);
    } else if (!silentIfEmpty) {
      const firstErr = (data.results || []).find((r) => r.error)?.error;
      showToast(`图片转存未成功：${firstErr || '目标站点拒绝访问'}`);
    }
  } catch (err) {
    if (!silentIfEmpty) {
      showToast(`图床转存失败：${err.message || '请检查图床配置'}`);
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel || '🖼 转存外链图到图床';
    }
  }
}

async function handleGenerateNoteAiSummary(options = {}) {
  const { silentEmpty = false } = options || {};
  const textarea = elements.noteContentInput;
  if (!textarea || !state.serverUrl || !state.token) return;

  const rawContent = textarea.value.trim();
  if (!rawContent) {
    if (!silentEmpty) showToast('请先输入或剪藏正文内容');
    return;
  }

  if (aiNoteSummaryAbortController) {
    try { aiNoteSummaryAbortController.abort(); } catch {}
  }
  const ctrl = new AbortController();
  aiNoteSummaryAbortController = ctrl;
  const timeoutTimer = setTimeout(() => ctrl.abort(), 45000);

  const btn = elements.btnNoteAiSummary;
  const origLabel = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = '✨ AI 提炼摘要中...';
  }

  try {
    const cleanSource = rawContent
      .replace(/<!--\s*zenlink-ai-summary-start\s*-->[\s\S]*?<!--\s*zenlink-ai-summary-end\s*-->\s*/g, '')
      .slice(0, 6000);

    const response = await fetch(`${state.serverUrl}/api/ai/writing-assistant`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${state.token}`,
      },
      body: JSON.stringify({
        action: 'summarize',
        content: cleanSource,
        model: state.selectedAiModel || (state.aiSettings && (state.aiSettings.writing_model || state.aiSettings.model)) || undefined,
      }),
      signal: ctrl.signal,
    });

    if (response.status === 401) {
      showToast('登录已过期，请重新登录');
      Promise.resolve(handleLogout()).catch(() => {});
      return;
    }
    if (!response.ok || !response.body) {
      throw new Error(`请求失败 (${response.status})`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let summaryText = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.replace(/^data:\s*/, '');
        if (dataStr === '[DONE]') break;
        let parsed = null;
        try {
          parsed = JSON.parse(dataStr);
        } catch {
          continue;
        }
        if (parsed && parsed.error) throw new Error(parsed.error);
        if (parsed && parsed.text) summaryText += parsed.text;
      }
    }

    const finalSummary = summaryText.trim();
    if (!finalSummary) {
      throw new Error('AI 未返回有效摘要');
    }

    const summaryBlock = `<!-- zenlink-ai-summary-start -->\n### ✨ AI 核心摘要\n\n${finalSummary}\n<!-- zenlink-ai-summary-end -->\n\n`;
    const curVal = textarea.value;
    const existingRe = /<!--\s*zenlink-ai-summary-start\s*-->[\s\S]*?<!--\s*zenlink-ai-summary-end\s*-->\s*/;

    if (existingRe.test(curVal)) {
      textarea.value = curVal.replace(existingRe, summaryBlock);
    } else {
      const headerMatch = curVal.match(/^(?:> .*\n)+\n*/);
      if (headerMatch) {
        const headerPart = headerMatch[0];
        textarea.value = `${headerPart}${summaryBlock}${curVal.slice(headerPart.length)}`;
      } else {
        textarea.value = `${summaryBlock}${curVal}`;
      }
    }
    scheduleDraftSave(true);
    showToast('✨ AI 核心摘要已插入文首');
  } catch (err) {
    if (err && err.name === 'AbortError') return;
    if (err && err.message && /Failed to fetch|NetworkError/i.test(err.message)) {
      const hasPerm = await checkServerOriginPermission();
      showToast(hasPerm ? 'AI 摘要请求网络异常' : '缺少服务端域名权限，请点击顶部「重新授权」');
      return;
    }
    showToast(`AI 摘要生成失败：${err.message || '请检查 AI 配置'}`);
  } finally {
    clearTimeout(timeoutTimer);
    if (aiNoteSummaryAbortController === ctrl) aiNoteSummaryAbortController = null;
    if (btn) {
      btn.disabled = false;
      btn.textContent = origLabel || '✨ AI 生成核心摘要';
    }
  }
}

// 提交保存笔记
async function handleNoteSubmit(e) {
  e.preventDefault();
  const title = elements.noteTitleInput ? elements.noteTitleInput.value.trim() : '';
  const content = elements.noteContentInput ? elements.noteContentInput.value : '';
  const tagsStr = elements.noteTagsInput ? elements.noteTagsInput.value.trim() : '';
  const categoryId = elements.noteCategoryInput && elements.noteCategoryInput.value ? Number(elements.noteCategoryInput.value) : null;
  const isPinned = elements.notePinnedInput ? (elements.notePinnedInput.checked ? 1 : 0) : 0;

  if (!title) {
    showNoteEditAlert('请输入笔记标题', 'error');
    return;
  }

  const tags = tagsStr ? tagsStr.split(/[,，\s]+/).filter(Boolean) : [];

  setButtonLoading(elements.btnSubmitNote, true, '正在保存...');
  showNoteEditAlert('', '');

  try {
    let res;
    if (state.editingNoteId) {
      res = await request(`/api/notes/${state.editingNoteId}`, {
        method: 'PUT',
        body: JSON.stringify({ title, content, categoryId, isPinned, tags }),
      });
      if (res && res.note) {
        showToast('✅ 笔记已成功更新');
        const idx = state.notes.findIndex(n => n.id === state.editingNoteId);
        if (idx !== -1) state.notes[idx] = res.note;
      }
    } else {
      res = await request('/api/notes', {
        method: 'POST',
        body: JSON.stringify({ title, content, categoryId, tags }),
      });
      if (res && res.note) {
        showToast('🎉 笔记创建成功');
        state.notes.unshift(res.note);
      }
    }

    await chrome.storage.local.set({ cachedNotes: state.notes });
    renderNotes();
    state.editingNoteId = null;
    switchView('main');
    switchModule('notes');
    scheduleDraftSave(true);
  } catch (err) {
    showNoteEditAlert(err.message || '保存笔记失败', 'error');
  } finally {
    setButtonLoading(elements.btnSubmitNote, false, state.editingNoteId ? '更新笔记' : '保存笔记');
  }
}

function showNoteEditAlert(msg, type = 'error') {
  if (!elements.noteEditAlert) return;
  if (!msg) {
    elements.noteEditAlert.classList.add('hidden');
    elements.noteEditAlert.textContent = '';
    return;
  }
  elements.noteEditAlert.textContent = msg;
  elements.noteEditAlert.className = `alert-box alert-${type}`;
}

// ==================== AI 智能助手模块 ====================

async function initAiSettings() {
  try {
    const res = await request('/api/ai/settings').catch(() => null);
    if (res && res.settings) {
      state.aiSettings = res.settings;
      if (res.settings.extension_model !== undefined) {
        Promise.resolve(chrome.storage.local.set({ extensionAiModel: res.settings.extension_model || '' })).catch(() => {});
      }
      renderAiModelSelectOptions();
    }
  } catch (err) {
    console.warn('获取 AI 设置失败:', err);
  }
}

function renderAiModelSelectOptions() {
  if (!elements.aiModelSelect) return;
  const models = (state.aiSettings && state.aiSettings.available_models) || [];
  const defaultModel = (state.aiSettings && (state.aiSettings.extension_model || state.aiSettings.model)) || '';

  let html = '';
  if (defaultModel) {
    html += `<option value="${escapeHtml(defaultModel)}">${escapeHtml(defaultModel)}</option>`;
  } else {
    html += `<option value="">默认模型</option>`;
  }

  models.forEach((m) => {
    if (m !== defaultModel) {
      html += `<option value="${escapeHtml(m)}">${escapeHtml(m)}</option>`;
    }
  });

  elements.aiModelSelect.innerHTML = html;

  if (state.selectedAiModel) {
    elements.aiModelSelect.value = state.selectedAiModel;
  }
}

function startNewAiChat(silent = false) {
  abortActiveAiStreams();
  state.aiConversationId = null;
  state.aiHistory = [];
  updateAiSessionTitle('新对话');

  if (elements.aiChatMessages) {
    elements.aiChatMessages.innerHTML = '';
  }
  if (elements.aiPromptInput) {
    elements.aiPromptInput.value = '';
    resizeAiPromptInput();
    if (!silent) elements.aiPromptInput.focus();
  }
  closeAiHistoryDrawer();
  scheduleDraftSave(true);
  if (!silent) showToast('已开启新对话');
}

function appendAiMessage(role, content) {
  if (!elements.aiChatMessages) return null;
  const msgDiv = document.createElement('div');
  msgDiv.className = `ai-msg ai-msg-${role}`;

  const bubbleDiv = document.createElement('div');
  bubbleDiv.className = 'ai-msg-bubble';
  bubbleDiv.textContent = content;

  msgDiv.appendChild(bubbleDiv);
  elements.aiChatMessages.appendChild(msgDiv);
  elements.aiChatMessages.scrollTop = elements.aiChatMessages.scrollHeight;

  return bubbleDiv;
}

// 发送 AI 对话并流式处理
async function sendAiMessage(userPrompt) {
  if (state.isAiStreaming) return;
  const prompt = (userPrompt || (elements.aiPromptInput ? elements.aiPromptInput.value : '')).trim();
  if (!prompt) return;

  if (elements.aiPromptInput) {
    elements.aiPromptInput.value = '';
    resizeAiPromptInput();
  }

  // 若当前为新对话，更新副顶栏会话标题为首条问题摘要
  if (state.currentAiTitle === '新对话') {
    updateAiSessionTitle(prompt.slice(0, 16));
  }
  scheduleDraftSave(true);

  appendAiMessage('user', prompt);
  state.aiHistory.push({ role: 'user', content: prompt });

  const aiBubble = appendAiMessage('assistant', '思考中...');
  state.isAiStreaming = true;
  if (elements.btnAiSend) elements.btnAiSend.disabled = true;

  if (aiChatAbortController) {
    try { aiChatAbortController.abort(); } catch {}
  }
  const ctrl = new AbortController();
  aiChatAbortController = ctrl;
  let fullAnswer = '';

  try {
    const url = `${state.serverUrl}/api/ai/chat`;
    const headers = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${state.token}`,
    };

    const modelToUse = state.selectedAiModel || (elements.aiModelSelect ? elements.aiModelSelect.value : '') || undefined;

    const payload = {
      message: prompt,
      stream: true,
      conversation_id: state.aiConversationId || undefined,
      model: modelToUse,
    };

    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: ctrl.signal,
    });

    if (response.status === 401) {
      showToast('登录已过期，请重新登录');
      Promise.resolve(handleLogout()).catch(() => {});
      throw new Error('登录已过期，请重新登录');
    }
    if (!response.ok || !response.body) {
      const errJson = await response.json().catch(() => null);
      throw new Error((errJson && errJson.error) || `请求失败 (${response.status})`);
    }

    aiBubble.textContent = '';

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) continue;

        const dataStr = trimmed.replace(/^data:\s*/, '');
        if (dataStr === '[DONE]') break;

        try {
          const parsed = JSON.parse(dataStr);
          if (parsed.conversation_id && !state.aiConversationId) {
            state.aiConversationId = parsed.conversation_id;
            scheduleDraftSave(true);
          }
          if (parsed.created_reminder && parsed.created_reminder.id) {
            state.reminders.unshift(parsed.created_reminder);
            Promise.resolve(chrome.storage.local.set({ cachedReminders: state.reminders.slice(0, 100) })).catch(() => {});
            renderReminders();
            showToast(
              parsed.created_reminder.type === 'subscription'
                ? `已创建订阅提醒: ${parsed.created_reminder.title}`
                : `已创建待办: ${parsed.created_reminder.title}`,
              2800
            );
          }
          if (parsed.text) {
            fullAnswer += parsed.text;
            aiBubble.textContent = fullAnswer;
            elements.aiChatMessages.scrollTop = elements.aiChatMessages.scrollHeight;
          }
        } catch {}
      }
    }

    if (!fullAnswer) {
      aiBubble.textContent = '已接收响应但内容为空，请检查模型配置';
    } else {
      state.aiHistory.push({ role: 'assistant', content: fullAnswer });
    }
  } catch (err) {
    if (err && err.name === 'AbortError') {
      if (!fullAnswer) {
        aiBubble.textContent = '（对话已中断）';
      }
    } else if (err && err.message && /Failed to fetch|NetworkError/i.test(err.message)) {
      const hasPerm = await checkServerOriginPermission();
      aiBubble.textContent = hasPerm
        ? '⚠️ 对话异常: 无法连接到服务端，请检查服务是否运行正常'
        : '⚠️ 缺少服务端域名访问权限，请点击顶部「重新授权」后重试';
    } else {
      aiBubble.textContent = `⚠️ 对话异常: ${(err && err.message) || '请检查服务端 AI 配置与网络连接'}`;
    }
  } finally {
    if (aiChatAbortController === ctrl) {
      aiChatAbortController = null;
    }
    state.isAiStreaming = false;
    if (elements.btnAiSend) elements.btnAiSend.disabled = false;
    if (elements.aiPromptInput && state.currentView === 'main' && state.activeModule === 'ai') {
      elements.aiPromptInput.focus();
    }
  }
}

// ==================== AI 历史会话管理 ====================

function toggleAiHistoryDrawer() {
  if (!elements.aiHistoryDrawer) return;
  if (elements.aiHistoryDrawer.classList.contains('hidden')) {
    openAiHistoryDrawer();
  } else {
    closeAiHistoryDrawer();
  }
}

async function openAiHistoryDrawer() {
  if (!elements.aiHistoryDrawer) return;
  elements.aiHistoryDrawer.classList.remove('hidden');
  await loadAiConversations();
}

function closeAiHistoryDrawer() {
  if (elements.aiHistoryDrawer) {
    elements.aiHistoryDrawer.classList.add('hidden');
  }
}

async function loadAiConversations() {
  if (!elements.aiHistoryList) return;
  elements.aiHistoryList.innerHTML = '<div class="text-center py-6 text-xs text-muted-foreground">正在加载历史会话...</div>';

  try {
    const res = await request('/api/ai/conversations');
    state.aiConversations = (res && res.conversations) || [];

    if (state.aiConversations.length === 0) {
      elements.aiHistoryList.innerHTML = `
        <div class="empty-state py-8 text-center">
          <p class="empty-text text-xs text-muted-foreground">暂无历史对话记录</p>
        </div>
      `;
      return;
    }

    let html = '';
    state.aiConversations.forEach((conv) => {
      const isActive = state.aiConversationId === conv.id;
      const dateStr = conv.updated_at ? new Date(conv.updated_at).toLocaleString() : '';
      const safeConvId = escapeHtml(conv.id);
      html += `
        <div class="history-item ${isActive ? 'active' : ''}" data-id="${safeConvId}">
          <div class="history-info">
            <span class="history-title" title="${escapeHtml(conv.title)}">${escapeHtml(conv.title || '无标题会话')}</span>
            <span class="history-meta">${escapeHtml(dateStr)}</span>
          </div>
          <button class="btn-delete-history" data-delete-id="${safeConvId}" title="删除此会话">
            <svg class="icon-xs" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
          </button>
        </div>
      `;
    });

    elements.aiHistoryList.innerHTML = html;

    elements.aiHistoryList.querySelectorAll('.history-item').forEach((item) => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('.btn-delete-history')) return;
        const convId = item.dataset.id;
        openConversation(convId);
        closeAiHistoryDrawer();
      });
    });

    elements.aiHistoryList.querySelectorAll('.btn-delete-history').forEach((btn) => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const convId = btn.dataset.deleteId;
        await deleteConversation(convId);
      });
    });
  } catch (err) {
    elements.aiHistoryList.innerHTML = `<div class="text-center py-6 text-xs text-danger">加载失败: ${escapeHtml(err.message)}</div>`;
  }
}

async function openConversation(conversationId, options = {}) {
  abortActiveAiStreams();
  state.aiConversationId = conversationId;
  const targetConv = state.aiConversations.find(c => c.id === conversationId);
  if (targetConv) {
    updateAiSessionTitle(targetConv.title || '对话');
  } else if (options && options.preserveTitle) {
    updateAiSessionTitle(options.preserveTitle);
  }
  scheduleDraftSave(true);

  if (elements.aiChatMessages) {
    elements.aiChatMessages.innerHTML = '<div class="text-center py-6 text-xs text-muted-foreground">正在加载消息历史...</div>';
  }

  try {
    const res = await request(`/api/ai/conversations/${encodeURIComponent(conversationId)}/messages`);
    const messages = (res && res.messages) || [];

    if (elements.aiChatMessages) {
      elements.aiChatMessages.innerHTML = '';
      if (messages.length === 0) {
        elements.aiChatMessages.innerHTML = `
          <div class="ai-msg ai-msg-assistant">
            <div class="ai-msg-bubble">该对话暂无消息，你可以直接输入问题。</div>
          </div>
        `;
      } else {
        messages.forEach((m) => {
          appendAiMessage(m.role === 'user' ? 'user' : 'assistant', m.content);
        });
      }
    }
  } catch (err) {
    if (options && options.preserveTitle) {
      startNewAiChat(true);
      return;
    }
    showToast(`加载消息失败: ${err.message}`);
  }
}

async function deleteConversation(conversationId) {
  if (!(await showPopupConfirm('确定要删除此条历史会话吗？'))) return;
  try {
    await request(`/api/ai/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE' });
    showToast('会话已删除');
    if (state.aiConversationId === conversationId) {
      startNewAiChat();
    }
    await loadAiConversations();
  } catch (err) {
    showToast(`删除失败: ${err.message}`);
  }
}

async function clearAllConversations() {
  if (!(await showPopupConfirm('确定要清空全部 AI 历史对话记录吗？此操作不可撤销。', '确认清空'))) return;
  try {
    await request('/api/ai/conversations/clear', { method: 'POST' });
    showToast('已清空全部历史对话');
    startNewAiChat();
    await loadAiConversations();
  } catch (err) {
    showToast(`清空失败: ${err.message}`);
  }
}

// ==================== 新增书签视图 ====================

function renderBookmarkCategoryOptions(defaultSelected = '') {
  if (!elements.bmCategory) return;
  let catOptions = '<option value="">默认分类 (未归类)</option>';
  const tops = getTopCategories();
  const targetVal = defaultSelected != null ? String(defaultSelected) : '';

  for (const top of tops) {
    const isTopSel = targetVal === String(top.id) ? 'selected' : '';
    catOptions += `<option value="${top.id}" ${isTopSel}>📁 ${escapeHtml(top.name)}</option>`;

    const subs = getSubCategories(top.id);
    for (const sub of subs) {
      const isSubSel = targetVal === String(sub.id) ? 'selected' : '';
      catOptions += `<option value="${sub.id}" ${isSubSel}>&nbsp;&nbsp;&nbsp;&nbsp;└ 📄 ${escapeHtml(sub.name)}</option>`;
    }
  }

  elements.bmCategory.innerHTML = catOptions;
  if (targetVal) {
    elements.bmCategory.value = targetVal;
  }
}

function openAddBookmarkView(targetOrTab = state.activeTab, isEdit = false) {
  state.editingBookmarkId = isEdit && targetOrTab ? targetOrTab.id : null;
  switchView('add');
  if (elements.addAlert) elements.addAlert.classList.add('hidden');

  if (elements.addBookmarkHeaderTitle) {
    elements.addBookmarkHeaderTitle.textContent = isEdit ? '编辑导航书签' : '添加书签至导航';
  }
  setSubmitButtonLabel(elements.btnSubmitAdd, isEdit ? '更新书签' : '保存至导航');

  let defaultSelected = '';
  if (isEdit && targetOrTab && targetOrTab.category_id) {
    defaultSelected = String(targetOrTab.category_id);
  } else if (state.selectedSubCatId !== 'all') {
    defaultSelected = String(state.selectedSubCatId);
  } else if (state.selectedTopCatId !== 'all') {
    defaultSelected = String(state.selectedTopCatId);
  }
  renderBookmarkCategoryOptions(defaultSelected);

  if (isEdit && targetOrTab) {
    if (elements.bmUrl) elements.bmUrl.value = targetOrTab.url || '';
    if (elements.bmTitle) elements.bmTitle.value = targetOrTab.title || '';
    if (elements.bmDesc) elements.bmDesc.value = targetOrTab.description || '';
    if (elements.bmFavicon) elements.bmFavicon.value = targetOrTab.favicon || '';
    if (elements.bmFaviconPreview) {
      elements.bmFaviconPreview.src = resolveSafeFaviconPreview(targetOrTab.favicon || '');
      elements.bmFaviconPreview.onerror = () => { elements.bmFaviconPreview.src = 'icons/icon16.png'; };
    }
    if (elements.bmPrivate) elements.bmPrivate.checked = !!targetOrTab.is_private;
  } else if (targetOrTab && targetOrTab.url) {
    if (elements.bmUrl) elements.bmUrl.value = targetOrTab.url || '';
    if (elements.bmTitle) elements.bmTitle.value = targetOrTab.title || '';
    const tabFav = targetOrTab.favicon || targetOrTab.favIconUrl || '';
    if (elements.bmFavicon) elements.bmFavicon.value = tabFav;
    if (elements.bmFaviconPreview) {
      elements.bmFaviconPreview.src = resolveSafeFaviconPreview(tabFav);
      elements.bmFaviconPreview.onerror = () => { elements.bmFaviconPreview.src = 'icons/icon16.png'; };
    }
    if (elements.bmDesc) elements.bmDesc.value = targetOrTab.description || '';
    if (elements.bmPrivate) elements.bmPrivate.checked = false;
  } else {
    if (elements.bmUrl) elements.bmUrl.value = '';
    if (elements.bmTitle) elements.bmTitle.value = '';
    if (elements.bmFavicon) elements.bmFavicon.value = '';
    if (elements.bmFaviconPreview) elements.bmFaviconPreview.src = 'icons/icon16.png';
    if (elements.bmDesc) elements.bmDesc.value = '';
    if (elements.bmPrivate) elements.bmPrivate.checked = false;
  }

  scheduleDraftSave(true);

  setTimeout(() => {
    if (elements.bmTitle) elements.bmTitle.focus();
  }, 80);
}

function restoreAddBookmarkDraft(draft) {
  if (!draft || typeof draft !== 'object') return;
  const bmId = draft.editingBookmarkId ? Number(draft.editingBookmarkId) : null;
  const isEdit = !!bmId;
  state.editingBookmarkId = bmId;
  switchView('add');
  if (elements.addAlert) elements.addAlert.classList.add('hidden');

  if (elements.addBookmarkHeaderTitle) {
    elements.addBookmarkHeaderTitle.textContent = isEdit ? '编辑导航书签' : '添加书签至导航';
  }
  setSubmitButtonLabel(elements.btnSubmitAdd, isEdit ? '更新书签' : '保存至导航');
  const bmCatVal = draft.categoryId != null ? String(draft.categoryId) : '';
  draftState.pendingBookmarkCategoryId = bmCatVal;
  renderBookmarkCategoryOptions(bmCatVal);
  if (elements.bmCategory && elements.bmCategory.value) {
    draftState.pendingBookmarkCategoryId = '';
  }

  if (elements.bmUrl) elements.bmUrl.value = draft.url || '';
  if (elements.bmTitle) elements.bmTitle.value = draft.title || '';
  if (elements.bmDesc) elements.bmDesc.value = draft.description || '';
  if (elements.bmFavicon) elements.bmFavicon.value = draft.favicon || '';
  if (elements.bmFaviconPreview) {
    elements.bmFaviconPreview.src = resolveSafeFaviconPreview(draft.favicon || '');
    elements.bmFaviconPreview.onerror = () => { elements.bmFaviconPreview.src = 'icons/icon16.png'; };
  }
  if (elements.bmPrivate) elements.bmPrivate.checked = !!draft.isPrivate;
}

async function fetchMetaForActiveTab() {
  const url = elements.bmUrl ? elements.bmUrl.value.trim() : '';
  if (!url) {
    showAddAlert('请先输入网址后再提取元数据', 'error');
    return;
  }

  const btn = elements.btnFetchMeta;
  setButtonLoading(btn, true, '识别中...');
  showAddAlert('', '');

  try {
    const res = await request('/api/bookmarks/fetch-meta', {
      method: 'POST',
      body: JSON.stringify({ url }),
    });

    if (res) {
      const meta = res.meta || res;
      if (meta.title && elements.bmTitle) elements.bmTitle.value = meta.title;
      if (meta.description && elements.bmDesc) elements.bmDesc.value = meta.description;
      if (meta.favicon && elements.bmFavicon) {
        elements.bmFavicon.value = meta.favicon;
        if (elements.bmFaviconPreview) elements.bmFaviconPreview.src = resolveSafeFaviconPreview(meta.favicon);
      }
      scheduleDraftSave(true);
      showToast(res.aiUsed ? '已由 AI 提炼精准标题与简介' : '已成功抓取网站元信息');
    }
  } catch (err) {
    showAddAlert(`自动提取提示: ${err.message || '抓取失败，请手动输入'}`, 'error');
  } finally {
    setButtonLoading(btn, false, 'AI / 自动识别');
  }
}

async function handleAddSubmit(e) {
  e.preventDefault();
  const url = elements.bmUrl.value.trim();
  const title = elements.bmTitle.value.trim();
  const description = elements.bmDesc ? elements.bmDesc.value.trim() : '';
  const favicon = elements.bmFavicon ? elements.bmFavicon.value.trim() : '';
  const categoryId = elements.bmCategory && elements.bmCategory.value ? Number(elements.bmCategory.value) : null;
  const isPrivate = elements.bmPrivate ? elements.bmPrivate.checked : false;

  if (!url || !title) {
    showAddAlert('请填写网址和标题', 'error');
    return;
  }

  const isEdit = !!state.editingBookmarkId;
  setButtonLoading(elements.btnSubmitAdd, true, isEdit ? '更新中...' : '保存中...');
  showAddAlert('', '');

  try {
    const payload = {
      title,
      url,
      description,
      favicon,
      categoryId,
      isPrivate,
    };

    if (isEdit) {
      const res = await request(`/api/bookmarks/${state.editingBookmarkId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });

      const updatedBm = res && res.bookmark ? res.bookmark : { id: state.editingBookmarkId, ...payload, category_id: categoryId, is_private: isPrivate };
      const idx = state.bookmarks.findIndex((b) => b.id === state.editingBookmarkId);
      if (idx !== -1) {
        state.bookmarks[idx] = { ...state.bookmarks[idx], ...updatedBm };
      }
      await chrome.storage.local.set({ cachedBookmarks: state.bookmarks });
      renderCategoryPills();
      renderSubCategoryPills();
      renderBookmarks();
      state.editingBookmarkId = null;
      switchView('main');
      switchModule('nav');
      scheduleDraftSave(true);
      showToast('✅ 书签已成功更新');
    } else {
      const res = await request('/api/bookmarks', {
        method: 'POST',
        body: JSON.stringify(payload),
      });

      if (res && res.bookmark) {
        showToast('🎉 书签已成功保存至 ZenLink');
        state.bookmarks.unshift(res.bookmark);
        await chrome.storage.local.set({ cachedBookmarks: state.bookmarks });
        renderCategoryPills();
        renderSubCategoryPills();
        renderBookmarks();
        state.editingBookmarkId = null;
        switchView('main');
        switchModule('nav');
        scheduleDraftSave(true);
      } else {
        throw new Error('保存失败，服务端未返回有效结果');
      }
    }
  } catch (err) {
    showAddAlert(err.message || (isEdit ? '更新书签失败' : '保存书签失败'), 'error');
  } finally {
    setButtonLoading(elements.btnSubmitAdd, false, isEdit ? '更新书签' : '保存至导航');
  }
}

function showAddAlert(msg, type = 'error') {
  if (!elements.addAlert) return;
  if (!msg) {
    elements.addAlert.classList.add('hidden');
    elements.addAlert.textContent = '';
    return;
  }
  elements.addAlert.textContent = msg;
  elements.addAlert.className = `alert-box alert-${type}`;
}

