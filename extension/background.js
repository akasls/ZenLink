/**
 * ZenLink Chrome 扩展后台 Service Worker
 * 负责右键上下文菜单快速收藏、快捷键处理及后台通知
 */

// 动态同步侧边栏与弹窗行为：根据用户设置决定点击图标是在侧边栏展开还是展示默认浮窗
async function syncSidePanelBehavior(openInSidePanel) {
  if (typeof chrome === 'undefined') return;
  try {
    if (openInSidePanel) {
      if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch((err) => {
          console.warn('配置 sidePanel openPanelOnActionClick: true 失败:', err);
        });
      }
      if (chrome.action && chrome.action.setPopup) {
        await chrome.action.setPopup({ popup: '' }).catch(() => {});
      }
    } else {
      if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
        await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false }).catch((err) => {
          console.warn('配置 sidePanel openPanelOnActionClick: false 失败:', err);
        });
      }
      if (chrome.action && chrome.action.setPopup) {
        await chrome.action.setPopup({ popup: 'popup.html' }).catch(() => {});
      }
    }
  } catch (err) {
    console.warn('同步侧边栏行为异常:', err);
  }
}

// 初始化时按本地存储的偏好配置侧边栏 / 默认浮窗（默认开启侧边栏模式）
async function initSidePanelPreference() {
  if (typeof chrome === 'undefined' || !chrome.storage || !chrome.storage.local) return;
  try {
    const data = await chrome.storage.local.get(['openInSidePanel']);
    const openInSidePanel = data.openInSidePanel !== false;
    await syncSidePanelBehavior(openInSidePanel);
  } catch (e) {
    console.warn('读取侧边栏偏好失败:', e);
  }
}
initSidePanelPreference();

const TRANSLATE_SCRIPT_ID = 'zenlink-floating-translate';

// 按最小权限原则动态注册/注销网页划词翻译脚本（仅在用户主动开启并授予网页访问权限后注册）
async function syncFloatingTranslationScript() {
  if (typeof chrome === 'undefined' || !chrome.scripting || !chrome.storage || !chrome.permissions) return;
  try {
    const stored = await chrome.storage.local.get(['translationEnabled']);
    const enabled = stored.translationEnabled === true;
    const hasOriginPerm = await chrome.permissions.contains({ origins: ['http://*/*', 'https://*/*'] }).catch(() => false);
    const shouldRegister = enabled && hasOriginPerm;

    const existing = await chrome.scripting
      .getRegisteredContentScripts({ ids: [TRANSLATE_SCRIPT_ID] })
      .catch(() => []);
    const isRegistered = Array.isArray(existing) && existing.length > 0;

    if (shouldRegister && !isRegistered) {
      await chrome.scripting.registerContentScripts([
        {
          id: TRANSLATE_SCRIPT_ID,
          matches: ['http://*/*', 'https://*/*'],
          js: ['content.js'],
          runAt: 'document_idle',
          persistAcrossSessions: true,
        },
      ]);
    } else if (!shouldRegister && isRegistered) {
      await chrome.scripting.unregisterContentScripts({ ids: [TRANSLATE_SCRIPT_ID] });
    }
  } catch (e) {
    console.warn('同步网页划词翻译脚本状态失败:', e);
  }
}

// 监听存储中的 openInSidePanel 与 translationEnabled 配置变更，实时生效无需重启插件
if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName === 'local' && changes.openInSidePanel !== undefined) {
      const openInSidePanel = changes.openInSidePanel.newValue !== false;
      syncSidePanelBehavior(openInSidePanel);
    }
    if (areaName === 'local' && changes.translationEnabled !== undefined) {
      syncFloatingTranslationScript();
    }
  });
}

// 监听可选域名权限变更（用户在扩展管理页撤销权限时同步注销动态脚本）
if (typeof chrome !== 'undefined' && chrome.permissions) {
  if (chrome.permissions.onRemoved) {
    chrome.permissions.onRemoved.addListener(() => {
      syncFloatingTranslationScript();
    });
  }
  if (chrome.permissions.onAdded) {
    chrome.permissions.onAdded.addListener(() => {
      syncFloatingTranslationScript();
    });
  }
}

function getOriginPattern(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return `${parsed.origin}/*`;
  } catch {
    return '';
  }
}

