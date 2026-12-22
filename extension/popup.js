/**
 * ZenLink Chrome 扩展 Popup 核心交互逻辑
 * 1. 0 延迟秒开：本地离线缓存 + 后台静默增量同步
 * 2. 多合一工作台：底栏左下角无缝切换 [我的书签] / [我的笔记] / [AI对话]
 * 3. 完美横向平移：分类胶囊按钮支持鼠标直接抓取拖动与滚轮横向滚动，智能防误触
 * 4. 实时流式对话：两行紧凑输入框 (模型选择无方框外包裹+输入+发送同一行)，副顶栏左上角展示当前会话标题 (如“新对话”)，右上角历史图标展开抽屉
 * 5. 网页真实正文智能剪藏：在真实可见 DOM 中提取文章段落排版转 Markdown，支持 Markdown 工具条与 AI 生成标题/标签
 * 6. 原生/贴边侧边栏：优先原生 Chrome Side Panel，自动降级右侧停靠工作台双重保障
 */

// 全局响应式状态
const state = {
  serverUrl: '',
  token: '',
  user: null,
  siteName: 'ZenLink',
  activeModule: 'nav', // 'nav' | 'notes' | 'ai'

  // 书签导航模块
  categories: [],
  bookmarks: [],
  selectedTopCatId: 'all',
  selectedSubCatId: 'all',
  searchQuery: '',
  editingBookmarkId: null,

  // 笔记模块
  notes: [],
  noteCategories: [],
  selectedNoteCatId: 'all',
  notesSearchQuery: '',
  editingNoteId: null,

  // AI 模块
  aiSettings: null,
  selectedAiModel: '',
  currentAiTitle: '新对话',
  aiConversationId: null,
  aiConversations: [],
  aiHistory: [],
  isAiStreaming: false,

  // 图床模块
  imgbedCategories: [],
  imgbedItems: [],
  selectedImgbedCategoryId: 'all',
  latestImgbedItem: null,
  isImgbedUploading: false,
  imgbedWebpEnabled: true,
  imgbedWebpQuality: 0.85,
  imgbedWebpMaxDimension: 2048,

  // 云剪贴板模块
  clipboardItems: [],
  loginMode: 'password',
  tgLoginPending: null,

  // 代码与 Nexterm 片段库模块
  snippets: [],
  snippetsSearchQuery: '',

  // 多网盘直连挂载模块
  drivePath: '/',
  driveEntries: [],
  driveConfigured: true,
  driveSearchKeyword: '',

  // 待办与订阅提醒模块
  reminders: [],
  reminderStats: null,
  selectedReminderFilter: 'all',
  remindersSearchQuery: '',
  editingReminderId: null,

  // 浏览器当前活动标签页
  activeTab: null,
  isSyncing: false,
  currentView: 'main', // 'login' | 'main' | 'add' | 'noteEdit' | 'settings'
};

// ==================== 失焦防丢：全视图草稿自动持久化 ====================
// 普通表单/搜索/AI 输入草稿存于 chrome.storage.local；
// 登录密码与 2FA 仅存于内存级 chrome.storage.session（绝不落盘，登录成功或关闭浏览器即清空）
const DRAFT_STORAGE_KEY = 'zenlinkUiDraft';
const LOGIN_SECRET_DRAFT_KEY = 'zenlinkLoginSecretDraft';

const draftState = {
  timer: null,
  initialized: false,
  loginRequireTotp: false,
  pendingBookmarkCategoryId: '',
  pendingNoteCategoryId: '',
};

function hasSessionStorage() {
  return typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.session);
}

function resolveSafeFaviconPreview(rawFav) {
  const trimmed = (rawFav || '').trim();
  if (!trimmed) return 'icons/icon16.png';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
    return `${state.serverUrl}${trimmed}`;
  }
  if (isSafeHttpUrl(trimmed) || /^data:image\/(png|jpeg|jpg|gif|webp|x-icon|vnd\.microsoft\.icon);base64,/i.test(trimmed)) {
    return trimmed;
  }
  return 'icons/icon16.png';
}

function setSubmitButtonLabel(btn, text) {
  if (!btn || !text) return;
  const textEl = btn.querySelector('.btn-text');
  if (textEl) {
    textEl.textContent = text;
  } else {
    btn.textContent = text;
  }
}

function resizeAiPromptInput() {
  if (!elements.aiPromptInput) return;
  elements.aiPromptInput.style.height = 'auto';
  elements.aiPromptInput.style.height = Math.min(Math.max(elements.aiPromptInput.scrollHeight, 44), 120) + 'px';
}

function buildLocalDraftPayload() {
  const payload = {
    activeView: state.currentView || 'main',
    searchQuery: state.searchQuery || '',
    notesSearchQuery: state.notesSearchQuery || '',
    aiPromptDraft: elements.aiPromptInput ? elements.aiPromptInput.value : '',
    aiConversationId: state.aiConversationId || null,
    aiSessionTitle: state.currentAiTitle || '新对话',
    updatedAt: Date.now(),
  };

  if (state.currentView === 'login') {
    payload.loginDraft = {
      serverUrl: elements.serverUrlInput ? elements.serverUrlInput.value : '',
      username: elements.loginUsernameInput ? elements.loginUsernameInput.value : '',
      requireTotp: !!draftState.loginRequireTotp,
    };
  }

  if (state.currentView === 'add') {
    payload.addBookmarkDraft = {
      editingBookmarkId: state.editingBookmarkId || null,
      url: elements.bmUrl ? elements.bmUrl.value : '',
      title: elements.bmTitle ? elements.bmTitle.value : '',
      categoryId: elements.bmCategory ? elements.bmCategory.value : '',
      description: elements.bmDesc ? elements.bmDesc.value : '',
      favicon: elements.bmFavicon ? elements.bmFavicon.value : '',
      isPrivate: elements.bmPrivate ? !!elements.bmPrivate.checked : false,
    };
  }

  if (state.currentView === 'noteEdit') {
    payload.noteEditDraft = {
      editingNoteId: state.editingNoteId || null,
      title: elements.noteTitleInput ? elements.noteTitleInput.value : '',
      categoryId: elements.noteCategoryInput ? elements.noteCategoryInput.value : '',
      tags: elements.noteTagsInput ? elements.noteTagsInput.value : '',
      content: elements.noteContentInput ? elements.noteContentInput.value : '',
      isPinned: elements.notePinnedInput ? !!elements.notePinnedInput.checked : false,
    };
  }

  return payload;
}

function buildLoginSecretDraftPayload() {
  if (state.currentView !== 'login') return null;
  const password = elements.loginPasswordInput ? elements.loginPasswordInput.value : '';
  const totpCode = elements.loginTotpInput ? elements.loginTotpInput.value : '';
  if (!password && !totpCode) return null;
  return { password, totpCode, updatedAt: Date.now() };
}

function flushDraftSave() {
  if (!draftState.initialized) return;
  if (draftState.timer) {
    clearTimeout(draftState.timer);
    draftState.timer = null;
  }
  try {
    const localDraft = buildLocalDraftPayload();
    if (chrome && chrome.storage && chrome.storage.local) {
      Promise.resolve(chrome.storage.local.set({ [DRAFT_STORAGE_KEY]: localDraft })).catch(() => {});
    }
    if (hasSessionStorage()) {
      const secretDraft = buildLoginSecretDraftPayload();
      if (secretDraft) {
        Promise.resolve(chrome.storage.session.set({ [LOGIN_SECRET_DRAFT_KEY]: secretDraft })).catch(() => {});
      } else {
        Promise.resolve(chrome.storage.session.remove([LOGIN_SECRET_DRAFT_KEY])).catch(() => {});
      }
    }
  } catch (e) {
    console.warn('保存输入草稿失败:', e);
  }
}

function scheduleDraftSave(immediate = false) {
  if (!draftState.initialized) return;
  if (immediate) {
    flushDraftSave();
    return;
  }
  if (draftState.timer) clearTimeout(draftState.timer);
  draftState.timer = setTimeout(() => {
    draftState.timer = null;
    flushDraftSave();
  }, 60);
}

async function loadSavedDrafts() {
  let localDraft = null;
  let secretDraft = null;
  try {
    const res = await chrome.storage.local.get([DRAFT_STORAGE_KEY]);
    if (res && res[DRAFT_STORAGE_KEY] && typeof res[DRAFT_STORAGE_KEY] === 'object') {
      localDraft = res[DRAFT_STORAGE_KEY];
    }
  } catch (e) {}
  if (hasSessionStorage()) {
    try {
      const sRes = await chrome.storage.session.get([LOGIN_SECRET_DRAFT_KEY]);
      if (sRes && sRes[LOGIN_SECRET_DRAFT_KEY] && typeof sRes[LOGIN_SECRET_DRAFT_KEY] === 'object') {
        secretDraft = sRes[LOGIN_SECRET_DRAFT_KEY];
      }
    } catch (e) {}
  }
  return { localDraft, secretDraft };
}

async function clearLoginDraft() {
  draftState.loginRequireTotp = false;
  if (elements.loginPasswordInput) elements.loginPasswordInput.value = '';
  if (elements.loginTotpInput) elements.loginTotpInput.value = '';
  if (hasSessionStorage()) {
    try {
      await chrome.storage.session.remove([LOGIN_SECRET_DRAFT_KEY]);
    } catch (e) {}
  }
  flushDraftSave();
}

async function clearAllDrafts() {
  draftState.loginRequireTotp = false;
  state.searchQuery = '';
  state.notesSearchQuery = '';
  state.editingBookmarkId = null;
  state.editingNoteId = null;
  state.aiConversationId = null;
  state.currentAiTitle = '新对话';
  if (elements.searchInput) elements.searchInput.value = '';
  if (elements.btnClearSearch) elements.btnClearSearch.classList.add('hidden');
  if (elements.notesSearchInput) elements.notesSearchInput.value = '';
  if (elements.btnClearNotesSearch) elements.btnClearNotesSearch.classList.add('hidden');
  if (elements.aiPromptInput) elements.aiPromptInput.value = '';
  if (elements.loginPasswordInput) elements.loginPasswordInput.value = '';
  if (elements.loginTotpInput) elements.loginTotpInput.value = '';
  try {
    await chrome.storage.local.remove([DRAFT_STORAGE_KEY]);
  } catch (e) {}
  if (hasSessionStorage()) {
    try {
      await chrome.storage.session.remove([LOGIN_SECRET_DRAFT_KEY]);
    } catch (e) {}
  }
}

// DOM 元素快速引用
const elements = {
  views: {
    login: document.getElementById('view-login'),
    main: document.getElementById('view-main'),
    add: document.getElementById('view-add'),
    noteEdit: document.getElementById('view-note-edit'),
    settings: document.getElementById('view-settings'),
    reminderEdit: document.getElementById('view-reminder-edit'),
  },
  panes: {
    nav: document.getElementById('pane-nav'),
    notes: document.getElementById('pane-notes'),
    ai: document.getElementById('pane-ai'),
    imgbed: document.getElementById('pane-imgbed'),
    reminders: document.getElementById('pane-reminders'),
    clipboard: document.getElementById('pane-clipboard'),
    snippets: document.getElementById('pane-snippets'),
    drive: document.getElementById('pane-drive'),
  },
  toast: document.getElementById('toast'),

  // 登录视图
  loginForm: document.getElementById('login-form'),
  serverUrlInput: document.getElementById('server-url'),
  loginUsernameInput: document.getElementById('login-username'),
  loginPasswordGroup: document.getElementById('login-password-group'),
  loginPasswordInput: document.getElementById('login-password'),
  totpGroup: document.getElementById('totp-group'),
  loginTotpInput: document.getElementById('login-totp'),
  loginTemporary: document.getElementById('login-temporary'),
  tgLoginPendingBox: document.getElementById('tg-login-pending-box'),
  tgVerifyCode: document.getElementById('tg-verify-code'),
  tgCountdownText: document.getElementById('tg-countdown-text'),
  btnTgCancel: document.getElementById('btn-tg-cancel'),
  btnTgLoginMode: document.getElementById('btn-tg-login-mode'),
  loginAlert: document.getElementById('login-alert'),
  btnLogin: document.getElementById('btn-login'),

  // 片段库与多网盘 DOM 引用
  snippetsSearchInput: document.getElementById('snippets-search-input'),
  snippetsComposer: document.getElementById('snippets-composer'),
  snippetTitleInput: document.getElementById('snippet-title-input'),
  snippetCategorySelect: document.getElementById('snippet-category-select'),
  snippetNextermSelect: document.getElementById('snippet-nexterm-select'),
  snippetContentInput: document.getElementById('snippet-content-input'),
  btnSnippetCancel: document.getElementById('btn-snippet-cancel'),
  btnSnippetSave: document.getElementById('btn-snippet-save'),
  snippetsList: document.getElementById('snippets-list'),
  snippetsEmptyState: document.getElementById('snippets-empty-state'),
  btnDriveUp: document.getElementById('btn-drive-up'),
  drivePathLabel: document.getElementById('drive-path-label'),
  driveFileInput: document.getElementById('drive-file-input'),
  driveSearchInput: document.getElementById('drive-search-input'),
  driveList: document.getElementById('drive-list'),
  driveEmptyState: document.getElementById('drive-empty-state'),

  // 闪传面板与编辑/分享浮层
  clipboardInput: document.getElementById('clipboard-input'),
  clipboardPendingAttachments: document.getElementById('clipboard-pending-attachments'),
  clipboardTtlSelect: document.getElementById('clipboard-ttl-select'),
  btnClipboardFile: document.getElementById('btn-clipboard-file'),
  clipboardFileInput: document.getElementById('clipboard-file-input'),
  btnClipboardSend: document.getElementById('btn-clipboard-send'),
  clipboardList: document.getElementById('clipboard-list'),
  clipboardEmptyState: document.getElementById('clipboard-empty-state'),
  clipboardEditModal: document.getElementById('clipboard-edit-modal'),
  btnCloseClipEdit: document.getElementById('btn-close-clip-edit'),
  btnCancelClipEdit: document.getElementById('btn-cancel-clip-edit'),
  btnSaveClipEdit: document.getElementById('btn-save-clip-edit'),
  clipEditContentGroup: document.getElementById('clip-edit-content-group'),
  clipEditContent: document.getElementById('clip-edit-content'),
  clipEditExpiryMode: document.getElementById('clip-edit-expiry-mode'),
  clipEditCustomGroup: document.getElementById('clip-edit-custom-group'),
  clipEditCustomDt: document.getElementById('clip-edit-custom-dt'),
  clipEditCurrentExp: document.getElementById('clip-edit-current-exp'),
  clipboardShareModal: document.getElementById('clipboard-share-modal'),
  btnCloseClipShare: document.getElementById('btn-close-clip-share'),
  btnCancelClipShare: document.getElementById('btn-cancel-clip-share'),
  btnSaveClipShare: document.getElementById('btn-save-clip-share'),
  btnRevokeClipShare: document.getElementById('btn-revoke-clip-share'),
  clipShareLinkBox: document.getElementById('clip-share-link-box'),
  clipShareUrlInput: document.getElementById('clip-share-url-input'),
  btnCopyClipShareUrl: document.getElementById('btn-copy-clip-share-url'),
  clipSharePassword: document.getElementById('clip-share-password'),
  clipShareStatusHint: document.getElementById('clip-share-status-hint'),

  siteTitle: document.getElementById('display-site-name'),
  btnMainAction: document.getElementById('btn-main-action'),
  iconMainAction: document.getElementById('icon-main-action'),
  txtMainAction: document.getElementById('txt-main-action'),
  btnOpenWindow: document.getElementById('btn-open-window'),
  btnOpenSidepanel: document.getElementById('btn-open-sidepanel') || document.getElementById('btn-open-window'),
  btnToSettings: document.getElementById('btn-to-settings'),

  // 底栏通用
  footerNavTabs: document.querySelectorAll('.footer-tab-btn'),
  statCount: document.getElementById('stat-count'),
  btnRefresh: document.getElementById('btn-refresh'),

  // 导航面板
  tabFavicon: document.getElementById('tab-favicon'),
  tabTitle: document.getElementById('tab-title'),
  btnQuickCollect: document.getElementById('btn-quick-collect'),
  searchInput: document.getElementById('search-input'),
  btnClearSearch: document.getElementById('btn-clear-search'),
  categoryPills: document.getElementById('category-pills'),
  subcategoryContainer: document.getElementById('subcategory-container'),
  subcategoryPills: document.getElementById('subcategory-pills'),
  bookmarkList: document.getElementById('bookmark-list'),
  emptyState: document.getElementById('empty-state'),

  // 笔记面板
  noteClipTitle: document.getElementById('note-clip-title'),
  btnQuickClipNote: document.getElementById('btn-quick-clip-note'),
  clipOptTransferImg: document.getElementById('clip-opt-transfer-img'),
  clipOptAiSummary: document.getElementById('clip-opt-ai-summary'),
  notesSearchInput: document.getElementById('notes-search-input'),
  btnClearNotesSearch: document.getElementById('btn-clear-notes-search'),
  noteCategoryPills: document.getElementById('note-category-pills'),
  notesList: document.getElementById('notes-list'),
  notesEmptyState: document.getElementById('notes-empty-state'),

  // 笔记编辑视图
  btnBackFromNote: document.getElementById('btn-back-from-note'),
  noteEditHeaderTitle: document.getElementById('note-edit-header-title'),
  noteEditForm: document.getElementById('note-edit-form'),
  noteTitleInput: document.getElementById('note-title-input'),
  btnAiGenerateNoteMeta: document.getElementById('btn-ai-generate-note-meta'),
  btnNoteTransferImages: document.getElementById('btn-note-transfer-images'),
  btnNoteAiSummary: document.getElementById('btn-note-ai-summary'),
  noteCategoryInput: document.getElementById('note-category-input'),
  noteTagsInput: document.getElementById('note-tags-input'),
  editorQuickTools: document.getElementById('editor-quick-tools'),
  noteContentInput: document.getElementById('note-content-input'),
  notePinnedInput: document.getElementById('note-pinned-input'),
  noteEditAlert: document.getElementById('note-edit-alert'),
  btnCancelNote: document.getElementById('btn-cancel-note'),
  btnSubmitNote: document.getElementById('btn-submit-note'),

  // AI 面板 (副顶栏左上角展示当前会话标题如“新对话”)
  aiSessionTitle: document.getElementById('ai-session-title'),
  btnAiHistoryToggle: document.getElementById('btn-ai-history-toggle'),
  aiChatMessages: document.getElementById('ai-chat-messages'),
  aiComposerBox: document.querySelector('.ai-composer-box'),
  aiPromptInput: document.getElementById('ai-prompt-input'),
  aiModelSelect: document.getElementById('ai-model-select'),
  btnAiSend: document.getElementById('btn-ai-send'),

  // AI 历史抽屉
  aiHistoryDrawer: document.getElementById('ai-history-drawer'),
  btnCloseHistory: document.getElementById('btn-close-history'),
  btnHistoryNew: document.getElementById('btn-history-new'),
  btnHistoryClear: document.getElementById('btn-history-clear'),
  aiHistoryList: document.getElementById('ai-history-list'),

  // 添加书签视图
  addBookmarkHeaderTitle: document.getElementById('add-bookmark-header-title'),
  btnBackFromAdd: document.getElementById('btn-back-from-add'),
  addForm: document.getElementById('add-bookmark-form'),
  bmUrl: document.getElementById('bm-url'),
  bmTitle: document.getElementById('bm-title'),
  btnFetchMeta: document.getElementById('btn-fetch-meta'),
  bmCategory: document.getElementById('bm-category'),
  bmDesc: document.getElementById('bm-desc'),
  bmFavicon: document.getElementById('bm-favicon'),
  bmFaviconPreview: document.getElementById('bm-favicon-preview'),
  bmPrivate: document.getElementById('bm-private'),
  addAlert: document.getElementById('add-alert'),
  btnCancelAdd: document.getElementById('btn-cancel-add'),
  btnSubmitAdd: document.getElementById('btn-submit-add'),

  // 设置视图
  btnBackFromSettings: document.getElementById('btn-back-from-settings'),
  stServerUrl: document.getElementById('st-server-url'),
  stUsername: document.getElementById('st-username'),
  stOpenSidepanel: document.getElementById('st-open-sidepanel'),
  stTranslateEnabled: document.getElementById('st-translate-enabled'),
  stTranslateProvider: document.getElementById('st-translate-provider'),
  btnOpenWeb: document.getElementById('btn-open-web'),
  btnSyncAll: document.getElementById('btn-sync-all'),
  btnReloadExt: document.getElementById('btn-reload-ext'),
  btnLogout: document.getElementById('btn-logout'),

  // 图床面板
  imgbedCategorySelect: document.getElementById('imgbed-category-select'),
  imgbedDragOverlay: document.getElementById('imgbed-drag-overlay'),
  imgbedFileInput: document.getElementById('imgbed-file-input'),
  imgbedLatestBar: document.getElementById('imgbed-latest-bar'),
  imgbedLatestUrl: document.getElementById('imgbed-latest-url'),
  btnImgbedCopyUrl: document.getElementById('btn-imgbed-copy-url'),
  btnImgbedCopyMd: document.getElementById('btn-imgbed-copy-md'),
  btnImgbedCopyHtml: document.getElementById('btn-imgbed-copy-html'),
  imgbedList: document.getElementById('imgbed-list'),
  imgbedEmptyState: document.getElementById('imgbed-empty-state'),
  imgbedCategoryModal: document.getElementById('imgbed-category-modal'),
  btnCloseIbCat: document.getElementById('btn-close-ib-cat'),
  btnCancelIbCat: document.getElementById('btn-cancel-ib-cat'),
  btnSaveIbCat: document.getElementById('btn-save-ib-cat'),
  ibCatItemName: document.getElementById('ib-cat-item-name'),
  ibEditCategorySelect: document.getElementById('ib-edit-category-select'),

  // 待办面板与编辑表单
  remindersSearchInput: document.getElementById('reminders-search-input'),
  btnClearRemindersSearch: document.getElementById('btn-clear-reminders-search'),
  remindersFilterPills: document.getElementById('reminders-filter-pills'),
  remindersSpendPill: document.getElementById('reminders-spend-pill'),
  remindersList: document.getElementById('reminders-list'),
  remindersEmptyState: document.getElementById('reminders-empty-state'),
  btnBackFromRem: document.getElementById('btn-back-from-rem'),
  remEditHeaderTitle: document.getElementById('rem-edit-header-title'),
  reminderEditForm: document.getElementById('reminder-edit-form'),
  remType: document.getElementById('rem-type'),
  remPriority: document.getElementById('rem-priority'),
  remTitle: document.getElementById('rem-title'),
  remDueLabel: document.getElementById('rem-due-label'),
  remDue: document.getElementById('rem-due'),
  remAdvance: document.getElementById('rem-advance'),
  remSubFields: document.getElementById('rem-sub-fields'),
  remCycle: document.getElementById('rem-cycle'),
  remPrice: document.getElementById('rem-price'),
  remCurrency: document.getElementById('rem-currency'),
  remAutoRenew: document.getElementById('rem-auto-renew'),
  remNotes: document.getElementById('rem-notes'),
  remNotifyTg: document.getElementById('rem-notify-tg'),
  remNotifyBark: document.getElementById('rem-notify-bark'),
  remFormAlert: document.getElementById('rem-form-alert'),
  btnCancelRem: document.getElementById('btn-cancel-rem'),
  btnSubmitRem: document.getElementById('btn-submit-rem'),
};

