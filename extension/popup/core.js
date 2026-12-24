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
  hasServerPermission: true,
  currentView: 'main', // 'login' | 'main' | 'add' | 'noteEdit' | 'settings' | 'reminderEdit'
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

  // 顶部权限恢复提示条
  permissionBanner: document.getElementById('permission-banner'),
  permissionBannerDesc: document.getElementById('permission-banner-desc'),
  btnGrantServerPermission: document.getElementById('btn-grant-server-permission'),

  // 设置视图
  btnBackFromSettings: document.getElementById('btn-back-from-settings'),
  stServerUrl: document.getElementById('st-server-url'),
  stUsername: document.getElementById('st-username'),
  stConnectionBadge: document.getElementById('st-connection-badge'),
  stConnectionText: document.getElementById('st-connection-text'),
  stPermissionRow: document.getElementById('st-permission-row'),
  btnStGrantPermission: document.getElementById('btn-st-grant-permission'),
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
  if (state.currentView === 'main' && viewName !== 'main' && typeof abortActiveAiStreams === 'function') {
    abortActiveAiStreams();
  }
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
  if (typeof syncClipboardAutoRefreshTimer === 'function') {
    syncClipboardAutoRefreshTimer();
  }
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

function isEmoji(str) {
  if (!str || typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (!trimmed || trimmed.length > 8) return false;
  return !/^[a-zA-Z0-9_\-./:\s]+$/.test(trimmed);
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

async function hasOriginPermission(rawUrl) {
  if (typeof chrome === 'undefined' || !chrome.permissions || !chrome.permissions.contains) return true;
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return await chrome.permissions.contains({ origins: [`${parsed.origin}/*`] });
  } catch {
    return false;
  }
}

function updateServerPermissionUi(granted) {
  state.hasServerPermission = Boolean(granted);
  if (elements.permissionBanner) {
    elements.permissionBanner.classList.toggle('hidden', state.hasServerPermission || !state.serverUrl);
  }
  if (elements.permissionBannerDesc && state.serverUrl) {
    let originLabel = state.serverUrl;
    try {
      originLabel = new URL(state.serverUrl).origin;
    } catch {}
    elements.permissionBannerDesc.textContent = `扩展对 ${originLabel} 的访问权限已撤销或未授予，点击右侧恢复`;
  }
  if (elements.stPermissionRow) {
    elements.stPermissionRow.classList.toggle('hidden', state.hasServerPermission);
  }
  if (elements.stConnectionBadge && elements.stConnectionText) {
    elements.stConnectionBadge.classList.toggle('status-online', state.hasServerPermission);
    elements.stConnectionBadge.classList.toggle('status-offline', !state.hasServerPermission);
    elements.stConnectionText.textContent = state.hasServerPermission ? '正常在线' : '缺少域名授权';
  }
}

async function checkServerOriginPermission() {
  if (!state.serverUrl) {
    updateServerPermissionUi(true);
    return true;
  }
  const granted = await hasOriginPermission(state.serverUrl);
  updateServerPermissionUi(granted);
  return granted;
}

async function requestRestoreServerPermission() {
  if (!state.serverUrl) return false;
  const granted = await ensureOriginPermission(state.serverUrl);
  updateServerPermissionUi(granted);
  if (granted) {
    showToast('已恢复服务端访问权限，正在同步...');
    await loadData(false);
    initAiSettings();
    if (state.activeModule === 'clipboard') loadClipboardData(true);
    else if (state.activeModule === 'snippets') loadSnippetsData();
    else if (state.activeModule === 'drive') loadDriveDirectory(state.drivePath || '/', false);
    if (typeof syncClipboardAutoRefreshTimer === 'function') syncClipboardAutoRefreshTimer();
  } else {
    showToast('未授予服务端域名访问权限');
  }
  return granted;
}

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
    if (err && err.message && (err.message.includes('Failed to fetch') || err.message.includes('NetworkError'))) {
      const hasPerm = await checkServerOriginPermission();
      if (!hasPerm) {
        throw new Error('缺少服务端域名访问权限，请点击顶部「重新授权」');
      }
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

    // 5. 校验服务端域名权限后再静默拉取最新数据（若权限被撤销则展示恢复授权横幅）
    const permGranted = await checkServerOriginPermission();
    if (permGranted) {
      silentSyncData();
      initAiSettings();
      if (state.activeModule !== 'imgbed') {
        loadImgbedData(true);
      }
    } else if (elements.statCount) {
      elements.statCount.textContent = '待授权';
      elements.statCount.title = '服务端域名访问权限已撤销，请点击顶部重新授权';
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
    elements.tabFavicon.src = resolveSafeFaviconPreview(tab.favIconUrl || '');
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
  if (state.activeModule === 'ai' && modName !== 'ai' && typeof abortActiveAiStreams === 'function') {
    abortActiveAiStreams();
  }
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

  if (state.hasServerPermission) {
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
  updateServerPermissionUi(true);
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
  stopExtTgLoginTimers();
  if (typeof abortActiveAiStreams === 'function') abortActiveAiStreams();
  if (typeof stopClipboardAutoRefreshTimer === 'function') stopClipboardAutoRefreshTimer();
  if (typeof revokeClipboardBlobUrls === 'function') revokeClipboardBlobUrls();
  state.token = '';
  state.user = null;
  state.bookmarks = [];
  state.categories = [];
  state.notes = [];
  state.noteCategories = [];
  state.imgbedCategories = [];
  state.imgbedItems = [];
  state.selectedImgbedCategoryId = 'all';
  state.latestImgbedItem = null;
  state.reminders = [];
  state.reminderStats = null;
  state.clipboardItems = [];
  state.snippets = [];
  state.driveEntries = [];
  state.drivePath = '/';
  updateServerPermissionUi(true);
  await chrome.storage.local.remove([
    'authToken',
    'authUser',
    'cachedCategories',
    'cachedBookmarks',
    'cachedNotes',
    'cachedNoteCategories',
    'cachedImgbedCategories',
    'cachedImgbedItems',
    'selectedImgbedCategoryId',
    'cachedReminders',
    'cachedReminderStats',
    'selectedReminderFilter',
  ]);
  await clearAllDrafts();
  prepareLoginView(state.serverUrl);
  scheduleDraftSave(true);
  showToast('已退出登录');
}