function getOriginLabel(rawUrl) {
  try {
    return new URL(String(rawUrl || '').trim()).origin;
  } catch {
    return String(rawUrl || '').trim();
  }
}

async function hasOriginPermission(rawUrl) {
  if (typeof chrome === 'undefined' || !chrome.permissions || !chrome.permissions.contains) return true;
  const pattern = getOriginPattern(rawUrl);
  if (!pattern) return false;
  return chrome.permissions.contains({ origins: [pattern] }).catch(() => false);
}

async function formatBgFetchError(err, serverUrl, fallbackMsg) {
  if (err && err.name === 'AbortError') {
    return '请求超时，请检查服务端网络连接';
  }
  const msg = (err && err.message) || '';
  if (/Failed to fetch|NetworkError/i.test(msg)) {
    const hasPerm = serverUrl ? await hasOriginPermission(serverUrl) : true;
    if (!hasPerm) {
      return `未授予 ${getOriginLabel(serverUrl)} 访问权限，请点击浏览器工具栏 ZenLink 图标恢复授权`;
    }
    return '无法连接到 ZenLink 服务端，请检查服务是否运行正常';
  }
  return msg || fallbackMsg || '请求失败，请检查网络连接与登录状态';
}

// 注册右键上下文菜单
function setupContextMenus() {
  if (typeof chrome === 'undefined' || !chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'zenlink_add_page',
        title: '添加当前网页到书签',
        contexts: ['page'],
      }, () => {
        if (chrome.runtime.lastError) {}
      });

      chrome.contextMenus.create({
        id: 'zenlink_add_link',
        title: '添加链接到书签',
        contexts: ['link'],
      }, () => {
        if (chrome.runtime.lastError) {}
      });

      chrome.contextMenus.create({
        id: 'zenlink_upload_image',
        title: '上传图片到 ZenLink 图床',
        contexts: ['image'],
      }, () => {
        if (chrome.runtime.lastError) {}
      });

      chrome.contextMenus.create({
        id: 'zenlink_send_clipboard',
        title: '发送选中内容到 ZenLink 闪传',
        contexts: ['selection', 'link'],
      }, () => {
        if (chrome.runtime.lastError) {}
      });

      chrome.contextMenus.create({
        id: 'zenlink_save_snippet',
        title: '保存选中代码/文本到 ZenLink 片段库',
        contexts: ['selection'],
      }, () => {
        if (chrome.runtime.lastError) {}
      });
    });
  } catch (e) {
    console.error('注册右键菜单失败', e);
  }
}

// 扩展安装、更新或浏览器启动时同步侧边栏偏好、右键菜单与按需划词翻译脚本
chrome.runtime.onInstalled.addListener(() => {
  initSidePanelPreference();
  setupContextMenus();
  syncFloatingTranslationScript();
});

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    initSidePanelPreference();
    setupContextMenus();
    syncFloatingTranslationScript();
  });
}

// 右键菜单由 onInstalled / onStartup 统一注册，避免 MV3 Service Worker 每次唤醒时竞态重复 removeAll/create

// 点击扩展图标的兼容降级处理（针对不支持 openPanelOnActionClick 的环境或 popup 动态切换）
if (typeof chrome !== 'undefined' && chrome.action && chrome.action.onClicked) {
  chrome.action.onClicked.addListener(async (tab) => {
    // 优先读取用户偏好：若设置为不使用侧边栏，则确保恢复 popup 并退出
    try {
      const data = await chrome.storage.local.get(['openInSidePanel']);
      if (data.openInSidePanel === false) {
        if (chrome.action && chrome.action.setPopup) {
          await chrome.action.setPopup({ popup: 'popup.html' }).catch(() => {});
        }
        return;
      }
    } catch (e) {}

    if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
      try {
        if (tab && tab.id) {
          await chrome.sidePanel.open({ tabId: tab.id });
          return;
        } else if (tab && tab.windowId) {
          await chrome.sidePanel.open({ windowId: tab.windowId });
          return;
        }
      } catch (e) {}
    }

    // 兜底方案：在屏幕右侧开启全高贴边工作台 (与网页高度一致)
    try {
      chrome.windows.create({
        url: chrome.runtime.getURL('popup.html?mode=sidepanel'),
        type: 'popup',
        width: 440,
        height: 1000,
        top: 0,
        left: 1400,
        focused: true,
      });
    } catch (err) {
      chrome.tabs.create({ url: chrome.runtime.getURL('popup.html?mode=sidepanel') });
    }
  });
}

