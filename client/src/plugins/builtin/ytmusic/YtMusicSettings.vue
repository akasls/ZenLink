<script setup lang="ts">
import { ref, computed } from 'vue';
import {
  Globe,
  KeyRound,
  Link2,
  UserSearch,
  Server,
  Loader2,
  Check,
  ArrowLeft,
} from 'lucide-vue-next';
import { Switch } from '@/components/ui/switch';
import { toast } from '@/components/ui/sonner';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { useYtMusicStore } from '@/stores/ytmusic';

const emit = defineEmits<{
  importedPlaylist: [playlistId: string];
  closeSettings: [];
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

const activeSourceText = computed(() => {
  if (music.librarySource === 'cookie') return `谷歌账号 (${music.accountTitle || 'Cookie'})`;
  if (music.librarySource === 'channel') return `公开歌单 (${music.channelTitle || music.savedChannel})`;
  return `本地收藏 (${music.favorites.length})`;
});

async function handleToggleGuestAccess(next: boolean) {
  if (savingGuestAccess.value) return;
  savingGuestAccess.value = true;
  try {
    await siteStore.saveYtMusicPublicEnabled(next);
    toast.success(next ? '已向游客开放' : '已设为仅管理员可用');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败');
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
    toast.success(`已保存 Cookie (${res.cookieCount} 条)`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存 Cookie 失败');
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
    toast.success('已清除 Cookie');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清除失败');
  } finally {
    savingCookie.value = false;
  }
}

async function handleTestCookies() {
  if (testingCookie.value) return;
  testingCookie.value = true;
  try {
    const res = await music.testCookies();
    if (res.ok) toast.success(res.message);
    else toast.warning(res.message);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '测试失败');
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
    toast.error(err?.response?.data?.error || err?.message || '导入失败');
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
    toast.success(`已同步「${res.channelTitle}」(${res.playlists.length} 个歌单)`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '同步失败，请检查用户名');
  } finally {
    bindingChannel.value = false;
  }
}

function handleUnbindChannel() {
  music.unbindChannel();
  channelInput.value = '';
  emit('unboundChannel');
  toast.success('已解绑');
}

function handleSavePipedNode() {
  const raw = pipedApiInput.value.trim();
  if (raw && !/^https:\/\//i.test(raw)) {
    toast.error('节点地址需以 https:// 开头');
    return;
  }
  music.setPipedApi(raw);
  toast.success(raw ? '已保存节点' : '已恢复默认');
}

function handleResetPipedNode() {
  pipedApiInput.value = '';
  music.setPipedApi('');
  toast.success('已清除节点');
}
</script>

<template>
  <div class="flex-1 overflow-y-auto px-4 sm:px-6 py-4 sm:py-5">
    <div class="max-w-2xl mx-auto space-y-3 pb-3">
      <!-- Compact Header -->
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            class="size-7 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white/75 hover:text-white shrink-0 cursor-pointer transition-colors"
            title="返回"
            aria-label="返回"
            @click="emit('closeSettings')"
          >
            <ArrowLeft class="size-3.5" />
          </button>
          <h3 class="text-sm font-semibold text-white m-0">设置</h3>
        </div>
        <span class="px-2.5 py-1 rounded-full bg-[#fa2d48]/15 text-[#ff6478] text-[11px] font-medium truncate">
          收藏源：{{ activeSourceText }}
        </span>
      </div>

      <!-- 1. 谷歌 Cookie 登录 -->
      <div class="rounded-2xl bg-white/[0.035] ring-1 ring-white/[0.07] p-4 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <KeyRound class="size-3.5 text-[#ff6478] shrink-0" />
            <span class="text-xs font-medium text-white">谷歌 Cookie</span>
          </div>
          <span
            class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0"
            :class="
              music.cookieConfigured
                ? 'bg-emerald-400/15 text-emerald-300'
                : 'bg-white/[0.07] text-white/50'
            "
          >
            {{ music.cookieConfigured ? `已登录 · ${music.cookieCount}` : '未登录' }}
          </span>
        </div>

        <div v-if="!authStore.isLoggedIn" class="text-[11px] text-white/45">
          请先登录管理员账户后再配置 Cookie
        </div>

        <template v-else>
          <textarea
            v-model="cookieInput"
            rows="2"
            placeholder="粘贴 cookies.txt 或 Cookie 请求头（用于同步个人歌单与原版音源）"
            class="w-full rounded-xl bg-black/25 ring-1 ring-white/[0.08] focus:ring-[#fa2d48]/60 px-3 py-2 text-xs font-mono text-white placeholder:text-white/30 outline-none resize-y transition-colors"
          />
          <div class="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              class="h-7 px-3.5 rounded-lg bg-[#fa2d48] hover:bg-[#ff3b56] text-xs text-white font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
              :disabled="savingCookie || !cookieInput.trim()"
              @click="handleSaveCookies"
            >
              <Loader2 v-if="savingCookie" class="size-3 animate-spin" />
              <span>{{ music.cookieConfigured ? '更新' : '保存' }}</span>
            </button>
            <button
              type="button"
              class="h-7 px-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/80 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40 transition-colors"
              :disabled="testingCookie"
              @click="handleTestCookies"
            >
              <Loader2 v-if="testingCookie" class="size-3 animate-spin" />
              <span>{{ testingCookie ? '测试中' : '测试解析' }}</span>
            </button>
            <button
              v-if="music.cookieConfigured"
              type="button"
              class="h-7 px-3 rounded-lg bg-white/[0.05] hover:bg-rose-500/20 text-xs text-rose-300 cursor-pointer disabled:opacity-40 transition-colors"
              :disabled="savingCookie"
              @click="handleClearCookies"
            >
              清除
            </button>
          </div>
        </template>
      </div>

      <!-- 2. 绑定用户名（公开歌单） -->
      <div class="rounded-2xl bg-white/[0.035] ring-1 ring-white/[0.07] p-4 space-y-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <UserSearch class="size-3.5 text-white/70 shrink-0" />
            <span class="text-xs font-medium text-white">YouTube 用户名</span>
          </div>
          <span
            v-if="music.savedChannel"
            class="px-2 py-0.5 rounded-full text-[10px] font-medium shrink-0 bg-emerald-400/15 text-emerald-300"
          >
            {{ music.channelTitle || music.savedChannel }} · {{ music.channelPlaylists.length }}
          </span>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <input
            v-model="channelInput"
            type="text"
            placeholder="@handle、用户名或频道链接（未设 Cookie 时显示公开歌单）"
            class="flex-1 min-w-[180px] h-8 px-3 rounded-xl bg-black/25 ring-1 ring-white/[0.08] focus:ring-[#fa2d48]/60 text-xs text-white placeholder:text-white/30 outline-none transition-colors"
            @keyup.enter="handleBindChannel"
          />
          <button
            type="button"
            class="h-8 px-3.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.18] text-xs text-white font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
            :disabled="bindingChannel || !channelInput.trim()"
            @click="handleBindChannel"
          >
            <Loader2 v-if="bindingChannel" class="size-3 animate-spin" />
            <Check v-else class="size-3" />
            <span>同步</span>
          </button>
          <button
            v-if="music.savedChannel"
            type="button"
            class="h-8 px-3 rounded-xl bg-white/[0.05] hover:bg-rose-500/20 text-xs text-rose-300 shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
            :disabled="bindingChannel"
            @click="handleUnbindChannel"
          >
            解绑
          </button>
        </div>
      </div>

      <!-- 3. 导入歌单链接 -->
      <div class="rounded-2xl bg-white/[0.035] ring-1 ring-white/[0.07] p-4 space-y-2.5">
        <div class="flex items-center gap-2">
          <Link2 class="size-3.5 text-white/70 shrink-0" />
          <span class="text-xs font-medium text-white">导入歌单链接</span>
        </div>
        <div class="flex items-center gap-2 flex-wrap">
          <input
            v-model="playlistUrlInput"
            type="text"
            placeholder="https://music.youtube.com/playlist?list=..."
            class="flex-1 min-w-[180px] h-8 px-3 rounded-xl bg-black/25 ring-1 ring-white/[0.08] focus:ring-[#fa2d48]/60 text-xs text-white placeholder:text-white/30 outline-none transition-colors"
            @keyup.enter="handleImportPlaylist"
          />
          <button
            type="button"
            class="h-8 px-3.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.18] text-xs text-white font-medium inline-flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-40 transition-colors"
            :disabled="importing || !playlistUrlInput.trim()"
            @click="handleImportPlaylist"
          >
            <Loader2 v-if="importing" class="size-3 animate-spin" />
            <span>导入</span>
          </button>
        </div>
      </div>

      <!-- 4. 备用解析节点 & 游客权限 -->
      <div class="rounded-2xl bg-white/[0.035] ring-1 ring-white/[0.07] divide-y divide-white/[0.06]">
        <div class="p-4 space-y-2.5">
          <div class="flex items-center gap-2">
            <Server class="size-3.5 text-white/70 shrink-0" />
            <span class="text-xs font-medium text-white">备用 Piped 节点</span>
          </div>
          <div class="flex items-center gap-2 flex-wrap">
            <input
              v-model="pipedApiInput"
              type="text"
              placeholder="https://api.piped.private.coffee（选填）"
              class="flex-1 min-w-[180px] h-8 px-3 rounded-xl bg-black/25 ring-1 ring-white/[0.08] focus:ring-[#fa2d48]/60 text-xs font-mono text-white placeholder:text-white/30 outline-none transition-colors"
              @keyup.enter="handleSavePipedNode"
            />
            <button
              type="button"
              class="h-8 px-3.5 rounded-xl bg-white/[0.1] hover:bg-white/[0.18] text-xs text-white cursor-pointer transition-colors"
              @click="handleSavePipedNode"
            >
              保存
            </button>
            <button
              v-if="music.pipedApi || pipedApiInput"
              type="button"
              class="h-8 px-3 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] text-xs text-white/65 cursor-pointer transition-colors"
              @click="handleResetPipedNode"
            >
              清除
            </button>
          </div>
        </div>

        <div v-if="authStore.isLoggedIn" class="px-4 py-3 flex items-center justify-between gap-3">
          <div class="flex items-center gap-2 min-w-0">
            <Globe class="size-3.5 text-white/70 shrink-0" />
            <span class="text-xs font-medium text-white">允许游客使用</span>
          </div>
          <Switch
            :model-value="siteStore.ytmusicPublicEnabled"
            :disabled="savingGuestAccess"
            aria-label="允许游客使用 YouTube Music"
            @update:model-value="(v: boolean) => handleToggleGuestAccess(Boolean(v))"
          />
        </div>
      </div>
    </div>
  </div>
</template>
