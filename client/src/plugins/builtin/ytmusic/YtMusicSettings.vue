<script setup lang="ts">
import { ref } from 'vue';
import {
  Globe,
  KeyRound,
  Link2,
  UserSearch,
  Server,
  Loader2,
  Check,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { useYtMusicStore, type YtChannelPlaylistSummary } from '@/stores/ytmusic';

const emit = defineEmits<{
  importedPlaylist: [playlistId: string];
  selectChannelPlaylist: [item: YtChannelPlaylistSummary];
  unboundChannel: [];
}>();

const authStore = useAuthStore();
const siteStore = useSiteStore();
const music = useYtMusicStore();

const savingGuestAccess = ref(false);
const cookieInput = ref('');
const savingCookie = ref(false);
const testingCookie = ref(false);
const playlistUrlInput = ref('');
const importing = ref(false);
const channelInput = ref(music.savedChannel || '');
const bindingChannel = ref(false);
const pipedApiInput = ref(music.pipedApi || '');

async function handleToggleGuestAccess(next: boolean) {
  if (savingGuestAccess.value) return;
  savingGuestAccess.value = true;
  try {
    await siteStore.saveYtMusicPublicEnabled(next);
    toast.success(next ? '已向游客开放 YouTube Music' : '已关闭游客访问，仅管理员可用');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存访客权限设置失败');
  } finally {
    savingGuestAccess.value = false;
  }
}

async function handleSaveCookies() {
  const raw = cookieInput.value.trim();
  if (!raw || savingCookie.value) return;
  savingCookie.value = true;
  try {
    const res = await music.saveCookies(raw);
    cookieInput.value = '';
    toast.success(`已加密保存 YouTube Cookie (${res.cookieCount} 条)`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存 Cookie 失败，请确认已登录管理员账户');
  } finally {
    savingCookie.value = false;
  }
}

async function handleClearCookies() {
  if (savingCookie.value) return;
  savingCookie.value = true;
  try {
    await music.clearCookies();
    cookieInput.value = '';
    toast.success('已清除 YouTube Cookie');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清除 Cookie 失败');
  } finally {
    savingCookie.value = false;
  }
}

async function handleTestCookies() {
  if (testingCookie.value) return;
  testingCookie.value = true;
  try {
    const res = await music.testCookies();
    if (res.ok) {
      toast.success(res.message);
    } else {
      toast.warning(res.message);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '连通性测试失败');
  } finally {
    testingCookie.value = false;
  }
}

async function handleImportPlaylist() {
  const url = playlistUrlInput.value.trim();
  if (!url || importing.value) return;
  importing.value = true;
  try {
    const pl = await music.importPlaylistByUrl(url);
    playlistUrlInput.value = '';
    emit('importedPlaylist', pl.id);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '导入歌单失败');
  } finally {
    importing.value = false;
  }
}

async function handleBindChannel() {
  const ch = channelInput.value.trim();
  if (!ch || bindingChannel.value) return;
  bindingChannel.value = true;
  try {
    const res = await music.bindChannel(ch);
    toast.success(`已绑定「${res.channelTitle}」，顶部栏已自动加载 ${res.playlists.length} 个歌单`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '绑定用户歌单失败，请检查用户名或频道链接');
  } finally {
    bindingChannel.value = false;
  }
}

function handleUnbindChannel() {
  music.unbindChannel();
  channelInput.value = '';
  emit('unboundChannel');
  toast.success('已解除用户绑定');
}

function handleSavePipedNode() {
  const raw = pipedApiInput.value.trim();
  if (raw && !/^https:\/\//i.test(raw)) {
    toast.error('自定义音频节点必须以 https:// 开头');
    return;
  }
  music.setPipedApi(raw);
  toast.success(raw ? '已保存自定义 Piped 音频节点' : '已恢复默认解析策略');
}

function handleResetPipedNode() {
  pipedApiInput.value = '';
  music.setPipedApi('');
  toast.success('已清除自定义节点');
}
</script>

<template>
  <div class="flex-1 overflow-y-auto p-4 sm:p-6">
    <div class="max-w-3xl mx-auto space-y-5">
      <div>
        <h3 class="text-sm font-semibold text-foreground m-0">YouTube Music 设置</h3>
        <p class="text-xs text-muted-foreground m-0 mt-0.5">
          绑定 YouTube / YouTube Music 用户自动在顶部栏展示歌单、导入歌单链接，以及配置播放引擎、访客权限与解析节点
        </p>
      </div>

      <!-- 访客访问权限开关（仅管理员可见） -->
      <div
        v-if="authStore.isLoggedIn"
        class="rounded-2xl border p-4 flex items-center justify-between gap-3"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <Globe class="size-4 text-sky-500 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold text-foreground">开放给游客使用</div>
            <div class="text-[11px] text-muted-foreground">
              关闭后未登录访客将无法打开 YouTube Music 或调用音乐搜索/播放接口，仅管理员登录后可用
            </div>
          </div>
        </div>
        <Switch
          :model-value="siteStore.ytmusicPublicEnabled"
          :disabled="savingGuestAccess"
          aria-label="开放 YouTube Music 给游客"
          @update:model-value="handleToggleGuestAccess"
        />
      </div>

      <!-- YouTube Cookie 登录（纯音频无广告播放） -->
      <div
        class="rounded-2xl border p-4 space-y-3"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 min-w-0">
            <KeyRound class="size-4 text-amber-500 shrink-0" />
            <div class="min-w-0">
              <div class="text-xs font-semibold text-foreground">YouTube Cookie 登录</div>
              <div class="text-[11px] text-muted-foreground">
                纯音频直连无广告播放（不显示视频画面）。粘贴浏览器导出的 Netscape cookies.txt 或 Cookie 请求头，服务端 AES-256 加密保存
              </div>
            </div>
          </div>
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0"
            :class="
              music.cookieConfigured
                ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                : 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
            "
          >
            {{ music.cookieConfigured ? `已登录 (${music.cookieCount} 条 Cookie)` : '未登录' }}
          </span>
        </div>

        <div v-if="!authStore.isLoggedIn" class="text-[11px] text-amber-600 dark:text-amber-400 bg-amber-500/10 rounded-xl px-3 py-2">
          请先登录 ZenLink 管理员账户，再保存或清除 YouTube Cookie。
        </div>

        <template v-else>
          <textarea
            v-model="cookieInput"
            rows="3"
            placeholder="粘贴 Netscape cookies.txt 全文，或从浏览器 F12 复制 YouTube 请求头中的 Cookie 字符串..."
            class="w-full rounded-xl border bg-background/60 px-3 py-2 text-xs font-mono text-foreground placeholder:text-muted-foreground/70 outline-none focus:border-primary resize-y"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          />
          <div class="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              class="h-8 px-3 text-xs gap-1.5 cursor-pointer"
              :disabled="savingCookie || !cookieInput.trim()"
              @click="handleSaveCookies"
            >
              <Loader2 v-if="savingCookie" class="size-3.5 animate-spin" />
              <span>{{ music.cookieConfigured ? '更新 Cookie' : '保存 Cookie' }}</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              class="h-8 px-3 text-xs gap-1.5 cursor-pointer"
              :disabled="testingCookie"
              @click="handleTestCookies"
            >
              <Loader2 v-if="testingCookie" class="size-3.5 animate-spin" />
              <span>{{ testingCookie ? '测试中...' : '测试音频解析' }}</span>
            </Button>
            <Button
              v-if="music.cookieConfigured"
              size="sm"
              variant="outline"
              class="h-8 px-3 text-xs text-destructive hover:text-destructive cursor-pointer"
              :disabled="savingCookie"
              @click="handleClearCookies"
            >
              清除 Cookie
            </Button>
          </div>
        </template>
      </div>

      <!-- 导入歌单 / 单曲 URL -->
      <div
        class="rounded-2xl border p-4 space-y-3"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2">
          <Link2 class="size-4 text-rose-500 shrink-0" />
          <div>
            <div class="text-xs font-semibold text-foreground">导入歌单或单曲 URL</div>
            <div class="text-[11px] text-muted-foreground">
              粘贴任意公开的 YouTube / YouTube Music 歌单或单曲链接，自动解析并加入顶部栏歌单
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <Input
            v-model="playlistUrlInput"
            placeholder="https://music.youtube.com/playlist?list=... 或单曲链接"
            class="flex-1 min-w-[200px] h-8 text-xs"
            @keyup.enter="handleImportPlaylist"
          />
          <Button
            size="sm"
            class="h-8 px-3 text-xs whitespace-nowrap shrink-0 cursor-pointer"
            :disabled="importing || !playlistUrlInput.trim()"
            @click="handleImportPlaylist"
          >
            <Loader2 v-if="importing" class="size-3.5 mr-1 animate-spin" />
            <span>{{ importing ? '解析中...' : '导入歌单' }}</span>
          </Button>
        </div>
      </div>

      <!-- 绑定 YouTube / YouTube Music 用户 -->
      <div
        class="rounded-2xl border p-4 space-y-3"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 min-w-0">
            <UserSearch class="size-4 text-primary shrink-0" />
            <div class="min-w-0">
              <div class="text-xs font-semibold text-foreground">绑定 YouTube / YouTube Music 用户</div>
              <div class="text-[11px] text-muted-foreground">
                填入用户名（如 LofiGirl、@LofiGirl）、频道 ID（UC...）或频道主页链接，保存后自动在顶部栏持续展示该用户的公开歌单
              </div>
            </div>
          </div>
          <span
            v-if="music.savedChannel"
            class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
          >
            已绑定 · {{ music.channelPlaylists.length }} 个歌单
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <Input
            v-model="channelInput"
            placeholder="例如：@LofiGirl、LofiGirl 或 https://music.youtube.com/channel/UC..."
            class="flex-1 min-w-[200px] h-8 text-xs"
            @keyup.enter="handleBindChannel"
          />
          <Button
            size="sm"
            class="h-8 px-3 text-xs gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            :disabled="bindingChannel || !channelInput.trim()"
            @click="handleBindChannel"
          >
            <Loader2 v-if="bindingChannel" class="size-3.5 animate-spin" />
            <Check v-else class="size-3.5" />
            <span>{{ bindingChannel ? '同步中...' : '保存并绑定' }}</span>
          </Button>
          <Button
            v-if="music.savedChannel"
            size="sm"
            variant="outline"
            class="h-8 px-2.5 text-xs text-destructive hover:text-destructive whitespace-nowrap shrink-0 cursor-pointer"
            :disabled="bindingChannel"
            @click="handleUnbindChannel"
          >
            解除绑定
          </Button>
        </div>

        <div
          v-if="music.savedChannel && music.channelPlaylists.length > 0"
          class="rounded-xl bg-foreground/[0.04] px-3 py-2 text-[11px] text-muted-foreground flex items-center justify-between gap-2 flex-wrap"
        >
          <span>
            已将「<strong class="text-foreground">{{ music.channelTitle || music.savedChannel }}</strong>」的 {{ music.channelPlaylists.length }} 个公开歌单固定到顶部栏，点击即可直接播放。
          </span>
          <button
            type="button"
            class="text-primary hover:underline font-medium shrink-0 cursor-pointer"
            @click="emit('selectChannelPlaylist', music.channelPlaylists[0])"
          >
            立即查看 →
          </button>
        </div>
      </div>

      <!-- 自定义 Piped 解析节点（选填备用） -->
      <div
        class="rounded-2xl border p-4 space-y-3"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-2">
          <Server class="size-4 text-primary shrink-0" />
          <div>
            <div class="text-xs font-semibold text-foreground">自定义 Piped 解析节点（选填备用）</div>
            <div class="text-[11px] text-muted-foreground">
              当服务端未安装 yt-dlp 时，可通过自建或可用的 Piped API 节点解析无广告音频流
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2 pt-1">
          <Input
            v-model="pipedApiInput"
            placeholder="自定义 Piped API 节点（选填，如 https://api.piped.private.coffee）"
            class="flex-1 min-w-[220px] h-8 text-xs font-mono"
            @keyup.enter="handleSavePipedNode"
          />
          <Button size="sm" class="h-8 px-3 text-xs cursor-pointer" @click="handleSavePipedNode">
            保存节点
          </Button>
          <Button
            v-if="music.pipedApi || pipedApiInput"
            size="sm"
            variant="outline"
            class="h-8 px-2.5 text-xs cursor-pointer"
            @click="handleResetPipedNode"
          >
            清除
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