// 处理右键菜单点击：弹出添加书签编辑表单 或 上传网页图片至图床
chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'zenlink_upload_image') {
    await handleContextUploadImage(info.srcUrl || '', tab);
    return;
  }

  if (info.menuItemId === 'zenlink_send_clipboard') {
    const content = String(info.selectionText || info.linkUrl || '').trim();
    await handleContextSendClipboard(content);
    return;
  }

  if (info.menuItemId === 'zenlink_save_snippet') {
    const content = String(info.selectionText || '').trim();
    await handleContextSaveSnippet(content, tab);
    return;
  }

  let targetUrl = '';
  let targetTitle = '';
  let targetFavicon = '';

  if (info.menuItemId === 'zenlink_add_page') {
    targetUrl = info.pageUrl || (tab && tab.url) || '';
    targetTitle = (tab && tab.title) || targetUrl;
    targetFavicon = (tab && tab.favIconUrl) || '';
  } else if (info.menuItemId === 'zenlink_add_link') {
    targetUrl = info.linkUrl || '';
    targetTitle = info.selectionText || targetUrl;
  }

  if (!targetUrl) {
    notify('添加失败', '未能获取到有效的网页或链接地址');
    return;
  }

  let permissionWarning = '';
  try {
    const authStored = await chrome.storage.local.get(['serverUrl', 'authToken']);
    const savedServer = (authStored.serverUrl || '').trim().replace(/\/+$/, '');
    if (!savedServer || !authStored.authToken) {
      permissionWarning = '尚未登录 ZenLink，请先点击扩展图标连接并登录';
      notify('请先登录 ZenLink', '请点击浏览器工具栏 ZenLink 图标登录后再收藏书签');
    } else if (!(await hasOriginPermission(savedServer))) {
      permissionWarning = `缺少 ${getOriginLabel(savedServer)} 访问权限，请点击工具栏 ZenLink 图标恢复授权`;
      notify('缺少服务端访问权限', `未授予 ${getOriginLabel(savedServer)} 的访问权限，请点击 ZenLink 扩展图标恢复授权`);
    }
  } catch {}

  const pendingData = {
    url: targetUrl,
    title: targetTitle,
    favicon: targetFavicon,
    description: '',
    permissionWarning,
    timestamp: Date.now(),
  };

  // 持久化待添加书签数据，供弹窗读取并自动填充到添加表单
  await chrome.storage.local.set({ pendingAddBookmark: pendingData });

  // 1. 优先直接向当前网页注入并唤起页面内悬浮添加书签卡片 (无需新开标签或窗口)
  if (tab && tab.id) {
    try {
      await chrome.tabs.sendMessage(tab.id, {
        action: 'SHOW_INPAGE_ADD_BOOKMARK',
        data: pendingData,
      });
      return;
    } catch (err) {
      // 若当前标签页尚未加载 content.js，先动态注入脚本再发送消息
      try {
        await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          files: ['content.js'],
        });
        await chrome.tabs.sendMessage(tab.id, {
          action: 'SHOW_INPAGE_ADD_BOOKMARK',
          data: pendingData,
        });
        return;
      } catch (injectErr) {
        console.warn('当前页面不支持注入悬浮组件 (如 Chrome 内部特权页面)，降级尝试侧边栏:', injectErr);
      }
    }
  }

  // 2. 兜底方案：如果是 chrome:// 等特权系统页面无法注入 content.js，尝试唤起侧边栏
  if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
    try {
      if (tab && tab.id) {
        await chrome.sidePanel.open({ tabId: tab.id });
        chrome.runtime.sendMessage({ action: 'OPEN_ADD_BOOKMARK', data: pendingData }).catch(() => {});
        return;
      } else if (tab && tab.windowId) {
        await chrome.sidePanel.open({ windowId: tab.windowId });
        chrome.runtime.sendMessage({ action: 'OPEN_ADD_BOOKMARK', data: pendingData }).catch(() => {});
        return;
      }
    } catch (e) {}
  }
});

// 桌面通知封装
function notify(title, message) {
  try {
    chrome.notifications.create({
      type: 'basic',
      iconUrl: 'icons/icon128.png',
      title: title || 'ZenLink',
      message: message || '',
      priority: 1,
    });
  } catch (e) {
    console.log(`[Notification] ${title}: ${message}`);
  }
}

