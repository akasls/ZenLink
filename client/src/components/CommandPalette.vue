<script setup lang="ts">
import { ref, computed, watch, nextTick, onUnmounted } from 'vue';
import { bookmarkApi, noteApi, remindersApi, clipboardApi, searchApi, type GlobalSearchResult } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { usePluginStore } from '@/stores/plugins';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useEyeCareStore } from '@/stores/eyecare';
import { useAmbienceStore } from '@/stores/ambience';
import IosAppIcon from '@/components/desktop/IosAppIcon.vue';
import { toast } from '@/components/ui/sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import {
  Search,
  Bookmark,
  FileText,
  Bell,
  Clipboard,
  Sparkles,
  Settings,
  Image as ImageIcon,
  Plus,
  ExternalLink,
  Copy,
  CornerDownLeft,
  Loader2,
  Zap,
  Repeat,
  Blocks,
  Shuffle,
  EyeOff,
  SlidersHorizontal,
  X,
} from 'lucide-vue-next';

interface CommandItem {
  id: string;
  group: 'quick_create' | 'apps' | 'actions' | 'bookmarks' | 'notes' | 'reminders' | 'clipboard' | 'imgbed';
  title: string;
  subtitle?: string;
  keywords?: string;
  badge?: string;
  pluginId?: string;
  icon?: any;
  iconBg?: string;
  run: () => void | Promise<void>;
}

interface ParsedQuickCmd {
  kind: 'todo' | 'sub' | 'clip' | 'note' | 'bm';
  payload: string;
}

const props = defineProps<{
  open: boolean;
  bookmarks: any[];
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  navigate: [view: 'home' | 'ai' | 'notes' | 'snippets' | 'imgbed' | 'openlist' | 'reminders' | 'clipboard' | 'admin'];
  openNote: [note: any];
  openAddBookmark: [];
  openWallpaperStudio: [];
  openPluginStore: [];
  created: [module: 'bookmarks' | 'notes' | 'reminders' | 'clipboard'];
}>();

const authStore = useAuthStore();
const siteStore = useSiteStore();
const pluginStore = usePluginStore();
const wallpaperStore = useWallpaperStore();
const eyeCareStore = useEyeCareStore();
const ambienceStore = useAmbienceStore();

const query = ref('');
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);
const listRef = ref<HTMLElement | null>(null);
const executing = ref(false);
const searching = ref(false);

const remoteResults = ref<GlobalSearchResult>({
  query: '',
  bookmarks: [],
  notes: [],
  reminders: [],
  clipboard: [],
  imgbed: [],
});

let searchTimer: ReturnType<typeof setTimeout> | null = null;
let searchAbortController: AbortController | null = null;
let searchSeq = 0;

function cancelPendingSearch() {
  searchSeq++;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  if (searchAbortController) {
    searchAbortController.abort();
    searchAbortController = null;
  }
}

function resetRemoteResults() {
  remoteResults.value = {
    query: '',
    bookmarks: [],
    notes: [],
    reminders: [],
    clipboard: [],
    imgbed: [],
  };
}

async function runRemoteSearch(keyword: string) {
  if (searchAbortController) {
    searchAbortController.abort();
  }
  const controller = new AbortController();
  searchAbortController = controller;
  const seq = ++searchSeq;
  searching.value = true;
  try {
    const { data } = await searchApi.query(keyword, 6, controller.signal);
    if (seq !== searchSeq) return;
    remoteResults.value = data;
  } catch (err: any) {
    if (err?.code === 'ERR_CANCELED' || err?.name === 'CanceledError' || err?.name === 'AbortError') return;
    if (seq === searchSeq) resetRemoteResults();
  } finally {
    if (seq === searchSeq) {
      searching.value = false;
      if (searchAbortController === controller) {
        searchAbortController = null;
      }
    }
  }
}

watch(query, (val) => {
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
  const trimmed = val.trim();
  if (!trimmed || (authStore.isLoggedIn && parseQuickCommand(val))) {
    cancelPendingSearch();
    searching.value = false;
    resetRemoteResults();
    return;
  }
  searchTimer = setTimeout(() => {
    runRemoteSearch(trimmed);
  }, 150);
});

onUnmounted(() => {
  cancelPendingSearch();
});

