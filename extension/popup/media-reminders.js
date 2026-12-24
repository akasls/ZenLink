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
  if (fmt === 'html') return isVid ? `<video src="${escapeHtml(fullUrl)}" controls></video>` : `<img src="${escapeHtml(fullUrl)}" alt="${escapeHtml(alt)}" />`;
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
        Promise.resolve(handleLogout()).catch(() => {});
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
    if (err && err.message && /Failed to fetch|NetworkError/i.test(err.message)) {
      const hasPerm = await checkServerOriginPermission();
      showToast(hasPerm ? '上传失败，请检查服务端网络连接' : '缺少服务端域名权限，请点击顶部「重新授权」');
    } else {
      showToast((err && err.message) || '上传失败，请检查网络连接');
    }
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
  checkServerOriginPermission().catch(() => {});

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

