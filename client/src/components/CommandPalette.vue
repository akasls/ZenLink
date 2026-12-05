<script setup lang="ts">
import { ref, computed, watch, nextTick } from 'vue';
import { noteApi, remindersApi, clipboardApi, softwareApi, imgbedApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useThemeStore } from '@/stores/theme';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import {
  Search,
  Bookmark,
  FileText,
  Bell,
  Clipboard,
  Sparkles,
  Sun,
  Moon,
  Settings,
  Image as ImageIcon,
  Plus,
  ExternalLink,
  Copy,
  AppWindow,
} from 'lucide-vue-next';

interface CommandItem {
  id: string;
  group: 'actions' | 'bookmarks' | 'software' | 'notes' | 'reminders' | 'clipboard' | 'imgbed';
  title: string;
  subtitle?: string;
  badge?: string;
  run: () => void | Promise<void>;
}

const props = defineProps<{
  open: boolean;
  bookmarks: any[];
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  navigate: [view: 'home' | 'software' | 'ai' | 'notes' | 'imgbed' | 'reminders' | 'clipboard' | 'admin'];
  openNote: [note: any];
  openSoftware: [id: number];
  openAddBookmark: [];
}>();

const authStore = useAuthStore();
const themeStore = useThemeStore();
const siteStore = useSiteStore();

const query = ref('');
const activeIndex = ref(0);
const inputRef = ref<HTMLInputElement | null>(null);

const notesCache = ref<any[]>([]);
const remindersCache = ref<any[]>([]);
const clipboardCache = ref<any[]>([]);
const softwareCache = ref<any[]>([]);
const imgbedCache = ref<any[]>([]);
const loadedRemote = ref(false);

async function loadRemoteData() {
  try {
    const swPromise = siteStore.enableSoftware
      ? softwareApi.getAll().catch(() => ({ data: { items: [] } }))
      : Promise.resolve({ data: { items: [] } });

    if (!authStore.isLoggedIn) {
      const swRes = await swPromise;
      softwareCache.value = swRes.data?.items || [];
      loadedRemote.value = true;
      return;
    }

    const [notesRes, remRes, clipRes, swRes, ibRes] = await Promise.all([
      noteApi.getAll().catch(() => ({ data: { notes: [] } })),
      remindersApi.getAll().catch(() => ({ data: { reminders: [] } })),
      clipboardApi.getAll().catch(() => ({ data: { items: [] } })),
      swPromise,
      siteStore.enableImgbed
        ? imgbedApi.getItems({ limit: 200 }).catch(() => ({ data: { items: [] } }))
        : Promise.resolve({ data: { items: [] } }),
    ]);
    notesCache.value = notesRes.data?.notes || [];
    remindersCache.value = remRes.data?.reminders || [];
    clipboardCache.value = clipRes.data?.items || [];
    softwareCache.value = swRes.data?.items || [];
    imgbedCache.value = ibRes.data?.items || [];
    loadedRemote.value = true;
  } catch {}
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      query.value = '';
      activeIndex.value = 0;
      loadRemoteData();
      nextTick(() => inputRef.value?.focus());
    }
  }
);

function close() {
  emit('update:open', false);
}

const quickActions = computed<CommandItem[]>(() => {
  const list: CommandItem[] = [
    {
      id: 'act-theme',
      group: 'actions',
      title: themeStore.isDark ? '切换为日间浅色主题' : '切换为夜间深色主题',
      subtitle: '外观主题切换',
      run: () => {
        themeStore.toggle();
        close();
      },
    },
    {
      id: 'act-home',
      group: 'actions',
      title: '前往网址导航',
      subtitle: '快捷键 ⌘1 / Ctrl+1',
      run: () => {
        emit('navigate', 'home');
        close();
      },
    },
  ];
  if (siteStore.enableSoftware) {
    list.push({
      id: 'act-software',
      group: 'actions',
      title: '前往软件推荐 (Windows / iOS / 安卓 / 插件)',
      subtitle: '快捷键 ⌘7 / Ctrl+7',
      run: () => {
        emit('navigate', 'software');
        close();
      },
    });
  }
  if (authStore.isLoggedIn) {
    list.push({
      id: 'act-add-bm',
      group: 'actions',
      title: '新建书签',
      subtitle: '快速收藏网址到导航',
      run: () => {
        close();
        emit('openAddBookmark');
      },
    });
    if (siteStore.enableAi) {
      list.push({
        id: 'act-ai',
        group: 'actions',
        title: '前往 AI 对话',
        subtitle: '快捷键 ⌘2 / Ctrl+2',
        run: () => {
          emit('navigate', 'ai');
          close();
        },
      });
    }
    if (siteStore.enableNotes) {
      list.push({
        id: 'act-notes',
        group: 'actions',
        title: '前往我的笔记',
        subtitle: '快捷键 ⌘3 / Ctrl+3',
        run: () => {
          emit('navigate', 'notes');
          close();
        },
      });
    }
    if (siteStore.enableImgbed) {
      list.push({
        id: 'act-imgbed',
        group: 'actions',
        title: '前往我的图床',
        subtitle: '快捷键 ⌘4 / Ctrl+4',
        run: () => {
          emit('navigate', 'imgbed');
          close();
        },
      });
    }
    if (siteStore.enableReminders) {
      list.push({
        id: 'act-reminders',
        group: 'actions',
        title: '前往待办提醒',
        subtitle: '快捷键 ⌘5 / Ctrl+5',
        run: () => {
          emit('navigate', 'reminders');
          close();
        },
      });
    }
    if (siteStore.enableClipboard) {
      list.push({
        id: 'act-clipboard',
        group: 'actions',
        title: '前往闪传',
        subtitle: '快捷键 ⌘6 / Ctrl+6',
        run: () => {
          emit('navigate', 'clipboard');
          close();
        },
      });
    }
    list.push({
      id: 'act-admin',
      group: 'actions',
      title: '前往系统设置',
      subtitle: '快捷键 ⌘, / Ctrl+,',
      run: () => {
        emit('navigate', 'admin');
        close();
      },
    });
  }
  return list;
});