const quickPrefixHints = computed(() => {
  if (!authStore.isLoggedIn) return [];
  const items: Array<{ prefix: string; label: string; example: string }> = [];
  if (siteStore.enableReminders) {
    items.push({ prefix: 'todo ', label: 'todo 建待办', example: 'todo 明天上午10点交宽带' });
    items.push({ prefix: 'sub ', label: 'sub 记订阅', example: 'sub Netflix 每月 45元' });
  }
  if (siteStore.enableClipboard) {
    items.push({ prefix: 'clip ', label: 'clip 发闪传', example: 'clip 临时验证码 842190' });
  }
  if (siteStore.enableNotes) {
    items.push({ prefix: 'note ', label: 'note 记笔记', example: 'note 会议纪要 :: 讨论重点...' });
  }
  items.push({ prefix: 'bm ', label: 'bm 存书签', example: 'bm https://github.com GitHub' });
  return items;
});

function applyPrefix(prefix: string) {
  query.value = prefix;
  nextTick(() => inputRef.value?.focus());
}

function buildMatchSnippet(rawText: string, keyword: string, maxLen = 78): string {
  const clean = String(rawText || '')
    .replace(/```[\s\S]*?```/g, ' [代码] ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' [图片] ')
    .replace(/[#*`>\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!clean) return '';
  if (!keyword) return clean.slice(0, maxLen);
  const idx = clean.toLowerCase().indexOf(keyword.toLowerCase());
  if (idx === -1) return clean.slice(0, maxLen);
  const half = Math.floor((maxLen - keyword.length) / 2);
  const start = Math.max(0, idx - half);
  const end = Math.min(clean.length, start + maxLen);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
}

const QUICK_CMD_RULES: ReadonlyArray<{ kind: ParsedQuickCmd['kind']; re: RegExp }> = [
  { kind: 'todo', re: /^(?:todo|t|待办)\s+([\s\S]+)$/i },
  { kind: 'sub', re: /^(?:sub|订阅)\s+([\s\S]+)$/i },
  { kind: 'clip', re: /^(?:clip|c|闪传)\s+([\s\S]+)$/i },
  { kind: 'note', re: /^(?:note|n|笔记)\s+([\s\S]+)$/i },
  { kind: 'bm', re: /^(?:bm|bookmark|书签)\s+([\s\S]+)$/i },
];

function parseQuickCommand(raw: string): ParsedQuickCmd | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  for (const r of QUICK_CMD_RULES) {
    const m = trimmed.match(r.re);
    if (m && m[1].trim()) {
      return { kind: r.kind, payload: m[1].trim() };
    }
  }
  return null;
}

function normalizeQuickUrl(rawUrl: string): string | null {
  const candidate = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname.includes('.')) {
      return parsed.toString();
    }
  } catch {}
  return null;
}

watch(
  () => props.open,
  (val) => {
    cancelPendingSearch();
    searching.value = false;
    if (val) {
      query.value = '';
      activeIndex.value = 0;
      resetRemoteResults();
      nextTick(() => inputRef.value?.focus());
    }
  }
);

function close() {
  emit('update:open', false);
}