// 带超时保护的 Fetch 工具（防止远端挂起拖死 MV3 Service Worker）
async function fetchWithTimeout(url, options = {}, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

// 右键选中文字或链接直接静默发送到 ZenLink 闪传
async function handleContextSendClipboard(rawContent) {
  const content = String(rawContent || '').trim();
  if (!content) {
    notify('闪传失败', '未获取到选中的文字或链接');
    return;
  }
  const stored = await chrome.storage.local.get(['serverUrl', 'authToken']);
  const serverUrl = (stored.serverUrl || '').trim().replace(/\/+$/, '');
  const token = stored.authToken || '';
  if (!serverUrl || !token || !/^https?:\/\//i.test(serverUrl)) {
    notify('请先登录 ZenLink', '请先点击扩展图标连接并登录您的 ZenLink 服务');
    return;
  }
  if (!(await hasOriginPermission(serverUrl))) {
    notify('缺少服务端访问权限', `未授予 ${getOriginLabel(serverUrl)} 的访问权限，请点击 ZenLink 扩展图标恢复授权后再试`);
    return;
  }
  try {
    const res = await fetchWithTimeout(`${serverUrl}/api/clipboard`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ content: content.slice(0, 200000), ttlMinutes: 0 }),
    }, 15000);
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      notify('登录已过期', '请点击 ZenLink 扩展图标重新登录');
      return;
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `HTTP ${res.status}`);
    }
    const preview = content.split(/\r?\n/)[0].trim().slice(0, 48);
    notify('已发送到 ZenLink 闪传', preview || '已同步至跨设备闪传');
  } catch (err) {
    notify('发送到闪传失败', await formatBgFetchError(err, serverUrl, '请检查网络连接与登录状态'));
  }
}

// 右键选中代码或命令快速保存到 ZenLink 片段库
async function handleContextSaveSnippet(rawContent, tab) {
  const content = String(rawContent || '').trim();
  if (!content) {
    notify('保存片段失败', '未获取到选中的文本内容');
    return;
  }
  const stored = await chrome.storage.local.get(['serverUrl', 'authToken']);
  const serverUrl = (stored.serverUrl || '').trim().replace(/\/+$/, '');
  const token = stored.authToken || '';
  if (!serverUrl || !token || !/^https?:\/\//i.test(serverUrl)) {
    notify('请先登录 ZenLink', '请先点击扩展图标连接并登录您的 ZenLink 服务');
    return;
  }
  if (!(await hasOriginPermission(serverUrl))) {
    notify('缺少服务端访问权限', `未授予 ${getOriginLabel(serverUrl)} 的访问权限，请点击 ZenLink 扩展图标恢复授权后再试`);
    return;
  }
  const firstLine = content.split(/\r?\n/)[0].trim().slice(0, 48);
  const title = (firstLine || (tab && tab.title) || '快捷代码片段').slice(0, 80);
  try {
    const res = await fetchWithTimeout(`${serverUrl}/api/snippets`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        title,
        category: 'command',
        language: 'bash',
        description: (tab && tab.url) ? `来源: ${tab.url}` : '',
        content: content.slice(0, 100000),
        tags: ['extension'],
        nexterm_type: 'auto',
      }),
    }, 15000);
    const data = await res.json().catch(() => null);
    if (res.status === 401) {
      notify('登录已过期', '请点击 ZenLink 扩展图标重新登录');
      return;
    }
    if (!res.ok) {
      throw new Error((data && data.error) || `HTTP ${res.status}`);
    }
    notify('已保存到 ZenLink 片段库', title);
  } catch (err) {
    notify('保存片段失败', await formatBgFetchError(err, serverUrl, '请检查网络连接与登录状态'));
  }
}

