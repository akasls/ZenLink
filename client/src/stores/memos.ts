import { defineStore } from 'pinia';
import { ref, computed, watch } from 'vue';
import { useAuthStore } from './auth';

export interface MemoVoiceClip {
  id: string;
  dataUrl: string;
  duration: number;
  createdAt: string;
}

export interface MemoItem {
  id: string;
  title: string;
  content: string;
  voiceClips?: MemoVoiceClip[];
  createdAt: string;
  updatedAt: string;
}

const AUTH_STORAGE_KEY = 'zl_memos_v2';
const AUTH_TRASH_KEY = 'zl_memos_trash_v1';
const GUEST_STORAGE_KEY = 'zl_memos_guest_v2';
const GUEST_TRASH_KEY = 'zl_memos_trash_guest_v1';

function formatNow(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function createDefaultMemos(): MemoItem[] {
  const now = formatNow();
  return [
    {
      id: 'memo-welcome',
      title: '操作小技巧',
      content:
        '1. 切换搜索引擎：点击搜索框左侧按钮即可快速切换引擎，或直接输入关键词筛选站内书签\n' +
        '2. 可视化调整尺寸：拖动任意插件或 1×1 图标右下角，松手即按网格大小落位\n' +
        '3. 右键菜单：桌面空白处或插件上右键（移动端长按）可快速添加模块、更换壁纸或调整组件样式\n' +
        '4. 整页切换：在首页底部向下滑动，整页无缝切换至网址导航书签页\n' +
        '5. 快捷启动：按 Ctrl/⌘ + K 唤起 Spotlight 全局检索并快速启动应用',
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function loadMemos(isAuth: boolean): MemoItem[] {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY);
    if (raw !== null) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (m) => m && typeof m.id === 'string' && typeof m.title === 'string' && typeof m.content === 'string'
        );
      }
    }
  } catch {}
  return createDefaultMemos();
}

function loadTrashedMemos(isAuth: boolean): MemoItem[] {
  try {
    const raw = localStorage.getItem(isAuth ? AUTH_TRASH_KEY : GUEST_TRASH_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (m) => m && typeof m.id === 'string' && typeof m.title === 'string' && typeof m.content === 'string'
        );
      }
    }
  } catch {}
  return [];
}

export const useMemoStore = defineStore('memos', () => {
  const authStore = useAuthStore();
  let currentAuthScope = authStore.isLoggedIn;
  const memos = ref<MemoItem[]>(loadMemos(currentAuthScope));
  const trashedMemos = ref<MemoItem[]>(loadTrashedMemos(currentAuthScope));
  const activeMemoId = ref<string>(memos.value[0]?.id || '');
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let dirty = false;

  const activeMemo = computed<MemoItem | null>(
    () => memos.value.find((m) => m.id === activeMemoId.value) || memos.value[0] || null
  );

  function flushPersist(scope = currentAuthScope): boolean {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    if (!dirty) return true;
    dirty = false;
    try {
      localStorage.setItem(scope ? AUTH_STORAGE_KEY : GUEST_STORAGE_KEY, JSON.stringify(memos.value));
      localStorage.setItem(scope ? AUTH_TRASH_KEY : GUEST_TRASH_KEY, JSON.stringify(trashedMemos.value));
      return true;
    } catch {
      return false;
    }
  }

  watch(
    () => authStore.isLoggedIn,
    (logged) => {
      flushPersist(currentAuthScope);
      currentAuthScope = logged;
      memos.value = loadMemos(logged);
      trashedMemos.value = loadTrashedMemos(logged);
      activeMemoId.value = memos.value[0]?.id || '';
    }
  );

  function persist(immediate = false): boolean {
    dirty = true;
    if (immediate) {
      return flushPersist();
    }
    if (persistTimer) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      flushPersist();
    }, 300);
    return true;
  }

  if (typeof window !== 'undefined') {
    const onPageLeave = () => flushPersist();
    window.addEventListener('beforeunload', onPageLeave);
    window.addEventListener('pagehide', onPageLeave);
  }

  function migrateLegacyText(legacyContent?: string) {
    const text = String(legacyContent || '').trim();
    if (!text) return;
    if (memos.value.some((m) => m.content.trim() === text)) return;
    const now = formatNow();
    const item: MemoItem = {
      id: `memo-legacy-${Date.now().toString(36)}`,
      title: text.split('\n')[0].slice(0, 24) || '随手备忘',
      content: text,
      createdAt: now,
      updatedAt: now,
    };
    memos.value = [item, ...memos.value];
    activeMemoId.value = item.id;
    persist(true);
  }

  function selectMemo(id: string) {
    if (memos.value.some((m) => m.id === id)) {
      activeMemoId.value = id;
    }
  }

  function createMemo(initial?: { title?: string; content?: string }): MemoItem {
    const now = formatNow();
    const item: MemoItem = {
      id: `memo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`,
      title: initial?.title ?? '',
      content: initial?.content ?? '',
      createdAt: now,
      updatedAt: now,
    };
    memos.value = [item, ...memos.value];
    activeMemoId.value = item.id;
    persist(true);
    return item;
  }

  function updateMemo(
    id: string,
    patch: { title?: string; content?: string; voiceClips?: MemoVoiceClip[] },
    immediate = false
  ): boolean {
    const target = memos.value.find((m) => m.id === id);
    if (!target) return false;
    if (patch.title !== undefined) target.title = patch.title;
    if (patch.content !== undefined) target.content = patch.content;
    if (patch.voiceClips !== undefined) target.voiceClips = patch.voiceClips;
    target.updatedAt = formatNow();
    return persist(immediate);
  }

  function deleteMemo(id: string) {
    const idx = memos.value.findIndex((m) => m.id === id);
    if (idx === -1) return;
    const removed = memos.value[idx];
    memos.value = memos.value.filter((m) => m.id !== id);
    if (removed && (removed.title.trim() || removed.content.trim())) {
      trashedMemos.value = [{ ...removed, updatedAt: formatNow() }, ...trashedMemos.value].slice(0, 50);
    }
    if (activeMemoId.value === id) {
      activeMemoId.value = memos.value[Math.min(idx, memos.value.length - 1)]?.id || '';
    }
    persist(true);
  }

  function restoreMemo(id: string) {
    const item = trashedMemos.value.find((m) => m.id === id);
    if (!item) return;
    trashedMemos.value = trashedMemos.value.filter((m) => m.id !== id);
    memos.value = [{ ...item, updatedAt: formatNow() }, ...memos.value];
    activeMemoId.value = item.id;
    persist(true);
  }

  function permanentlyDeleteMemo(id: string) {
    trashedMemos.value = trashedMemos.value.filter((m) => m.id !== id);
    persist(true);
  }

  function emptyTrash() {
    trashedMemos.value = [];
    persist(true);
  }

  return {
    memos,
    trashedMemos,
    activeMemoId,
    activeMemo,
    migrateLegacyText,
    selectMemo,
    createMemo,
    updateMemo,
    deleteMemo,
    restoreMemo,
    permanentlyDeleteMemo,
    emptyTrash,
  };
});
