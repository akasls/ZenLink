<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { openlistApi, type DrivePublicShareInfo, type OpenListEntry } from '@/api';
import { renderMarkdown, handleCodeCopyClick } from '@/utils/markdown';
import { toast } from '@/components/ui/sonner';
import WallpaperLayer from '@/components/desktop/WallpaperLayer.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useThemeStore } from '@/stores/theme';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  HardDrive,
  Lock,
  Folder,
  File,
  FileText,
  FileCode,
  FileArchive,
  FileSpreadsheet,
  Image as ImageIcon,
  Film,
  Music,
  Download,
  Copy,
  ChevronRight,
  ChevronLeft,
  LayoutGrid,
  List,
  Loader2,
  ZoomIn,
  ZoomOut,
  Code,
  Eye,
  X,
} from 'lucide-vue-next';

const route = useRoute();
const code = computed(() => String(route.params.code || '').trim());

const loading = ref(true);
const errorMsg = ref('');
const share = ref<DrivePublicShareInfo | null>(null);
const singleFile = ref<{ name: string; size: number; modified: string; raw_url: string } | null>(null);

// 密码解锁
const passwordInput = ref('');
const verifying = ref(false);

// 文件夹浏览
const currentSubpath = ref('/');
const entries = ref<OpenListEntry[]>([]);
const total = ref(0);
const page = ref(1);
const perPage = 60;
const listing = ref(false);
const viewMode = ref<'list' | 'grid'>('list');

// 文件预览弹窗（文件夹分享中的文件） & 单文件正文预览
const showPreview = ref(false);
const previewTarget = ref<{ name: string; size: number; subpath: string; rawUrl: string } | null>(null);
const previewText = ref('');
const previewTextLoading = ref(false);
const previewTextTruncated = ref(false);
const previewMarkdownRaw = ref(false);
const imageZoomed = ref(false);

const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'bmp', 'ico', 'svg']);
const VIDEO_EXTS = new Set(['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv']);
const AUDIO_EXTS = new Set(['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus']);
const ARCHIVE_EXTS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'xz']);
const CODE_EXTS = new Set([
  'js', 'ts', 'tsx', 'jsx', 'vue', 'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'cs', 'php', 'rb', 'sh', 'bash',
  'ps1', 'sql', 'json', 'yaml', 'yml', 'toml', 'ini', 'conf', 'xml', 'html', 'css', 'scss',
]);
const TEXT_EXTS = new Set(['txt', 'log', 'csv', 'md', 'markdown', 'mdx', ...CODE_EXTS]);

function getExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 && idx < name.length - 1 ? name.slice(idx + 1).toLowerCase() : '';
}

function isMarkdown(name: string): boolean {
  const ext = getExt(name);
  return ext === 'md' || ext === 'markdown' || ext === 'mdx';
}

function classifyPreview(name: string): 'image' | 'video' | 'audio' | 'pdf' | 'text' | 'other' {
  const ext = getExt(name);
  if (IMAGE_EXTS.has(ext) && ext !== 'svg') return 'image';
  if (VIDEO_EXTS.has(ext)) return 'video';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  if (ext === 'pdf') return 'pdf';
  const lower = name.toLowerCase();
  if (TEXT_EXTS.has(ext) || lower === 'readme' || lower === 'license' || lower === 'dockerfile') return 'text';
  return 'other';
}

function getFileIcon(item: { name: string; is_dir?: boolean }) {
  if (item.is_dir) return Folder;
  const ext = getExt(item.name);
  if (IMAGE_EXTS.has(ext)) return ImageIcon;
  if (VIDEO_EXTS.has(ext)) return Film;
  if (AUDIO_EXTS.has(ext)) return Music;
  if (ARCHIVE_EXTS.has(ext)) return FileArchive;
  if (CODE_EXTS.has(ext)) return FileCode;
  if (ext === 'xls' || ext === 'xlsx' || ext === 'csv') return FileSpreadsheet;
  if (isMarkdown(item.name) || ext === 'txt' || ext === 'pdf') return FileText;
  return File;
}