// ==================== 实用工具函数 ====================

function showToast(message, duration = 2200) {
  if (!elements.toast) return;
  elements.toast.textContent = message;
  elements.toast.classList.remove('hidden');
  clearTimeout(elements.toast._timer);
  elements.toast._timer = setTimeout(() => {
    elements.toast.classList.add('hidden');
  }, duration);
}

/**
 * 扩展内置轻量异步确认弹窗（替代同步 window.confirm，防止 Chrome MV3 Popup 浮窗失焦自动关闭）
 */
function showPopupConfirm(message, confirmLabel = '确认删除') {
  return new Promise((resolve) => {
    const existing = document.getElementById('zenlink-ext-confirm-overlay');
    if (existing) existing.remove();

    const overlay = document.createElement('div');
    overlay.id = 'zenlink-ext-confirm-overlay';
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:9999;background:rgba(15,23,42,0.45);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;padding:16px;';

    const card = document.createElement('div');
    card.style.cssText =
      'width:100%;max-width:300px;background:var(--bg-card,#ffffff);color:var(--text-main,#0f172a);border:1px solid var(--border-color,rgba(148,163,184,0.28));border-radius:14px;padding:16px;box-shadow:0 16px 40px rgba(0,0,0,0.24);font-size:13px;line-height:1.5;';

    const msgEl = document.createElement('div');
    msgEl.textContent = String(message || '确认执行此操作？');
    msgEl.style.cssText = 'margin-bottom:14px;word-break:break-word;font-weight:500;';

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.textContent = '取消';
    cancelBtn.style.cssText =
      'padding:6px 12px;border-radius:8px;border:1px solid var(--border-color,rgba(148,163,184,0.35));background:transparent;color:inherit;font-size:12px;cursor:pointer;';

    const okBtn = document.createElement('button');
    okBtn.type = 'button';
    okBtn.textContent = confirmLabel;
    okBtn.style.cssText =
      'padding:6px 12px;border-radius:8px;border:none;background:#ef4444;color:#ffffff;font-size:12px;font-weight:600;cursor:pointer;';

    const finish = (val) => {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        finish(false);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        finish(true);
      }
    };

    cancelBtn.addEventListener('click', () => finish(false));
    okBtn.addEventListener('click', () => finish(true));
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) finish(false);
    });
    document.addEventListener('keydown', onKey);

    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    card.appendChild(msgEl);
    card.appendChild(actions);
    overlay.appendChild(card);
    document.body.appendChild(overlay);
    okBtn.focus();
  });
}

function switchView(viewName) {
  state.currentView = viewName;
  Object.keys(elements.views).forEach((name) => {
    if (elements.views[name]) {
      if (name === viewName) {
        elements.views[name].classList.remove('hidden');
      } else {
        elements.views[name].classList.add('hidden');
      }
    }
  });
}

function normalizeUrl(url) {
  if (!url) return '';
  let trimmed = url.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      return '';
    }
    trimmed = 'http://' + trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function isSafeHttpUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function toSafeHttpUrl(raw) {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!isSafeHttpUrl(trimmed)) return '';
  return trimmed;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function setButtonLoading(btn, loading, text) {
  if (!btn) return;
  btn.disabled = loading;
  const textEl = btn.querySelector('.btn-text') || btn.querySelector('span:last-child');
  const spinnerEl = btn.querySelector('.btn-spinner');
  if (textEl && text) textEl.textContent = text;
  if (spinnerEl) {
    if (loading) spinnerEl.classList.remove('hidden');
    else spinnerEl.classList.add('hidden');
  }
}

// ==================== 终极丝滑横向滑动与拖拽 ====================

function enableSmoothDragAndWheel(container) {
  if (!container) return;

  container.addEventListener('wheel', (e) => {
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
      e.preventDefault();
      container.scrollLeft += e.deltaY;
    }
  }, { passive: false });

  let isDown = false;
  let startX = 0;
  let scrollLeft = 0;
  let hasDragged = false;

  container.addEventListener('mousedown', (e) => {
    isDown = true;
    hasDragged = false;
    startX = e.pageX - container.offsetLeft;
    scrollLeft = container.scrollLeft;
  });

  window.addEventListener('mouseup', () => {
    if (isDown) {
      isDown = false;
      setTimeout(() => {
        hasDragged = false;
      }, 50);
    }
  });

  container.addEventListener('mousemove', (e) => {
    if (!isDown) return;
    const x = e.pageX - container.offsetLeft;
    const walk = (x - startX) * 1.5;
    if (Math.abs(walk) > 4) {
      hasDragged = true;
      e.preventDefault();
      container.scrollLeft = scrollLeft - walk;
    }
  });

  container.addEventListener('click', (e) => {
    if (hasDragged) {
      e.preventDefault();
      e.stopPropagation();
    }
  }, true);
}

// ==================== API 请求客户端 ====================

let isHandlingAuthExpired = false;

async function request(path, options = {}) {
  const url = `${state.serverUrl}${path}`;
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (state.token) {
    headers['Authorization'] = `Bearer ${state.token}`;
  }

  const timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 15000;
  const ctrl = !options.signal ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      ...options,
      headers,
      signal: options.signal || ctrl?.signal,
    });
    if (timer) clearTimeout(timer);

    const data = await res.json().catch(() => null);

    if (res.status === 401) {
      if (path !== '/api/auth/login' && !isHandlingAuthExpired) {
        isHandlingAuthExpired = true;
        showToast('登录已过期，请重新登录');
        Promise.resolve(handleLogout()).finally(() => {
          setTimeout(() => { isHandlingAuthExpired = false; }, 1500);
        });
      }
      throw new Error((data && data.error) || '未授权或登录已过期');
    }

    if (!res.ok) {
      throw new Error((data && data.error) || `请求失败 (${res.status})`);
    }

    return data;
  } catch (err) {
    if (timer) clearTimeout(timer);
    if (err && err.name === 'AbortError') {
      throw new Error('请求超时，请检查服务端网络连接');
    }
    if (err.message && (err.message.includes('Failed to fetch') || err.message.includes('NetworkError'))) {
      throw new Error('无法连接到服务端，请检查服务端地址是否正确且运行正常');
    }
    throw err;
  }
}

// ==================== 初始化与秒开架构 ====================

async function init() {
  // 检查是否在全高独立伴随工作台窗口或 Chrome 侧边栏中运行
  const isSidePanel = window.location.pathname.includes('sidepanel') ||
                      window.location.search.includes('window') || 
                      window.location.search.includes('sidepanel') ||
                      (document.documentElement.classList.contains('in-sidepanel') && !document.documentElement.classList.contains('in-popup'));
  if (isSidePanel) {
    document.documentElement.classList.remove('in-popup');
    document.body.classList.remove('in-popup');
    document.documentElement.classList.add('in-sidepanel');
    document.body.classList.add('in-sidepanel');
    if (window.location.search.includes('window')) {
      document.documentElement.classList.add('in-window');
      document.body.classList.add('in-window');
    }
  } else {
    document.documentElement.classList.remove('in-sidepanel', 'in-window');
    document.body.classList.remove('in-sidepanel', 'in-window');
    document.documentElement.classList.add('in-popup');
    document.body.classList.add('in-popup');
  }

  // 1. 读取本地缓存，做到 0 延迟秒开
  const stored = await chrome.storage.local.get([
    'serverUrl',
    'authToken',
    'authUser',
    'siteName',
    'cachedCategories',
    'cachedBookmarks',
    'cachedNotes',
    'cachedNoteCategories',
    'selectedTopCatId',
    'selectedSubCatId',
    'selectedNoteCatId',
    'activeModule',
    'selectedAiModel',
    'cachedImgbedItems',
    'cachedImgbedCategories',
    'selectedImgbedCategoryId',
    'cachedReminders',
    'cachedReminderStats',
    'selectedReminderFilter',
  ]);

  state.serverUrl = stored.serverUrl || '';
  state.token = stored.authToken || '';
  state.user = stored.authUser || null;
  state.siteName = stored.siteName || 'ZenLink';
  state.categories = Array.isArray(stored.cachedCategories) ? stored.cachedCategories : [];
  state.bookmarks = Array.isArray(stored.cachedBookmarks) ? stored.cachedBookmarks : [];
  state.notes = Array.isArray(stored.cachedNotes) ? stored.cachedNotes : [];
  state.noteCategories = Array.isArray(stored.cachedNoteCategories) ? stored.cachedNoteCategories : [];
  state.selectedTopCatId = stored.selectedTopCatId || 'all';
  state.selectedSubCatId = stored.selectedSubCatId || 'all';
  state.selectedNoteCatId = stored.selectedNoteCatId || 'all';
  state.activeModule = stored.activeModule || 'nav';
  state.selectedAiModel = stored.selectedAiModel || '';
  state.imgbedCategories = Array.isArray(stored.cachedImgbedCategories) ? stored.cachedImgbedCategories : [];
  state.imgbedItems = Array.isArray(stored.cachedImgbedItems) ? stored.cachedImgbedItems : [];
  state.selectedImgbedCategoryId = stored.selectedImgbedCategoryId || 'all';
  state.reminders = Array.isArray(stored.cachedReminders) ? stored.cachedReminders : [];
  state.reminderStats = stored.cachedReminderStats || null;
  state.selectedReminderFilter = stored.selectedReminderFilter || 'all';

  // 绑定拖拽与自定义下拉组件
  enableSmoothDragAndWheel(elements.categoryPills);
  enableSmoothDragAndWheel(elements.subcategoryPills);
  enableSmoothDragAndWheel(elements.noteCategoryPills);
  initCustomSelects();
  bindEvents();

  // 2. 读取已保存草稿（防止弹窗失焦关闭后输入内容丢失）
  const { localDraft, secretDraft } = await loadSavedDrafts();

  // 3. 检查登录态
  if (state.serverUrl && state.token) {
    // 恢复搜索关键词
    if (localDraft && typeof localDraft.searchQuery === 'string' && localDraft.searchQuery) {
      state.searchQuery = localDraft.searchQuery;
      if (elements.searchInput) elements.searchInput.value = state.searchQuery;
      if (elements.btnClearSearch) elements.btnClearSearch.classList.remove('hidden');
    }
    if (localDraft && typeof localDraft.notesSearchQuery === 'string' && localDraft.notesSearchQuery) {
      state.notesSearchQuery = localDraft.notesSearchQuery;
      if (elements.notesSearchInput) elements.notesSearchInput.value = state.notesSearchQuery;
      if (elements.btnClearNotesSearch) elements.btnClearNotesSearch.classList.remove('hidden');
    }

    switchView('main');
    switchModule(state.activeModule);
    renderCategoryPills();
    renderSubCategoryPills();
    renderBookmarks();
    renderNoteCategoryPills();
    renderNotes();
    renderImgbedCategorySelect();
    renderImgbedItems();
    renderReminders();

    // 恢复 AI 输入草稿与最近会话
    if (localDraft && typeof localDraft.aiPromptDraft === 'string' && localDraft.aiPromptDraft) {
      if (elements.aiPromptInput) {
        elements.aiPromptInput.value = localDraft.aiPromptDraft;
        resizeAiPromptInput();
      }
    }
    if (localDraft && localDraft.aiConversationId) {
      state.aiConversationId = localDraft.aiConversationId;
      updateAiSessionTitle(localDraft.aiSessionTitle || '对话');
      openConversation(localDraft.aiConversationId, { preserveTitle: localDraft.aiSessionTitle });
    }

    // 4. 读取当前活动标签页
    getActiveWebTab().then((tab) => {
      if (tab) {
        state.activeTab = tab;
        updateActiveTabBanners(tab);
      }
    }).catch(() => {});

    // 5. 后台静默增量拉取最新数据（若当前已在 imgbed 页则 switchModule 已拉取，避免重复请求）
    silentSyncData();
    initAiSettings();
    if (state.activeModule !== 'imgbed') {
      loadImgbedData(true);
    }

    // 6. 检查是否存在右键菜单发起的「添加当前网页到书签」待处理任务（优先于草稿）
    let handledPendingBookmark = false;
    try {
      const storedPending = await chrome.storage.local.get(['pendingAddBookmark']);
      if (storedPending && storedPending.pendingAddBookmark && Date.now() - storedPending.pendingAddBookmark.timestamp < 180000) {
        const pending = storedPending.pendingAddBookmark;
        await chrome.storage.local.remove(['pendingAddBookmark']);
        openAddBookmarkView(pending, false);
        handledPendingBookmark = true;
      }
    } catch (e) {}

    // 7. 恢复失焦关闭前正在编辑的子视图与表单草稿
    if (!handledPendingBookmark && localDraft) {
      if (localDraft.activeView === 'add' && localDraft.addBookmarkDraft) {
        restoreAddBookmarkDraft(localDraft.addBookmarkDraft);
      } else if (localDraft.activeView === 'noteEdit' && localDraft.noteEditDraft) {
        restoreNoteEditDraft(localDraft.noteEditDraft);
      } else if (localDraft.activeView === 'settings') {
        openSettingsView();
      }
    }
  } else {
    prepareLoginView(state.serverUrl || 'http://127.0.0.1:3000', localDraft && localDraft.loginDraft, secretDraft);
  }

  draftState.initialized = true;
  scheduleDraftSave(true);
}

function updateActiveTabBanners(tab) {
  const title = tab.title || tab.url || '未知页面';
  if (elements.tabTitle) {
    elements.tabTitle.textContent = title;
    elements.tabTitle.title = title;
  }
  if (elements.tabFavicon) {
    elements.tabFavicon.src = tab.favIconUrl || 'icons/icon16.png';
    elements.tabFavicon.onerror = () => { elements.tabFavicon.src = 'icons/icon16.png'; };
  }
  if (elements.noteClipTitle) {
    elements.noteClipTitle.textContent = `剪藏「${title.slice(0, 30)}${title.length > 30 ? '...' : ''}」`;
    elements.noteClipTitle.title = title;
  }
}

function prepareLoginView(defaultUrl, loginDraft = null, secretDraft = null) {
  switchView('login');
  const savedServerUrl = loginDraft && typeof loginDraft.serverUrl === 'string' && loginDraft.serverUrl.trim()
    ? loginDraft.serverUrl
    : (defaultUrl || '');
  if (elements.serverUrlInput) elements.serverUrlInput.value = savedServerUrl;
  if (elements.loginUsernameInput) {
    elements.loginUsernameInput.value = (loginDraft && typeof loginDraft.username === 'string') ? loginDraft.username : '';
  }
  if (elements.loginPasswordInput) {
    elements.loginPasswordInput.value = (secretDraft && typeof secretDraft.password === 'string') ? secretDraft.password : '';
  }
  if (elements.loginTotpInput) {
    elements.loginTotpInput.value = (secretDraft && typeof secretDraft.totpCode === 'string') ? secretDraft.totpCode : '';
  }
  if (elements.loginAlert) elements.loginAlert.classList.add('hidden');
  draftState.loginRequireTotp = !!(loginDraft && loginDraft.requireTotp);
  if (elements.totpGroup) {
    if (draftState.loginRequireTotp) {
      elements.totpGroup.classList.remove('hidden');
    } else {
      elements.totpGroup.classList.add('hidden');
    }
  }
}

// ==================== 模块切换 (左下角 Dock) ====================

function switchModule(modName) {
  if (!['nav', 'ai', 'notes', 'snippets', 'imgbed', 'drive', 'reminders', 'clipboard'].includes(modName)) modName = 'nav';
  state.activeModule = modName;
  Promise.resolve(chrome.storage.local.set({ activeModule: modName })).catch(() => {});

  // 切换底栏高亮
  elements.footerNavTabs.forEach((btn) => {
    if (btn.dataset.mod === modName) {
      btn.classList.add('active');
    } else {
      btn.classList.remove('active');
    }
  });

  // 切换主内容面板
  Object.keys(elements.panes).forEach((paneKey) => {
    const paneEl = elements.panes[paneKey];
    if (paneEl) {
      if (paneKey === modName) {
        paneEl.classList.remove('hidden');
      } else {
        paneEl.classList.add('hidden');
      }
    }
  });

  // 关闭 AI 历史抽屉
  closeAiHistoryDrawer();

  // 更新顶栏主操作按钮
  updateMainActionButton();
  // 更新顶栏左上角标题
  updateHeaderTitle();
  // 更新底栏状态文字
  updateFooterStat();

  if (modName === 'imgbed' && state.serverUrl && state.token) {
    loadImgbedData(true);
  } else if (modName === 'reminders' && state.serverUrl && state.token) {
    loadRemindersData(true);
  } else if (modName === 'clipboard' && state.serverUrl && state.token) {
    loadClipboardData(true);
  } else if (modName === 'snippets' && state.serverUrl && state.token) {
    loadSnippetsData();
  } else if (modName === 'drive' && state.serverUrl && state.token) {
    loadDriveDirectory(state.drivePath || '/', false);
  }
  syncClipboardAutoRefreshTimer();
}

// 左上角标题
function updateHeaderTitle() {
  if (!elements.siteTitle) return;
  if (state.activeModule === 'nav') {
    elements.siteTitle.textContent = '我的书签';
    elements.siteTitle.title = '我的书签';
  } else if (state.activeModule === 'notes') {
    elements.siteTitle.textContent = '我的笔记';
    elements.siteTitle.title = '我的笔记';
  } else if (state.activeModule === 'snippets') {
    elements.siteTitle.textContent = '代码片段库';
    elements.siteTitle.title = '代码与 Nexterm 片段库';
  } else if (state.activeModule === 'ai') {
    elements.siteTitle.textContent = 'AI对话';
    elements.siteTitle.title = 'AI对话';
  } else if (state.activeModule === 'imgbed') {
    elements.siteTitle.textContent = '我的图床';
    elements.siteTitle.title = '我的图床';
  } else if (state.activeModule === 'drive') {
    elements.siteTitle.textContent = '我的网盘';
    elements.siteTitle.title = '多云盘直连挂载';
  } else if (state.activeModule === 'reminders') {
    elements.siteTitle.textContent = '我的待办';
    elements.siteTitle.title = '我的待办';
  } else if (state.activeModule === 'clipboard') {
    elements.siteTitle.textContent = '闪传';
    elements.siteTitle.title = '闪传';
  }
}

