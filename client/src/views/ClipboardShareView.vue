<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { clipboardApi, type ClipboardItem } from '@/api';
import { renderMarkdown, handleCodeCopyClick } from '@/utils/markdown';
import { toast } from '@/components/ui/sonner';
import WallpaperLayer from '@/components/desktop/WallpaperLayer.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useThemeStore } from '@/stores/theme';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent } from '@/components/ui/card';
import { Lock, Copy, Check, Download, File as FileIcon, Loader2, Clipboard, X } from 'lucide-vue-next';

const route = useRoute();
const themeStore = useThemeStore();
const wallpaperStore = useWallpaperStore();
const code = String(route.params.code || '');

const loading = ref(true);
const errorMsg = ref('');
const needPassword = ref(false);
const password = ref('');
const verifying = ref(false);
const item = ref<ClipboardItem | null>(null);
const copied = ref(false);
const lightboxUrl = ref<string | null>(null);

async function fetchShare() {
  loading.value = true;
  errorMsg.value = '';
  try {
    const { data } = await clipboardApi.getPublicShare(code);
    if (data.needPassword) {
      needPassword.value = true;
    } else if (data.item) {
      needPassword.value = false;
      item.value = data.item;
    }
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.error || '分享链接不存在、已取消或已过期';
  } finally {
    loading.value = false;
  }
}

async function submitPassword() {
  const pwd = password.value.trim();
  if (!pwd || verifying.value) return;
  verifying.value = true;
  try {
    const { data } = await clipboardApi.verifyPublicShare(code, pwd);
    item.value = data.item;
    needPassword.value = false;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '密码错误');
  } finally {
    verifying.value = false;
  }
}

async function copyContent() {
  if (!item.value?.content) return;
  try {
    await navigator.clipboard.writeText(item.value.content);
    copied.value = true;
    toast.success('已复制内容');
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    toast.error('复制失败');
  }
}

function handleMdClick(e: MouseEvent) {
  if (handleCodeCopyClick(e)) return;
  const target = e.target as HTMLElement | null;
  if (target && target.tagName === 'IMG') {
    const src = target.getAttribute('src');
    if (src) lightboxUrl.value = src;
  }
}

onMounted(fetchShare);
</script>

<template>
  <div
    class="relative min-h-screen min-h-dvh text-foreground px-4 py-10 flex items-start justify-center overflow-x-hidden"
    :class="themeStore.mode === 'dark' || (themeStore.mode === 'system' && (!wallpaperStore.isLightWallpaper || themeStore.isDark)) ? 'dark' : ''"
  >
    <WallpaperLayer />
    <div class="relative z-10 w-full max-w-3xl 2xl:max-w-4xl">
      <div v-if="loading" class="py-24 text-center text-xs text-muted-foreground">
        <Loader2 class="size-6 animate-spin mx-auto mb-2 text-primary" />
        <span>正在加载分享内容...</span>
      </div>

      <Card v-else-if="errorMsg" class="max-w-md mx-auto mt-12">
        <CardContent class="py-10 text-center space-y-2">
          <Clipboard class="size-9 mx-auto text-muted-foreground/50" />
          <p class="text-sm font-medium m-0">{{ errorMsg }}</p>
        </CardContent>
      </Card>

      <Card v-else-if="needPassword" class="max-w-sm mx-auto mt-14">
        <CardContent class="p-6 space-y-4">
          <div class="text-center space-y-1">
            <Lock class="size-8 mx-auto text-primary mb-1" />
            <h1 class="text-base font-semibold m-0">该分享受密码保护</h1>
            <p class="text-xs text-muted-foreground m-0">请输入分享访问密码查看内容</p>
          </div>
          <div class="space-y-2.5">
            <Input
              v-model="password"
              type="password"
              placeholder="输入访问密码..."
              class="h-9 text-xs"
              @keydown.enter="submitPassword"
            />
            <Button class="w-full h-9 text-xs cursor-pointer" :disabled="verifying" @click="submitPassword">
              <Loader2 v-if="verifying" class="size-3.5 animate-spin mr-1.5" />
              验证并查看
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card v-else-if="item">
        <CardContent class="p-5 sm:p-6 space-y-4">
          <div class="flex items-center justify-between gap-2 pb-3 border-b border-border">
            <div class="flex items-center gap-2 text-sm font-semibold">
              <Clipboard class="size-4 text-primary" />
              <span>闪传分享</span>
            </div>
            <Button
              v-if="item.content"
              variant="outline"
              size="sm"
              class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
              @click="copyContent"
            >
              <Check v-if="copied" class="size-3.5 text-emerald-500" />
              <Copy v-else class="size-3.5" />
              <span>{{ copied ? '已复制' : '复制正文' }}</span>
            </Button>
          </div>

          <div
            v-if="item.content"
            class="ai-markdown-body text-sm leading-relaxed break-words"
            v-html="renderMarkdown(item.content)"
            @click="handleMdClick"
          />

          <div v-if="item.type === 'image' && item.fileUrl">
            <img
              :src="item.fileUrl"
              :alt="item.filename"
              class="max-h-96 rounded-lg border border-border object-contain cursor-zoom-in"
              @click="lightboxUrl = item.fileUrl"
            />
          </div>

          <div
            v-else-if="item.type === 'file' && item.fileUrl"
            class="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
          >
            <div class="flex items-center gap-2 min-w-0">
              <FileIcon class="size-4 text-muted-foreground shrink-0" />
              <span class="truncate">{{ item.filename }}</span>
            </div>
            <a :href="`${item.fileUrl}?download=1`" :download="item.filename" class="text-primary hover:underline flex items-center gap-1 shrink-0">
              <Download class="size-3.5" />
              下载
            </a>
          </div>

          <div v-if="item.attachments && item.attachments.some((a) => a.isImage)" class="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
            <button
              v-for="img in item.attachments.filter((a) => a.isImage)"
              :key="img.storageKey"
              type="button"
              class="rounded-lg overflow-hidden border border-border bg-muted/20 cursor-zoom-in p-0"
              @click="lightboxUrl = img.url"
            >
              <img :src="img.url" :alt="img.filename" class="w-full h-40 object-cover block" />
            </button>
          </div>

          <div v-if="item.attachments && item.attachments.some((a) => !a.isImage)" class="space-y-1.5">
            <div
              v-for="att in item.attachments.filter((a) => !a.isImage)"
              :key="att.storageKey"
              class="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
            >
              <div class="flex items-center gap-2 min-w-0">
                <FileIcon class="size-3.5 text-muted-foreground shrink-0" />
                <span class="truncate">{{ att.filename }}</span>
              </div>
              <a :href="`${att.url}?download=1`" :download="att.filename" class="text-primary hover:underline flex items-center gap-1 shrink-0">
                <Download class="size-3.5" />
                下载
              </a>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>

    <div
      v-if="lightboxUrl"
      class="fixed inset-0 z-50 bg-background/90 backdrop-blur flex items-center justify-center p-4 cursor-pointer"
      @click="lightboxUrl = null"
    >
      <img :src="lightboxUrl" class="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl" alt="预览" />
      <Button variant="ghost" size="icon" class="absolute top-4 right-4 rounded-full cursor-pointer" @click="lightboxUrl = null">
        <X class="size-6" />
      </Button>
    </div>
  </div>
</template>