const quickActions = computed<CommandItem[]>(() => {
  const list: CommandItem[] = [];

  // 已启用插件应用（带多彩 iOS 图标，与桌面/窗口标题栏保持浑然一体）
  for (const p of pluginStore.enabledAppPlugins) {
    const app = p.capabilities.app;
    if (!app) continue;
    if (app.requiresAuth && !authStore.isLoggedIn) {
      if (!app.canGuestAccess || !app.canGuestAccess(siteStore)) continue;
    }
    list.push({
      id: `app-${p.id}`,
      group: 'apps',
      title: p.name,
      subtitle: p.description,
      keywords: `${p.id} ${p.category}`,
      badge: app.shortcut ? `⌘${app.shortcut}` : app.viewId === 'admin' ? '⌘,' : '应用',
      pluginId: p.id,
      icon: p.icon,
      iconBg: p.iconBg || p.accentColor,
      run: () => {
        emit('navigate', app.viewId as any);
        close();
      },
    });
  }

  // OS 系统指令
  list.push(
    {
      id: 'act-plugins',
      group: 'actions',
      title: '插件中心',
      subtitle: '自由开关插件并添加桌面组件',
      badge: 'OS',
      run: () => {
        close();
        emit('openPluginStore');
      },
    },
    {
      id: 'act-wallpaper',
      group: 'actions',
      title: '主题样式',
      subtitle: 'Bing 每日壁纸、轮换策略、自适应配色与时钟搜索样式',
      badge: 'OS',
      run: () => {
        close();
        emit('openWallpaperStudio');
      },
    },
    {
      id: 'act-rotate-wp',
      group: 'actions',
      title: '随机切换下一张壁纸',
      subtitle: '立即从壁纸库轮换并重新自适应配色',
      run: () => {
        wallpaperStore.rotateWallpaper(false);
        toast.success('已切换壁纸');
        close();
      },
    },
    {
      id: 'act-night-shift',
      group: 'actions',
      title: eyeCareStore.nightShiftEnabled ? '关闭夜览护眼 (Night Shift)' : '开启夜览护眼 (Night Shift)',
      subtitle: '全局暖色降蓝光护眼滤镜',
      keywords: 'night shift eyecare 护眼 暖屏',
      badge: 'OS',
      run: () => {
        eyeCareStore.toggleNightShift();
        toast.success(eyeCareStore.nightShiftEnabled ? '已开启夜览护眼' : '已关闭夜览护眼');
        close();
      },
    },
    {
      id: 'act-ambience-toggle',
      group: 'actions',
      title: ambienceStore.playing ? '暂停专注白噪音' : '播放专注白噪音',
      subtitle: '纯 Web Audio 离线自然声景混音',
      keywords: 'ambience noise rain 白噪音 专注',
      badge: 'OS',
      run: () => {
        ambienceStore.togglePlay();
        toast.success(ambienceStore.playing ? '白噪音已开始播放' : '白噪音已暂停');
        close();
      },
    },
    {
      id: 'act-auto-arrange',
      group: 'actions',
      title: '一键整理桌面组件',
      subtitle: '按尺寸紧凑重排主页所有插件卡片与图标',
      keywords: 'arrange layout sort 整理 排版 桌面',
      badge: 'OS',
      run: () => {
        pluginStore.autoArrangeWidgets();
        toast.success('已自动整理桌面组件');
        close();
      },
    },
    {
      id: 'act-clean',
      group: 'actions',
      title: wallpaperStore.cleanMode ? '退出纯净壁纸模式' : '开启纯净壁纸模式',
      subtitle: '仅保留时钟与壁纸画布',
      run: () => {
        wallpaperStore.toggleCleanMode();
        close();
      },
    },
    {
      id: 'act-home',
      group: 'actions',
      title: '返回桌面主页',
      subtitle: '快捷键 ⌘1 / Ctrl+1',
      badge: '⌘1',
      run: () => {
        emit('navigate', 'home');
        close();
      },
    }
  );

  if (authStore.isLoggedIn) {
    list.push({
      id: 'act-add-bm',
      group: 'actions',
      title: '新建书签',
      subtitle: '快速收藏网址到第 2 页导航',
      run: () => {
        close();
        emit('openAddBookmark');
      },
    });
  }
  return list;
});

function safeEvalMath(raw: string): number | null {
  const cleaned = raw.trim().replace(/^=\s*/, '').replace(/[×x]/gi, '*').replace(/÷/g, '/').replace(/\s+/g, '');
  if (!cleaned || cleaned.length > 80) return null;
  if (!/^[0-9.+\-*/%^()]+$/.test(cleaned)) return null;
  if (!/[+\-*/%^]/.test(cleaned)) return null;

  let pos = 0;
  function peek() { return cleaned[pos] || ''; }
  function parseExpr(): number {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = cleaned[pos++];
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseTerm(): number {
    let left = parsePow();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = cleaned[pos++];
      const right = parsePow();
      if (op === '*') left *= right;
      else if (op === '/') left = right === 0 ? NaN : left / right;
      else left = right === 0 ? NaN : left % right;
    }
    return left;
  }
  function parsePow(): number {
    let base = parseUnary();
    if (peek() === '^') {
      pos++;
      const exp = parsePow();
      base = Math.pow(base, exp);
    }
    return base;
  }
  function parseUnary(): number {
    if (peek() === '+') { pos++; return parseUnary(); }
    if (peek() === '-') { pos++; return -parseUnary(); }
    if (peek() === '(') {
      pos++;
      const val = parseExpr();
      if (cleaned[pos++] !== ')') return NaN;
      return val;
    }
    const start = pos;
    while (/[0-9.]/.test(peek())) pos++;
    if (pos === start) return NaN;
    return Number(cleaned.slice(start, pos));
  }
  const val = parseExpr();
  if (pos !== cleaned.length || !Number.isFinite(val)) return null;
  return Math.round(val * 1e10) / 1e10;
}