// 满足需求 3：AI对话页面顶栏下面的左上角显示对话标题不要显示模型名称，例如：新对话
function updateAiSessionTitle(title) {
  state.currentAiTitle = title || '新对话';
  if (elements.aiSessionTitle) {
    elements.aiSessionTitle.textContent = state.currentAiTitle;
    elements.aiSessionTitle.title = `当前会话: ${state.currentAiTitle}`;
  }
}

function updateMainActionButton() {
  if (!elements.btnMainAction || !elements.txtMainAction || !elements.iconMainAction) return;

  if (state.activeModule === 'nav') {
    elements.txtMainAction.textContent = '添加书签';
    elements.btnMainAction.title = '添加书签至导航';
    elements.iconMainAction.innerHTML = '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>';
    elements.btnMainAction.classList.remove('hidden');
  } else if (state.activeModule === 'notes') {
    elements.txtMainAction.textContent = '新建笔记';
    elements.btnMainAction.title = '新建在线笔记';
    elements.iconMainAction.innerHTML = '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>';
    elements.btnMainAction.classList.remove('hidden');
  } else if (state.activeModule === 'ai') {
    // 满足需求：在 AI 对话右上角保留之前的“新对话”按钮
    elements.txtMainAction.textContent = '新对话';
    elements.btnMainAction.title = '开启新对话';
    elements.iconMainAction.innerHTML = '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>';
    elements.btnMainAction.classList.remove('hidden');
  } else if (state.activeModule === 'imgbed') {
    elements.txtMainAction.textContent = '上传图片';
    elements.btnMainAction.title = '选择图片/视频上传至图床';
    elements.iconMainAction.innerHTML = '<path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/>';
    elements.btnMainAction.classList.remove('hidden');
  } else if (state.activeModule === 'reminders') {
    elements.txtMainAction.textContent = state.selectedReminderFilter === 'subscription' ? '新建订阅' : '新建待办';
    elements.btnMainAction.title = state.selectedReminderFilter === 'subscription' ? '新建订阅提醒' : '新建待办';
    elements.iconMainAction.innerHTML = '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>';
    elements.btnMainAction.classList.remove('hidden');
  } else if (state.activeModule === 'snippets') {
    elements.txtMainAction.textContent = '新建片段';
    elements.btnMainAction.title = '新建代码 / 命令 / Nexterm 片段';
    elements.iconMainAction.innerHTML = '<path d="M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z"/>';
    elements.btnMainAction.classList.remove('hidden');
  } else if (state.activeModule === 'drive') {
    if (state.drivePath && state.drivePath !== '/') {
      elements.txtMainAction.textContent = '上传文件';
      elements.btnMainAction.title = `上传至 ${state.drivePath}`;
      elements.iconMainAction.innerHTML = '<path d="M9 16h6v-6h4l-7-7-7 7h4v6zm-4 2h14v2H5v-2z"/>';
      elements.btnMainAction.classList.remove('hidden');
    } else {
      elements.btnMainAction.classList.add('hidden');
    }
  } else if (state.activeModule === 'clipboard') {
    // 闪传改为自动刷新，右上角不再显示「刷新闪传」按钮
    elements.btnMainAction.classList.add('hidden');
  }
}

function updateFooterStat() {
  if (!elements.statCount) return;
  if (state.activeModule === 'nav') {
    elements.statCount.textContent = `${state.bookmarks.length}`;
    elements.statCount.title = `共 ${state.bookmarks.length} 个书签`;
  } else if (state.activeModule === 'notes') {
    elements.statCount.textContent = `${state.notes.length}`;
    elements.statCount.title = `共 ${state.notes.length} 篇笔记`;
  } else if (state.activeModule === 'snippets') {
    elements.statCount.textContent = `${state.snippets.length}`;
    elements.statCount.title = `共 ${state.snippets.length} 条片段`;
  } else if (state.activeModule === 'drive') {
    elements.statCount.textContent = `${state.driveEntries.length}`;
    elements.statCount.title = `当前目录 ${state.driveEntries.length} 项`;
  } else if (state.activeModule === 'ai') {
    elements.statCount.textContent = 'AI';
    elements.statCount.title = 'AI 助手已就绪';
  } else if (state.activeModule === 'imgbed') {
    elements.statCount.textContent = `${state.imgbedItems.length}`;
    elements.statCount.title = `共 ${state.imgbedItems.length} 个图床文件`;
  } else if (state.activeModule === 'reminders') {
    const pendingCount = state.reminderStats && typeof state.reminderStats.totalPending === 'number'
      ? state.reminderStats.totalPending
      : state.reminders.filter((r) => r.status !== 'completed').length;
    elements.statCount.textContent = `${pendingCount}`;
    elements.statCount.title = `待办 ${pendingCount} 项`;
  } else if (state.activeModule === 'clipboard') {
    elements.statCount.textContent = `${state.clipboardItems.length}`;
    elements.statCount.title = `闪传 ${state.clipboardItems.length} 条`;
  }
}

// ==================== 后台静默同步 ====================

async function silentSyncData() {
  if (state.isSyncing) return;
  state.isSyncing = true;

  try {
    const [catRes, bmRes, notesRes, noteCatRes, settingsRes] = await Promise.all([
      request('/api/categories').catch(() => null),
      request('/api/bookmarks').catch(() => null),
      request('/api/notes').catch(() => null),
      request('/api/note-categories').catch(() => null),
      request('/api/settings').catch(() => null),
    ]);

    let hasChanges = false;

    if (catRes && catRes.categories) {
      state.categories = catRes.categories;
      hasChanges = true;
    }
    if (bmRes && bmRes.bookmarks) {
      state.bookmarks = bmRes.bookmarks;
      hasChanges = true;
    }
    if (notesRes && notesRes.notes) {
      state.notes = notesRes.notes;
      hasChanges = true;
    }
    if (noteCatRes && noteCatRes.categories) {
      state.noteCategories = noteCatRes.categories;
      hasChanges = true;
    }
    if (settingsRes && settingsRes.settings) {
      if (settingsRes.settings.site_name) state.siteName = settingsRes.settings.site_name;
      if (settingsRes.settings.imgbed_webp_enabled !== undefined) {
        state.imgbedWebpEnabled = String(settingsRes.settings.imgbed_webp_enabled) !== 'false';
      }
      if (settingsRes.settings.imgbed_webp_quality !== undefined) {
        const q = Number(settingsRes.settings.imgbed_webp_quality);
        if (Number.isFinite(q) && q >= 0.5 && q <= 1) state.imgbedWebpQuality = q;
      }
      if (settingsRes.settings.imgbed_webp_max_dimension !== undefined) {
        const d = Number(settingsRes.settings.imgbed_webp_max_dimension);
        if (Number.isFinite(d) && d >= 0 && d <= 8192) state.imgbedWebpMaxDimension = d;
      }
      chrome.storage.local.set({
        imgbedWebpEnabled: state.imgbedWebpEnabled,
        imgbedWebpQuality: state.imgbedWebpQuality,
        imgbedWebpMaxDimension: state.imgbedWebpMaxDimension,
      }).catch(() => {});
    }

    if (hasChanges) {
      await chrome.storage.local.set({
        cachedCategories: state.categories,
        cachedBookmarks: state.bookmarks,
        cachedNotes: state.notes,
        cachedNoteCategories: state.noteCategories,
        siteName: state.siteName,
      });
      renderCategoryPills();
      renderSubCategoryPills();
      renderBookmarks();
      renderNoteCategoryPills();
      renderNotes();
      updateFooterStat();

      // 若用户当前正在编辑表单且分类列表刚同步回来，无损刷新下拉选项并保留当前选中值
      if (state.currentView === 'add' && elements.bmCategory) {
        const curVal = elements.bmCategory.value || draftState.pendingBookmarkCategoryId || '';
        renderBookmarkCategoryOptions(curVal);
        if (elements.bmCategory.value) draftState.pendingBookmarkCategoryId = '';
      }
      if (state.currentView === 'noteEdit' && elements.noteCategoryInput) {
        const curVal = elements.noteCategoryInput.value || draftState.pendingNoteCategoryId || '';
        renderNoteCategoryOptions();
        if (curVal) {
          elements.noteCategoryInput.value = curVal;
          if (elements.noteCategoryInput.value) draftState.pendingNoteCategoryId = '';
        }
      }
    }
  } catch (err) {
    console.warn('静默同步失败:', err);
  } finally {
    state.isSyncing = false;
  }
}

async function loadData(showSuccessToast = false) {
  if (elements.statCount) elements.statCount.textContent = '同步中...';

  try {
    const [catRes, bmRes, notesRes, noteCatRes, settingsRes] = await Promise.all([
      request('/api/categories'),
      request('/api/bookmarks'),
      request('/api/notes'),
      request('/api/note-categories').catch(() => ({ categories: [] })),
      request('/api/settings').catch(() => null),
    ]);

    state.categories = (catRes && catRes.categories) || [];
    state.bookmarks = (bmRes && bmRes.bookmarks) || [];
    state.notes = (notesRes && notesRes.notes) || [];
    state.noteCategories = (noteCatRes && noteCatRes.categories) || [];
    if (settingsRes && settingsRes.settings) {
      if (settingsRes.settings.site_name) state.siteName = settingsRes.settings.site_name;
      if (settingsRes.settings.imgbed_webp_enabled !== undefined) {
        state.imgbedWebpEnabled = String(settingsRes.settings.imgbed_webp_enabled) !== 'false';
      }
      if (settingsRes.settings.imgbed_webp_quality !== undefined) {
        const q = Number(settingsRes.settings.imgbed_webp_quality);
        if (Number.isFinite(q) && q >= 0.5 && q <= 1) state.imgbedWebpQuality = q;
      }
      if (settingsRes.settings.imgbed_webp_max_dimension !== undefined) {
        const d = Number(settingsRes.settings.imgbed_webp_max_dimension);
        if (Number.isFinite(d) && d >= 0 && d <= 8192) state.imgbedWebpMaxDimension = d;
      }
    }

    await chrome.storage.local.set({
      cachedCategories: state.categories,
      cachedBookmarks: state.bookmarks,
      cachedNotes: state.notes,
      cachedNoteCategories: state.noteCategories,
      imgbedWebpEnabled: state.imgbedWebpEnabled,
      imgbedWebpQuality: state.imgbedWebpQuality,
      imgbedWebpMaxDimension: state.imgbedWebpMaxDimension,
    });

    renderCategoryPills();
    renderSubCategoryPills();
    renderBookmarks();
    renderNoteCategoryPills();
    renderNotes();
    renderImgbedCategorySelect();
    renderImgbedItems();
    renderReminders();
    await Promise.all([loadImgbedData(true), loadRemindersData(true)]);
    updateFooterStat();

    if (showSuccessToast) showToast('已成功同步全站最新数据');
  } catch (err) {
    showToast(err.message || '加载数据失败');
    if (elements.statCount) elements.statCount.textContent = '离线缓存';
  }
}

// ==================== 登录与登出 ====================

let extTgPollTimer = null;
let extTgCountdownTimer = null;

function stopExtTgLoginTimers() {
  if (extTgPollTimer) {
    clearInterval(extTgPollTimer);
    extTgPollTimer = null;
  }
  if (extTgCountdownTimer) {
    clearInterval(extTgCountdownTimer);
    extTgCountdownTimer = null;
  }
}

async function cancelExtTgLogin(silent = false) {
  const cur = state.tgLoginPending;
  stopExtTgLoginTimers();
  state.tgLoginPending = null;
  if (elements.tgLoginPendingBox) elements.tgLoginPendingBox.classList.add('hidden');
  if (elements.btnLogin) elements.btnLogin.classList.remove('hidden');
  if (cur && state.serverUrl) {
    await request('/api/auth/telegram/cancel', {
      method: 'POST',
      body: JSON.stringify({ requestId: cur.requestId, pollSecret: cur.pollSecret }),
    }).catch(() => {});
    if (!silent) showToast('已取消本次 Telegram 登录审批');
  }
}

function setExtLoginMode(mode) {
  cancelExtTgLogin(true);
  state.loginMode = mode === 'telegram' ? 'telegram' : 'password';
  const isTg = state.loginMode === 'telegram';
  if (elements.loginPasswordGroup) elements.loginPasswordGroup.classList.toggle('hidden', isTg);
  if (elements.totpGroup && isTg) elements.totpGroup.classList.add('hidden');
  if (elements.btnLogin) {
    const txt = elements.btnLogin.querySelector('.btn-text');
    if (txt) txt.textContent = isTg ? '发送 Telegram 审批请求' : '连接并登录';
  }
  if (elements.btnTgLoginMode) {
    elements.btnTgLoginMode.textContent = isTg ? '返回账号密码登录' : '改用 Telegram 数字审批登录';
  }
  showLoginAlert('', '');
}

async function finishExtLogin(tokenStr, userObj) {
  state.token = tokenStr;
  state.user = userObj;
  await chrome.storage.local.set({
    serverUrl: state.serverUrl,
    authToken: state.token,
    authUser: state.user,
  });
  showToast('登录成功，正在进入');
  switchView('main');
  switchModule('nav');
  await clearLoginDraft();
  await loadData();
  initAiSettings();
}

async function ensureOriginPermission(rawUrl) {
  if (typeof chrome === 'undefined' || !chrome.permissions) return true;
  let pattern = '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    pattern = `${parsed.origin}/*`;
  } catch {
    return false;
  }
  try {
    const has = await chrome.permissions.contains({ origins: [pattern] });
    if (has) return true;
    const granted = await chrome.permissions.request({ origins: [pattern] });
    return Boolean(granted);
  } catch (e) {
    console.warn('请求服务端域名权限失败:', e);
    return false;
  }
}

async function handleLogin(e) {
  e.preventDefault();
  const serverUrl = normalizeUrl(elements.serverUrlInput.value);
  const username = elements.loginUsernameInput.value.trim();
  const password = elements.loginPasswordInput.value;
  const totpCode = elements.loginTotpInput ? elements.loginTotpInput.value.trim() : '';
  const temporary = Boolean(elements.loginTemporary && elements.loginTemporary.checked);

  if (!serverUrl) {
    showLoginAlert('请输入有效的服务端地址', 'error');
    return;
  }
  if (!username) {
    showLoginAlert('请输入用户名', 'error');
    return;
  }

  const permOk = await ensureOriginPermission(serverUrl);
  if (!permOk) {
    showLoginAlert('未授予该服务端域名的访问权限，无法连接 ZenLink 服务', 'error');
    return;
  }

  state.serverUrl = serverUrl;
  showLoginAlert('', '');

  // Telegram 数字匹配审批登录模式
  if (state.loginMode === 'telegram') {
    setButtonLoading(elements.btnLogin, true, '正在发送审批...');
    try {
      const res = await request('/api/auth/telegram/request', {
        method: 'POST',
        body: JSON.stringify({ username, temporary }),
      });
      state.tgLoginPending = {
        requestId: res.requestId,
        pollSecret: res.pollSecret,
        verifyCode: res.verifyCode,
        remainingSeconds: res.expiresIn || 120,
      };
      if (elements.tgVerifyCode) elements.tgVerifyCode.textContent = res.verifyCode || '--';
      if (elements.tgCountdownText) {
        elements.tgCountdownText.textContent = `等待审批中 · 剩余 ${state.tgLoginPending.remainingSeconds} 秒`;
      }
      if (elements.tgLoginPendingBox) elements.tgLoginPendingBox.classList.remove('hidden');
      if (elements.btnLogin) elements.btnLogin.classList.add('hidden');

      stopExtTgLoginTimers();
      extTgCountdownTimer = setInterval(() => {
        if (!state.tgLoginPending) {
          stopExtTgLoginTimers();
          return;
        }
        if (state.tgLoginPending.remainingSeconds > 0) {
          state.tgLoginPending.remainingSeconds -= 1;
        }
        if (elements.tgCountdownText) {
          elements.tgCountdownText.textContent = `等待审批中 · 剩余 ${state.tgLoginPending.remainingSeconds} 秒`;
        }
      }, 1000);

      let pollingBusy = false;
      extTgPollTimer = setInterval(async () => {
        if (!state.tgLoginPending || pollingBusy) return;
        pollingBusy = true;
        const cur = state.tgLoginPending;
        try {
          const poll = await request('/api/auth/telegram/poll', {
            method: 'POST',
            body: JSON.stringify({ requestId: cur.requestId, pollSecret: cur.pollSecret }),
          });
          if (!state.tgLoginPending || state.tgLoginPending.requestId !== cur.requestId) return;
          if (poll && poll.status === 'approved' && poll.token) {
            stopExtTgLoginTimers();
            state.tgLoginPending = null;
            if (elements.tgLoginPendingBox) elements.tgLoginPendingBox.classList.add('hidden');
            if (elements.btnLogin) elements.btnLogin.classList.remove('hidden');
            await finishExtLogin(poll.token, poll.user || { username });
          } else if (poll && (poll.status === 'rejected' || poll.status === 'expired')) {
            await cancelExtTgLogin(true);
            showLoginAlert(
              poll.status === 'rejected' ? '登录请求已被拒绝或数字不匹配' : '审批已超时，请重新发起',
              'error'
            );
          }
        } catch {
          await cancelExtTgLogin(true);
          showLoginAlert('审批已失效，请重新发起', 'error');
        } finally {
          pollingBusy = false;
        }
      }, 2000);
    } catch (err) {
      showLoginAlert(err.message || '发起 Telegram 审批失败', 'error');
    } finally {
      setButtonLoading(elements.btnLogin, false, '发送 Telegram 审批请求');
    }
    return;
  }

  if (!password) {
    showLoginAlert('请输入密码', 'error');
    return;
  }

  setButtonLoading(elements.btnLogin, true, '正在登录...');

  try {
    const payload = { username, password, temporary };
    if (totpCode) payload.totpCode = totpCode;

    const res = await request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(payload),
    });

    if (res && res.requireTotp) {
      draftState.loginRequireTotp = true;
      if (elements.totpGroup) {
        elements.totpGroup.classList.remove('hidden');
        if (elements.loginTotpInput) elements.loginTotpInput.focus();
      }
      scheduleDraftSave(true);
      showLoginAlert(res.message || '该账户已开启两步验证 (2FA)，请输入 6 位动态验证码', 'error');
      return;
    }

    if (res && res.token) {
      await finishExtLogin(res.token, res.user || { username });
    } else {
      throw new Error('未能获取到有效的登录令牌');
    }
  } catch (err) {
    const msg = err.message || '登录失败';
    if (msg.includes('两步验证') || msg.includes('2FA') || msg.includes('TOTP') || msg.includes('totp')) {
      draftState.loginRequireTotp = true;
      if (elements.totpGroup) {
        elements.totpGroup.classList.remove('hidden');
        elements.loginTotpInput.focus();
      }
      scheduleDraftSave(true);
    }
    showLoginAlert(msg, 'error');
  } finally {
    setButtonLoading(elements.btnLogin, false, '连接并登录');
  }
}

function showLoginAlert(msg, type = 'error') {
  if (!elements.loginAlert) return;
  if (!msg) {
    elements.loginAlert.classList.add('hidden');
    elements.loginAlert.textContent = '';
    return;
  }
  elements.loginAlert.textContent = msg;
  elements.loginAlert.className = `alert-box alert-${type}`;
}