// 右键网页图片直接上传至 ZenLink 图床并自动复制直链（直连拉图失败时自动降级服务端安全转存）
async function handleContextUploadImage(imageUrl, tab) {
  if (!imageUrl || !/^https?:\/\//i.test(imageUrl.trim())) {
    notify('图床上传失败', '仅支持上传 http/https 网络图片');
    return;
  }

  const stored = await chrome.storage.local.get(['serverUrl', 'authToken', 'cachedImgbedItems']);
  const serverUrl = (stored.serverUrl || '').trim().replace(/\/+$/, '');
  const token = stored.authToken || '';
  if (!serverUrl || !token || !/^https?:\/\//i.test(serverUrl)) {
    notify('请先登录 ZenLink', '请先点击扩展图标连接并登录您的 ZenLink 服务');
    return;
  }
  if (!(await hasOriginPermission(serverUrl))) {
    notify('缺少服务端访问权限', `未授予 ${getOriginLabel(serverUrl)} 的访问权限，请点击 ZenLink 扩展图标恢复授权后再试`);
    return;
  }

  let fullUrl = '';
  let uploadedItem = null;

  try {
    let directBlob = null;
    try {
      const imgRes = await fetchWithTimeout(imageUrl, {}, 20000);
      if (imgRes.ok) {
        const contentLen = Number(imgRes.headers.get('content-length') || 0);
        if (contentLen > 20 * 1024 * 1024) {
          throw new Error('图片体积超过 20MB 限制');
        }
        const blob = await imgRes.blob();
        if (blob && blob.size > 0) {
          if (blob.size > 20 * 1024 * 1024) {
            throw new Error('图片体积超过 20MB 限制');
          }
          directBlob = blob;
        }
      }
    } catch (fetchErr) {
      if (fetchErr && fetchErr.message && fetchErr.message.includes('20MB')) {
        throw fetchErr;
      }
      // 最小权限模式下未授予第三方图源域名权限或遇到防盗链，降级交由服务端 /api/imgbed/transfer-url 安全转存
      directBlob = null;
    }

    if (directBlob) {
      let filename = 'image.png';
      try {
        const u = new URL(imageUrl);
        const seg = u.pathname.split('/').filter(Boolean).pop();
        if (seg && seg.length <= 120) filename = decodeURIComponent(seg);
      } catch {}

      const formData = new FormData();
      formData.append('file', directBlob, filename);

      const uploadRes = await fetchWithTimeout(`${serverUrl}/api/imgbed/upload`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      }, 30000);
      const data = await uploadRes.json().catch(() => null);
      if (uploadRes.status === 401) {
        notify('登录已过期', '请点击 ZenLink 扩展图标重新登录');
        return;
      }
      if (!uploadRes.ok || !data || !data.url) {
        throw new Error((data && data.error) || `上传失败 (HTTP ${uploadRes.status})`);
      }
      const rawTarget = data.failover_url || (data.item && data.item.id ? `/api/imgbed/v/${data.item.id}` : data.url);
      fullUrl = /^https?:\/\//i.test(rawTarget) ? rawTarget : `${serverUrl}${rawTarget}`;
      uploadedItem = data.item || null;
    } else {
      const referer = tab && tab.url && /^https?:\/\//i.test(tab.url) ? tab.url : undefined;
      const transferRes = await fetchWithTimeout(`${serverUrl}/api/imgbed/transfer-url`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ urls: [imageUrl], referer }),
      }, 30000);
      const data = await transferRes.json().catch(() => null);
      if (transferRes.status === 401) {
        notify('登录已过期', '请点击 ZenLink 扩展图标重新登录');
        return;
      }
      const first = data && Array.isArray(data.results) ? data.results[0] : null;
      if (!transferRes.ok || !first || !first.success || !first.failoverUrl) {
        throw new Error((first && first.error) || (data && data.error) || `转存失败 (HTTP ${transferRes.status})`);
      }
      fullUrl = /^https?:\/\//i.test(first.failoverUrl) ? first.failoverUrl : `${serverUrl}${first.failoverUrl}`;
    }

    if (uploadedItem) {
      const list = Array.isArray(stored.cachedImgbedItems) ? stored.cachedImgbedItems : [];
      list.unshift(uploadedItem);
      await chrome.storage.local.set({ cachedImgbedItems: list.slice(0, 60) });
    }

    let copied = false;
    if (tab && tab.id) {
      try {
        const res = await chrome.tabs.sendMessage(tab.id, { action: 'COPY_TEXT_TO_CLIPBOARD', text: fullUrl });
        copied = !!(res && res.success);
      } catch {
        try {
          await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['content.js'],
          });
          const res = await chrome.tabs.sendMessage(tab.id, { action: 'COPY_TEXT_TO_CLIPBOARD', text: fullUrl });
          copied = !!(res && res.success);
        } catch {}
      }
    }

    notify('图床上传成功', copied ? `直链已自动复制：${fullUrl}` : `上传完成：${fullUrl}`);
  } catch (err) {
    notify('图床上传失败', await formatBgFetchError(err, serverUrl, '请检查网络与图床渠道配置'));
  }
}