const results = computed<CommandItem[]>(() => {
  const q = query.value.trim().toLowerCase();
  const out: CommandItem[] = [];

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
      subtitle: b.description || b.url,
      badge: '书签',
      run: () => {
        if (/^https?:\/\//i.test(String(b.url || ''))) {
          window.open(b.url, '_blank', 'noopener,noreferrer');
        }
        close();
      },
    });
  }

  // 1.5 软件推荐匹配（公开与登录态均支持）
  if (siteStore.enableSoftware && q) {
    const swMatches = softwareCache.value
      .filter((s) => {
        const tagsStr = Array.isArray(s.tags) ? s.tags.join(' ') : '';
        return (
          String(s.name || '').toLowerCase().includes(q) ||
          String(s.summary || '').toLowerCase().includes(q) ||
          String(s.description || '').toLowerCase().includes(q) ||
          String(s.category_name || '').toLowerCase().includes(q) ||
          tagsStr.toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
    for (const s of swMatches) {
      out.push({
        id: `sw-${s.id}`,
        group: 'software',
        title: s.name,
        subtitle: s.summary || s.category_name || s.url || '软件推荐',
        badge: s.category_name || '软件',
        run: () => {
          emit('navigate', 'software');
          setTimeout(() => emit('openSoftware', s.id), 120);
          close();
        },
      });
    }
  }

  // 2. 笔记匹配
  if (authStore.isLoggedIn) {
    const noteMatches = notesCache.value
      .filter((n) => {
        if (!q) return false;
        const tagsStr = Array.isArray(n.tags) ? n.tags.join(' ') : String(n.tags || '');
        return (
          String(n.title || '').toLowerCase().includes(q) ||
          String(n.content || '').toLowerCase().includes(q) ||
          tagsStr.toLowerCase().includes(q)
        );
      })
      .slice(0, 6);
    for (const n of noteMatches) {
      out.push({
        id: `note-${n.id}`,
        group: 'notes',
        title: n.title || '未命名笔记',
        subtitle: String(n.content || '').replace(/[#*`>\n]/g, ' ').trim().slice(0, 60),
        badge: '笔记',
        run: () => {
          emit('navigate', 'notes');
          setTimeout(() => emit('openNote', n), 80);
          close();
        },
      });
    }

    // 3. 待办 / 订阅匹配
    const remMatches = remindersCache.value
      .filter((r) => {
        if (!q) return false;
        return (
          String(r.title || '').toLowerCase().includes(q) ||
          String(r.notes || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 5);
    for (const r of remMatches) {
      out.push({
        id: `rem-${r.id}`,
        group: 'reminders',
        title: r.title,
        subtitle: r.type === 'subscription' ? '订阅续费' : '待办事项',
        badge: r.status === 'completed' ? '已完成' : '待办',
        run: () => {
          emit('navigate', 'reminders');
          close();
        },
      });
    }

    // 4. 云剪贴板匹配（回车直接复制！）
    const clipMatches = clipboardCache.value
      .filter((c) => {
        if (!q) return false;
        return (
          String(c.title || '').toLowerCase().includes(q) ||
          String(c.content || '').toLowerCase().includes(q) ||
          String(c.filename || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 5);
    for (const c of clipMatches) {
      out.push({
        id: `clip-${c.id}`,
        group: 'clipboard',
        title: c.title || (c.type === 'text' ? c.content.slice(0, 40) : c.filename),
        subtitle: c.type === 'text' ? c.content.slice(0, 60) : '点击打开闪传',
        badge: '闪传',
        run: async () => {
          if (c.type === 'text' && c.content) {
            try {
              await navigator.clipboard.writeText(c.content);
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

    // 4.5 我的图床图片匹配（回车直接复制容灾直链！）
    if (siteStore.enableImgbed && q) {
      const ibMatches = imgbedCache.value
        .filter((img) => {
          return (
            String(img.filename || '').toLowerCase().includes(q) ||
            String(img.category_name || '').toLowerCase().includes(q)
          );
        })
        .slice(0, 5);
      for (const img of ibMatches) {
        const failoverPath = img.failover_url || (img.id ? `/api/imgbed/v/${img.id}` : img.url);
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

  // 5. 快捷指令匹配
  const actMatches = quickActions.value.filter(
    (a) => !q || a.title.toLowerCase().includes(q) || String(a.subtitle || '').toLowerCase().includes(q)
  );
  out.push(...actMatches);

  return out;
});

watch(results, () => {
  activeIndex.value = 0;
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
  } else if (e.key === 'Enter') {
    e.preventDefault();
    const item = results.value[activeIndex.value];
    if (item) item.run();
  }
}
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent hide-close class="w-[calc(100%-2rem)] max-w-[540px] p-0 gap-0 overflow-hidden">
      <DialogHeader class="sr-only">
        <DialogTitle>全局快速搜索与命令面板</DialogTitle>
        <DialogDescription>跨模块搜索书签、笔记、待办、闪传与快捷操作</DialogDescription>
      </DialogHeader>

      <div class="flex items-center border-b border-border px-3.5 h-12 gap-2.5">
        <Search class="h-4 w-4 text-muted-foreground shrink-0" />
        <input
          ref="inputRef"
          v-model="query"
          type="text"
          placeholder="搜索书签、软件推荐、笔记、图床、待办、闪传或输入命令..."
          class="flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground/70"
          @keydown="handleKeydown"
        />
        <kbd class="hidden sm:inline-flex h-5 items-center rounded border border-border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
          ESC
        </kbd>
      </div>

      <div class="max-h-[60vh] overflow-y-auto p-1.5 scrollbar-none">
        <div v-if="results.length === 0" class="py-10 text-center text-xs text-muted-foreground">
          未找到匹配结果
        </div>

        <button
          v-for="(item, idx) in results"
          :key="item.id"
          type="button"
          class="w-full flex items-center justify-between gap-3 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer"
          :class="idx === activeIndex ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-accent/50'"
          @mouseenter="activeIndex = idx"
          @click="item.run()"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <Bookmark v-if="item.group === 'bookmarks'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <AppWindow v-else-if="item.group === 'software'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <FileText v-else-if="item.group === 'notes'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Bell v-else-if="item.group === 'reminders'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Clipboard v-else-if="item.group === 'clipboard'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <ImageIcon v-else-if="item.group === 'imgbed'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Sun v-else-if="item.id === 'act-theme' && themeStore.isDark" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Moon v-else-if="item.id === 'act-theme'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Plus v-else-if="item.id === 'act-add-bm'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <ImageIcon v-else-if="item.id === 'act-imgbed'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Settings v-else-if="item.id === 'act-admin'" class="h-4 w-4 text-muted-foreground shrink-0" />
            <Sparkles v-else class="h-4 w-4 text-muted-foreground shrink-0" />

            <div class="min-w-0">
              <div class="text-xs font-medium truncate">{{ item.title }}</div>
              <div v-if="item.subtitle" class="text-[11px] text-muted-foreground truncate">{{ item.subtitle }}</div>
            </div>
          </div>

          <div class="flex items-center gap-1.5 shrink-0">
            <span v-if="item.badge" class="text-[10px] px-1.5 py-0.5 rounded bg-muted text-muted-foreground">
              {{ item.badge }}
            </span>
            <ExternalLink v-if="item.group === 'bookmarks'" class="h-3 w-3 text-muted-foreground" />
            <Copy v-else-if="item.group === 'clipboard' || item.group === 'imgbed'" class="h-3 w-3 text-muted-foreground" />
          </div>
        </button>
      </div>

      <div class="border-t border-border px-3 py-1.5 flex items-center justify-between text-[11px] text-muted-foreground bg-muted/20">
        <span>↑↓ 选择 · Enter 执行 · ⌘K / Ctrl+K 随时呼出</span>
        <span>{{ loadedRemote ? '跨模块检索就绪' : '快捷命令' }}</span>
      </div>
    </DialogContent>
  </Dialog>
</template>
