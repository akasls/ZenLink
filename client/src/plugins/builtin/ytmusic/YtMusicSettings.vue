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
  Heart,
} from 'lucide-vue-next';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { useYtMusicStore } from '@/stores/ytmusic';

const emit = defineEmits<{
  importedPlaylist: [playlistId: string];
  openLibrary: [];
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
    toast.success(`已加密保存谷歌 Cookie (${res.cookieCount} 条)，正在同步账号歌单`);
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
    toast.success('已清除谷歌 Cookie，收藏已自动切换回备选来源');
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
    toast.success(`已绑定「${res.channelTitle}」(${res.playlists.length} 个公开歌单)`);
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
  <div class="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
    <div class="max-w-3xl mx-auto space-y-4 pb-3">
      <div class="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 class="text-sm font-semibold text-white m-0">音乐设置</h3>
          <p class="text-xs text-white/45 m-0 mt-0.5">
            收藏页自动按优先级展示：谷歌 Cookie 账号歌单 &gt; 绑定用户名公开歌单 &gt; 本地收藏
          </p>
        </div>
        <button
          type="button"
          class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/85 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
          @click="emit('openLibrary')"
        >
          <Heart class="size-3 text-rose-400" />
          <span>前往收藏页</span>
        </button>
      </div>

      <!-- Current 3-Tier Library Source Status Strip -->
      <div class="grid grid-cols-3 gap-2">
        <div
          class="rounded-xl px-3 py-2.5 ring-1 transition-colors"
          :class="
            music.librarySource === 'cookie'
              ? 'bg-white text-zinc-950 ring-white'
              : 'bg-white/[0.04] text-white/60 ring-white/[0.08]'
          "
        >
          <div class="text-[10px] font-mono opacity-70">优先级 1</div>
          <div class="text-xs font-semibold truncate mt-0.5">谷歌 Cookie 歌单</div>
          <div class="text-[10px] truncate mt-0.5 opacity-75">
            {{ music.librarySource === 'cookie' ? '当前生效' : music.cookieConfigured ? '需管理员登录' : '未配置' }}
          </div>
        </div>
        <div
          class="rounded-xl px-3 py-2.5 ring-1 transition-colors"
          :class="
            music.librarySource === 'channel'
              ? 'bg-white text-zinc-950 ring-white'
              : 'bg-white/[0.04] text-white/60 ring-white/[0.08]'
          "
        >
          <div class="text-[10px] font-mono opacity-70">优先级 2</div>
          <div class="text-xs font-semibold truncate mt-0.5">用户名公开歌单</div>
          <div class="text-[10px] truncate mt-0.5 opacity-75">
            {{ music.librarySource === 'channel' ? '当前生效' : music.savedChannel ? '已配置备用' : '未配置' }}
          </div>
        </div>
        <div
          class="rounded-xl px-3 py-2.5 ring-1 transition-colors"
          :class="
            music.librarySource === 'local'
              ? 'bg-white text-zinc-950 ring-white'
              : 'bg-white/[0.04] text-white/60 ring-white/[0.08]'
          "
        >
          <div class="text-[10px] font-mono opacity-70">优先级 3</div>
          <div class="text-xs font-semibold truncate mt-0.5">本地收藏</div>
          <div class="text-[10px] truncate mt-0.5 opacity-75">
            {{ music.librarySource === 'local' ? `当前生效 (${music.favorites.length} 首)` : `${music.favorites.length} 首已收藏` }}
          </div>
        </div>
      </div>

      <!-- 访客访问权限开关（仅管理员可见） -->
      <div
        v-if="authStore.isLoggedIn"
        class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3.5 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <Globe class="size-4 text-white/70 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-medium text-white">开放给游客使用</div>
            <div class="text-[11px] text-white/45 mt-0.5">
              关闭后未登录访客无法打开 YouTube Music 或调用音乐接口；个人 Cookie 账号歌单始终仅管理员可见
            </div>
          </div>
        </div>
        <Switch
          :model-value="siteStore.ytmusicPublicEnabled"
          :disabled="savingGuestAccess"
          aria-label="开放 YouTube Music 给游客"
          @update:model-value="(v: boolean) => handleToggleGuestAccess(Boolean(v))"
        />
      </div>

      <!-- 1. 谷歌 / YouTube Cookie 登录 -->
      <div class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 min-w-0">
            <KeyRound class="size-4 text-amber-300 shrink-0" />
            <div class="min-w-0">
              <div class="text-xs font-medium text-white">谷歌 / YouTube Cookie 登录</div>
              <div class="text-[11px] text-white/45 mt-0.5">
                配置后在「收藏」自动同步该谷歌账号的个人歌单与喜欢的音乐，并启用原版无广告音频流（AES-256 加密存储）
              </div>
            </div>
          </div>
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0"
            :class="
              music.cookieConfigured
                ? 'bg-emerald-400/15 text-emerald-300'
                : 'bg-white/[0.08] text-white/60'
            "
          >
            {{ music.cookieConfigured ? `已登录 (${music.cookieCount} 条)` : '未登录' }}
          </span>
        </div>

        <div v-if="!authStore.isLoggedIn" class="text-[11px] text-amber-300/90 bg-amber-400/10 rounded-lg px-3 py-2">
          请先登录 ZenLink 管理员账户，再保存或管理谷歌 Cookie。
        </div>

        <template v-else>
          <textarea
            v-model="cookieInput"
            rows="3"
            placeholder="粘贴 Netscape cookies.txt 全文，或从浏览器 F12 复制 YouTube Music 请求头中的 Cookie 字符串..."
            class="w-full rounded-lg bg-white/[0.06] ring-1 ring-white/[0.08] focus:ring-white/25 px-3 py-2 text-xs font-mono text-white placeholder:text-white/35 outline-none resize-y transition-colors"
          />
          <div class="flex flex-wrap items-center gap-2">
            <button
              type="button"
              class="h-8 px-3.5 rounded-lg bg-white text-zinc-950 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-white/90 disabled:opacity-45 transition-colors"
              :disabled="savingCookie || !cookieInput.trim()"
              @click="handleSaveCookies"
            >
              <Loader2 v-if="savingCookie" class="size-3.5 animate-spin" />
              <span>{{ music.cookieConfigured ? '更新 Cookie' : '保存 Cookie' }}</span>
            </button>
            <button
              type="button"
              class="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs text-white/85 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-45 transition-colors"
              :disabled="testingCookie"
              @click="handleTestCookies"
            >
              <Loader2 v-if="testingCookie" class="size-3.5 animate-spin" />
              <span>{{ testingCookie ? '测试中...' : '测试音频解析' }}</span>
            </button>
            <button
              v-if="music.cookieConfigured"
              type="button"
              class="h-8 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-300 cursor-pointer disabled:opacity-45 transition-colors"
              :disabled="savingCookie"
              @click="handleClearCookies"
            >
              清除 Cookie
            </button>
          </div>
        </template>
      </div>

      <!-- 2. 绑定 YouTube 用户名 / 频道（未设 Cookie 时作为收藏歌单来源） -->
      <div class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-4 space-y-3">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div class="flex items-center gap-2 min-w-0">
            <UserSearch class="size-4 text-white/75 shrink-0" />
            <div class="min-w-0">
              <div class="text-xs font-medium text-white">绑定 YouTube 用户名（公开歌单）</div>
              <div class="text-[11px] text-white/45 mt-0.5">
                未设置谷歌 Cookie 时，自动在「收藏」展示该账号的公开歌单（支持 @handle、用户名或频道链接）
              </div>
            </div>
          </div>
          <span
            v-if="music.savedChannel"
            class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-emerald-400/15 text-emerald-300"
          >
            {{ music.channelTitle || music.savedChannel }} · {{ music.channelPlaylists.length }} 个歌单
          </span>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="channelInput"
            type="text"
            placeholder="例如：@LofiGirl、LofiGirl 或 https://music.youtube.com/channel/UC..."
            class="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-white/[0.07] text-xs text-white placeholder:text-white/35 outline-none focus:bg-white/[0.11] transition-colors"
            @keyup.enter="handleBindChannel"
          />
          <button
            type="button"
            class="h-8 px-3.5 rounded-lg bg-white text-zinc-950 text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer hover:bg-white/90 disabled:opacity-45 transition-colors"
            :disabled="bindingChannel || !channelInput.trim()"
            @click="handleBindChannel"
          >
            <Loader2 v-if="bindingChannel" class="size-3.5 animate-spin" />
            <Check v-else class="size-3.5" />
            <span>{{ bindingChannel ? '同步中...' : '保存并同步' }}</span>
          </button>
          <button
            v-if="music.savedChannel"
            type="button"
            class="h-8 px-3 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-xs text-rose-300 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-45 transition-colors"
            :disabled="bindingChannel"
            @click="handleUnbindChannel"
          >
            解除绑定
          </button>
        </div>
      </div>

      <!-- 3. 导入歌单 / 单曲 URL -->
      <div class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-4 space-y-3">
        <div class="flex items-center gap-2">
          <Link2 class="size-4 text-rose-400 shrink-0" />
          <div>
            <div class="text-xs font-medium text-white">导入歌单或单曲链接</div>
            <div class="text-[11px] text-white/45 mt-0.5">
              粘贴公开的 YouTube / YouTube Music 歌单或单曲 URL，解析后保存在「收藏」页底部
            </div>
          </div>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="playlistUrlInput"
            type="text"
            placeholder="https://music.youtube.com/playlist?list=... 或单曲链接"
            class="flex-1 min-w-[200px] h-8 px-3 rounded-lg bg-white/[0.07] text-xs text-white placeholder:text-white/35 outline-none focus:bg-white/[0.11] transition-colors"
            @keyup.enter="handleImportPlaylist"
          />
          <button
            type="button"
            class="h-8 px-3.5 rounded-lg bg-white text-zinc-950 text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer hover:bg-white/90 disabled:opacity-45 transition-colors"
            :disabled="importing || !playlistUrlInput.trim()"
            @click="handleImportPlaylist"
          >
            <Loader2 v-if="importing" class="size-3.5 animate-spin" />
            <span>{{ importing ? '解析中...' : '导入歌单' }}</span>
          </button>
        </div>
      </div>

      <!-- 4. 自定义 Piped 解析节点（选填备用） -->
      <div class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-4 space-y-3">
        <div class="flex items-center gap-2">
          <Server class="size-4 text-white/65 shrink-0" />
          <div>
            <div class="text-xs font-medium text-white">自定义 Piped 解析节点（选填）</div>
            <div class="text-[11px] text-white/45 mt-0.5">
              当服务端未安装 yt-dlp 时，可填写自建或可用的 Piped API 节点作为音频流解析备用
            </div>
          </div>
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <input
            v-model="pipedApiInput"
            type="text"
            placeholder="https://api.piped.private.coffee"
            class="flex-1 min-w-[220px] h-8 px-3 rounded-lg bg-white/[0.07] text-xs font-mono text-white placeholder:text-white/35 outline-none focus:bg-white/[0.11] transition-colors"
            @keyup.enter="handleSavePipedNode"
          />
          <button
            type="button"
            class="h-8 px-3.5 rounded-lg bg-white/[0.1] hover:bg-white/[0.18] text-xs text-white cursor-pointer transition-colors"
            @click="handleSavePipedNode"
          >
            保存节点
          </button>
          <button
            v-if="music.pipedApi || pipedApiInput"
            type="button"
            class="h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs text-white/70 cursor-pointer transition-colors"
            @click="handleResetPipedNode"
          >
            清除
          </button>
        </div>
      </div>
    </div>
  </div>
</template>