// 统一后台代理消息监听 (严格校验同扩展来源 + 规避网页跨域与 CSP 限制)
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (!sender || sender.id !== chrome.runtime.id) {
    return;
  }
  if (request && request.action === 'TRANSLATE_TEXT') {
    handleTranslate(request)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({ success: false, error: err.message || '翻译失败，请稍后重试' });
      });
    return true; // 保持异步响应管道开放
  }

  if (request && request.action === 'API_ADD_BOOKMARK') {
    handleApiAddBookmark(request.payload)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({ success: false, error: err.message || '保存书签失败' });
      });
    return true; // 保持异步响应管道开放
  }

  if (request && request.action === 'API_FETCH_BOOKMARK_META') {
    handleApiFetchBookmarkMeta(request.url)
      .then((res) => sendResponse(res))
      .catch((err) => {
        sendResponse({ success: false, error: err.message || 'AI 解析失败' });
      });
    return true;
  }
});

// 在 Background 后台代理调用服务端 AI/元信息抓取接口（免疫任意网页 CSP 与 CORS 限制）
async function handleApiFetchBookmarkMeta(rawUrl) {
  const targetUrl = String(rawUrl || '').trim();
  if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
    return { success: false, error: '仅支持解析 http:// 或 https:// 网址' };
  }
  const stored = await chrome.storage.local.get(['serverUrl', 'authToken']);
  const serverUrl = stored.serverUrl;
  const token = stored.authToken;
  if (!serverUrl || !token) {
    return { success: false, error: '请先打开 ZenLink 插件登录并连接您的服务' };
  }
  if (!/^https?:\/\//i.test(String(serverUrl).trim())) {
    return { success: false, error: '服务端地址协议不合法' };
  }

  const cleanUrl = serverUrl.replace(/\/+$/, '');
  if (!(await hasOriginPermission(cleanUrl))) {
    return {
      success: false,
      code: 'PERMISSION_REQUIRED',
      error: `未授予 ${getOriginLabel(cleanUrl)} 访问权限，请点击浏览器工具栏 ZenLink 图标恢复授权`,
    };
  }
  try {
    const res = await fetchWithTimeout(`${cleanUrl}/api/bookmarks/fetch-meta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ url: targetUrl }),
    }, 20000);
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      return { success: false, error: '登录已过期，请点击 ZenLink 扩展图标重新登录' };
    }
    if (!res.ok) {
      return { success: false, error: data.error || data.message || `解析失败 (HTTP ${res.status})` };
    }
    return {
      success: true,
      meta: data.meta || data,
      aiUsed: Boolean(data.aiUsed),
      scraped: Boolean(data.scraped),
    };
  } catch (err) {
    return { success: false, error: await formatBgFetchError(err, cleanUrl, '网络连接异常，无法连接到服务端') };
  }
}

// 在 Background 后台代理向服务端添加书签 (免疫任意网页 CSP 与 CORS 限制)
async function handleApiAddBookmark(payload) {
  if (!payload || !payload.url || !payload.title) {
    return { success: false, error: '网址和标题为必填项' };
  }
  if (!/^https?:\/\//i.test(String(payload.url).trim())) {
    return { success: false, error: '仅支持 http:// 或 https:// 协议的网址' };
  }

  const stored = await chrome.storage.local.get(['serverUrl', 'authToken', 'cachedBookmarks']);
  const serverUrl = stored.serverUrl;
  const token = stored.authToken;
  if (!serverUrl || !token) {
    return { success: false, error: '请先打开 ZenLink 插件登录并连接您的自建服务' };
  }
  if (!/^https?:\/\//i.test(String(serverUrl).trim())) {
    return { success: false, error: '服务端地址协议不合法，仅支持 http:// 或 https://' };
  }

  const cleanUrl = serverUrl.replace(/\/+$/, '');
  if (!(await hasOriginPermission(cleanUrl))) {
    return {
      success: false,
      code: 'PERMISSION_REQUIRED',
      error: `未授予 ${getOriginLabel(cleanUrl)} 访问权限，请点击浏览器工具栏 ZenLink 图标恢复授权`,
    };
  }
  const endpoint = `${cleanUrl}/api/bookmarks`;

  try {
    const res = await fetchWithTimeout(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`,
      },
      body: JSON.stringify({
        title: payload.title,
        url: payload.url,
        description: payload.description || '',
        favicon: payload.favicon || '',
        categoryId: payload.categoryId ? Number(payload.categoryId) : null,
        isPrivate: !!payload.isPrivate,
      }),
    }, 15000);

    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      return { success: false, error: '登录已过期，请点击 ZenLink 扩展图标重新登录' };
    }
    if (!res.ok) {
      return { success: false, error: data.message || data.error || `请求失败 (HTTP ${res.status})` };
    }

    if (data && data.bookmark) {
      const bookmarks = Array.isArray(stored.cachedBookmarks) ? stored.cachedBookmarks : [];
      bookmarks.unshift(data.bookmark);
      await chrome.storage.local.set({ cachedBookmarks: bookmarks });
    }

    return { success: true, bookmark: data.bookmark };
  } catch (err) {
    return { success: false, error: await formatBgFetchError(err, cleanUrl, '网络连接异常，无法连接到服务端') };
  }
}