async function handleLogout() {
  state.token = '';
  state.user = null;
  state.bookmarks = [];
  state.categories = [];
  state.notes = [];
  state.noteCategories = [];
  state.imgbedProfiles = [];
  state.imgbedItems = [];
  state.selectedImgbedProfileId = '';
  state.latestImgbedItem = null;
  await chrome.storage.local.remove([
    'authToken',
    'authUser',
    'cachedCategories',
    'cachedBookmarks',
    'cachedNotes',
    'cachedNoteCategories',
    'cachedImgbedProfiles',
    'cachedImgbedItems',
    'selectedImgbedProfileId',
  ]);
  await clearAllDrafts();
  prepareLoginView(state.serverUrl);
  scheduleDraftSave(true);
  showToast('已退出登录');
}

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
    if (iconSrc && iconSrc.startsWith('/')) {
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
          <button class="action-btn btn-open" title="在新标签页打开" data-open="${escapeHtml(bm.url)}">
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
async function handleAiGenerateNoteMeta() {
  const content = elements.noteContentInput ? elements.noteContentInput.value.trim() : '';
  if (!content) {
    showToast('请先输入或剪藏笔记正文，再使用 AI 生成标题与标签');
    return;
  }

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
    });

    if (!response.ok) {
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
    showToast(`AI 生成提示: ${err.message || '请手动输入标题'}`);
  } finally {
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
    });

    if (!response.ok) {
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
    showToast(`AI 摘要生成失败：${err.message || '请检查 AI 配置'}`);
  } finally {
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
    });

    if (!response.ok) {
      const errJson = await response.json().catch(() => null);
      throw new Error((errJson && errJson.error) || `请求失败 (${response.status})`);
    }

    let fullAnswer = '';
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
    aiBubble.textContent = `⚠️ 对话异常: ${err.message || '请检查服务端 AI 配置与网络连接'}`;
  } finally {
    state.isAiStreaming = false;
    if (elements.btnAiSend) elements.btnAiSend.disabled = false;
    if (elements.aiPromptInput) elements.aiPromptInput.focus();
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

// ==================== 我的图床模块 ====================

function resolveImgbedFullUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && state.serverUrl) {
    return `${state.serverUrl.replace(/\/+$/, '')}${trimmed}`;
  }
  return '';
}

function buildImgbedCopyText(item, fmt) {
  const fullUrl = resolveImgbedFullUrl((item && item.failover_url) || (item && item.id ? `/api/imgbed/v/${item.id}` : item && item.url));
  const alt = (item.filename || 'image').replace(/[\[\]()\r\n]/g, '');
  const isVid = (item.mime_type || '').startsWith('video/');
  if (fmt === 'url') return fullUrl;
  if (fmt === 'markdown') return isVid ? `[${alt}](${fullUrl})` : `![${alt}](${fullUrl})`;
  if (fmt === 'html') return isVid ? `<video src="${fullUrl}" controls></video>` : `<img src="${fullUrl}" alt="${alt}" />`;
  return fullUrl;
}

async function copyImgbedItem(item, fmt) {
  const text = buildImgbedCopyText(item, fmt);
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    const map = { url: '直链 URL', markdown: 'Markdown', html: 'HTML' };
    showToast(`已复制 ${map[fmt] || '链接'}`);
  } catch {
    showToast('复制失败，请检查剪贴板权限');
  }
}

function getImgbedCandidateUrls(item) {
  const list = [];
  if (item && Array.isArray(item.replicas) && item.replicas.length > 0) {
    item.replicas.forEach((r) => {
      const full = resolveImgbedFullUrl(r && r.url);
      if (full && !list.includes(full)) list.push(full);
    });
  }
  const failover = resolveImgbedFullUrl(item && item.failover_url);
  if (failover && !list.includes(failover)) list.push(failover);
  const primary = resolveImgbedFullUrl(item && item.url);
  if (primary && !list.includes(primary)) list.push(primary);
  return list;
}

async function loadImgbedData(silent = false) {
  if (!state.serverUrl || !state.token) return;
  try {
    const itemParams = new URLSearchParams({ limit: '40' });
    if (state.selectedImgbedCategoryId && state.selectedImgbedCategoryId !== 'all') {
      itemParams.set('categoryId', String(state.selectedImgbedCategoryId));
    }
    const [catRes, itemsRes] = await Promise.all([
      request('/api/imgbed/categories').catch(() => null),
      request(`/api/imgbed/items?${itemParams.toString()}`).catch(() => null),
    ]);
    if (catRes && Array.isArray(catRes.categories)) {
      state.imgbedCategories = catRes.categories;
      Promise.resolve(chrome.storage.local.set({
        cachedImgbedCategories: state.imgbedCategories,
      })).catch(() => {});
      renderImgbedCategorySelect();
    }
    if (itemsRes && Array.isArray(itemsRes.items)) {
      state.imgbedItems = itemsRes.items;
      Promise.resolve(chrome.storage.local.set({ cachedImgbedItems: state.imgbedItems })).catch(() => {});
      renderImgbedItems();
      updateFooterStat();
    }
  } catch (err) {
    if (!silent) showToast(err.message || '加载图床数据失败');
  }
}

function renderImgbedCategorySelect() {
  if (!elements.imgbedCategorySelect) return;
  const cur = String(state.selectedImgbedCategoryId || 'all');
  let html = `<option value="all" ${cur === 'all' ? 'selected' : ''}>全部图片</option>`;
  state.imgbedCategories.forEach((c) => {
    const selected = cur === String(c.id) ? 'selected' : '';
    const countSuffix = typeof c.count === 'number' ? ` (${c.count})` : '';
    html += `<option value="${escapeHtml(String(c.id))}" ${selected}>${escapeHtml(c.name)}${countSuffix}</option>`;
  });
  html += `<option value="uncategorized" ${cur === 'uncategorized' ? 'selected' : ''}>未分类</option>`;
  elements.imgbedCategorySelect.innerHTML = html;
}

function renderImgbedLatestBar() {
  if (!elements.imgbedLatestBar || !elements.imgbedLatestUrl) return;
  if (!state.latestImgbedItem) {
    elements.imgbedLatestBar.classList.add('hidden');
    return;
  }
  const fullUrl = resolveImgbedFullUrl(
    state.latestImgbedItem.failover_url ||
      (state.latestImgbedItem.id ? `/api/imgbed/v/${state.latestImgbedItem.id}` : state.latestImgbedItem.url)
  );
  elements.imgbedLatestUrl.textContent = fullUrl;
  elements.imgbedLatestUrl.title = fullUrl;
  elements.imgbedLatestBar.classList.remove('hidden');
}

function renderImgbedItems() {
  if (!elements.imgbedList) return;
  if (!state.imgbedItems.length) {
    elements.imgbedList.innerHTML = '';
    if (elements.imgbedEmptyState) elements.imgbedEmptyState.classList.remove('hidden');
    return;
  }
  if (elements.imgbedEmptyState) elements.imgbedEmptyState.classList.add('hidden');

  let html = '';
  const ibCatNameMap = new Map();
  (state.imgbedCategories || []).forEach((c) => ibCatNameMap.set(Number(c.id), c.name));

  state.imgbedItems.forEach((item) => {
    const candidates = getImgbedCandidateUrls(item);
    const firstUrl = toSafeHttpUrl(candidates[0] || resolveImgbedFullUrl(item.url));
    const openUrl = toSafeHttpUrl(resolveImgbedFullUrl(item.failover_url || (item.id ? `/api/imgbed/v/${item.id}` : item.url)) || firstUrl);
    const isVid = (item.mime_type || '').startsWith('video/');
    const mediaHtml = isVid
      ? `<video class="imgbed-thumb" data-item-id="${escapeHtml(item.id)}" src="${escapeHtml(firstUrl)}" muted preload="metadata"></video>`
      : `<img class="imgbed-thumb" data-item-id="${escapeHtml(item.id)}" src="${escapeHtml(firstUrl)}" loading="lazy" alt="" />`;
    const catName = item.category_id && ibCatNameMap.has(Number(item.category_id))
      ? ibCatNameMap.get(Number(item.category_id))
      : '未分类';

    html += `
      <div class="imgbed-card" data-item-id="${escapeHtml(item.id)}">
        <div class="imgbed-thumb-wrap" data-open-url="${escapeHtml(openUrl)}" title="新标签打开">
          ${mediaHtml}
        </div>
        <div class="imgbed-card-body">
          <div class="imgbed-card-meta-row">
            <div class="imgbed-card-name" title="${escapeHtml(item.filename)}">${escapeHtml(item.filename)}</div>
            <button type="button" class="imgbed-cat-chip btn-ib-cat" data-id="${escapeHtml(item.id)}" title="点击修改图片分类">${escapeHtml(catName)}</button>
          </div>
          <div class="imgbed-card-actions">
            <button type="button" class="btn btn-xs btn-primary btn-ib-copy-url" data-id="${escapeHtml(item.id)}">URL</button>
            <button type="button" class="btn btn-xs btn-secondary btn-ib-copy-md" data-id="${escapeHtml(item.id)}">MD</button>
            <button type="button" class="btn-icon btn-ib-del" data-id="${escapeHtml(item.id)}" title="删除">
              <svg class="icon-xs" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
            </button>
          </div>
        </div>
      </div>
    `;
  });

  elements.imgbedList.innerHTML = html;

  // 多渠道加载容灾：A 渠道加载失败自动回退至 B 渠道
  elements.imgbedList.querySelectorAll('.imgbed-thumb').forEach((mediaEl) => {
    mediaEl.addEventListener('error', () => {
      const itemId = mediaEl.dataset.itemId;
      const item = state.imgbedItems.find((x) => x.id === itemId);
      if (!item) return;
      const candidates = getImgbedCandidateUrls(item);
      const nextIdx = Number(mediaEl.dataset.retryIdx || '0') + 1;
      if (nextIdx < candidates.length) {
        mediaEl.dataset.retryIdx = String(nextIdx);
        mediaEl.src = candidates[nextIdx];
      }
    });
  });

  elements.imgbedList.querySelectorAll('.imgbed-thumb-wrap').forEach((wrap) => {
    wrap.addEventListener('click', () => {
      const url = wrap.dataset.openUrl;
      if (isSafeHttpUrl(url)) chrome.tabs.create({ url });
    });
  });

  elements.imgbedList.querySelectorAll('.btn-ib-cat').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const item = state.imgbedItems.find((x) => x.id === btn.dataset.id);
      if (item) openImgbedCategoryModal(item);
    });
  });

  elements.imgbedList.querySelectorAll('.btn-ib-copy-url').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.imgbedItems.find((x) => x.id === btn.dataset.id);
      if (item) copyImgbedItem(item, 'url');
    });
  });

  elements.imgbedList.querySelectorAll('.btn-ib-copy-md').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.imgbedItems.find((x) => x.id === btn.dataset.id);
      if (item) copyImgbedItem(item, 'markdown');
    });
  });

  elements.imgbedList.querySelectorAll('.btn-ib-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      if (!id || !(await showPopupConfirm('确定删除该图床记录？（所有已同步渠道的本机/R2 文件将一并清理）'))) return;
      try {
        await request(`/api/imgbed/items/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.imgbedItems = state.imgbedItems.filter((x) => x.id !== id);
        if (state.latestImgbedItem && state.latestImgbedItem.id === id) {
          state.latestImgbedItem = null;
          renderImgbedLatestBar();
        }
        Promise.resolve(chrome.storage.local.set({ cachedImgbedItems: state.imgbedItems })).catch(() => {});
        renderImgbedItems();
        updateFooterStat();
        showToast('已删除');
      } catch (err) {
        showToast(err.message || '删除失败');
      }
    });
  });
}

async function compressExtensionImageToWebp(file) {
  const enabled = state.imgbedWebpEnabled !== false;
  if (!enabled || !file) return { file, processed: false, originalBytes: file ? file.size : 0, finalBytes: file ? file.size : 0 };
  const mime = (file.type || '').toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/bmp', 'image/webp'].includes(mime)) {
    return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
  }
  if (mime === 'image/webp' && file.size < 8192) {
    return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
  }
  let bitmap = null;
  try {
    bitmap = await createImageBitmap(file);
    let w = bitmap.width;
    let h = bitmap.height;
    let resized = false;
    const maxDim = Number(state.imgbedWebpMaxDimension) || 0;
    if (maxDim > 0 && Math.max(w, h) > maxDim) {
      const ratio = maxDim / Math.max(w, h);
      w = Math.max(1, Math.round(w * ratio));
      h = Math.max(1, Math.round(h * ratio));
      resized = true;
    }
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bitmap, 0, 0, w, h);

    const quality = Number(state.imgbedWebpQuality) || 0.85;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
    if (!blob || blob.size === 0 || blob.type !== 'image/webp') {
      return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
    }
    if (mime === 'image/webp' && !resized && blob.size >= file.size) {
      return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
    }
    if (mime !== 'image/jpeg' && mime !== 'image/jpg' && !resized && blob.size > file.size * 1.2) {
      return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
    }
    const baseName = (file.name || 'image').replace(/\.[^.]{1,8}$/, '') || 'image';
    const nextFile = new File([blob], `${baseName}.webp`, { type: 'image/webp', lastModified: Date.now() });
    return { file: nextFile, processed: true, originalBytes: file.size, finalBytes: nextFile.size };
  } catch {
    return { file, processed: false, originalBytes: file.size, finalBytes: file.size };
  } finally {
    if (bitmap && typeof bitmap.close === 'function') {
      try { bitmap.close(); } catch {}
    }
  }
}

async function uploadImgbedFiles(fileList) {
  const files = Array.from(fileList || []).filter((f) => f && f.size > 0);
  if (!files.length || state.isImgbedUploading) return;
  if (!state.serverUrl || !state.token) {
    showToast('请先登录 ZenLink 账号');
    return;
  }

  state.isImgbedUploading = true;
  let successCount = 0;
  let lastItem = null;
  let compressedCount = 0;
  let totalOrigBytes = 0;
  let totalFinalBytes = 0;
  const warnings = [];

  try {
    for (let i = 0; i < files.length; i++) {
      const rawFile = files[i];
      const compressed = await compressExtensionImageToWebp(rawFile);
      const file = compressed.file;
      if (compressed.processed) {
        compressedCount++;
        totalOrigBytes += compressed.originalBytes;
        totalFinalBytes += compressed.finalBytes;
      }
      if (elements.imgbedDropzoneText) {
        elements.imgbedDropzoneText.textContent = `正在同步上传 (${i + 1}/${files.length}): ${file.name}`;
      }
      const formData = new FormData();
      if (
        state.selectedImgbedCategoryId &&
        state.selectedImgbedCategoryId !== 'all' &&
        state.selectedImgbedCategoryId !== 'uncategorized'
      ) {
        formData.append('categoryId', String(state.selectedImgbedCategoryId));
      }
      formData.append('file', file, file.name || 'paste.png');

      const res = await fetch(`${state.serverUrl}/api/imgbed/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${state.token}` },
        body: formData,
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401) {
        showToast('登录已过期，请重新登录');
        handleLogout();
        return;
      }
      if (!res.ok || !data || !data.item) {
        showToast(`${file.name}: ${(data && data.error) || `上传失败 (${res.status})`}`);
        continue;
      }
      successCount++;
      lastItem = data.item;
      if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        warnings.push(...data.warnings);
      }
      state.imgbedItems.unshift(data.item);
    }

    if (lastItem) {
      state.latestImgbedItem = lastItem;
      renderImgbedLatestBar();
      Promise.resolve(chrome.storage.local.set({ cachedImgbedItems: state.imgbedItems.slice(0, 60) })).catch(() => {});
      renderImgbedItems();
      updateFooterStat();
      let compressHint = '';
      if (compressedCount > 0 && totalOrigBytes > 0) {
        const pct = Math.round(((totalOrigBytes - totalFinalBytes) / totalOrigBytes) * 100);
        compressHint = pct > 0 ? `（WebP 省流 ${pct}%）` : '（已转 WebP 清 EXIF）';
      }
      if (warnings.length > 0) {
        showToast('上传成功（部分同步异常）', 3200);
      } else {
        showToast(successCount > 1 ? `已成功上传 ${successCount} 个文件${compressHint}` : `上传成功${compressHint}`);
      }
    }
  } catch (err) {
    showToast(err.message || '上传失败，请检查网络连接');
  } finally {
    state.isImgbedUploading = false;
    if (elements.imgbedDropzoneText) {
      elements.imgbedDropzoneText.textContent = '点击选图、拖入文件，或 Ctrl+V 粘贴上传';
    }
    if (elements.imgbedFileInput) elements.imgbedFileInput.value = '';
  }
}

// ==================== 我的待办与订阅提醒模块 ====================

const REMINDER_CYCLE_LABELS = {
  weekly: '每周',
  monthly: '每月',
  quarterly: '每季',
  yearly: '每年',
  once: '一次性',
};

function formatReminderDatetimeLocal(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatReminderShortDue(isoStr) {
  if (!isoStr) return '未设置时间';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getReminderDueBadge(item) {
  if (!item || !item.due_at || item.status === 'completed') return null;
  const diffMs = new Date(item.due_at).getTime() - Date.now();
  const diffDays = Math.ceil(diffMs / 86400000);
  if (diffMs < 0) return { label: '已逾期', tone: 'danger' };
  if (diffDays <= 1) return { label: '今天/明天', tone: 'danger' };
  if (diffDays <= 7) return { label: `${diffDays}天内`, tone: 'warn' };
  return { label: `${diffDays}天后`, tone: 'normal' };
}

function renderReminderFilterPills() {
  if (!elements.remindersFilterPills) return;
  const cur = state.selectedReminderFilter || 'all';
  elements.remindersFilterPills.querySelectorAll('.pill').forEach((pill) => {
    pill.classList.toggle('active', pill.dataset.filter === cur);
  });
}

function updateReminderSpendPill() {
  if (!elements.remindersSpendPill) return;
  const spend = state.reminderStats && Number(state.reminderStats.monthlySpendCny || 0);
  if (spend > 0) {
    elements.remindersSpendPill.textContent = `月均 ¥${spend.toFixed(2)}`;
    elements.remindersSpendPill.classList.remove('hidden');
  } else {
    elements.remindersSpendPill.classList.add('hidden');
  }
}

async function loadRemindersData(silent = false) {
  if (!state.serverUrl || !state.token) return;
  try {
    const params = new URLSearchParams();
    if (state.selectedReminderFilter && state.selectedReminderFilter !== 'all') {
      params.set('filter', state.selectedReminderFilter);
    }
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await request(`/api/reminders${qs}`);
    if (data && Array.isArray(data.reminders)) {
      state.reminders = data.reminders;
      state.reminderStats = data.stats || null;
      Promise.resolve(chrome.storage.local.set({
        cachedReminders: state.reminders.slice(0, 100),
        cachedReminderStats: state.reminderStats,
      })).catch(() => {});
      renderReminderFilterPills();
      updateReminderSpendPill();
      renderReminders();
      updateFooterStat();
    }
  } catch (err) {
    if (!silent) showToast(err.message || '加载待办失败');
  }
}

function renderReminders() {
  if (!elements.remindersList) return;
  renderReminderFilterPills();
  updateReminderSpendPill();

  const q = (state.remindersSearchQuery || '').trim().toLowerCase();
  const list = state.reminders.filter((item) => {
    if (!q) return true;
    return (
      (item.title || '').toLowerCase().includes(q) ||
      (item.notes || '').toLowerCase().includes(q)
    );
  });

  if (!list.length) {
    elements.remindersList.innerHTML = '';
    if (elements.remindersEmptyState) elements.remindersEmptyState.classList.remove('hidden');
    return;
  }
  if (elements.remindersEmptyState) elements.remindersEmptyState.classList.add('hidden');

  let html = '';
  list.forEach((item) => {
    const isCompleted = item.status === 'completed';
    const isSub = item.type === 'subscription';
    const dueBadge = getReminderDueBadge(item);
    const cycleLabel = REMINDER_CYCLE_LABELS[item.billing_cycle] || item.billing_cycle;

    html += `
      <div class="reminder-card ${isCompleted ? 'completed' : ''}" data-rem-id="${escapeHtml(item.id)}">
        <div class="reminder-left">
          <button type="button" class="reminder-check-btn ${isCompleted ? 'checked' : ''}" data-id="${escapeHtml(item.id)}" title="${isCompleted ? '恢复待办' : '标记已完成'}">
            ${isCompleted ? '✓' : ''}
          </button>
          <div class="reminder-main">
            <div class="reminder-title-row">
              <span class="reminder-title">${escapeHtml(item.title)}</span>
              ${isSub ? `<span class="rem-badge">${escapeHtml(cycleLabel)}</span>` : ''}
              ${isSub && item.price !== null && item.price !== undefined ? `<span class="rem-badge">${escapeHtml(item.currency || 'CNY')} ${escapeHtml(String(item.price))}</span>` : ''}
              ${item.priority === 'high' && !isCompleted ? '<span class="rem-badge rem-badge-danger">重要</span>' : ''}
              ${dueBadge ? `<span class="rem-badge ${dueBadge.tone === 'danger' ? 'rem-badge-danger' : dueBadge.tone === 'warn' ? 'rem-badge-warn' : ''}">${escapeHtml(dueBadge.label)}</span>` : ''}
            </div>
            <div class="reminder-meta">
              <span>${escapeHtml(formatReminderShortDue(item.due_at))}</span>
              ${item.advance_days > 0 ? `<span>提前${item.advance_days}天</span>` : ''}
              ${item.notes ? `<span class="truncate" style="max-width:160px;">${escapeHtml(item.notes)}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="reminder-actions">
          ${isSub && item.billing_cycle !== 'once' ? `<button type="button" class="btn btn-xs btn-secondary btn-rem-renew" data-id="${escapeHtml(item.id)}" title="已完成本次续费并顺延">续费</button>` : ''}
          <button type="button" class="btn-icon btn-rem-notify" data-id="${escapeHtml(item.id)}" title="立即推送 TG/Bark 通知">
            <svg class="icon-xs" viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
          </button>
          <button type="button" class="btn-icon btn-rem-edit" data-id="${escapeHtml(item.id)}" title="编辑">
            <svg class="icon-xs" viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
          </button>
          <button type="button" class="btn-icon btn-rem-del" data-id="${escapeHtml(item.id)}" title="删除">
            <svg class="icon-xs" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
          </button>
        </div>
      </div>
    `;
  });

  elements.remindersList.innerHTML = html;

  elements.remindersList.querySelectorAll('.reminder-check-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.reminders.find((x) => x.id === btn.dataset.id);
      if (item) toggleReminderComplete(item);
    });
  });

  elements.remindersList.querySelectorAll('.btn-rem-renew').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.reminders.find((x) => x.id === btn.dataset.id);
      if (item) renewReminderItem(item);
    });
  });

  elements.remindersList.querySelectorAll('.btn-rem-notify').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.reminders.find((x) => x.id === btn.dataset.id);
      if (item) notifyReminderNow(item);
    });
  });

  elements.remindersList.querySelectorAll('.btn-rem-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.reminders.find((x) => x.id === btn.dataset.id);
      if (item) openReminderEditView(item);
    });
  });

  elements.remindersList.querySelectorAll('.btn-rem-del').forEach((btn) => {
    btn.addEventListener('click', () => {
      const item = state.reminders.find((x) => x.id === btn.dataset.id);
      if (item) deleteReminderItem(item);
    });
  });
}

