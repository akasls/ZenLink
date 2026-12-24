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
          url: chrome.runtime.getURL('popup.html?mode=window'),
          type: 'popup',
          width: sideWidth,
          height: height,
          top: top,
          left: left,
          focused: true,
        });

        window.close();
      } catch (err) {
        chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?mode=window') });
      }
    });
  }

  if (elements.btnToSettings) {
    elements.btnToSettings.addEventListener('click', openSettingsView);
  }
  if (elements.btnGrantServerPermission) {
    elements.btnGrantServerPermission.addEventListener('click', requestRestoreServerPermission);
  }
  if (elements.btnStGrantPermission) {
    elements.btnStGrantPermission.addEventListener('click', requestRestoreServerPermission);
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
    const order = ['nav', 'ai', 'notes', 'snippets', 'imgbed', 'drive', 'reminders', 'clipboard'];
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

  // 12. 浮窗失焦或销毁前立即同步落盘所有草稿并清理流式连接/定时器/ObjectURL，防止资源泄漏
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushDraftSave();
      stopClipboardAutoRefreshTimer();
      if (typeof abortActiveAiStreams === 'function') abortActiveAiStreams();
    } else {
      syncClipboardAutoRefreshTimer();
    }
  });
  window.addEventListener('pagehide', () => {
    flushDraftSave();
    stopExtTgLoginTimers();
    stopClipboardAutoRefreshTimer();
    revokeClipboardBlobUrls();
    if (typeof abortActiveAiStreams === 'function') abortActiveAiStreams();
  });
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

function revokeClipboardBlobUrls() {
  clipboardBlobUrlCache.forEach((url) => {
    try { URL.revokeObjectURL(url); } catch {}
  });
  clipboardBlobUrlCache.clear();
}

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
    state.hasServerPermission &&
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
    if (resp.status === 401) {
      showToast('登录已过期，请重新登录');
      Promise.resolve(handleLogout()).catch(() => {});
      return;
    }
    if (!resp.ok) throw new Error(data.error || '添加附件失败');
    if (data.asset) {
      pendingClipboardAttachments.push(data.asset);
      renderPendingClipboardAttachments();
      showToast('附件已添加，可继续输入文字或点击发送');
    }
  } catch (err) {
    if (err && err.message && /Failed to fetch|NetworkError/i.test(err.message)) {
      const hasPerm = await checkServerOriginPermission();
      showToast(hasPerm ? '添加附件网络异常' : '缺少服务端域名权限，请点击顶部「重新授权」');
    } else {
      showToast((err && err.message) || '添加附件失败');
    }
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
    if (resp.status === 401) {
      showToast('登录已过期，请重新登录');
      Promise.resolve(handleLogout()).catch(() => {});
      return;
    }
    if (!resp.ok) throw new Error(data.error || '上传失败');
    showToast('上传成功');
    await loadDriveDirectory(state.drivePath, true);
  } catch (err) {
    if (err && err.message && /Failed to fetch|NetworkError/i.test(err.message)) {
      const hasPerm = await checkServerOriginPermission();
      showToast(hasPerm ? '上传网络异常，请检查连接' : '缺少服务端域名权限，请点击顶部「重新授权」');
    } else {
      showToast((err && err.message) || '上传失败');
    }
  }
}

// 页面 DOM 加载完毕后启动
document.addEventListener('DOMContentLoaded', init);