async function handleTranslate(request) {
  const { text, targetLang } = request;
  if (!text || !text.trim()) {
    throw new Error('待翻译内容为空');
  }

  const cleanText = text.trim();
  const hasChinese = /[\u4e00-\u9fa5]/.test(cleanText);
  const toLang = targetLang || (hasChinese ? 'en' : 'zh-CN');

  // 支持单个或多个翻译引擎
  let providers = request.providers;
  if (!providers || !Array.isArray(providers) || providers.length === 0) {
    if (request.provider) {
      providers = [request.provider];
    } else {
      const stored = await chrome.storage.local.get(['translationProviders', 'translationProvider']);
      providers = stored.translationProviders || (stored.translationProvider ? [stored.translationProvider] : ['google']);
    }
  }

  // 确保至少有一个引擎
  if (!Array.isArray(providers) || providers.length === 0) {
    providers = ['google'];
  }

  // 并行调用所选引擎
  const tasks = providers.map(async (p) => {
    try {
      let res;
      switch (p) {
        case 'microsoft':
          res = await translateWithMicrosoft(cleanText, toLang);
          break;
        case 'baidu':
          res = await translateWithBaidu(cleanText, toLang);
          break;
        case 'ai':
          res = await translateWithAi(cleanText, toLang);
          break;
        case 'google':
        default:
          res = await translateWithGoogle(cleanText, toLang);
          break;
      }
      return {
        provider: p,
        name: getProviderLabel(p),
        success: true,
        translation: res.translation,
        detectedLang: res.detectedLang,
        fallbackFrom: res.fallbackFrom,
      };
    } catch (err) {
      return {
        provider: p,
        name: getProviderLabel(p),
        success: false,
        error: err.message || '翻译接口异常',
      };
    }
  });

  const results = await Promise.all(tasks);

  return {
    success: true,
    results,
    // 兼容单结果直接取用
    translation: results.find((r) => r.success)?.translation || '',
    originalText: cleanText,
    targetLang: toLang,
  };
}

function getProviderLabel(provider) {
  switch (provider) {
    case 'google': return '谷歌 (Google)';
    case 'microsoft': return '微软 (Microsoft)';
    case 'baidu': return '百度 (Baidu)';
    case 'ai': return 'AI 智能';
    default: return provider;
  }
}

/**
 * 谷歌翻译引擎 (Google Translate GTX)
 */