function updateReminderEditHeaderAndFields() {
  const isSub = elements.remType && elements.remType.value === 'subscription';
  if (elements.remEditHeaderTitle) {
    if (state.editingReminderId) {
      elements.remEditHeaderTitle.textContent = isSub ? '编辑订阅提醒' : '编辑待办';
    } else {
      elements.remEditHeaderTitle.textContent = isSub ? '新建订阅提醒' : '新建待办';
    }
  }
  if (elements.remDueLabel) {
    elements.remDueLabel.textContent = isSub ? '下次到期时间' : '截止 / 提醒时间';
  }
  if (elements.remSubFields) {
    elements.remSubFields.classList.toggle('hidden', !isSub);
  }
}

function applyExtensionReminderDatePreset(kind) {
  const d = new Date();
  if (kind === 'today18') {
    d.setHours(18, 0, 0, 0);
  } else if (kind === 'tomorrow09') {
    d.setDate(d.getDate() + 1);
    d.setHours(9, 0, 0, 0);
  } else {
    d.setMonth(d.getMonth() + 1);
    d.setHours(9, 0, 0, 0);
  }
  if (elements.remDue) {
    elements.remDue.value = formatReminderDatetimeLocal(d.toISOString());
  }
}

function openReminderEditView(item) {
  state.editingReminderId = item ? item.id : null;
  const defaultType = item ? item.type : (state.selectedReminderFilter === 'subscription' ? 'subscription' : 'todo');
  if (elements.remType) elements.remType.value = defaultType;
  if (elements.remPriority) elements.remPriority.value = (item && item.priority) || 'medium';
  if (elements.remTitle) elements.remTitle.value = (item && item.title) || '';

  if (elements.remDue) {
    if (item) {
      elements.remDue.value = formatReminderDatetimeLocal(item.due_at);
    } else {
      const def = new Date();
      if (defaultType === 'subscription') def.setMonth(def.getMonth() + 1);
      else def.setDate(def.getDate() + 1);
      def.setHours(9, 0, 0, 0);
      elements.remDue.value = formatReminderDatetimeLocal(def.toISOString());
    }
  }

  if (elements.remAdvance) {
    elements.remAdvance.value = String(item ? (item.advance_days || 0) : (defaultType === 'subscription' ? 3 : 0));
  }
  if (elements.remCycle) elements.remCycle.value = (item && item.billing_cycle) || 'monthly';
  if (elements.remPrice) elements.remPrice.value = item && item.price !== null && item.price !== undefined ? String(item.price) : '';
  if (elements.remCurrency) elements.remCurrency.value = (item && item.currency) || 'CNY';
  if (elements.remAutoRenew) elements.remAutoRenew.checked = item ? item.auto_renew !== false : true;
  if (elements.remNotes) elements.remNotes.value = (item && item.notes) || '';

  const channels = item && Array.isArray(item.notify_channels) ? item.notify_channels : ['telegram', 'bark'];
  if (elements.remNotifyTg) elements.remNotifyTg.checked = channels.includes('telegram');
  if (elements.remNotifyBark) elements.remNotifyBark.checked = channels.includes('bark');
  if (elements.remFormAlert) {
    elements.remFormAlert.classList.add('hidden');
    elements.remFormAlert.textContent = '';
  }

  updateReminderEditHeaderAndFields();
  switchView('reminderEdit');
}

async function handleSaveReminder(e) {
  e.preventDefault();
  const title = elements.remTitle ? elements.remTitle.value.trim() : '';
  if (!title) {
    if (elements.remFormAlert) {
      elements.remFormAlert.textContent = '请输入事项标题';
      elements.remFormAlert.className = 'alert-box alert-error';
    }
    return;
  }

  const dueRaw = elements.remDue ? elements.remDue.value.trim() : '';
  const dueIso = dueRaw ? new Date(dueRaw).toISOString() : null;
  const priceRaw = elements.remPrice ? String(elements.remPrice.value ?? '').trim() : '';
  const priceNum = priceRaw !== '' && Number.isFinite(Number(priceRaw)) ? Number(priceRaw) : null;
  const channels = [];
  if (elements.remNotifyTg && elements.remNotifyTg.checked) channels.push('telegram');
  if (elements.remNotifyBark && elements.remNotifyBark.checked) channels.push('bark');

  const payload = {
    type: elements.remType ? elements.remType.value : 'todo',
    title,
    priority: elements.remPriority ? elements.remPriority.value : 'medium',
    due_at: dueIso,
    advance_days: Math.max(0, Number(elements.remAdvance ? elements.remAdvance.value : 0) || 0),
    billing_cycle: elements.remCycle ? elements.remCycle.value : 'monthly',
    price: priceNum,
    currency: elements.remCurrency ? elements.remCurrency.value : 'CNY',
    auto_renew: elements.remAutoRenew ? !!elements.remAutoRenew.checked : true,
    notes: elements.remNotes ? elements.remNotes.value.trim() : '',
    notify_channels: channels,
  };

  setButtonLoading(elements.btnSubmitRem, true, '保存中...');
  try {
    if (state.editingReminderId) {
      await request(`/api/reminders/${encodeURIComponent(state.editingReminderId)}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      showToast('已更新');
    } else {
      await request('/api/reminders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      showToast(payload.type === 'subscription' ? '已添加订阅提醒' : '已添加待办');
    }
    switchView('main');
    switchModule('reminders');
    await loadRemindersData(true);
  } catch (err) {
    if (elements.remFormAlert) {
      elements.remFormAlert.textContent = err.message || '保存失败';
      elements.remFormAlert.className = 'alert-box alert-error';
    }
  } finally {
    setButtonLoading(elements.btnSubmitRem, false, '确认保存');
  }
}

async function toggleReminderComplete(item) {
  const nextStatus = item.status === 'completed' ? 'pending' : 'completed';
  try {
    await request(`/api/reminders/${encodeURIComponent(item.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ status: nextStatus }),
    });
    showToast(nextStatus === 'completed' ? '已标记完成' : '已恢复待办');
    await loadRemindersData(true);
  } catch (err) {
    showToast(err.message || '操作失败');
  }
}

async function renewReminderItem(item) {
  try {
    await request(`/api/reminders/${encodeURIComponent(item.id)}/renew`, { method: 'POST' });
    showToast(`「${item.title}」已顺延下个周期`);
    await loadRemindersData(true);
  } catch (err) {
    showToast(err.message || '续费顺延失败');
  }
}

async function notifyReminderNow(item) {
  try {
    const res = await request(`/api/reminders/${encodeURIComponent(item.id)}/notify`, { method: 'POST' });
    const ch = (res.sent || []).map((c) => (c === 'telegram' ? 'TG' : 'Bark')).join(' / ');
    showToast(`已通过 ${ch} 发送提醒`);
  } catch (err) {
    showToast(err.message || '推送失败');
  }
}