const results = computed<CommandItem[]>(() => {
  const rawQuery = query.value;
  const q = rawQuery.trim().toLowerCase();
  const out: CommandItem[] = [];

  // 0.0 Spotlight 即时数学计算（零 eval，严格 CSP 安全）
  const mathVal = safeEvalMath(rawQuery);
  if (mathVal !== null) {
    const formatted = String(mathVal);
    out.push({
      id: 'spotlight-math',
      group: 'quick_create',
      title: `= ${formatted}`,
      subtitle: `即时计算：${rawQuery.trim().replace(/^=\s*/, '')}`,
      badge: 'Enter 复制结果',
      run: async () => {
        try {
          await navigator.clipboard.writeText(formatted);
          toast.success(`已复制计算结果 ${formatted}`);
        } catch {
          toast.error('复制失败');
        }
        close();
      },
    });
  }

  // 0. 快捷新建指令（todo / sub / clip / note / bm）
  if (authStore.isLoggedIn) {
    const quick = parseQuickCommand(rawQuery);
    if (quick) {
      if ((quick.kind === 'todo' || quick.kind === 'sub') && siteStore.enableReminders) {
        const isSub = quick.kind === 'sub';
        out.push({
          id: `quick-${quick.kind}`,
          group: 'quick_create',
          title: isSub ? `新建订阅：${quick.payload}` : `新建待办：${quick.payload}`,
          subtitle: '支持自然语言识别时间与费用（如：明天10点 / 每月 45元）',
          badge: 'Enter 立即创建',
          run: async () => {
            if (executing.value) return;
            executing.value = true;
            try {
              const { data } = await remindersApi.quickCreate({
                text: quick.payload,
                type: isSub ? 'subscription' : 'todo',
              });
              toast.success(isSub ? `已创建订阅「${data.reminder.title}」` : `已创建待办「${data.reminder.title}」`);
              emit('created', 'reminders');
              close();
            } catch (err: any) {
              toast.error(err?.response?.data?.error || '创建失败');
            } finally {
              executing.value = false;
            }
          },
        });
      } else if (quick.kind === 'clip' && siteStore.enableClipboard) {
        out.push({
          id: 'quick-clip',
          group: 'quick_create',
          title: `发送闪传：${quick.payload.slice(0, 48)}${quick.payload.length > 48 ? '…' : ''}`,
          subtitle: '立即同步至跨设备闪传（默认永久有效）',
          badge: 'Enter 立即发送',
          run: async () => {
            if (executing.value) return;
            executing.value = true;
            try {
              await clipboardApi.createText({ content: quick.payload });
              toast.success('已发送到云闪传');
              emit('created', 'clipboard');
              close();
            } catch (err: any) {
              toast.error(err?.response?.data?.error || '发送闪传失败');
            } finally {
              executing.value = false;
            }
          },
        });
      } else if (quick.kind === 'note' && siteStore.enableNotes) {
        const sepIdx = quick.payload.indexOf('::');
        const noteTitle = (sepIdx > 0 ? quick.payload.slice(0, sepIdx) : quick.payload.slice(0, 40)).trim() || '速记笔记';
        const noteBody = sepIdx > 0 ? quick.payload.slice(sepIdx + 2).trim() : quick.payload;
        out.push({
          id: 'quick-note',
          group: 'quick_create',
          title: `新建云笔记：${noteTitle}`,
          subtitle: sepIdx > 0 ? noteBody.slice(0, 60) : '可使用「note 标题 :: 正文」拆分标题与正文',
          badge: 'Enter 创建并打开',
          run: async () => {
            if (executing.value) return;
            executing.value = true;
            try {
              const { data } = await noteApi.create({ title: noteTitle, content: noteBody });
              toast.success(`已创建笔记「${noteTitle}」`);
              emit('created', 'notes');
              emit('navigate', 'notes');
              if (data?.note) {
                setTimeout(() => emit('openNote', data.note), 120);
              }
              close();
            } catch (err: any) {
              toast.error(err?.response?.data?.error || '创建笔记失败');
            } finally {
              executing.value = false;
            }
          },
        });
      } else if (quick.kind === 'bm') {
        const parts = quick.payload.split(/\s+/);
        const targetUrl = normalizeQuickUrl(parts[0] || '');
        const customTitle = parts.slice(1).join(' ').trim();
        out.push({
          id: 'quick-bm',
          group: 'quick_create',
          title: targetUrl ? `收藏书签：${customTitle || targetUrl}` : `请输入有效网址（如 bm https://github.com GitHub）`,
          subtitle: targetUrl || '将保存至网址导航，可附带自定义名称',
          badge: targetUrl ? 'Enter 立即收藏' : '格式提示',
          run: async () => {
            if (!targetUrl || executing.value) return;
            executing.value = true;
            try {
              const titleToSave = customTitle || new URL(targetUrl).hostname;
              await bookmarkApi.create({ title: titleToSave, url: targetUrl });
              toast.success(`已收藏书签「${titleToSave}」`);
              emit('created', 'bookmarks');
              close();
            } catch (err: any) {
              toast.error(err?.response?.data?.error || '收藏书签失败');
            } finally {
              executing.value = false;
            }
          },
        });
      }
    }
  }

  // 1. 书签匹配
  const bmMatches = (props.bookmarks || [])
    .filter((b) => {
      if (!q) return false;
      return (
        String(b.title || '').toLowerCase().includes(q) ||
        String(b.description || '').toLowerCase().includes(q) ||
        String(b.url || '').toLowerCase().includes(q)
      );
    })
    .slice(0, 8);
  for (const b of bmMatches) {
    out.push({
      id: `bm-${b.id}`,
      group: 'bookmarks',
      title: b.title || b.url,
      subtitle: buildMatchSnippet(b.description || b.url, q, 76),
      badge: '书签',
      run: () => {
        if (/^https?:\/\//i.test(String(b.url || ''))) {
          window.open(b.url, '_blank', 'noopener,noreferrer');
        }
        close();
      },
    });
  }

  // 2. 服务端按需全文检索结果（笔记 / 待办 / 闪传 / 图床，零全量正文预拉）
  if (authStore.isLoggedIn && q) {
    if (siteStore.enableNotes) {
      for (const n of remoteResults.value.notes) {
        out.push({
          id: `note-${n.id}`,
          group: 'notes',
          title: n.title || '未命名笔记',
          subtitle: n.snippet || '空白笔记',
          badge: '笔记',
          run: async () => {
            emit('navigate', 'notes');
            try {
              const { data } = await noteApi.getOne(n.id);
              const fullNote = data?.note || n;
              setTimeout(() => emit('openNote', fullNote), 80);
            } catch {
              setTimeout(() => emit('openNote', n), 80);
            }
            close();
          },
        });
      }
    }

    // 3. 待办 / 订阅匹配
    if (siteStore.enableReminders) {
      for (const r of remoteResults.value.reminders) {
        out.push({
          id: `rem-${r.id}`,
          group: 'reminders',
          title: r.title,
          subtitle: r.snippet || (r.type === 'subscription' ? '订阅续费' : '待办事项'),
          badge: r.status === 'completed' ? '已完成' : (r.type === 'subscription' ? '订阅' : '待办'),
          run: () => {
            emit('navigate', 'reminders');
            close();
          },
        });
      }
    }

    // 4. 云剪贴板全文匹配（回车直接复制！）
    if (siteStore.enableClipboard) {
      for (const c of remoteResults.value.clipboard) {
        out.push({
          id: `clip-${c.id}`,
          group: 'clipboard',
          title: c.title || c.filename,
          subtitle: c.snippet || '点击打开闪传',
          badge: '闪传',
          run: async () => {
            if (c.type === 'text' && c.copyContent) {
              try {
                await navigator.clipboard.writeText(c.copyContent);
                toast.success('已直接复制闪传内容');
              } catch {
                emit('navigate', 'clipboard');
              }
            } else {
              emit('navigate', 'clipboard');
            }
            close();
          },
        });
      }
    }

    // 4.5 我的图床图片匹配（回车直接复制容灾直链！）
    if (siteStore.enableImgbed) {
      for (const img of remoteResults.value.imgbed) {
        const failoverPath = img.failover_url || `/api/imgbed/v/${img.id}`;
        const fullUrl = /^https?:\/\//i.test(String(failoverPath || ''))
          ? failoverPath
          : `${window.location.origin}${failoverPath}`;
        out.push({
          id: `ib-${img.id}`,
          group: 'imgbed',
          title: img.filename || '图床图片',
          subtitle: fullUrl,
          badge: img.category_name || '图床',
          run: async () => {
            try {
              await navigator.clipboard.writeText(fullUrl);
              toast.success('已复制图床容灾直链');
            } catch {
              emit('navigate', 'imgbed');
            }
            close();
          },
        });
      }
    }
  }

  // 5. 快捷指令与插件应用匹配（支持名称、描述与英文 ID 搜索）
  const actMatches = quickActions.value.filter(
    (a) =>
      !q ||
      a.title.toLowerCase().includes(q) ||
      String(a.subtitle || '').toLowerCase().includes(q) ||
      String(a.keywords || '').toLowerCase().includes(q)
  );
  out.push(...actMatches);

  return out;
});

