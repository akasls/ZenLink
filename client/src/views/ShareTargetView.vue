<script setup lang="ts">
import { ref, reactive, computed, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  bookmarkApi,
  categoryApi,
  noteApi,
  noteCategoryApi,
  clipboardApi,
  remindersApi,
} from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useThemeStore } from '@/stores/theme';
import WallpaperLayer from '@/components/desktop/WallpaperLayer.vue';
import { toast } from '@/components/ui/sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Bookmark,
  Clipboard,
  FileText,
  Bell,
  Loader2,
  CheckCircle2,
  LogIn,
  ArrowLeft,
  Sparkles,
  ExternalLink,
} from 'lucide-vue-next';

type TargetMode = 'bookmark' | 'clipboard' | 'note' | 'todo';

const route = useRoute();
const router = useRouter();
const authStore = useAuthStore();
const siteStore = useSiteStore();

const checkingAuth = ref(true);
const saving = ref(false);
const fetchingMeta = ref(false);
const savedResult = ref<{ mode: TargetMode; message: string; routePath: string } | null>(null);

const bookmarkCategories = ref<Array<{ id: number; name: string; parent_id?: number | null }>>([]);
const noteCategories = ref<Array<{ id: number; name: string }>>([]);

function extractFirstHttpUrl(text: string): string {
  const m = text.match(/https?:\/\/[^\s<>"{}|\\^`[\]]+/i);
  if (!m) return '';
  return m[0].replace(/[),.;!?，。；！？）】》]+$/, '');
}

const rawTitle = computed(() => String(route.query.title || '').trim());
const rawText = computed(() => String(route.query.text || '').trim());
const rawUrl = computed(() => String(route.query.url || '').trim());

const detectedUrl = computed(() => {
  if (/^https?:\/\//i.test(rawUrl.value)) return rawUrl.value;
  return extractFirstHttpUrl(rawText.value) || extractFirstHttpUrl(rawTitle.value);
});

const cleanedText = computed(() => {
  let t = rawText.value;
  if (detectedUrl.value && t.includes(detectedUrl.value)) {
    t = t.replace(detectedUrl.value, '').trim();
  }
  return t;
});

const mode = ref<TargetMode>(detectedUrl.value ? 'bookmark' : 'clipboard');

const form = reactive({
  // 书签
  bmTitle: '',
  bmUrl: '',
  bmDesc: '',
  bmCategoryId: 'none',
  bmIsPrivate: false,
  // 闪传
  clipContent: '',
  clipTtl: '0',
  // 笔记
  noteTitle: '',
  noteContent: '',
  noteCategoryId: 'none',
  noteTags: '快捷分享',
  // 待办
  todoText: '',
});

const availableTabs = computed<Array<{ key: TargetMode; label: string }>>(() => {
  const list: Array<{ key: TargetMode; label: string }> = [{ key: 'bookmark', label: '书签' }];
  if (siteStore.enableClipboard) list.push({ key: 'clipboard', label: '闪传' });
  if (siteStore.enableNotes) list.push({ key: 'note', label: '笔记' });
  if (siteStore.enableReminders) list.push({ key: 'todo', label: '待办' });
  return list;
});

function initFormFromQuery() {
  const url = detectedUrl.value;
  const title = rawTitle.value || cleanedText.value.split('\n')[0]?.slice(0, 60) || (url ? safeHostname(url) : '');
  const combinedClip = [rawTitle.value, rawText.value, rawUrl.value]
    .filter((v, idx, arr) => Boolean(v) && arr.indexOf(v) === idx)
    .join('\n');

  form.bmUrl = url;
  form.bmTitle = title;
  form.bmDesc = cleanedText.value && cleanedText.value !== title ? cleanedText.value.slice(0, 200) : '';

  form.clipContent = combinedClip || url || '';

  form.noteTitle = title || '移动端分享记录';
  const noteParts: string[] = [];
  if (url) {
    noteParts.push(`> 来源链接：[${title || url}](${url})`);
  }
  if (cleanedText.value) {
    noteParts.push(cleanedText.value);
  }
  if (!noteParts.length && rawTitle.value) {
    noteParts.push(rawTitle.value);
  }
  form.noteContent = noteParts.join('\n\n');

  form.todoText = [title, url].filter(Boolean).join(' ').slice(0, 280);

  if (url) {
    mode.value = 'bookmark';
  } else if (siteStore.enableClipboard) {
    mode.value = 'clipboard';
  } else if (siteStore.enableNotes) {
    mode.value = 'note';
  } else {
    mode.value = 'bookmark';
  }
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return url;
  }
}

const flatBookmarkCategoryOptions = computed(() => {
  const parents = bookmarkCategories.value.filter((c) => !c.parent_id);
  const childrenMap = new Map<number, Array<{ id: number; name: string }>>();
  for (const c of bookmarkCategories.value) {
    if (c.parent_id) {
      const list = childrenMap.get(c.parent_id) || [];
      list.push(c);
      childrenMap.set(c.parent_id, list);
    }
  }
  const result: Array<{ id: string; label: string }> = [];
  for (const p of parents) {
    result.push({ id: String(p.id), label: p.name });
    for (const ch of childrenMap.get(p.id) || []) {
      result.push({ id: String(ch.id), label: `${p.name} / ${ch.name}` });
    }
  }
  return result;
});

async function loadOptions() {
  const [catRes, noteCatRes] = await Promise.all([
    categoryApi.getAll().catch(() => ({ data: { categories: [] } })),
    siteStore.enableNotes
      ? noteCategoryApi.getAll().catch(() => ({ data: { categories: [] } }))
      : Promise.resolve({ data: { categories: [] } }),
  ]);
  bookmarkCategories.value = catRes.data?.categories || [];
  noteCategories.value = noteCatRes.data?.categories || [];
}

async function handleFetchBookmarkMeta() {
  const url = form.bmUrl.trim();
  if (!/^https?:\/\//i.test(url)) {
    toast.error('请先输入以 http:// 或 https:// 开头的有效网址');
    return;
  }
  fetchingMeta.value = true;
  try {
    const { data } = await bookmarkApi.fetchMeta(url);
    const meta = (data as any)?.meta || data;
    if (meta?.title) form.bmTitle = meta.title;
    if (meta?.description) form.bmDesc = meta.description;
    toast.success('已自动补全网站标题与简介');
  } catch {
    toast.error('抓取网站信息失败，可手动填写');
  } finally {
    fetchingMeta.value = false;
  }
}

function goLogin() {
  router.push({
    path: '/login',
    query: { redirect: route.fullPath },
  });
}

async function handleSave() {
  if (saving.value) return;
  saving.value = true;
  try {
    if (mode.value === 'bookmark') {
      const url = form.bmUrl.trim();
      if (!/^https?:\/\//i.test(url)) {
        toast.error('请输入有效的 http:// 或 https:// 网址');
        return;
      }
      const title = form.bmTitle.trim() || safeHostname(url);
      await bookmarkApi.create({
        title,
        url,
        description: form.bmDesc.trim(),
        categoryId: form.bmCategoryId !== 'none' ? Number(form.bmCategoryId) : null,
        isPrivate: form.bmIsPrivate,
      });
      savedResult.value = {
        mode: 'bookmark',
        message: `已收藏书签「${title}」`,
        routePath: '/',
      };
    } else if (mode.value === 'clipboard') {
      const content = form.clipContent.trim();
      if (!content) {
        toast.error('请输入要发送的闪传内容');
        return;
      }
      const ttlNum = Number(form.clipTtl);
      await clipboardApi.createText({
        content,
        ttlMinutes: ttlNum > 0 ? ttlNum : undefined,
      });
      savedResult.value = {
        mode: 'clipboard',
        message: '内容已同步至跨设备闪传',
        routePath: '/clipboard',
      };
    } else if (mode.value === 'note') {
      const title = form.noteTitle.trim() || '移动端分享笔记';
      const tags = form.noteTags
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await noteApi.create({
        title,
        content: form.noteContent,
        categoryId: form.noteCategoryId !== 'none' ? Number(form.noteCategoryId) : undefined,
        tags,
      });
      savedResult.value = {
        mode: 'note',
        message: `已保存云笔记「${title}」`,
        routePath: '/notes',
      };
    } else if (mode.value === 'todo') {
      const text = form.todoText.trim();
      if (!text) {
        toast.error('请输入待办内容');
        return;
      }
      const { data } = await remindersApi.quickCreate({ text, type: 'todo' });
      savedResult.value = {
        mode: 'todo',
        message: `已创建待办「${data.reminder.title}」`,
        routePath: '/reminders',
      };
    }
    toast.success(savedResult.value?.message || '保存成功');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败，请重试');
  } finally {
    saving.value = false;
  }
}

onMounted(async () => {
  initFormFromQuery();
  try {
    await siteStore.fetchSettings();
    if (!authStore.isLoggedIn) {
      await authStore.fetchUser();
    }
    if (authStore.isLoggedIn) {
      await loadOptions();
    }
  } finally {
    checkingAuth.value = false;
  }
});
</script>

<template>
  <div
    class="relative min-h-screen min-h-dvh text-foreground flex flex-col items-center justify-start sm:justify-center px-4 py-6 sm:py-10 overflow-x-hidden"
    :class="useThemeStore().mode === 'dark' || (useThemeStore().mode === 'system' && (!useWallpaperStore().isLightWallpaper || useThemeStore().isDark)) ? 'dark' : ''"
  >
    <WallpaperLayer />
    <div class="relative z-10 w-full max-w-md space-y-4">
      <!-- 顶部标题栏 -->
      <div class="flex items-center justify-between gap-2">
        <button
          type="button"
          class="inline-flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
          @click="router.push('/')"
        >
          <ArrowLeft class="h-3.5 w-3.5" />
          <span>返回 {{ siteStore.siteName }}</span>
        </button>
        <span class="text-[0.6875rem] font-medium text-muted-foreground">PWA 系统快捷接收</span>
      </div>

      <!-- 加载中 -->
      <Card v-if="checkingAuth" class="border-border/80">
        <CardContent class="py-12 flex flex-col items-center justify-center gap-2 text-muted-foreground">
          <Loader2 class="h-6 w-6 animate-spin" />
          <span class="text-xs">正在准备接收分享内容...</span>
        </CardContent>
      </Card>

      <!-- 未登录引导 -->
      <Card v-else-if="!authStore.isLoggedIn" class="border-border/80">
        <CardContent class="p-6 text-center space-y-4">
          <div class="size-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto">
            <LogIn class="h-5 w-5" />
          </div>
          <div class="space-y-1">
            <h1 class="text-base font-semibold">登录后即可保存分享内容</h1>
            <p class="text-xs text-muted-foreground">
              登录完成后会自动回到当前页面，已接收的链接和文本不会丢失。
            </p>
          </div>
          <div
            v-if="rawTitle || rawText || detectedUrl"
            class="rounded-lg border border-border/70 bg-muted/30 p-3 text-left text-xs space-y-1 break-all"
          >
            <div v-if="rawTitle" class="font-medium text-foreground">{{ rawTitle }}</div>
            <div v-if="detectedUrl" class="text-primary font-mono text-[0.6875rem]">{{ detectedUrl }}</div>
            <div v-if="cleanedText" class="text-muted-foreground line-clamp-3">{{ cleanedText }}</div>
          </div>
          <Button class="w-full cursor-pointer gap-1.5" @click="goLogin">
            <LogIn class="h-4 w-4" />
            <span>登录并继续保存</span>
          </Button>
        </CardContent>
      </Card>

      <!-- 保存成功态 -->
      <Card v-else-if="savedResult" class="border-border/80">
        <CardContent class="p-6 text-center space-y-4">
          <div class="size-12 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
            <CheckCircle2 class="h-6 w-6" />
          </div>
          <div class="space-y-1">
            <h1 class="text-base font-semibold">保存成功</h1>
            <p class="text-xs text-muted-foreground">{{ savedResult.message }}</p>
          </div>
          <div class="flex items-center gap-2 pt-1">
            <Button variant="outline" class="flex-1 cursor-pointer" @click="savedResult = null">
              继续存到其他模块
            </Button>
            <Button class="flex-1 cursor-pointer gap-1.5" @click="router.push(savedResult.routePath)">
              <ExternalLink class="h-3.5 w-3.5" />
              <span>立即查看</span>
            </Button>
          </div>
        </CardContent>
      </Card>

      <!-- 主保存表单 -->
      <Card v-else class="border-border/80 shadow-sm">
        <CardContent class="p-4 sm:p-5 space-y-4">
          <!-- 目标模块切换条 -->
          <div class="grid grid-cols-4 gap-1.5 rounded-lg bg-muted/60 p-1">
            <button
              v-for="tab in availableTabs"
              :key="tab.key"
              type="button"
              class="flex items-center justify-center gap-1 rounded-md py-1.5 text-xs font-medium transition-colors cursor-pointer"
              :class="mode === tab.key ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'"
              @click="mode = tab.key"
            >
              <Bookmark v-if="tab.key === 'bookmark'" class="h-3.5 w-3.5" />
              <Clipboard v-else-if="tab.key === 'clipboard'" class="h-3.5 w-3.5" />
              <FileText v-else-if="tab.key === 'note'" class="h-3.5 w-3.5" />
              <Bell v-else class="h-3.5 w-3.5" />
              <span>{{ tab.label }}</span>
            </button>
          </div>

          <!-- 1. 存入书签 -->
          <form v-if="mode === 'bookmark'" class="space-y-3" @submit.prevent="handleSave">
            <div class="space-y-1">
              <div class="flex items-center justify-between">
                <label class="text-xs font-medium text-foreground">网址</label>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-[0.6875rem] text-primary hover:underline cursor-pointer disabled:opacity-50"
                  :disabled="fetchingMeta || !form.bmUrl.trim()"
                  @click="handleFetchBookmarkMeta"
                >
                  <Loader2 v-if="fetchingMeta" class="h-3 w-3 animate-spin" />
                  <Sparkles v-else class="h-3 w-3" />
                  <span>自动补全信息</span>
                </button>
              </div>
              <Input v-model="form.bmUrl" placeholder="https://example.com" required />
            </div>

            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">标题</label>
              <Input v-model="form.bmTitle" placeholder="书签名称" />
            </div>

            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">分类</label>
              <Select v-model="form.bmCategoryId">
                <SelectTrigger class="w-full">
                  <SelectValue placeholder="未分类" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">默认（未分类）</SelectItem>
                  <SelectItem v-for="c in flatBookmarkCategoryOptions" :key="c.id" :value="c.id">
                    {{ c.label }}
                  </SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">简介（可选）</label>
              <Textarea v-model="form.bmDesc" rows="2" placeholder="一句话说明该网站用途..." />
            </div>

            <div class="flex items-center justify-between rounded-lg border border-border/70 px-3 py-2">
              <span class="text-xs text-muted-foreground">设为私密书签（仅登录后可见）</span>
              <Switch :checked="form.bmIsPrivate" @update:checked="form.bmIsPrivate = $event" />
            </div>

            <Button type="submit" class="w-full cursor-pointer" :disabled="saving">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin mr-1.5" />
              <span>保存到网址导航</span>
            </Button>
          </form>

          <!-- 2. 发送到闪传 -->
          <form v-else-if="mode === 'clipboard'" class="space-y-3" @submit.prevent="handleSave">
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">闪传内容</label>
              <Textarea v-model="form.clipContent" rows="5" placeholder="输入或编辑要跨设备同步的文本/链接..." required />
            </div>

            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">有效期</label>
              <Select v-model="form.clipTtl">
                <SelectTrigger class="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="0">永久有效</SelectItem>
                  <SelectItem value="60">1 小时后销毁</SelectItem>
                  <SelectItem value="1440">24 小时后销毁</SelectItem>
                  <SelectItem value="10080">7 天后销毁</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <Button type="submit" class="w-full cursor-pointer" :disabled="saving">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin mr-1.5" />
              <span>立即发送到云闪传</span>
            </Button>
          </form>

          <!-- 3. 存为云笔记 -->
          <form v-else-if="mode === 'note'" class="space-y-3" @submit.prevent="handleSave">
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">笔记标题</label>
              <Input v-model="form.noteTitle" placeholder="输入笔记标题" required />
            </div>

            <div class="grid grid-cols-2 gap-2.5">
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">分类</label>
                <Select v-model="form.noteCategoryId">
                  <SelectTrigger class="w-full">
                    <SelectValue placeholder="未归类" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">默认未归类</SelectItem>
                    <SelectItem v-for="c in noteCategories" :key="c.id" :value="String(c.id)">
                      {{ c.name }}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-1">
                <label class="text-xs font-medium text-foreground">标签</label>
                <Input v-model="form.noteTags" placeholder="逗号分隔" />
              </div>
            </div>

            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">正文 (Markdown)</label>
              <Textarea v-model="form.noteContent" rows="6" placeholder="笔记内容..." />
            </div>

            <Button type="submit" class="w-full cursor-pointer" :disabled="saving">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin mr-1.5" />
              <span>保存到云笔记</span>
            </Button>
          </form>

          <!-- 4. 创建待办 -->
          <form v-else class="space-y-3" @submit.prevent="handleSave">
            <div class="space-y-1">
              <label class="text-xs font-medium text-foreground">待办内容（支持自然语言时间）</label>
              <Textarea
                v-model="form.todoText"
                rows="3"
                placeholder="例如：明天上午10点回看这篇文章 https://..."
                required
              />
            </div>

            <Button type="submit" class="w-full cursor-pointer" :disabled="saving">
              <Loader2 v-if="saving" class="h-4 w-4 animate-spin mr-1.5" />
              <span>创建待办提醒</span>
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  </div>
</template>