async function deleteReminderItem(item) {
  if (!(await showPopupConfirm(`确定删除「${item.title}」吗？`))) return;
  try {
    await request(`/api/reminders/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
    showToast('已删除');
    await loadRemindersData(true);
  } catch (err) {
    showToast(err.message || '删除失败');
  }
}

// ==================== 设置与账号视图 ====================

async function openSettingsView() {
  switchView('settings');
  scheduleDraftSave(true);
  if (elements.stServerUrl) elements.stServerUrl.textContent = state.serverUrl || '--';
  if (elements.stUsername) elements.stUsername.textContent = (state.user && state.user.username) || '已连接';

  const versionEl = document.getElementById('settings-version');
  if (versionEl && chrome.runtime && chrome.runtime.getManifest) {
    try {
      const manifest = chrome.runtime.getManifest();
      if (manifest && manifest.version) {
        versionEl.textContent = `ZenLink Chrome Extension v${manifest.version}`;
      }
    } catch (e) {}
  }

  try {
    const stored = await chrome.storage.local.get(['openInSidePanel', 'translationEnabled', 'translationProviders', 'translationProvider']);
    if (elements.stOpenSidepanel) {
      elements.stOpenSidepanel.checked = stored.openInSidePanel !== false;
    }
    if (elements.stTranslateEnabled) {
      let hasAllUrlsPermission = true;
      if (typeof chrome !== 'undefined' && chrome.permissions && chrome.permissions.contains) {
        hasAllUrlsPermission = await chrome.permissions
          .contains({ origins: ['http://*/*', 'https://*/*'] })
          .catch(() => false);
      }
      elements.stTranslateEnabled.checked = stored.translationEnabled === true && hasAllUrlsPermission;
    }
    const providers = Array.isArray(stored.translationProviders) && stored.translationProviders.length > 0
      ? stored.translationProviders
      : (stored.translationProvider ? [stored.translationProvider] : ['google']);
    document.querySelectorAll('.st-engine-check').forEach((chk) => {
      chk.checked = providers.includes(chk.value);
    });
  } catch (e) {
    console.warn('加载翻译设置失败', e);
  }
}

// ==================== 事件监听绑定 ====================

function bindEvents() {
  // 1. 登录表单（输入时实时保存草稿，防止切换窗口复制密码/2FA 导致浮窗关闭丢数据）
  if (elements.loginForm) {
    elements.loginForm.addEventListener('submit', handleLogin);
    elements.loginForm.addEventListener('input', () => scheduleDraftSave(false));
    elements.loginForm.addEventListener('change', () => scheduleDraftSave(true));
  }

  // 2. 顶栏操作
  if (elements.btnMainAction) {
    elements.btnMainAction.addEventListener('click', () => {
      if (state.activeModule === 'nav') {
        openAddBookmarkView(state.activeTab);
      } else if (state.activeModule === 'notes') {
        openNoteEditView();
      } else if (state.activeModule === 'ai') {
        // AI 模式下顶栏右上角新对话按钮
        startNewAiChat();
      } else if (state.activeModule === 'imgbed') {
        if (elements.imgbedFileInput) elements.imgbedFileInput.click();
      } else if (state.activeModule === 'reminders') {
        openReminderEditView(null);
      } else if (state.activeModule === 'snippets') {
        if (elements.snippetsComposer) {
          elements.snippetsComposer.classList.toggle('hidden');
          if (!elements.snippetsComposer.classList.contains('hidden') && elements.snippetTitleInput) {
            elements.snippetTitleInput.focus();
          }
        }
      } else if (state.activeModule === 'drive') {
        if (elements.driveFileInput && state.drivePath && state.drivePath !== '/') {
          elements.driveFileInput.click();
        } else {
          showToast('请先进入具体网盘挂载目录后再上传');
        }
      } else if (state.activeModule === 'clipboard') {
        loadClipboardData(false);
      }
    });
  }

  // 顶栏右上角「在新窗口中打开」按钮：在屏幕右侧开启与当前浏览器窗口网页等高的伴随工作台
  const btnWindowTrigger = elements.btnOpenWindow || elements.btnOpenSidepanel;
  if (btnWindowTrigger) {
    btnWindowTrigger.addEventListener('click', async () => {
      try {
        if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
          try {
            const currentWindow = await chrome.windows.getCurrent().catch(() => null);
            if (currentWindow && currentWindow.id) {
              await chrome.sidePanel.open({ windowId: currentWindow.id });
              window.close();
              return;
            }
          } catch (spErr) {}
        }

        const win = await chrome.windows.getLastFocused({ windowTypes: ['normal'] }).catch(() => null);
        const screenW = window.screen.availWidth || 1920;
        const screenH = window.screen.availHeight || 1080;
        const sideWidth = 440;

        let top = 0;
        let height = screenH;
        let left = Math.max(0, screenW - sideWidth);

        if (win && typeof win.height === 'number') {
          top = win.top >= 0 ? win.top : 0;
          height = win.height;
          left = Math.max(0, win.left + win.width - sideWidth);
        }

        await chrome.windows.create({
          url: chrome.runtime.getURL('sidepanel.html?mode=window'),
          type: 'popup',
          width: sideWidth,
          height: height,
          top: top,
          left: left,
          focused: true,
        });

        window.close();
      } catch (err) {
        chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html?mode=window') });
      }
    });
  }

  if (elements.btnToSettings) {
    elements.btnToSettings.addEventListener('click', openSettingsView);
  }

  // 片段库与多网盘事件绑定
  if (elements.snippetsSearchInput) {
    elements.snippetsSearchInput.addEventListener('input', (e) => {
      state.snippetsSearchQuery = String(e.target.value || '');
      renderSnippetsList();
    });
  }
  if (elements.btnSnippetCancel) {
    elements.btnSnippetCancel.addEventListener('click', () => {
      if (elements.snippetsComposer) elements.snippetsComposer.classList.add('hidden');
    });
  }
  if (elements.btnSnippetSave) {
    elements.btnSnippetSave.addEventListener('click', handleSaveSnippetInline);
  }
  if (elements.btnDriveUp) {
    elements.btnDriveUp.addEventListener('click', () => {
      const cur = state.drivePath || '/';
      if (cur === '/') return;
      const idx = cur.lastIndexOf('/');
      loadDriveDirectory(idx > 0 ? cur.slice(0, idx) : '/', false);
    });
  }
  if (elements.driveSearchInput) {
    elements.driveSearchInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        handleDriveSearch();
      }
    });
  }
  if (elements.driveFileInput) {
    elements.driveFileInput.addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) await handleDriveUpload(file);
      e.target.value = '';
    });
  }

  // 3. 底栏左下角模块切换 Dock
  elements.footerNavTabs.forEach((btn) => {
    btn.addEventListener('click', () => {
      const mod = btn.dataset.mod;
      if (mod) switchModule(mod);
    });
  });

  // 底栏刷新按钮
  if (elements.btnRefresh) {
    elements.btnRefresh.addEventListener('click', async () => {
      elements.btnRefresh.style.transform = 'rotate(360deg)';
      elements.btnRefresh.style.transition = 'transform 0.5s ease';
      await loadData(true);
      if (state.activeModule === 'snippets') await loadSnippetsData();
      else if (state.activeModule === 'drive') await loadDriveDirectory(state.drivePath || '/', true);
      setTimeout(() => {
        elements.btnRefresh.style.transform = '';
        elements.btnRefresh.style.transition = '';
      }, 500);
    });
  }

  // 4. 网址导航相关事件
  if (elements.btnQuickCollect) {
    elements.btnQuickCollect.addEventListener('click', () => openAddBookmarkView(state.activeTab));
  }
  if (elements.searchInput) {
    elements.searchInput.addEventListener('input', (e) => {
      state.searchQuery = e.target.value;
      if (elements.btnClearSearch) {
        if (state.searchQuery) elements.btnClearSearch.classList.remove('hidden');
        else elements.btnClearSearch.classList.add('hidden');
      }
      renderBookmarks();
      scheduleDraftSave(false);
    });
  }
  if (elements.btnClearSearch) {
    elements.btnClearSearch.addEventListener('click', () => {
      elements.searchInput.value = '';
      state.searchQuery = '';
      elements.btnClearSearch.classList.add('hidden');
      renderBookmarks();
      scheduleDraftSave(true);
    });
  }

  // 从本地缓存同步服务端 WebP 压缩配置（由 Web 端「图床渠道设置」统一管理）
  chrome.storage.local.get(['imgbedWebpEnabled', 'imgbedWebpQuality', 'imgbedWebpMaxDimension'], (res) => {
    if (typeof res.imgbedWebpEnabled === 'boolean') state.imgbedWebpEnabled = res.imgbedWebpEnabled;
    if (typeof res.imgbedWebpQuality === 'number') state.imgbedWebpQuality = res.imgbedWebpQuality;
    if (typeof res.imgbedWebpMaxDimension === 'number') state.imgbedWebpMaxDimension = res.imgbedWebpMaxDimension;
  });
  // 5. 笔记相关事件
  if (elements.btnQuickClipNote) {
    elements.btnQuickClipNote.addEventListener('click', handleQuickClipNote);
  }
  if (elements.clipOptTransferImg || elements.clipOptAiSummary) {
    chrome.storage.local.get(['clipAutoTransferImages', 'clipAutoAiSummary'], (res) => {
      if (elements.clipOptTransferImg && typeof res.clipAutoTransferImages === 'boolean') {
        elements.clipOptTransferImg.checked = res.clipAutoTransferImages;
      }
      if (elements.clipOptAiSummary && typeof res.clipAutoAiSummary === 'boolean') {
        elements.clipOptAiSummary.checked = res.clipAutoAiSummary;
      }
    });
    if (elements.clipOptTransferImg) {
      elements.clipOptTransferImg.addEventListener('change', () => {
        chrome.storage.local.set({ clipAutoTransferImages: elements.clipOptTransferImg.checked });
      });
    }
    if (elements.clipOptAiSummary) {
      elements.clipOptAiSummary.addEventListener('change', () => {
        chrome.storage.local.set({ clipAutoAiSummary: elements.clipOptAiSummary.checked });
      });
    }
  }
  if (elements.btnNoteTransferImages) {
    elements.btnNoteTransferImages.addEventListener('click', () => handleTransferNoteImages({ silentIfEmpty: false }));
  }
  if (elements.btnNoteAiSummary) {
    elements.btnNoteAiSummary.addEventListener('click', () => handleGenerateNoteAiSummary({ silentEmpty: false }));
  }
  if (elements.notesSearchInput) {
    elements.notesSearchInput.addEventListener('input', (e) => {
      state.notesSearchQuery = e.target.value;
      if (elements.btnClearNotesSearch) {
        if (state.notesSearchQuery) elements.btnClearNotesSearch.classList.remove('hidden');
        else elements.btnClearNotesSearch.classList.add('hidden');
      }
      renderNotes();
      scheduleDraftSave(false);
    });
  }
  if (elements.btnClearNotesSearch) {
    elements.btnClearNotesSearch.addEventListener('click', () => {
      elements.notesSearchInput.value = '';
      state.notesSearchQuery = '';
      elements.btnClearNotesSearch.classList.add('hidden');
      renderNotes();
      scheduleDraftSave(true);
    });
  }
  if (elements.btnBackFromNote) {
    elements.btnBackFromNote.addEventListener('click', () => {
      state.editingNoteId = null;
      switchView('main');
      switchModule('notes');
      scheduleDraftSave(true);
    });
  }
  if (elements.btnCancelNote) {
    elements.btnCancelNote.addEventListener('click', () => {
      state.editingNoteId = null;
      switchView('main');
      switchModule('notes');
      scheduleDraftSave(true);
    });
  }
  if (elements.noteEditForm) {
    elements.noteEditForm.addEventListener('submit', handleNoteSubmit);
    elements.noteEditForm.addEventListener('input', () => scheduleDraftSave(false));
    elements.noteEditForm.addEventListener('change', () => scheduleDraftSave(true));
  }
  if (elements.btnAiGenerateNoteMeta) {
    elements.btnAiGenerateNoteMeta.addEventListener('click', handleAiGenerateNoteMeta);
  }
  if (elements.editorQuickTools) {
    elements.editorQuickTools.querySelectorAll('.editor-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tool = btn.dataset.tool;
        if (tool) insertMarkdownToEditor(tool);
      });
    });
  }

  // 6. AI 助手相关事件
  if (elements.btnAiHistoryToggle) {
    // 满足需求：顶栏下方右上角历史图标点击展开历史
    elements.btnAiHistoryToggle.addEventListener('click', toggleAiHistoryDrawer);
  }
  if (elements.btnAiSend) {
    elements.btnAiSend.addEventListener('click', () => sendAiMessage());
  }
  if (elements.aiModelSelect) {
    elements.aiModelSelect.addEventListener('change', (e) => {
      state.selectedAiModel = e.target.value;
      Promise.resolve(chrome.storage.local.set({ selectedAiModel: state.selectedAiModel })).catch(() => {});
      const activeModel = state.selectedAiModel || (state.aiSettings && state.aiSettings.model) || 'AI 助手';
      showToast(`已切换模型: ${activeModel}`);
    });
  }
  if (elements.aiPromptInput) {
    elements.aiPromptInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        sendAiMessage();
      }
    });
    elements.aiPromptInput.addEventListener('input', () => {
      resizeAiPromptInput();
      scheduleDraftSave(false);
    });
  }
  if (elements.aiComposerBox) {
    elements.aiComposerBox.addEventListener('click', (e) => {
      if (e.target !== elements.aiModelSelect && !e.target.closest('#btn-ai-send') && !e.target.closest('.ai-model-borderless-wrap')) {
        if (elements.aiPromptInput) elements.aiPromptInput.focus();
      }
    });
  }

  // 7. AI 历史抽屉事件
  if (elements.btnCloseHistory) {
    elements.btnCloseHistory.addEventListener('click', closeAiHistoryDrawer);
  }
  if (elements.btnHistoryNew) {
    elements.btnHistoryNew.addEventListener('click', () => {
      startNewAiChat();
    });
  }
  if (elements.btnHistoryClear) {
    elements.btnHistoryClear.addEventListener('click', clearAllConversations);
  }

  // 8. 新增书签表单事件
  if (elements.btnBackFromAdd) {
    elements.btnBackFromAdd.addEventListener('click', () => {
      state.editingBookmarkId = null;
      switchView('main');
      switchModule('nav');
      scheduleDraftSave(true);
    });
  }
  if (elements.btnCancelAdd) {
    elements.btnCancelAdd.addEventListener('click', () => {
      state.editingBookmarkId = null;
      switchView('main');
      switchModule('nav');
      scheduleDraftSave(true);
    });
  }
  if (elements.btnFetchMeta) {
    elements.btnFetchMeta.addEventListener('click', fetchMetaForActiveTab);
  }
  if (elements.addForm) {
    elements.addForm.addEventListener('submit', handleAddSubmit);
    elements.addForm.addEventListener('input', () => scheduleDraftSave(false));
    elements.addForm.addEventListener('change', () => scheduleDraftSave(true));
  }
  if (elements.bmFavicon) {
    elements.bmFavicon.addEventListener('input', (e) => {
      const val = e.target.value.trim();
      if (elements.bmFaviconPreview) {
        elements.bmFaviconPreview.src = resolveSafeFaviconPreview(val);
      }
    });
  }

  // 9. 设置视图事件
  if (elements.btnBackFromSettings) {
    elements.btnBackFromSettings.addEventListener('click', () => {
      switchView('main');
      scheduleDraftSave(true);
    });
  }
  if (elements.stOpenSidepanel) {
    elements.stOpenSidepanel.addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      await chrome.storage.local.set({ openInSidePanel: enabled });
      showToast(enabled ? '已开启点击图标在侧边栏打开' : '已切换为点击图标默认浮窗显示');
    });
  }
  if (elements.stTranslateEnabled) {
    elements.stTranslateEnabled.addEventListener('change', async (e) => {
      const enabled = e.target.checked;
      if (enabled && typeof chrome !== 'undefined' && chrome.permissions && chrome.permissions.request) {
        const granted = await chrome.permissions
          .request({ origins: ['http://*/*', 'https://*/*'] })
          .catch(() => false);
        if (!granted) {
          e.target.checked = false;
          Promise.resolve(chrome.storage.local.set({ translationEnabled: false })).catch(() => {});
          showToast('未授予网页访问权限，网页划词翻译保持关闭');
          return;
        }
      }
      Promise.resolve(chrome.storage.local.set({ translationEnabled: enabled })).catch(() => {});
      showToast(enabled ? '已开启网页划词翻译' : '已关闭网页划词翻译');
    });
  }
  document.querySelectorAll('.st-engine-check').forEach((chk) => {
    chk.addEventListener('change', () => {
      const checkedBoxes = Array.from(document.querySelectorAll('.st-engine-check:checked'));
      if (checkedBoxes.length === 0) {
        chk.checked = true;
        showToast('至少需保留一个翻译引擎');
        return;
      }
      const selected = checkedBoxes.map((c) => c.value);
      Promise.resolve(chrome.storage.local.set({ translationProviders: selected })).catch(() => {});
      showToast(`已选择 ${selected.length} 个翻译引擎`);
    });
  });
  if (elements.btnOpenWeb) {
    elements.btnOpenWeb.addEventListener('click', () => {
      if (isSafeHttpUrl(state.serverUrl)) chrome.tabs.create({ url: state.serverUrl });
    });
  }
  if (elements.btnSyncAll) {
    elements.btnSyncAll.addEventListener('click', async () => {
      await loadData(true);
      if (state.activeModule === 'snippets') await loadSnippetsData();
      else if (state.activeModule === 'drive') await loadDriveDirectory(state.drivePath || '/', true);
    });
  }
  if (elements.btnReloadExt) {
    elements.btnReloadExt.addEventListener('click', () => {
      showToast('正在重新载入扩展代码...');
      setTimeout(() => {
        try {
          chrome.runtime.reload();
        } catch (e) {
          console.error(e);
        }
        window.close();
      }, 300);
    });
  }
  if (elements.btnLogout) {
    elements.btnLogout.addEventListener('click', handleLogout);
  }

  // 10. 监听来自 Background 的通知 (例如右键菜单打开添加书签)
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg && msg.action === 'OPEN_ADD_BOOKMARK' && msg.data) {
      switchView('add');
      openAddBookmarkView(msg.data, false);
    }
  });

  // 11. 图床模块事件（选图 / 拖拽 / Ctrl+V 粘贴 / 分类筛选）
  if (elements.imgbedCategorySelect) {
    elements.imgbedCategorySelect.addEventListener('change', (e) => {
      state.selectedImgbedCategoryId = e.target.value || 'all';
      Promise.resolve(chrome.storage.local.set({ selectedImgbedCategoryId: state.selectedImgbedCategoryId })).catch(() => {});
      loadImgbedData(true);
    });
  }
  // 图床整页拖拽上传（无独立上传卡片，拖动图片到图床区域即自动上传）
  if (elements.panes.imgbed) {
    let ibDragCounter = 0;
    elements.panes.imgbed.addEventListener('dragenter', (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes('Files')) return;
      e.preventDefault();
      ibDragCounter++;
      if (elements.imgbedDragOverlay) elements.imgbedDragOverlay.classList.remove('hidden');
    });
    elements.panes.imgbed.addEventListener('dragover', (e) => {
      e.preventDefault();
    });
    elements.panes.imgbed.addEventListener('dragleave', (e) => {
      e.preventDefault();
      ibDragCounter = Math.max(0, ibDragCounter - 1);
      if (ibDragCounter === 0 && elements.imgbedDragOverlay) {
        elements.imgbedDragOverlay.classList.add('hidden');
      }
    });
    elements.panes.imgbed.addEventListener('drop', (e) => {
      e.preventDefault();
      ibDragCounter = 0;
      if (elements.imgbedDragOverlay) elements.imgbedDragOverlay.classList.add('hidden');
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        uploadImgbedFiles(e.dataTransfer.files);
      }
    });
  }
  if (elements.btnCloseIbCat) elements.btnCloseIbCat.addEventListener('click', closeImgbedCategoryModal);
  if (elements.btnCancelIbCat) elements.btnCancelIbCat.addEventListener('click', closeImgbedCategoryModal);
  if (elements.btnSaveIbCat) elements.btnSaveIbCat.addEventListener('click', handleSaveImgbedItemCategory);
  if (elements.imgbedCategoryModal) {
    elements.imgbedCategoryModal.addEventListener('click', (e) => {
      if (e.target === elements.imgbedCategoryModal) closeImgbedCategoryModal();
    });
  }
  if (elements.imgbedFileInput) {
    elements.imgbedFileInput.addEventListener('change', (e) => {
      if (e.target.files && e.target.files.length > 0) {
        uploadImgbedFiles(e.target.files);
      }
    });
  }
  if (elements.btnImgbedCopyUrl) {
    elements.btnImgbedCopyUrl.addEventListener('click', () => {
      if (state.latestImgbedItem) copyImgbedItem(state.latestImgbedItem, 'url');
    });
  }
  if (elements.btnImgbedCopyMd) {
    elements.btnImgbedCopyMd.addEventListener('click', () => {
      if (state.latestImgbedItem) copyImgbedItem(state.latestImgbedItem, 'markdown');
    });
  }
  if (elements.btnImgbedCopyHtml) {
    elements.btnImgbedCopyHtml.addEventListener('click', () => {
      if (state.latestImgbedItem) copyImgbedItem(state.latestImgbedItem, 'html');
    });
  }
  window.addEventListener('paste', (e) => {
    if (state.currentView !== 'main' || state.activeModule !== 'imgbed') return;
    const clipFiles = e.clipboardData && e.clipboardData.files;
    if (clipFiles && clipFiles.length > 0) {
      const mediaFiles = Array.from(clipFiles).filter((f) => (f.type || '').startsWith('image/') || (f.type || '').startsWith('video/'));
      if (mediaFiles.length > 0) {
        e.preventDefault();
        uploadImgbedFiles(mediaFiles);
      }
    }
  });

  // 11.5 待办与订阅提醒事件
  if (elements.remindersFilterPills) {
    elements.remindersFilterPills.querySelectorAll('.pill').forEach((pill) => {
      pill.addEventListener('click', () => {
        state.selectedReminderFilter = pill.dataset.filter || 'all';
        Promise.resolve(chrome.storage.local.set({ selectedReminderFilter: state.selectedReminderFilter })).catch(() => {});
        renderReminderFilterPills();
        updateMainActionButton();
        loadRemindersData(true);
      });
    });
  }
  if (elements.remindersSearchInput) {
    let remSearchTimer = null;
    elements.remindersSearchInput.addEventListener('input', (e) => {
      state.remindersSearchQuery = e.target.value || '';
      if (elements.btnClearRemindersSearch) {
        elements.btnClearRemindersSearch.classList.toggle('hidden', !state.remindersSearchQuery.trim());
      }
      if (remSearchTimer) clearTimeout(remSearchTimer);
      remSearchTimer = setTimeout(() => renderReminders(), 120);
    });
  }
  if (elements.btnClearRemindersSearch) {
    elements.btnClearRemindersSearch.addEventListener('click', () => {
      state.remindersSearchQuery = '';
      if (elements.remindersSearchInput) elements.remindersSearchInput.value = '';
      elements.btnClearRemindersSearch.classList.add('hidden');
      renderReminders();
    });
  }
  if (elements.btnBackFromRem) {
    elements.btnBackFromRem.addEventListener('click', () => {
      switchView('main');
      switchModule('reminders');
    });
  }
  if (elements.btnCancelRem) {
    elements.btnCancelRem.addEventListener('click', () => {
      switchView('main');
      switchModule('reminders');
    });
  }
  if (elements.remType) {
    elements.remType.addEventListener('change', () => {
      const isSub = elements.remType.value === 'subscription';
      if (!state.editingReminderId && elements.remAdvance) {
        elements.remAdvance.value = isSub ? '3' : '0';
      }
      updateReminderEditHeaderAndFields();
    });
  }
  document.querySelectorAll('.rem-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyExtensionReminderDatePreset(btn.dataset.preset);
    });
  });
  if (elements.reminderEditForm) {
    elements.reminderEditForm.addEventListener('submit', handleSaveReminder);
  }

  // 11.6 Telegram 审批登录切换与取消按钮
  if (elements.btnTgLoginMode) {
    elements.btnTgLoginMode.addEventListener('click', () => {
      setExtLoginMode(state.loginMode === 'telegram' ? 'password' : 'telegram');
    });
  }
  if (elements.btnTgCancel) {
    elements.btnTgCancel.addEventListener('click', () => cancelExtTgLogin(false));
  }

  // 11.7 闪传事件（发送、传文件、编辑、公开分享）
  if (elements.btnClipboardSend) {
    elements.btnClipboardSend.addEventListener('click', handleSendClipboardText);
  }
  if (elements.clipboardInput) {
    elements.clipboardInput.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSendClipboardText();
      }
    });
  }
  if (elements.btnClipboardFile && elements.clipboardFileInput) {
    elements.btnClipboardFile.addEventListener('click', () => elements.clipboardFileInput.click());
    elements.clipboardFileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      for (const f of files) {
        await stageClipboardAttachment(f);
      }
    });
  }
  if (elements.btnCloseClipEdit) elements.btnCloseClipEdit.addEventListener('click', closeClipboardEditModal);
  if (elements.btnCancelClipEdit) elements.btnCancelClipEdit.addEventListener('click', closeClipboardEditModal);
  if (elements.btnSaveClipEdit) elements.btnSaveClipEdit.addEventListener('click', handleSaveClipboardEdit);
  if (elements.clipboardEditModal) {
    elements.clipboardEditModal.addEventListener('click', (e) => {
      if (e.target === elements.clipboardEditModal) closeClipboardEditModal();
    });
  }
  if (elements.clipEditExpiryMode) {
    elements.clipEditExpiryMode.addEventListener('change', () => {
      const isCustom = elements.clipEditExpiryMode.value === 'custom';
      if (elements.clipEditCustomGroup) {
        elements.clipEditCustomGroup.classList.toggle('hidden', !isCustom);
      }
    });
  }
  if (elements.btnCloseClipShare) elements.btnCloseClipShare.addEventListener('click', closeClipboardShareModal);
  if (elements.btnCancelClipShare) elements.btnCancelClipShare.addEventListener('click', closeClipboardShareModal);
  if (elements.btnSaveClipShare) elements.btnSaveClipShare.addEventListener('click', handleSaveClipboardShare);
  if (elements.btnRevokeClipShare) elements.btnRevokeClipShare.addEventListener('click', handleRevokeClipboardShare);
  if (elements.btnCopyClipShareUrl) {
    elements.btnCopyClipShareUrl.addEventListener('click', async () => {
      const val = elements.clipShareUrlInput ? elements.clipShareUrlInput.value : '';
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        showToast('分享链接已复制');
      } catch {
        showToast('复制失败');
      }
    });
  }
  if (elements.clipboardShareModal) {
    elements.clipboardShareModal.addEventListener('click', (e) => {
      if (e.target === elements.clipboardShareModal) closeClipboardShareModal();
    });
  }

  // 11.8 全局 Tab 键自动切换功能模块（主视图且无弹窗打开时生效）
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey) return;
    if (state.currentView !== 'main') return;
    if (elements.clipboardEditModal && !elements.clipboardEditModal.classList.contains('hidden')) return;
    if (elements.clipboardShareModal && !elements.clipboardShareModal.classList.contains('hidden')) return;
    if (elements.imgbedCategoryModal && !elements.imgbedCategoryModal.classList.contains('hidden')) return;
    if (elements.aiHistoryDrawer && !elements.aiHistoryDrawer.classList.contains('hidden')) return;
    if (activeZenSelectMenu) return;

    e.preventDefault();
    const order = ['nav', 'ai', 'notes', 'imgbed', 'reminders', 'clipboard'];
    const idx = order.indexOf(state.activeModule);
    const step = e.shiftKey ? -1 : 1;
    const nextMod = order[(idx + step + order.length) % order.length];
    if (document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur();
    }
    switchModule(nextMod);
  });

  document.addEventListener('paste', (e) => {
    if (state.currentView !== 'main' || state.activeModule !== 'clipboard') return;
    if (elements.clipboardEditModal && !elements.clipboardEditModal.classList.contains('hidden')) return;
    if (elements.clipboardShareModal && !elements.clipboardShareModal.classList.contains('hidden')) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const pastedFiles = [];
    for (const item of Array.from(cd.items || [])) {
      if (item.kind === 'file') {
        const f = item.getAsFile();
        if (f) pastedFiles.push(f);
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      (async () => {
        for (const f of pastedFiles) {
          await stageClipboardAttachment(f);
        }
      })();
    }
  });

  // 12. 浮窗失焦或销毁前立即同步落盘所有草稿，防止最后几个字丢失
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushDraftSave();
      stopClipboardAutoRefreshTimer();
    } else {
      syncClipboardAutoRefreshTimer();
    }
  });
  window.addEventListener('pagehide', flushDraftSave);
  window.addEventListener('blur', flushDraftSave);
}

// ==================== 统一风格自定义下拉组件引擎 ====================

let activeZenSelectMenu = null;
let activeZenSelectWrapper = null;
const zenSelectSyncMap = new Map();

function closeActiveZenSelect() {
  if (activeZenSelectMenu) {
    activeZenSelectMenu.remove();
    activeZenSelectMenu = null;
  }
  if (activeZenSelectWrapper) {
    activeZenSelectWrapper.classList.remove('open');
    activeZenSelectWrapper = null;
  }
}

function syncCustomSelect(selectEl) {
  const fn = zenSelectSyncMap.get(selectEl);
  if (typeof fn === 'function') fn();
}

function refreshAllCustomSelects() {
  zenSelectSyncMap.forEach((fn) => fn());
}

function enhanceSingleSelect(selectEl) {
  if (!selectEl || selectEl.dataset.zenEnhanced === '1') return;
  selectEl.dataset.zenEnhanced = '1';

  const variant = selectEl.dataset.selectVariant
    || (selectEl.classList.contains('ai-model-borderless-select') ? 'borderless' : '')
    || (selectEl.classList.contains('clipboard-ttl-select') ? 'compact' : '');

  const wrapper = document.createElement('div');
  wrapper.className = 'zen-select' + (variant ? ` zen-select-${variant}` : '');

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'zen-select-trigger';
  if (selectEl.title) trigger.title = selectEl.title;

  const labelSpan = document.createElement('span');
  labelSpan.className = 'zen-select-label';

  const chevron = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  chevron.setAttribute('class', 'zen-select-chevron');
  chevron.setAttribute('viewBox', '0 0 24 24');
  chevron.innerHTML = '<path d="M7.41 8.59L12 13.17l4.59-4.58L18 10l-6 6-6-6 1.41-1.41z"/>';

  trigger.appendChild(labelSpan);
  trigger.appendChild(chevron);

  selectEl.classList.add('zen-native-select-hidden');
  selectEl.tabIndex = -1;
  selectEl.parentNode.insertBefore(wrapper, selectEl);
  wrapper.appendChild(selectEl);
  wrapper.appendChild(trigger);

  const updateLabel = () => {
    const opt = selectEl.options[selectEl.selectedIndex] || selectEl.options[0];
    labelSpan.textContent = opt ? opt.textContent.trim() : '请选择';
  };
  zenSelectSyncMap.set(selectEl, updateLabel);
  updateLabel();

  selectEl.addEventListener('change', updateLabel);

  // 监听 option 动态更新（如 AI 模型列表、图床/书签/笔记分类加载）
  const mo = new MutationObserver(() => {
    updateLabel();
  });
  mo.observe(selectEl, { childList: true, subtree: true, characterData: true, attributes: true });

  trigger.addEventListener('click', (e) => {
    e.stopPropagation();
    const isSameOpen = activeZenSelectWrapper === wrapper;
    closeActiveZenSelect();
    if (isSameOpen) return;

    const menu = document.createElement('div');
    menu.className = 'zen-select-portal-menu';

    Array.from(selectEl.options).forEach((opt) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'zen-select-option' + (opt.value === selectEl.value ? ' selected' : '');
      btn.innerHTML = `<span class="zen-select-option-label">${escapeHtml(opt.textContent.trim())}</span>
        <svg class="zen-select-check" viewBox="0 0 24 24"><path d="M9 16.17L4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (selectEl.value !== opt.value) {
          selectEl.value = opt.value;
          selectEl.dispatchEvent(new Event('change', { bubbles: true }));
        }
        updateLabel();
        closeActiveZenSelect();
      });
      menu.appendChild(btn);
    });

    document.body.appendChild(menu);
    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.max(rect.width, variant === 'compact' ? 108 : 136);
    menu.style.width = `${Math.min(menuWidth, window.innerWidth - 16)}px`;

    const menuHeight = Math.min(menu.scrollHeight || 180, 220);
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    const openUp = spaceBelow < menuHeight && spaceAbove > spaceBelow;

    let left = rect.left;
    if (left + menuWidth > window.innerWidth - 8) {
      left = Math.max(8, window.innerWidth - menuWidth - 8);
    }
    menu.style.left = `${left}px`;
    if (openUp) {
      menu.style.bottom = `${window.innerHeight - rect.top + 4}px`;
      menu.style.top = 'auto';
    } else {
      menu.style.top = `${rect.bottom + 4}px`;
      menu.style.bottom = 'auto';
    }

    wrapper.classList.add('open');
    activeZenSelectMenu = menu;
    activeZenSelectWrapper = wrapper;

    const selectedItem = menu.querySelector('.zen-select-option.selected');
    if (selectedItem && typeof selectedItem.scrollIntoView === 'function') {
      selectedItem.scrollIntoView({ block: 'nearest' });
    }
  });
}