watch(results, () => {
  activeIndex.value = 0;
});

watch(activeIndex, () => {
  nextTick(() => {
    const el = listRef.value?.querySelector(`[data-cmd-idx="${activeIndex.value}"]`) as HTMLElement | null;
    el?.scrollIntoView({ block: 'nearest' });
  });
});

function handleKeydown(e: KeyboardEvent) {
  if (e.key === 'ArrowDown') {
    e.preventDefault();
    if (results.value.length > 0) {
      activeIndex.value = (activeIndex.value + 1) % results.value.length;
    }
  } else if (e.key === 'ArrowUp') {
    e.preventDefault();
    if (results.value.length > 0) {
      activeIndex.value = (activeIndex.value - 1 + results.value.length) % results.value.length;
    }
  } else if (e.key === 'Escape' && query.value) {
    e.preventDefault();
    e.stopPropagation();
    query.value = '';
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const item = results.value[activeIndex.value];
    if (item) item.run();
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent hide-close class="zen-os-surface w-[calc(100%-2rem)] max-w-[33.75rem] p-0 gap-0 rounded-2xl border shadow-2xl overflow-hidden">
      <DialogHeader class="sr-only">
        <DialogTitle>全局快速搜索与命令面板</DialogTitle>
        <DialogDescription>跨模块搜索书签、笔记、待办、闪传与快捷操作</DialogDescription>
      </DialogHeader>

      <div
        class="flex items-center border-b px-4 h-[3.25rem] gap-2.5"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <Loader2 v-if="executing || searching" class="h-4 w-4 text-primary animate-spin shrink-0" />
        <Search v-else class="h-4 w-4 text-muted-foreground shrink-0" />
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          aria-label="全局快速搜索"
          placeholder="搜索应用、书签与笔记，或输入 todo / clip / note 快捷新建..."
          class="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
          @keydown="handleKeydown"
        />
        <button
          v-if="query"
          type="button"
          aria-label="清空搜索"
          class="size-5 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
          @click="query = ''; inputRef?.focus()"
        >
          <X class="size-3" />
        </button>
        <kbd class="hidden sm:inline-flex h-5 items-center rounded-md border border-border/70 bg-foreground/[0.05] px-1.5 font-mono text-[0.625rem] text-muted-foreground shrink-0">
          ESC
        </kbd>
      </div>

      <!-- 快捷新建指令提示条（点击自动填充前缀） -->
      <div
        v-if="quickPrefixHints.length > 0 && !query.trim()"
        class="flex items-center gap-1.5 px-3.5 py-2 border-b overflow-x-auto scrollbar-none"
        :style="{ borderColor: 'var(--zen-glass-border)', backgroundColor: 'var(--zen-window-card)' }"
      >
        <span class="text-[0.625rem] text-muted-foreground shrink-0 inline-flex items-center gap-1">
          <Zap class="h-3 w-3 text-primary" />
          <span>快捷指令:</span>
        </span>
        <button
          v-for="hint in quickPrefixHints"
          :key="hint.prefix"
          type="button"
          class="shrink-0 rounded-md border border-border/70 bg-foreground/[0.04] hover:bg-foreground/10 active:scale-95 px-2 py-0.5 text-[0.65625rem] font-mono text-foreground/85 transition-all cursor-pointer"
          :title="`示例：${hint.example}`"
          @click="applyPrefix(hint.prefix)"
        >
          {{ hint.label }}
        </button>
      </div>

      <div ref="listRef" class="max-h-[58vh] overflow-y-auto p-1.5 scrollbar-none">
        <div v-if="results.length === 0" class="py-10 text-center text-xs text-muted-foreground space-y-2.5">
          <div>未找到匹配结果</div>
          <button
            v-if="query.trim()"
            type="button"
            class="px-3 py-1 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.15] text-xs text-foreground transition-colors cursor-pointer"
            @click="query = ''; inputRef?.focus()"
          >
            清空搜索
          </button>
        </div>

        <button
          v-for="(item, idx) in results"
          :key="item.id"
          :data-cmd-idx="idx"
          type="button"
          class="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-xl text-left transition-all active:scale-[0.99] cursor-pointer"
          :class="[
            idx === activeIndex ? 'bg-foreground/10 ring-1 ring-primary/25 text-foreground' : 'text-foreground/90 hover:bg-foreground/[0.05]',
            item.group === 'quick_create' ? 'border border-primary/30 bg-primary/5 mb-1' : '',
          ]"
          @mouseenter="activeIndex = idx"
          @click="item.run()"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <IosAppIcon
              v-if="item.pluginId"
              :plugin-id="item.pluginId"
              size="sm"
              class="!size-7 !rounded-[8px] shrink-0 shadow-xs"
            />
            <span
              v-else-if="item.icon && item.iconBg"
              class="zen-os-squircle size-7 rounded-[8px] flex items-center justify-center text-white shrink-0"
              :style="{ background: item.iconBg }"
            >
              <component :is="item.icon" class="size-3.5 stroke-[2]" />
            </span>
            <Repeat v-else-if="item.id === 'quick-sub'" class="h-4 w-4 text-primary shrink-0" />
            <Zap v-else-if="item.group === 'quick_create'" class="h-4 w-4 text-primary shrink-0" />
            <Bookmark v-else-if="item.group === 'bookmarks'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <FileText v-else-if="item.group === 'notes'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Bell v-else-if="item.group === 'reminders'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Clipboard v-else-if="item.group === 'clipboard'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <ImageIcon v-else-if="item.group === 'imgbed' || item.id === 'act-wallpaper'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Blocks v-else-if="item.id === 'act-plugins'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Shuffle v-else-if="item.id === 'act-rotate-wp'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <EyeOff v-else-if="item.id === 'act-clean'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <SlidersHorizontal v-else-if="item.id === 'act-edit-layout'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Plus v-else-if="item.id === 'act-add-bm'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Settings v-else-if="item.id === 'act-admin'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Sparkles v-else class="h-4 w-4 text-muted-foreground shrink-0" />

            <div class="min-w-0">
              <div class="text-xs font-medium truncate">{{ item.title }}</div>
              <div v-if="item.subtitle" class="text-[0.6875rem] text-muted-foreground truncate">{{ item.subtitle }}</div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <span
              v-if="item.badge"
              class="text-[0.625rem] font-mono px-1.5 py-0.5 rounded-md"
              :class="item.group === 'quick_create' ? 'bg-primary text-primary-foreground font-medium' : 'bg-foreground/[0.06] text-muted-foreground'"
            >
              {{ item.badge }}
            </span>
            <CornerDownLeft v-if="item.group === 'quick_create'" class="h-3 w-3 text-primary" />
            <ExternalLink v-else-if="item.group === 'bookmarks'" class="h-3 w-3 text-muted-foreground" />
            <Copy v-else-if="item.group === 'clipboard' || item.group === 'imgbed'" class="h-3 w-3 text-muted-foreground" />
          </div>
        </button>
      </div>

      <div
        class="border-t px-3.5 py-2 flex items-center justify-between text-[0.6875rem] text-muted-foreground tabular-nums"
        :style="{ borderColor: 'var(--zen-glass-border)', backgroundColor: 'var(--zen-window-card)' }"
      >
        <span>↑↓ 选择 · Enter 执行 · ESC 关闭</span>
        <span>{{ searching ? '正在检索全站...' : `共 ${results.length} 项` }}</span>
      </div>
    </DialogContent>
  </Dialog>
</template>