function getFileIconColor(item: { name: string; is_dir?: boolean }): string {
  if (item.is_dir) return 'text-amber-500';
  const ext = getExt(item.name);
  if (IMAGE_EXTS.has(ext)) return 'text-emerald-500';
  if (VIDEO_EXTS.has(ext)) return 'text-violet-500';
  if (AUDIO_EXTS.has(ext)) return 'text-pink-500';
  if (ARCHIVE_EXTS.has(ext)) return 'text-orange-500';
  if (CODE_EXTS.has(ext)) return 'text-sky-500';
  return 'text-muted-foreground';
}

const SIZE_UNITS = ['B', 'KB', 'MB', 'GB', 'TB'] as const;

function formatSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '-';
  let v = bytes;
  let i = 0;
  while (v >= 1024 && i < SIZE_UNITS.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || i === 0 ? Math.round(v) : v.toFixed(1)} ${SIZE_UNITS[i]}`;
}

function formatDate(raw: string): string {
  if (!raw) return '-';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function joinSubpath(dir: string, name: string): string {
  const base = dir === '/' ? '' : dir.replace(/\/+$/, '');
  return `${base}/${name}`;
}

function buildRawUrl(subpath?: string, download = false): string {
  const params = new URLSearchParams();
  if (subpath && subpath !== '/') params.set('subpath', subpath);
  if (download) params.set('download', '1');
  const qs = params.toString();
  return `/api/openlist/share/${encodeURIComponent(code.value)}/raw${qs ? `?${qs}` : ''}`;
}

function absoluteUrl(path: string): string {
  if (typeof window === 'undefined') return path;
  return `${window.location.origin}${path}`;
}

async function copyText(text: string, label = '链接') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败');
  }
}

const breadcrumbs = computed(() => {
  const rootName = share.value?.target_name || '分享目录';
  const parts = currentSubpath.value.split('/').filter(Boolean);
  const list: Array<{ label: string; path: string }> = [{ label: rootName, path: '/' }];
  let acc = '';
  for (const part of parts) {
    acc += `/${part}`;
    list.push({ label: part, path: acc });
  }
  return list;
});

const singleFileKind = computed(() => (singleFile.value ? classifyPreview(singleFile.value.name) : 'other'));
const modalKind = computed(() => (previewTarget.value ? classifyPreview(previewTarget.value.name) : 'other'));
const renderedMarkdown = computed(() => (previewText.value ? renderMarkdown(previewText.value) : ''));

const previewSiblings = computed(() => {
  if (!previewTarget.value || !share.value?.is_dir) return [];
  const kind = modalKind.value;
  if (!['image', 'video', 'audio'].includes(kind)) return [];
  return entries.value.filter((e) => !e.is_dir && classifyPreview(e.name) === kind);
});

const previewSiblingIdx = computed(() => {
  if (!previewTarget.value) return -1;
  return previewSiblings.value.findIndex((e) => joinSubpath(currentSubpath.value, e.name) === previewTarget.value?.subpath);
});

async function loadShare() {
  loading.value = true;
  errorMsg.value = '';
  try {
    const { data } = await openlistApi.getPublicShare(code.value);
    share.value = data.share;
    singleFile.value = data.file || null;
    if (data.share.unlocked) {
      if (data.share.is_dir) {
        await loadFolder('/', 1);
      } else if (data.file && classifyPreview(data.file.name) === 'text') {
        await loadTextContent('');
      }
    }
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.error || '分享不存在或已失效';
  } finally {
    loading.value = false;
  }
}

async function handleVerify() {
  if (!passwordInput.value.trim()) {
    toast.warning('请输入提取密码');
    return;
  }
  verifying.value = true;
  try {
    await openlistApi.verifyPublicShare(code.value, passwordInput.value.trim());
    passwordInput.value = '';
    await loadShare();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '密码错误');
  } finally {
    verifying.value = false;
  }
}

async function loadFolder(subpath = '/', targetPage = 1) {
  listing.value = true;
  try {
    const { data } = await openlistApi.listPublicShare(code.value, { subpath, page: targetPage, per_page: perPage });
    currentSubpath.value = data.subpath || '/';
    entries.value = [...(data.content || [])].sort((a, b) => {
      if (a.is_dir !== b.is_dir) return a.is_dir ? -1 : 1;
      return a.name.localeCompare(b.name, 'zh-Hans-CN', { numeric: true });
    });
    total.value = data.total || 0;
    page.value = targetPage;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载目录失败');
  } finally {
    listing.value = false;
  }
}

async function loadTextContent(subpath: string) {
  previewTextLoading.value = true;
  previewText.value = '';
  previewTextTruncated.value = false;
  try {
    const { data } = await openlistApi.previewPublicShareText(code.value, subpath);
    previewText.value = data.content || '';
    previewTextTruncated.value = Boolean(data.truncated);
  } catch {
    previewText.value = '';
  } finally {
    previewTextLoading.value = false;
  }
}

async function openEntry(item: OpenListEntry) {
  const nextSub = joinSubpath(currentSubpath.value, item.name);
  if (item.is_dir) {
    await loadFolder(nextSub, 1);
    return;
  }
  imageZoomed.value = false;
  previewMarkdownRaw.value = false;
  previewTarget.value = {
    name: item.name,
    size: item.size || 0,
    subpath: nextSub,
    rawUrl: buildRawUrl(nextSub, false),
  };
  showPreview.value = true;
  if (classifyPreview(item.name) === 'text') {
    await loadTextContent(nextSub);
  }
}

function stepSibling(delta: number) {
  const list = previewSiblings.value;
  if (list.length <= 1 || previewSiblingIdx.value < 0) return;
  const next = list[(previewSiblingIdx.value + delta + list.length) % list.length];
  if (next) openEntry(next);
}

function getThumbUrl(item: OpenListEntry): string {
  if (item.is_dir) return '';
  const ext = getExt(item.name);
  if (IMAGE_EXTS.has(ext) && ext !== 'svg') {
    return buildRawUrl(joinSubpath(currentSubpath.value, item.name), false);
  }
  return '';
}

onMounted(loadShare);
</script>

<template>
  <div
    class="relative min-h-screen min-h-dvh w-full text-foreground flex flex-col overflow-x-hidden"
    :class="useThemeStore().mode === 'dark' || (useThemeStore().mode === 'system' && (!useWallpaperStore().isLightWallpaper || useThemeStore().isDark)) ? 'dark' : ''"
  >
    <WallpaperLayer />
    <!-- 顶部极简栏 -->
    <header
      class="sticky top-0 z-20 w-full bg-card/80 backdrop-blur-2xl border-b border-border/60 px-4 sm:px-6 flex items-center justify-between gap-2"
      style="min-height: calc(3rem + env(safe-area-inset-top, 0px)); padding-top: env(safe-area-inset-top, 0px);"
    >
      <div class="flex items-center gap-2 min-w-0 flex-1">
        <HardDrive class="size-4 text-primary shrink-0" />
        <template v-if="share?.is_dir && share.unlocked">
          <nav class="flex items-center gap-1 text-xs min-w-0 overflow-x-auto scrollbar-none">
            <template v-for="(c, idx) in breadcrumbs" :key="c.path">
              <ChevronRight v-if="idx > 0" class="size-3.5 text-muted-foreground/50 shrink-0" />
              <button
                type="button"
                class="px-1.5 py-0.5 rounded-md whitespace-nowrap cursor-pointer transition-colors"
                :class="idx === breadcrumbs.length - 1 ? 'text-foreground font-semibold' : 'text-muted-foreground hover:text-foreground'"
                @click="loadFolder(c.path, 1)"
              >
                {{ c.label }}
              </button>
            </template>
          </nav>
        </template>
        <span v-else class="text-sm font-semibold truncate">{{ share?.target_name || '文件分享' }}</span>
      </div>

      <!-- 右侧操作按钮 -->
      <div class="flex items-center gap-1 shrink-0">
        <Button
          v-if="share?.is_dir && share.unlocked"
          size="icon-xs"
          variant="ghost"
          class="size-8 text-muted-foreground hover:text-foreground cursor-pointer"
          :title="viewMode === 'list' ? '网格视图' : '列表视图'"
          @click="viewMode = viewMode === 'list' ? 'grid' : 'list'"
        >
          <LayoutGrid v-if="viewMode === 'list'" class="size-4" />
          <List v-else class="size-4" />
        </Button>

        <template v-if="share && !share.is_dir && share.unlocked && singleFile">
          <Button
            v-if="share.direct_path"
            size="icon-xs"
            variant="ghost"
            class="size-8 text-muted-foreground hover:text-foreground cursor-pointer"
            title="复制直链"
            @click="copyText(absoluteUrl(share.direct_path), '直链')"
          >
            <Copy class="size-4" />
          </Button>
          <a
            :href="buildRawUrl('', true)"
            :download="singleFile.name"
            class="inline-flex items-center gap-1.5 h-8 px-3 rounded-md bg-primary text-primary-foreground hover:opacity-90 text-xs font-medium transition-opacity"
          >
            <Download class="size-3.5" />
            <span class="hidden sm:inline">下载</span>
          </a>
        </template>
      </div>
    </header>

    <!-- 主内容区 -->
    <main class="relative z-10 flex-1 w-full px-4 sm:px-6 pt-4 pb-10">
      <!-- 加载中 -->
      <div v-if="loading" class="py-24 flex items-center justify-center">
        <Loader2 class="size-6 animate-spin text-primary" />
      </div>

      <!-- 错误 / 已失效 -->
      <div v-else-if="errorMsg" class="py-24 flex flex-col items-center justify-center text-center gap-2">
        <HardDrive class="size-10 stroke-[1.5] text-muted-foreground/40" />
        <p class="text-sm font-medium text-foreground/85 m-0">{{ errorMsg }}</p>
      </div>

      <!-- 密码验证页 -->
      <div v-else-if="share && !share.unlocked" class="max-w-sm mx-auto mt-16 rounded-xl border border-border/80 bg-card p-6 space-y-4 shadow-sm">
        <div class="flex flex-col items-center text-center gap-2">
          <div class="size-11 rounded-xl bg-muted flex items-center justify-center text-primary">
            <Lock class="size-5" />
          </div>
          <h2 class="text-sm font-semibold text-foreground m-0 truncate max-w-full">{{ share.target_name }}</h2>
          <p class="text-xs text-muted-foreground m-0">该分享受密码保护</p>
        </div>
        <div class="flex gap-2">
          <Input
            v-model="passwordInput"
            type="password"
            placeholder="输入提取密码"
            class="h-9 text-xs bg-background"
            autofocus
            @keyup.enter="handleVerify"
          />
          <Button size="sm" class="h-9 px-4 text-xs shrink-0 cursor-pointer" :disabled="verifying" @click="handleVerify">
            <Loader2 v-if="verifying" class="size-3.5 animate-spin" />
            <span v-else>提取</span>
          </Button>
        </div>
      </div>

      <!-- 单文件分享视图 -->
      <div v-else-if="share && !share.is_dir && singleFile" class="max-w-5xl mx-auto rounded-xl border border-border/80 bg-card overflow-hidden">
        <!-- 图片 -->
        <div v-if="singleFileKind === 'image'" class="bg-muted/20 p-4 sm:p-6 flex items-center justify-center min-h-[320px]">
          <img :src="singleFile.raw_url" :alt="singleFile.name" class="max-h-[75dvh] max-w-full object-contain rounded-md" />
        </div>

        <!-- 视频 -->
        <div v-else-if="singleFileKind === 'video'" class="bg-black flex items-center justify-center">
          <video :src="singleFile.raw_url" controls playsinline preload="metadata" class="w-full max-h-[75dvh]" />
        </div>

        <!-- 音频 -->
        <div v-else-if="singleFileKind === 'audio'" class="py-12 px-6 flex flex-col items-center gap-5">
          <div class="size-16 rounded-2xl bg-muted flex items-center justify-center text-primary">
            <Music class="size-8" />
          </div>
          <audio :src="singleFile.raw_url" controls preload="metadata" class="w-full max-w-md" />
        </div>

        <!-- PDF -->
        <div v-else-if="singleFileKind === 'pdf'" class="w-full h-[78dvh]">
          <iframe :src="singleFile.raw_url" class="w-full h-full border-0" title="PDF 预览" />
        </div>

        <!-- 文本 / Markdown -->
        <div v-else-if="singleFileKind === 'text'">
          <div v-if="previewTextLoading" class="py-16 flex items-center justify-center">
            <Loader2 class="size-5 animate-spin text-primary" />
          </div>
          <div
            v-else-if="isMarkdown(singleFile.name) && !previewMarkdownRaw"
            class="p-5 sm:p-6 prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed"
            @click="handleCodeCopyClick"
            v-html="renderedMarkdown"
          />
          <pre v-else class="p-4 sm:p-5 text-xs font-mono leading-relaxed overflow-auto max-h-[75dvh] whitespace-pre-wrap break-all m-0">{{ previewText }}</pre>
        </div>

        <!-- 通用文件下载 -->
        <div v-else class="py-16 px-6 flex flex-col items-center text-center gap-3">
          <component :is="getFileIcon(singleFile)" class="size-12 stroke-[1.4]" :class="getFileIconColor(singleFile)" />
          <div class="text-sm font-medium text-foreground break-all">{{ singleFile.name }}</div>
          <div class="text-xs font-mono text-muted-foreground">{{ formatSize(singleFile.size) }}</div>
          <a
            :href="buildRawUrl('', true)"
            :download="singleFile.name"
            class="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-primary text-primary-foreground hover:opacity-90 text-xs font-medium mt-1"
          >
            <Download class="size-3.5" />
            <span>下载文件</span>
          </a>
        </div>
      </div>

      <!-- 文件夹分享视图 -->
      <template v-else-if="share && share.is_dir">
        <div v-if="listing" class="py-20 flex items-center justify-center">
          <Loader2 class="size-5 animate-spin text-primary" />
        </div>
        <div v-else-if="entries.length === 0" class="py-20 text-center text-xs text-muted-foreground">
          <Folder class="size-10 mx-auto stroke-[1.4] opacity-40 mb-2" />
          <span>当前目录为空</span>
        </div>

        <!-- 列表视图 -->
        <div v-else-if="viewMode === 'list'" class="rounded-xl border border-border/80 bg-card overflow-hidden">
          <div class="grid grid-cols-[minmax(0,1fr)_4rem_3rem] sm:grid-cols-[minmax(0,1fr)_5.5rem_9.5rem_4.75rem] items-center px-3 sm:px-3.5 py-2 border-b border-border/60 bg-muted/30 text-[0.6875rem] font-medium text-muted-foreground select-none">
            <span>名称</span>
            <span class="text-right">大小</span>
            <span class="text-right hidden sm:block">修改时间</span>
            <span class="text-right">操作</span>
          </div>
          <div class="divide-y divide-border/50">
            <div
              v-for="item in entries"
              :key="item.name"
              class="grid grid-cols-[minmax(0,1fr)_4rem_3rem] sm:grid-cols-[minmax(0,1fr)_5.5rem_9.5rem_4.75rem] items-center px-3 sm:px-3.5 py-2 hover:bg-muted/40 transition-colors group"
            >
              <button type="button" class="flex items-center gap-2.5 min-w-0 text-left cursor-pointer" @click="openEntry(item)">
                <div v-if="getThumbUrl(item)" class="size-7 rounded-md overflow-hidden border border-border/60 bg-muted shrink-0">
                  <img :src="getThumbUrl(item)" :alt="item.name" class="w-full h-full object-cover" loading="lazy" />
                </div>
                <component v-else :is="getFileIcon(item)" class="size-4 shrink-0" :class="getFileIconColor(item)" />
                <span class="text-xs text-foreground truncate group-hover:text-primary transition-colors">{{ item.name }}</span>
              </button>
              <span class="text-[0.6875rem] font-mono text-muted-foreground text-right">
                {{ item.is_dir ? '-' : formatSize(item.size) }}
              </span>
              <span class="text-[0.6875rem] font-mono text-muted-foreground text-right hidden sm:block">
                {{ formatDate(item.modified) }}
              </span>
              <div class="flex items-center justify-end gap-0.5">
                <template v-if="!item.is_dir">
                  <Button
                    v-if="!share.has_password"
                    size="sm"
                    variant="ghost"
                    class="hidden sm:inline-flex h-7 w-7 p-0 text-muted-foreground hover:text-foreground cursor-pointer"
                    title="复制直链"
                    @click.stop="copyText(absoluteUrl(buildRawUrl(joinSubpath(currentSubpath, item.name), false)), '直链')"
                  >
                    <Copy class="size-3.5" />
                  </Button>
                  <a
                    :href="buildRawUrl(joinSubpath(currentSubpath, item.name), true)"
                    :download="item.name"
                    class="inline-flex items-center justify-center h-7 w-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
                    title="下载"
                    @click.stop
                  >
                    <Download class="size-3.5" />
                  </a>
                </template>
              </div>
            </div>
          </div>
        </div>

        <!-- 网格视图 -->
        <div v-else class="grid grid-cols-2 sm:grid-cols-[repeat(auto-fill,minmax(10.5rem,1fr))] gap-3">
          <div
            v-for="item in entries"
            :key="item.name"
            class="group rounded-xl border border-border/80 bg-card hover:border-primary/50 transition-all overflow-hidden flex flex-col cursor-pointer"
            @click="openEntry(item)"
          >
            <div class="aspect-[4/3] bg-muted/35 flex items-center justify-center relative overflow-hidden">
              <img
                v-if="getThumbUrl(item)"
                :src="getThumbUrl(item)"
                :alt="item.name"
                class="w-full h-full object-cover group-hover:scale-[1.03] transition-transform duration-200"
                loading="lazy"
              />
              <component v-else :is="getFileIcon(item)" class="size-10 stroke-[1.5]" :class="getFileIconColor(item)" />
            </div>
            <div class="p-2.5 min-w-0">
              <div class="text-xs font-medium text-foreground truncate">{{ item.name }}</div>
              <div v-if="!item.is_dir" class="text-[0.625rem] text-muted-foreground font-mono mt-0.5 truncate">
                {{ formatSize(item.size) }}
              </div>
            </div>
          </div>
        </div>
      </template>
    </main>

    <!-- 文件夹内文件预览弹窗（顶栏纯图标严格等高对齐） -->
    <Dialog :open="showPreview" @update:open="showPreview = $event">
      <DialogContent hide-close class="w-[calc(100%-1.25rem)] sm:w-[calc(100%-2rem)] max-w-4xl max-h-[90dvh] p-0 gap-0 overflow-hidden flex flex-col">
        <DialogHeader class="shrink-0 px-4 py-2.5 border-b border-border/60 flex-row items-center justify-between gap-2 space-y-0">
          <div class="flex items-center gap-2 min-w-0 flex-1">
            <component v-if="previewTarget" :is="getFileIcon(previewTarget)" class="size-4 shrink-0" :class="getFileIconColor(previewTarget)" />
            <DialogTitle class="text-xs sm:text-sm font-medium truncate">{{ previewTarget?.name }}</DialogTitle>
            <span v-if="previewTarget && previewTarget.size > 0" class="text-[0.6875rem] font-mono text-muted-foreground shrink-0 hidden sm:inline">
              {{ formatSize(previewTarget.size) }}
            </span>
          </div>
          <DialogDescription class="sr-only">预览文件</DialogDescription>

          <div class="flex items-center gap-0.5 shrink-0">
            <Button
              v-if="modalKind === 'image'"
              size="icon-xs"
              variant="ghost"
              class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
              :title="imageZoomed ? '适应窗口' : '原尺寸'"
              @click="imageZoomed = !imageZoomed"
            >
              <ZoomOut v-if="imageZoomed" class="size-3.5" />
              <ZoomIn v-else class="size-3.5" />
            </Button>
            <Button
              v-if="previewTarget && modalKind === 'text' && isMarkdown(previewTarget.name)"
              size="icon-xs"
              variant="ghost"
              class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
              :title="previewMarkdownRaw ? '渲染视图' : '源码'"
              @click="previewMarkdownRaw = !previewMarkdownRaw"
            >
              <Eye v-if="previewMarkdownRaw" class="size-3.5" />
              <Code v-else class="size-3.5" />
            </Button>
            <Button
              v-if="previewTarget && !share?.has_password"
              size="icon-xs"
              variant="ghost"
              class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
              title="复制直链"
              @click="copyText(absoluteUrl(previewTarget.rawUrl), '直链')"
            >
              <Copy class="size-3.5" />
            </Button>
            <a
              v-if="previewTarget"
              :href="buildRawUrl(previewTarget.subpath, true)"
              :download="previewTarget.name"
              class="inline-flex items-center justify-center size-7 rounded-md text-muted-foreground hover:text-foreground hover:bg-accent transition-colors"
              title="下载"
            >
              <Download class="size-3.5" />
            </a>
            <Button
              size="icon-xs"
              variant="ghost"
              class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
              title="关闭"
              @click="showPreview = false"
            >
              <X class="size-4" />
            </Button>
          </div>
        </DialogHeader>

        <div class="flex-1 min-h-0 overflow-auto relative" v-if="previewTarget">
          <div v-if="modalKind === 'image'" class="relative min-h-[300px] sm:min-h-[420px] bg-muted/20 flex items-center justify-center p-3 sm:p-6">
            <img
              :key="previewTarget.rawUrl"
              :src="previewTarget.rawUrl"
              :alt="previewTarget.name"
              class="rounded-md transition-all"
              :class="imageZoomed ? 'max-w-none cursor-zoom-out' : 'max-h-[72dvh] max-w-full object-contain cursor-zoom-in'"
              @click="imageZoomed = !imageZoomed"
            />
            <button
              v-if="previewSiblings.length > 1"
              type="button"
              class="absolute left-3 top-1/2 -translate-y-1/2 size-8 rounded-full bg-background/80 backdrop-blur border border-border/70 flex items-center justify-center cursor-pointer"
              @click="stepSibling(-1)"
            >
              <ChevronLeft class="size-4" />
            </button>
            <button
              v-if="previewSiblings.length > 1"
              type="button"
              class="absolute right-3 top-1/2 -translate-y-1/2 size-8 rounded-full bg-background/80 backdrop-blur border border-border/70 flex items-center justify-center cursor-pointer"
              @click="stepSibling(1)"
            >
              <ChevronRight class="size-4" />
            </button>
          </div>

          <div v-else-if="modalKind === 'video'" class="bg-black flex items-center justify-center">
            <video :key="previewTarget.rawUrl" :src="previewTarget.rawUrl" controls autoplay playsinline preload="metadata" class="w-full max-h-[76dvh]" />
          </div>

          <div v-else-if="modalKind === 'audio'" class="py-10 px-6 flex flex-col items-center gap-5">
            <div class="size-14 rounded-2xl bg-muted flex items-center justify-center text-primary">
              <Music class="size-7" />
            </div>
            <audio :key="previewTarget.rawUrl" :src="previewTarget.rawUrl" controls autoplay preload="metadata" class="w-full max-w-md" />
          </div>

          <div v-else-if="modalKind === 'pdf'" class="w-full h-[76dvh]">
            <iframe :src="previewTarget.rawUrl" class="w-full h-full border-0" title="PDF 预览" />
          </div>

          <div v-else-if="modalKind === 'text'" class="min-h-[240px]">
            <div v-if="previewTextLoading" class="py-16 flex items-center justify-center">
              <Loader2 class="size-4 animate-spin text-primary" />
            </div>
            <div
              v-else-if="isMarkdown(previewTarget.name) && !previewMarkdownRaw"
              class="p-4 sm:p-6 prose prose-sm dark:prose-invert max-w-none text-xs leading-relaxed"
              @click="handleCodeCopyClick"
              v-html="renderedMarkdown"
            />
            <pre v-else class="p-4 sm:p-5 text-xs font-mono leading-relaxed overflow-auto max-h-[76dvh] whitespace-pre-wrap break-all m-0 bg-muted/20">{{ previewText }}</pre>
          </div>

          <div v-else class="py-14 px-6 flex flex-col items-center gap-3">
            <component :is="getFileIcon(previewTarget)" class="size-10 stroke-[1.4]" :class="getFileIconColor(previewTarget)" />
            <a
              :href="buildRawUrl(previewTarget.subpath, true)"
              :download="previewTarget.name"
              class="inline-flex items-center gap-1.5 h-8 px-4 rounded-md bg-primary text-primary-foreground text-xs font-medium"
            >
              <Download class="size-3.5" />
              <span>下载文件</span>
            </a>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  </div>
</template>