async function translateWithGoogle(text, targetLang) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${encodeURIComponent(targetLang)}&dt=t&q=${encodeURIComponent(text)}`;
  const res = await fetchWithTimeout(url, {}, 10000);
  if (!res.ok) {
    throw new Error(`谷歌翻译请求失败 (${res.status})`);
  }
  const data = await res.json();
  if (!data || !Array.isArray(data[0])) {
    throw new Error('解析谷歌翻译数据失败');
  }

  const translation = data[0].map((item) => (item && item[0]) || '').join('');
  const detectedLang = data[2] || '';

  return {
    translation,
    detectedLang,
    provider: 'google',
  };
}

/**
 * 微软 Edge 翻译引擎 (带自动降级至谷歌)
 */
async function translateWithMicrosoft(text, targetLang) {
  try {
    const edgeLang = targetLang === 'zh-CN' ? 'zh-Hans' : targetLang;
    const url = `https://api-edge.cognitive.microsofttranslator.com/translate?from=&to=${encodeURIComponent(edgeLang)}&api-version=3.0`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify([{ Text: text }]),
    }, 10000);

    if (!res.ok) {
      throw new Error(`微软服务响应: ${res.status}`);
    }
    const data = await res.json();
    if (data && data[0] && data[0].translations && data[0].translations[0]) {
      return {
        translation: data[0].translations[0].text,
        detectedLang: data[0].detectedLanguage ? data[0].detectedLanguage.language : '',
        provider: 'microsoft',
      };
    }
    throw new Error('未能解析到有效微软翻译译文');
  } catch (err) {
    console.warn('微软翻译失败，降级调用谷歌翻译:', err.message);
    const fallback = await translateWithGoogle(text, targetLang);
    return { ...fallback, fallbackFrom: 'microsoft' };
  }
}

/**
 * 百度翻译引擎 (带自动降级至谷歌)
 */
async function translateWithBaidu(text, targetLang) {
  try {
    const baiduLang = targetLang === 'zh-CN' ? 'zh' : targetLang;
    const url = `https://fanyi.baidu.com/transapi?from=auto&to=${encodeURIComponent(baiduLang)}&query=${encodeURIComponent(text)}`;
    const res = await fetchWithTimeout(url, {}, 10000);
    if (!res.ok) {
      throw new Error(`百度服务响应: ${res.status}`);
    }
    const data = await res.json();
    if (data && data.data && Array.isArray(data.data) && data.data.length > 0 && data.data[0].dst) {
      const translation = data.data.map((d) => d.dst).join('\n');
      return {
        translation,
        detectedLang: data.from || '',
        provider: 'baidu',
      };
    }
    throw new Error((data && data.error) || '未获取到百度翻译内容');
  } catch (err) {
    console.warn('百度翻译失败，降级调用谷歌翻译:', err.message);
    const fallback = await translateWithGoogle(text, targetLang);
    return { ...fallback, fallbackFrom: 'baidu' };
  }
}

/**
 * ZenLink 后端 AI 智能翻译引擎 (基于已登录的 ZenLink 后台大模型)
 */
async function translateWithAi(text, targetLang) {
  const stored = await chrome.storage.local.get(['serverUrl', 'authToken', 'selectedAiModel', 'extensionAiModel']);
  const serverUrl = stored.serverUrl;
  const token = stored.authToken;

  if (!serverUrl || !token) {
    throw new Error('使用 AI 翻译前，请先点击插件图标连接并登录您的 ZenLink 账号');
  }
  if (!/^https?:\/\//i.test(String(serverUrl).trim())) {
    throw new Error('服务端地址协议不合法，仅支持 http:// 或 https://');
  }

  const prompt = `你是一位专业精炼的翻译大师。请将以下文本精准、地道、自然地翻译为${targetLang === 'zh-CN' ? '简体中文' : '英文'}。
请直接输出翻译结果本身，不要附带任何前言、总结、拼音或解释：

${text.slice(0, 3000)}`;

  // 优先采用插件专属模型，若未设置由后端自动跟随全局默认模型
  const targetModel = stored.extensionAiModel || stored.selectedAiModel || undefined;

  const cleanServerUrl = serverUrl.replace(/\/+$/, '');
  if (!(await hasOriginPermission(cleanServerUrl))) {
    throw new Error(`未授予 ${getOriginLabel(cleanServerUrl)} 访问权限，请打开 ZenLink 插件恢复授权后再使用 AI 翻译`);
  }
  const res = await fetchWithTimeout(`${cleanServerUrl}/api/ai/chat`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      message: prompt,
      stream: true,
      is_private: true,
      scene: 'extension',
      model: targetModel,
    }),
  }, 45000);

  if (res.status === 401) {
    throw new Error('登录已过期，请重新打开 ZenLink 插件登录');
  }
  if (!res.ok) {
    throw new Error(`ZenLink AI 接口响应错误 (${res.status})`);
  }

  const reader = res.body.getReader();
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

  const translation = fullOutput.trim();
  if (!translation) {
    throw new Error('AI 未能生成有效的翻译译文');
  }

  return {
    translation,
    detectedLang: targetLang === 'zh-CN' ? 'en' : 'zh-CN',
    provider: 'ai',
  };
}