function initCustomSelects() {
  document.querySelectorAll('select').forEach((sel) => enhanceSingleSelect(sel));

  // 劫持 HTMLSelectElement.prototype.value setter，确保任意脚本修改 select.value 时自动同步自定义标签
  if (!window.__zenSelectValueHooked) {
    window.__zenSelectValueHooked = true;
    const desc = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value');
    if (desc && desc.get && desc.set) {
      Object.defineProperty(HTMLSelectElement.prototype, 'value', {
        configurable: true,
        get() {
          return desc.get.call(this);
        },
        set(v) {
          desc.set.call(this, v);
          syncCustomSelect(this);
        },
      });
    }
    document.addEventListener('click', () => closeActiveZenSelect());
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activeZenSelectMenu) {
        e.stopPropagation();
        closeActiveZenSelect();
      }
    });
    window.addEventListener('resize', () => closeActiveZenSelect());
  }
}

// ==================== 图床图片分类修改浮层 ====================

let editingImgbedItemId = null;

function openImgbedCategoryModal(item) {
  editingImgbedItemId = item.id;
  if (elements.ibCatItemName) {
    elements.ibCatItemName.textContent = `图片：${item.filename || item.id}`;
  }
  if (elements.ibEditCategorySelect) {
    let opts = '<option value="">未分类</option>';
    (state.imgbedCategories || []).forEach((c) => {
      opts += `<option value="${escapeHtml(String(c.id))}">${escapeHtml(c.name)}</option>`;
    });
    elements.ibEditCategorySelect.innerHTML = opts;
    elements.ibEditCategorySelect.value = item.category_id ? String(item.category_id) : '';
  }
  if (elements.imgbedCategoryModal) {
    elements.imgbedCategoryModal.classList.remove('hidden');
  }
}

function closeImgbedCategoryModal() {
  editingImgbedItemId = null;
  if (elements.imgbedCategoryModal) {
    elements.imgbedCategoryModal.classList.add('hidden');
  }
}

async function handleSaveImgbedItemCategory() {
  if (!editingImgbedItemId || !elements.ibEditCategorySelect) return;
  const rawVal = elements.ibEditCategorySelect.value;
  const categoryId = rawVal ? Number(rawVal) : null;
  try {
    await request(`/api/imgbed/items/${encodeURIComponent(editingImgbedItemId)}`, {
      method: 'PUT',
      body: JSON.stringify({ categoryId }),
    });
    closeImgbedCategoryModal();
    await loadImgbedData(true);
    showToast('图片分类已更新');
  } catch (err) {
    showToast(err.message || '修改图片分类失败');
  }
}

// ==================== 闪传模块（支持图文/多附件合并发送、自动刷新、编辑、修改到期日与公开分享） ====================

let editingClipboardId = null;
let sharingClipboardId = null;
let pendingClipboardAttachments = [];
let clipboardAutoRefreshTimer = null;
let clipboardSseAbort = null;
let clipboardSseConnected = false;
let clipboardSseReconnectTimer = null;
let clipboardSseRefreshDebounce = null;
let clipboardSseBackoffMs = 3000;
const clipboardBlobUrlCache = new Map();

async function hydrateClipboardThumbnails() {
  if (!elements.clipboardList || !state.serverUrl || !state.token) return;
  const imgs = elements.clipboardList.querySelectorAll('img[data-clip-img-path]');
  for (const img of Array.from(imgs)) {
    const relPath = img.dataset.clipImgPath;
    if (!relPath || !relPath.startsWith('/api/clipboard/')) continue;
    if (clipboardBlobUrlCache.has(relPath)) {
      img.src = clipboardBlobUrlCache.get(relPath);
      continue;
    }
    try {
      const resp = await fetch(`${state.serverUrl}${relPath}`, {
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (!resp.ok) continue;
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      clipboardBlobUrlCache.set(relPath, url);
      if (clipboardBlobUrlCache.size > 80) {
        const firstKey = clipboardBlobUrlCache.keys().next().value;
        if (firstKey) {
          URL.revokeObjectURL(clipboardBlobUrlCache.get(firstKey));
          clipboardBlobUrlCache.delete(firstKey);
        }
      }
      img.src = url;
    } catch {}
  }
}

function stopClipboardAutoRefreshTimer() {
  if (clipboardAutoRefreshTimer) {
    clearInterval(clipboardAutoRefreshTimer);
    clipboardAutoRefreshTimer = null;
  }
  if (clipboardSseReconnectTimer) {
    clearTimeout(clipboardSseReconnectTimer);
    clipboardSseReconnectTimer = null;
  }
  if (clipboardSseRefreshDebounce) {
    clearTimeout(clipboardSseRefreshDebounce);
    clipboardSseRefreshDebounce = null;
  }
  if (clipboardSseAbort) {
    try {
      clipboardSseAbort.abort();
    } catch {}
    clipboardSseAbort = null;
  }
  clipboardSseConnected = false;
}

function shouldKeepClipboardSyncAlive() {
  return (
    state.currentView === 'main' &&
    state.activeModule === 'clipboard' &&
    Boolean(state.serverUrl) &&
    Boolean(state.token) &&
    document.visibilityState !== 'hidden'
  );
}

async function startClipboardSseStream() {
  if (!shouldKeepClipboardSyncAlive() || clipboardSseAbort) return;
  const ctrl = new AbortController();
  clipboardSseAbort = ctrl;
  try {
    const resp = await fetch(`${state.serverUrl}/api/clipboard/events`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${state.token}`,
        Accept: 'text/event-stream',
      },
      signal: ctrl.signal,
    });
    if (!resp.ok || !resp.body) {
      throw new Error(`SSE HTTP ${resp.status}`);
    }
    clipboardSseConnected = true;
    clipboardSseBackoffMs = 3000;

    const reader = resp.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const blk of blocks) {
        if (blk.includes('event: change')) {
          if (clipboardSseRefreshDebounce) clearTimeout(clipboardSseRefreshDebounce);
          clipboardSseRefreshDebounce = setTimeout(() => {
            clipboardSseRefreshDebounce = null;
            if (!shouldKeepClipboardSyncAlive()) return;
            if (elements.clipboardEditModal && !elements.clipboardEditModal.classList.contains('hidden')) return;
            if (elements.clipboardShareModal && !elements.clipboardShareModal.classList.contains('hidden')) return;
            loadClipboardData(true);
          }, 150);
        }
      }
    }
  } catch {
    // 忽略主动 abort 与网络闪断
  } finally {
    if (clipboardSseAbort === ctrl) {
      clipboardSseAbort = null;
    }
    clipboardSseConnected = false;
    if (shouldKeepClipboardSyncAlive() && !ctrl.signal.aborted && !clipboardSseReconnectTimer) {
      const delay = clipboardSseBackoffMs;
      clipboardSseBackoffMs = Math.min(24000, clipboardSseBackoffMs * 2);
      clipboardSseReconnectTimer = setTimeout(() => {
        clipboardSseReconnectTimer = null;
        startClipboardSseStream();
      }, delay);
    }
  }
}

function syncClipboardAutoRefreshTimer() {
  stopClipboardAutoRefreshTimer();
  if (shouldKeepClipboardSyncAlive()) {
    startClipboardSseStream();
    // 兜底低频轮询（仅在 SSE 断开时执行）
    clipboardAutoRefreshTimer = setInterval(() => {
      if (!shouldKeepClipboardSyncAlive()) {
        stopClipboardAutoRefreshTimer();
        return;
      }
      if (clipboardSseConnected) return;
      if (elements.clipboardEditModal && !elements.clipboardEditModal.classList.contains('hidden')) return;
      if (elements.clipboardShareModal && !elements.clipboardShareModal.classList.contains('hidden')) return;
      loadClipboardData(true);
    }, 20000);
  }
}

function renderPendingClipboardAttachments() {
  if (!elements.clipboardPendingAttachments) return;
  if (!pendingClipboardAttachments.length) {
    elements.clipboardPendingAttachments.innerHTML = '';
    elements.clipboardPendingAttachments.classList.add('hidden');
    return;
  }
  elements.clipboardPendingAttachments.classList.remove('hidden');
  elements.clipboardPendingAttachments.innerHTML = pendingClipboardAttachments
    .map(
      (att, idx) => `
      <span class="clip-pending-chip" title="${escapeHtml(att.filename)}">
        <span>${att.isImage ? '🖼' : '📎'}</span>
        <span class="clip-pending-chip-name">${escapeHtml(att.filename)}</span>
        <button type="button" class="clip-pending-chip-remove" data-idx="${idx}" title="移除附件">&times;</button>
      </span>`
    )
    .join('');

  elements.clipboardPendingAttachments.querySelectorAll('.clip-pending-chip-remove').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.idx);
      if (Number.isInteger(idx) && idx >= 0) {
        pendingClipboardAttachments.splice(idx, 1);
        renderPendingClipboardAttachments();
      }
    });
  });
}

async function loadClipboardData(silent = false) {
  if (!state.serverUrl || !state.token) return;
  try {
    const res = await request('/api/clipboard');
    state.clipboardItems = (res && Array.isArray(res.items)) ? res.items : [];
    renderClipboardItems();
    updateFooterStat();
    if (!silent) showToast('已刷新闪传');
  } catch (err) {
    if (!silent) showToast(err.message || '加载闪传失败');
  }
}

function formatClipboardExpiry(expiresAt) {
  if (!expiresAt) return '永久';
  const diffMin = Math.ceil((new Date(expiresAt).getTime() - Date.now()) / 60000);
  if (diffMin <= 0) return '即将过期';
  if (diffMin < 60) return `${diffMin}分后到期`;
  if (diffMin < 1440) return `${Math.ceil(diffMin / 60)}时后到期`;
  return `${Math.ceil(diffMin / 1440)}天后到期`;
}

function toLocalDateTimeInput(isoStr) {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function copyAuthenticatedImageToClipboard(relPath) {
  if (!state.serverUrl || !state.token || !relPath) return false;
  if (typeof ClipboardItem === 'undefined' || !navigator.clipboard || !navigator.clipboard.write) {
    return false;
  }
  try {
    const fullUrl = /^https?:\/\//i.test(relPath) ? relPath : `${state.serverUrl}${relPath}`;
    const isSameOrigin = new URL(fullUrl).origin === new URL(state.serverUrl).origin;
    const res = await fetch(fullUrl, {
      headers: isSameOrigin ? { Authorization: `Bearer ${state.token}` } : {},
    });
    if (!res.ok) return false;
    const rawBlob = await res.blob();
    let pngBlob = rawBlob;
    if (rawBlob.type !== 'image/png') {
      const bitmap = await createImageBitmap(rawBlob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return false;
      }
      ctx.drawImage(bitmap, 0, 0);
      bitmap.close();
      pngBlob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b), 'image/png'));
      if (!pngBlob) return false;
    }
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

async function downloadAuthenticatedClipboardFile(relPath, filename) {
  if (!state.serverUrl || !state.token || !relPath) return false;
  try {
    const baseUrl = /^https?:\/\//i.test(relPath) ? relPath : `${state.serverUrl}${relPath}`;
    const isSameOrigin = new URL(baseUrl).origin === new URL(state.serverUrl).origin;
    const sep = baseUrl.includes('?') ? '&' : '?';
    const res = await fetch(`${baseUrl}${sep}download=1`, {
      headers: isSameOrigin ? { Authorization: `Bearer ${state.token}` } : {},
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    const objUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = objUrl;
    a.download = filename || 'download.bin';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(objUrl), 5000);
    return true;
  } catch {
    return false;
  }
}

function renderClipboardItems() {
  if (!elements.clipboardList) return;
  const list = state.clipboardItems || [];
  if (list.length === 0) {
    elements.clipboardList.innerHTML = '';
    if (elements.clipboardEmptyState) elements.clipboardEmptyState.classList.remove('hidden');
    return;
  }
  if (elements.clipboardEmptyState) elements.clipboardEmptyState.classList.add('hidden');

  let html = '';
  list.forEach((item) => {
    const expLabel = formatClipboardExpiry(item.expiresAt);
    const fullFileUrl = item.fileUrl ? `${state.serverUrl}${item.fileUrl}` : '';
    const isShared = Boolean(item.shareCode);
    const shareBadge = isShared
      ? `<span class="clipboard-share-pill">${item.hasSharePassword ? '加密分享' : '已分享'}</span>`
      : '';
    const atts = Array.isArray(item.attachments) ? item.attachments : [];
    const titleText =
      item.type === 'text'
        ? (item.content || '').split('\n')[0].trim().slice(0, 28) || (atts.length ? `${atts[0].filename}${atts.length > 1 ? ` 等${atts.length}个附件` : ''}` : '闪传文本')
        : item.filename || '闪传文件';

    let bodyHtml = '';
    if (item.type === 'text') {
      if ((item.content || '').trim()) {
        bodyHtml += `<pre class="clipboard-card-body">${escapeHtml(item.content || '')}</pre>`;
      }
      const imgAtts = atts.filter((a) => a.isImage && a.url);
      const fileAtts = atts.filter((a) => !a.isImage);
      if (imgAtts.length > 0) {
        bodyHtml += `<div class="clip-card-thumbs">${imgAtts
          .map(
            (a) =>
              `<button type="button" class="clip-card-thumb-btn btn-clip-open-web" title="${escapeHtml(a.filename)}"><img data-clip-img-path="${escapeHtml(a.url)}" alt="${escapeHtml(a.filename)}" /></button>`
          )
          .join('')}</div>`;
      }
      if (fileAtts.length > 0) {
        bodyHtml += `<div class="clip-card-attachments">${fileAtts
          .map(
            (a) =>
              `<button type="button" class="clip-card-att-chip btn-clip-open-web" title="${escapeHtml(a.filename)}">📎 <span>${escapeHtml(a.filename)}</span></button>`
          )
          .join('')}</div>`;
      }
    } else if (item.type === 'image' && item.fileUrl) {
      bodyHtml = `<div class="clip-card-thumbs"><button type="button" class="clip-card-thumb-btn btn-clip-open-web" title="${escapeHtml(item.filename || '图片')}"><img data-clip-img-path="${escapeHtml(item.fileUrl)}" alt="${escapeHtml(item.filename || '图片')}" /></button></div>`;
    } else {
      bodyHtml = `<div class="clipboard-card-body">📎 ${escapeHtml(item.filename || '文件')}</div>`;
    }

    const hasTextContent = item.type === 'text' && Boolean((item.content || '').trim());
    const firstImgAtt = atts.find((a) => a.isImage && a.url);
    const firstFileAtt = atts.find((a) => !a.isImage && a.url);
    const isImageAction = !hasTextContent && (item.type === 'image' || Boolean(firstImgAtt));
    const isFileDownloadAction = !hasTextContent && !isImageAction && (Boolean(item.fileUrl) || Boolean(firstFileAtt));
    const primaryActionTitle = hasTextContent
      ? '复制文本'
      : isImageAction
        ? '复制图片到剪贴板'
        : isFileDownloadAction
          ? '下载文件'
          : '复制内容';
    const primaryActionIcon = isFileDownloadAction
      ? '<svg class="icon-xs" viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>'
      : '<svg class="icon-xs" viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';

    html += `
      <div class="clipboard-card" data-clip-id="${escapeHtml(item.id)}">
        <div class="clipboard-card-head">
          <div class="clipboard-card-meta">
            <span class="clipboard-card-title">${escapeHtml(titleText)}</span>
            <span>· ${escapeHtml(expLabel)}</span>
            ${shareBadge}
          </div>
          <div class="clipboard-card-actions">
            <button type="button" class="clip-card-icon-btn btn-clip-copy" data-id="${escapeHtml(item.id)}" title="${primaryActionTitle}">
              ${primaryActionIcon}
            </button>
            <button type="button" class="clip-card-icon-btn btn-clip-edit" data-id="${escapeHtml(item.id)}" title="编辑与修改到期日">
              <svg class="icon-xs" viewBox="0 0 24 24"><path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>
            </button>
            <button type="button" class="clip-card-icon-btn btn-clip-share ${isShared ? 'is-shared' : ''}" data-id="${escapeHtml(item.id)}" title="${isShared ? '管理公开分享' : '公开分享'}">
              <svg class="icon-xs" viewBox="0 0 24 24"><path d="M18 16.08c-.76 0-1.44.3-1.96.77L8.91 12.7c.05-.23.09-.46.09-.7s-.04-.47-.09-.7l7.05-4.11c.54.5 1.25.81 2.04.81 1.66 0 3-1.34 3-3s-1.34-3-3-3-3 1.34-3 3c0 .24.04.47.09.7L8.04 9.81C7.5 9.31 6.79 9 6 9c-1.66 0-3 1.34-3 3s1.34 3 3 3c.79 0 1.5-.31 2.04-.81l7.12 4.16c-.05.21-.08.43-.08.65 0 1.61 1.31 2.92 2.92 2.92s2.92-1.31 2.92-2.92-1.31-2.92-2.92-2.92z"/></svg>
            </button>
            <button type="button" class="clip-card-icon-btn is-danger btn-clip-del" data-id="${escapeHtml(item.id)}" title="移入回收站">
              <svg class="icon-xs" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
            </button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    `;
  });

  elements.clipboardList.innerHTML = html;
  hydrateClipboardThumbnails();

  elements.clipboardList.querySelectorAll('.btn-clip-open-web').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (isSafeHttpUrl(state.serverUrl)) {
        chrome.tabs.create({ url: `${state.serverUrl}/clipboard` });
      }
    });
  });

  elements.clipboardList.querySelectorAll('.btn-clip-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      const target = state.clipboardItems.find((i) => i.id === id);
      if (!target) return;

      const textBody = target.type === 'text' ? String(target.content || '') : '';
      if (textBody.trim()) {
        try {
          await navigator.clipboard.writeText(textBody);
          showToast('已复制文本内容');
        } catch {
          showToast('复制失败');
        }
        return;
      }

      const atts = Array.isArray(target.attachments) ? target.attachments : [];
      const imgPath =
        target.type === 'image' && target.fileUrl
          ? target.fileUrl
          : (atts.find((a) => a.isImage && a.url) || {}).url || '';
      const imgFilename =
        target.type === 'image'
          ? target.filename || 'clipboard.png'
          : (atts.find((a) => a.isImage && a.url) || {}).filename || 'clipboard.png';

      if (imgPath) {
        const copiedImg = await copyAuthenticatedImageToClipboard(imgPath);
        if (copiedImg) {
          showToast('已复制图片到剪贴板');
          return;
        }
        const downloaded = await downloadAuthenticatedClipboardFile(imgPath, imgFilename);
        showToast(downloaded ? '剪贴板写入受限，已改为下载图片' : '复制图片失败');
        return;
      }

      const filePath = target.fileUrl || (atts.find((a) => a.url) || {}).url || '';
      const fileName = target.filename || (atts.find((a) => a.url) || {}).filename || 'download.bin';
      if (filePath) {
        const downloaded = await downloadAuthenticatedClipboardFile(filePath, fileName);
        showToast(downloaded ? `已开始下载：${fileName}` : '下载文件失败');
      }
    });
  });

  elements.clipboardList.querySelectorAll('.btn-clip-edit').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.clipboardItems.find((i) => i.id === btn.dataset.id);
      if (target) openClipboardEditModal(target);
    });
  });

  elements.clipboardList.querySelectorAll('.btn-clip-share').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = state.clipboardItems.find((i) => i.id === btn.dataset.id);
      if (target) openClipboardShareModal(target);
    });
  });

  elements.clipboardList.querySelectorAll('.btn-clip-del').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const id = btn.dataset.id;
      try {
        await request(`/api/clipboard/${encodeURIComponent(id)}`, { method: 'DELETE' });
        state.clipboardItems = state.clipboardItems.filter((i) => i.id !== id);
        renderClipboardItems();
        updateFooterStat();
        showToast('已移入回收站');
      } catch (err) {
        showToast(err.message || '删除失败');
      }
    });
  });
}

function openClipboardEditModal(item) {
  editingClipboardId = item.id;
  if (elements.clipEditContentGroup) {
    elements.clipEditContentGroup.classList.toggle('hidden', item.type !== 'text');
  }
  if (elements.clipEditContent) {
    elements.clipEditContent.value = item.content || '';
  }
  if (elements.clipEditExpiryMode) {
    elements.clipEditExpiryMode.value = 'keep';
  }
  if (elements.clipEditCustomGroup) {
    elements.clipEditCustomGroup.classList.add('hidden');
  }
  if (elements.clipEditCustomDt) {
    elements.clipEditCustomDt.value = item.expiresAt
      ? toLocalDateTimeInput(item.expiresAt)
      : toLocalDateTimeInput(new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString());
  }
  if (elements.clipEditCurrentExp) {
    elements.clipEditCurrentExp.textContent = item.expiresAt
      ? `当前到期：${new Date(item.expiresAt).toLocaleString('zh-CN', { hour12: false })}`
      : '当前状态：永久有效（永不过期）';
  }
  if (elements.clipboardEditModal) {
    elements.clipboardEditModal.classList.remove('hidden');
  }
}

function closeClipboardEditModal() {
  editingClipboardId = null;
  if (elements.clipboardEditModal) {
    elements.clipboardEditModal.classList.add('hidden');
  }
}

async function handleSaveClipboardEdit() {
  if (!editingClipboardId) return;
  const target = state.clipboardItems.find((i) => i.id === editingClipboardId);
  if (!target) return;

  const payload = {};
  if (target.type === 'text' && elements.clipEditContent) {
    const nextContent = elements.clipEditContent.value;
    if (!nextContent.trim() && (!target.attachments || target.attachments.length === 0)) {
      showToast('闪传内容不能为空');
      return;
    }
    payload.content = nextContent;
  }

  const mode = elements.clipEditExpiryMode ? elements.clipEditExpiryMode.value : 'keep';
  if (mode === '0') {
    payload.expiresAt = null;
  } else if (mode === 'custom') {
    const rawDt = elements.clipEditCustomDt ? elements.clipEditCustomDt.value : '';
    const dt = rawDt ? new Date(rawDt) : null;
    if (!dt || Number.isNaN(dt.getTime()) || dt.getTime() <= Date.now()) {
      showToast('请选择晚于当前时间的有效到期时间');
      return;
    }
    payload.expiresAt = dt.toISOString();
  } else if (mode !== 'keep') {
    const mins = Number(mode);
    if (Number.isFinite(mins) && mins > 0) {
      payload.ttlMinutes = mins;
    }
  }

  try {
    const res = await request(`/api/clipboard/${encodeURIComponent(editingClipboardId)}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    if (res && res.item) {
      const idx = state.clipboardItems.findIndex((i) => i.id === editingClipboardId);
      if (idx >= 0) state.clipboardItems[idx] = res.item;
      renderClipboardItems();
      closeClipboardEditModal();
      showToast('闪传已更新');
    }
  } catch (err) {
    showToast(err.message || '保存闪传失败');
  }
}

function openClipboardShareModal(item) {
  sharingClipboardId = item.id;
  const hasShare = Boolean(item.shareCode);
  const shareUrl = hasShare ? `${state.serverUrl}/c/${item.shareCode}` : '';
  if (elements.clipShareLinkBox) {
    elements.clipShareLinkBox.classList.toggle('hidden', !hasShare);
  }
  if (elements.clipShareUrlInput) {
    elements.clipShareUrlInput.value = shareUrl;
  }
  if (elements.clipSharePassword) {
    elements.clipSharePassword.value = '';
    elements.clipSharePassword.placeholder = item.hasSharePassword
      ? '当前已设密码，留空保存将取消密码，输入新密码可修改'
      : '留空表示免密公开访问';
  }
  if (elements.btnRevokeClipShare) {
    elements.btnRevokeClipShare.classList.toggle('hidden', !hasShare);
  }
  if (elements.btnSaveClipShare) {
    elements.btnSaveClipShare.textContent = hasShare ? '更新分享设置' : '生成分享链接';
  }
  if (elements.clipShareStatusHint) {
    elements.clipShareStatusHint.textContent = hasShare
      ? (item.hasSharePassword ? '状态：已开启加密公开分享' : '状态：已开启免密公开分享')
      : '开启后任何拥有链接的人均可查看该条闪传内容';
  }
  if (elements.clipboardShareModal) {
    elements.clipboardShareModal.classList.remove('hidden');
  }
}

function closeClipboardShareModal() {
  sharingClipboardId = null;
  if (elements.clipboardShareModal) {
    elements.clipboardShareModal.classList.add('hidden');
  }
}

async function handleSaveClipboardShare() {
  if (!sharingClipboardId) return;
  const password = elements.clipSharePassword ? elements.clipSharePassword.value.trim() : '';
  if (password && password.length < 4) {
    showToast('分享密码长度至少 4 位');
    return;
  }
  try {
    const res = await request(`/api/clipboard/${encodeURIComponent(sharingClipboardId)}/share`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    if (res && res.shareCode) {
      const target = state.clipboardItems.find((i) => i.id === sharingClipboardId);
      if (target) {
        target.shareCode = res.shareCode;
        target.hasSharePassword = Boolean(res.hasPassword);
      }
      renderClipboardItems();
      openClipboardShareModal(target || { id: sharingClipboardId, shareCode: res.shareCode, hasSharePassword: Boolean(res.hasPassword) });
      const fullUrl = `${state.serverUrl}/c/${res.shareCode}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
        showToast('分享链接已生成并复制');
      } catch {
        showToast('分享链接已更新');
      }
    }
  } catch (err) {
    showToast(err.message || '设置分享失败');
  }
}

async function handleRevokeClipboardShare() {
  if (!sharingClipboardId) return;
  try {
    await request(`/api/clipboard/${encodeURIComponent(sharingClipboardId)}/share`, {
      method: 'DELETE',
    });
    const target = state.clipboardItems.find((i) => i.id === sharingClipboardId);
    if (target) {
      target.shareCode = null;
      target.hasSharePassword = false;
    }
    renderClipboardItems();
    closeClipboardShareModal();
    showToast('已取消公开分享');
  } catch (err) {
    showToast(err.message || '取消分享失败');
  }
}

async function handleSendClipboardText() {
  if (!elements.clipboardInput) return;
  const content = elements.clipboardInput.value.trim();
  if (!content && pendingClipboardAttachments.length === 0) {
    showToast('请输入文本或添加附件后再发送');
    return;
  }
  const ttlMinutes = elements.clipboardTtlSelect ? Number(elements.clipboardTtlSelect.value) : 0;
  try {
    const res = await request('/api/clipboard', {
      method: 'POST',
      body: JSON.stringify({
        content,
        ttlMinutes,
        attachments: pendingClipboardAttachments,
      }),
    });
    if (res && res.item) {
      elements.clipboardInput.value = '';
      pendingClipboardAttachments = [];
      renderPendingClipboardAttachments();
      state.clipboardItems.unshift(res.item);
      renderClipboardItems();
      updateFooterStat();
      showToast('已发送到闪传');
    }
  } catch (err) {
    showToast(err.message || '发送失败');
  }
}

async function stageClipboardAttachment(file) {
  if (!state.serverUrl || !state.token || !file) return;
  if (pendingClipboardAttachments.length >= 12) {
    showToast('单条闪传最多附带 12 个附件');
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast('单个文件不能超过 20MB');
    return;
  }
  const formData = new FormData();
  formData.append('file', file);
  showToast(`正在添加附件 ${file.name}...`);
  try {
    const resp = await fetch(`${state.serverUrl}/api/clipboard/upload-asset`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${state.token}` },
      body: formData,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || '添加附件失败');
    if (data.asset) {
      pendingClipboardAttachments.push(data.asset);
      renderPendingClipboardAttachments();
      showToast('附件已添加，可继续输入文字或点击发送');
    }
  } catch (err) {
    showToast(err.message || '添加附件失败');
  }
}

// ==================== 代码与 Nexterm 片段库模块 ====================

function renderSnippetTemplateDefaults(content) {
  return String(content || '').replace(/\{\{\s*([a-zA-Z0-9_\u4e00-\u9fa5.-]+)(?::([^}]*))?\s*\}\}/g, (_m, k, def) => {
    const d = (def || '').trim();
    return d || `{{${k}}}`;
  });
}

async function loadSnippetsData() {
  if (!state.serverUrl || !state.token) return;
  try {
    const data = await request('/api/snippets');
    state.snippets = Array.isArray(data && data.snippets) ? data.snippets : [];
    renderSnippetsList();
    updateFooterStat();
  } catch (err) {
    showToast(err.message || '加载片段库失败');
  }
}

function renderSnippetsList() {
  if (!elements.snippetsList || !elements.snippetsEmptyState) return;
  const kw = (state.snippetsSearchQuery || '').trim().toLowerCase();
  const list = state.snippets.filter((s) => {
    if (!kw) return true;
    return (
      String(s.title || '').toLowerCase().includes(kw) ||
      String(s.description || '').toLowerCase().includes(kw) ||
      String(s.content || '').toLowerCase().includes(kw) ||
      (Array.isArray(s.tags) && s.tags.some((t) => String(t).toLowerCase().includes(kw)))
    );
  });

  elements.snippetsList.innerHTML = '';
  if (list.length === 0) {
    elements.snippetsEmptyState.classList.remove('hidden');
    return;
  }
  elements.snippetsEmptyState.classList.add('hidden');

  for (const item of list) {
    const card = document.createElement('div');
    card.className = 'ext-item-card';

    const head = document.createElement('div');
    head.className = 'ext-item-head';
    const title = document.createElement('span');
    title.className = 'ext-item-title';
    title.textContent = item.title || '未命名片段';
    const badge = document.createElement('span');
    badge.className = 'ext-item-badge';
    const catLabelMap = { command: '脚本与命令', code: '代码与配置', prompt: 'AI 提示词', sql: '代码与配置', config: '代码与配置', other: '代码与配置' };
    badge.textContent =
      item.nexterm_effective_kind === 'script'
        ? 'Nexterm 脚本'
        : item.nexterm_effective_kind === 'snippet'
          ? 'Nexterm 片段'
          : (catLabelMap[item.category] || '脚本与命令');
    head.appendChild(title);
    head.appendChild(badge);

    const code = document.createElement('pre');
    code.className = 'ext-item-code';
    code.textContent = item.content || '';

    const actions = document.createElement('div');
    actions.className = 'ext-item-actions';

    const btnCopy = document.createElement('button');
    btnCopy.type = 'button';
    btnCopy.className = 'ext-icon-btn';
    btnCopy.title = '复制内容';
    btnCopy.innerHTML = '<svg class="icon-xs" viewBox="0 0 24 24"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>';
    btnCopy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(renderSnippetTemplateDefaults(item.content));
        showToast('已复制片段内容');
      } catch {
        showToast('复制失败');
      }
    });

    const btnDel = document.createElement('button');
    btnDel.type = 'button';
    btnDel.className = 'ext-icon-btn danger';
    btnDel.title = '移入回收站';
    btnDel.innerHTML = '<svg class="icon-xs" viewBox="0 0 24 24"><path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';
    btnDel.addEventListener('click', async () => {
      try {
        await request(`/api/snippets/${encodeURIComponent(item.id)}`, { method: 'DELETE' });
        state.snippets = state.snippets.filter((x) => x.id !== item.id);
        renderSnippetsList();
        updateFooterStat();
        showToast('已移入回收站');
      } catch (err) {
        showToast(err.message || '删除失败');
      }
    });

    actions.appendChild(btnCopy);
    actions.appendChild(btnDel);

    card.appendChild(head);
    card.appendChild(code);
    card.appendChild(actions);
    elements.snippetsList.appendChild(card);
  }
}

async function handleSaveSnippetInline() {
  const title = elements.snippetTitleInput ? elements.snippetTitleInput.value.trim() : '';
  const content = elements.snippetContentInput ? elements.snippetContentInput.value.trim() : '';
  const category = elements.snippetCategorySelect ? elements.snippetCategorySelect.value : 'command';
  const nextermType = elements.snippetNextermSelect ? elements.snippetNextermSelect.value : 'auto';
  if (!title || !content) {
    showToast('请填写标题和内容');
    return;
  }
  try {
    const res = await request('/api/snippets', {
      method: 'POST',
      body: JSON.stringify({
        title,
        category,
        language: category === 'sql' ? 'sql' : 'bash',
        content,
        nexterm_type: nextermType,
      }),
    });
    if (res && res.snippet) {
      state.snippets.unshift(res.snippet);
      if (elements.snippetTitleInput) elements.snippetTitleInput.value = '';
      if (elements.snippetContentInput) elements.snippetContentInput.value = '';
      if (elements.snippetsComposer) elements.snippetsComposer.classList.add('hidden');
      renderSnippetsList();
      updateFooterStat();
      showToast('片段已保存');
    }
  } catch (err) {
    showToast(err.message || '保存片段失败');
  }
}

// ==================== 多网盘直连挂载模块 ====================

function formatExtFileSize(bytes) {
  if (!bytes || bytes <= 0) return '-';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

function joinDrivePath(dir, name) {
  const base = !dir || dir === '/' ? '' : dir.replace(/\/+$/, '');
  return `${base}/${name}`;
}

function resolveDriveFileUrl(rawUrl, forceDownload) {
  if (!rawUrl) return '';
  let full = /^https?:\/\//i.test(rawUrl) ? rawUrl : `${state.serverUrl}${rawUrl}`;
  if (forceDownload && full.includes('/api/openlist/stream')) {
    full += full.includes('?') ? '&dl=1' : '?dl=1';
  }
  return full;
}

async function loadDriveDirectory(path, refresh) {
  if (!state.serverUrl || !state.token) return;
  try {
    const data = await request('/api/openlist/list', {
      method: 'POST',
      body: JSON.stringify({ path: path || '/', page: 1, per_page: 80, refresh: Boolean(refresh) }),
    });
    state.driveConfigured = Boolean(data && data.configured);
    state.drivePath = (data && data.path) || '/';
    state.driveEntries = Array.isArray(data && data.content) ? data.content : [];
    state.driveSearchKeyword = '';
    if (elements.driveSearchInput) elements.driveSearchInput.value = '';
    if (elements.drivePathLabel) {
      elements.drivePathLabel.textContent = state.drivePath;
      elements.drivePathLabel.title = state.drivePath;
    }
    if (elements.btnDriveUp) {
      elements.btnDriveUp.disabled = state.drivePath === '/';
    }
    updateMainActionButton();
    renderDriveEntries(state.driveEntries, state.drivePath);
    updateFooterStat();
  } catch (err) {
    showToast(err.message || '加载网盘目录失败');
  }
}

async function handleDriveSearch() {
  const kw = elements.driveSearchInput ? elements.driveSearchInput.value.trim() : '';
  if (!kw) {
    await loadDriveDirectory(state.drivePath || '/', false);
    return;
  }
  try {
    const data = await request('/api/openlist/search', {
      method: 'POST',
      body: JSON.stringify({ parent: state.drivePath || '/', keywords: kw, page: 1, per_page: 50 }),
    });
    const hits = Array.isArray(data && data.content) ? data.content : [];
    renderDriveEntries(hits, null);
  } catch (err) {
    showToast(err.message || '网盘搜索失败');
  }
}

function renderDriveEntries(entries, baseDir) {
  if (!elements.driveList || !elements.driveEmptyState) return;
  elements.driveList.innerHTML = '';
  if (!entries || entries.length === 0) {
    elements.driveEmptyState.classList.remove('hidden');
    return;
  }
  elements.driveEmptyState.classList.add('hidden');

  for (const item of entries) {
    const row = document.createElement('div');
    row.className = 'drive-row';
    const fullPath = joinDrivePath(baseDir !== null ? baseDir : (item.parent || '/'), item.name);

    const iconWrap = document.createElement('span');
    iconWrap.className = item.is_dir ? 'drive-row-icon is-dir' : 'drive-row-icon';
    iconWrap.innerHTML = item.is_dir
      ? '<svg class="icon-sm" viewBox="0 0 24 24"><path d="M10 4H4c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h16c1.1 0 2-.9 2-2V8c0-1.1-.9-2-2-2h-8l-2-2z"/></svg>'
      : '<svg class="icon-sm" viewBox="0 0 24 24"><path d="M14 2H6c-1.1 0-2 .9-2 2v16c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V8l-6-6zm2 16H8v-2h8v2zm0-4H8v-2h8v2zm-3-5V3.5L18.5 9H13z"/></svg>';

    const main = document.createElement('div');
    main.className = 'drive-row-main';
    const title = document.createElement('div');
    title.className = 'ext-item-title';
    title.textContent = item.name;
    const meta = document.createElement('div');
    meta.className = 'drive-row-meta';
    meta.textContent = item.driver
      ? item.driver
      : item.is_dir
        ? (baseDir === null ? item.parent || '/' : '文件夹')
        : formatExtFileSize(item.size);
    main.appendChild(title);
    main.appendChild(meta);
    row.appendChild(iconWrap);
    row.appendChild(main);

    if (item.is_dir) {
      row.addEventListener('click', () => loadDriveDirectory(fullPath, false));
    } else {
      const actions = document.createElement('div');
      actions.className = 'ext-item-actions';

      const btnLink = document.createElement('button');
      btnLink.type = 'button';
      btnLink.className = 'ext-icon-btn';
      btnLink.title = '复制文件直链';
      btnLink.innerHTML = '<svg class="icon-xs" viewBox="0 0 24 24"><path d="M3.9 12c0-1.71 1.39-3.1 3.1-3.1h4V7H7c-2.76 0-5 2.24-5 5s2.24 5 5 5h4v-1.9H7c-1.71 0-3.1-1.39-3.1-3.1zM8 13h8v-2H8v2zm9-6h-4v1.9h4c1.71 0 3.1 1.39 3.1 3.1s-1.39 3.1-3.1 3.1h-4V17h4c2.76 0 5-2.24 5-5s-2.24-5-5-5z"/></svg>';
      btnLink.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          const res = await request('/api/openlist/get', {
            method: 'POST',
            body: JSON.stringify({ path: fullPath }),
          });
          const url = resolveDriveFileUrl(res && res.file && res.file.raw_url, false);
          if (!url) throw new Error('无可用直链');
          await navigator.clipboard.writeText(url);
          showToast('已复制文件直链');
        } catch (err) {
          showToast(err.message || '获取直链失败');
        }
      });

      const btnOpen = document.createElement('button');
      btnOpen.type = 'button';
      btnOpen.className = 'ext-icon-btn';
      btnOpen.title = '下载文件';
      btnOpen.innerHTML = '<svg class="icon-xs" viewBox="0 0 24 24"><path d="M19 9h-4V3H9v6H5l7 7 7-7zM5 18v2h14v-2H5z"/></svg>';
      btnOpen.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          const res = await request('/api/openlist/get', {
            method: 'POST',
            body: JSON.stringify({ path: fullPath }),
          });
          const url = resolveDriveFileUrl(res && res.file && res.file.raw_url, true);
          if (!url || !isSafeHttpUrl(url)) throw new Error('无可用下载链接');
          chrome.tabs.create({ url });
        } catch (err) {
          showToast(err.message || '获取下载链接失败');
        }
      });

      actions.appendChild(btnLink);
      actions.appendChild(btnOpen);
      row.appendChild(actions);
    }

    elements.driveList.appendChild(row);
  }
}

async function handleDriveUpload(file) {
  if (!state.serverUrl || !state.token || !file || !state.drivePath || state.drivePath === '/') return;
  if (file.size > 50 * 1024 * 1024) {
    showToast('单文件最大支持 50MB');
    return;
  }
  const formData = new FormData();
  formData.append('dir', state.drivePath);
  formData.append('file', file);
  showToast(`正在上传 ${file.name}...`);
  try {
    const resp = await fetch(`${state.serverUrl}/api/openlist/upload`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${state.token}` },
      body: formData,
    });
    const data = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(data.error || '上传失败');
    showToast('上传成功');
    await loadDriveDirectory(state.drivePath, true);
  } catch (err) {
    showToast(err.message || '上传失败');
  }
}

// 页面 DOM 加载完毕后启动
document.addEventListener('DOMContentLoaded', init);
