<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, RouterLink } from 'vue-router';
import {
  Globe,
  ExternalLink,
  Copy,
  Check,
  Loader2,
  ArrowLeft,
  Mail,
  UserRound,
} from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';
import { profileApi, type PublicProfileResponse, type PublicProfileTheme } from '@/api';
import { toSafeExternalUrl } from '@/utils/safe-url';
import { getAvatarChar, getAvatarColor } from '@/utils/avatar';

const route = useRoute();
const loading = ref(true);
const notFound = ref(false);
const data = ref<PublicProfileResponse | null>(null);
const activeCategoryId = ref<number | 'all'>('all');
const copied = ref(false);
const imgErrors = ref<Record<number, boolean>>({});
const avatarError = ref(false);

const slug = computed(() => String(route.params.slug || '').trim().toLowerCase());

async function loadProfile() {
  loading.value = true;
  notFound.value = false;
  avatarError.value = false;
  imgErrors.value = {};
  activeCategoryId.value = 'all';
  try {
    const res = await profileApi.getPublic(slug.value);
    data.value = res.data;
  } catch {
    data.value = null;
    notFound.value = true;
  } finally {
    loading.value = false;
  }
}

watch(slug, loadProfile);
onMounted(loadProfile);

const theme = computed<PublicProfileTheme>(() => {
  const t = data.value?.profile.theme;
  return t === 'minimal' || t === 'gradient' || t === 'aurora' ? t : 'glass';
});

const rootThemeClass = computed(() => {
  switch (theme.value) {
    case 'minimal':
      return 'bg-zinc-50 dark:bg-zinc-950 text-zinc-900 dark:text-zinc-100';
    case 'gradient':
      return 'bg-gradient-to-br from-slate-900 via-indigo-950 to-sky-900 text-white';
    case 'aurora':
      return 'bg-gradient-to-br from-emerald-950 via-teal-950 to-slate-950 text-white';
    case 'glass':
    default:
      return 'bg-gradient-to-br from-zinc-900 via-slate-900 to-zinc-800 text-white';
  }
});

const cardThemeClass = computed(() => {
  if (theme.value === 'minimal') {
    return 'bg-white dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 shadow-xs';
  }
  return 'bg-white/[0.08] border-white/[0.14] hover:bg-white/[0.14] backdrop-blur-xl';
});

const pillActiveClass = computed(() => {
  if (theme.value === 'minimal') return 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900';
  return 'bg-white text-zinc-950';
});

const pillIdleClass = computed(() => {
  if (theme.value === 'minimal') {
    return 'bg-zinc-200/70 text-zinc-700 hover:bg-zinc-200 dark:bg-zinc-800 dark:text-zinc-300';
  }
  return 'bg-white/[0.1] text-white/80 hover:bg-white/[0.18]';
});

function safeSocialHref(raw: string): string | null {
  const s = String(raw || '').trim();
  if (/[\x00-\x1f\x7f"'<>\\\s]/.test(s)) return null;
  if (/^mailto:[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/i.test(s)) return s;
  return toSafeExternalUrl(s, false) || null;
}

const safeSocialLinks = computed(() =>
  (data.value?.profile.social_links || [])
    .map((l) => ({ ...l, href: safeSocialHref(l.url) }))
    .filter((l): l is { label: string; url: string; icon: string; href: string } => Boolean(l.href))
);

const filteredBookmarks = computed(() => {
  const list = data.value?.bookmarks || [];
  if (activeCategoryId.value === 'all') return list;
  return list.filter((b) => Number(b.category_id) === activeCategoryId.value);
});

function bookmarkHref(raw: string): string {
  return toSafeExternalUrl(raw, false) || '#';
}

function formatHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

async function copyProfileUrl() {
  try {
    await navigator.clipboard.writeText(window.location.href);
    copied.value = true;
    toast.success('已复制主页链接');
    setTimeout(() => {
      copied.value = false;
    }, 1800);
  } catch {
    toast.error('复制失败，请手动复制地址栏链接');
  }
}
</script>

<template>
  <div class="min-h-screen min-h-dvh w-full transition-colors" :class="rootThemeClass">
    <div class="max-w-4xl 2k:max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
      <!-- Top bar -->
      <div class="flex items-center justify-between gap-3 mb-8">
        <RouterLink
          to="/"
          class="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full transition-colors"
          :class="pillIdleClass"
        >
          <ArrowLeft class="size-3.5" />
          <span>返回首页</span>
        </RouterLink>

        <button
          v-if="!loading && !notFound"
          type="button"
          class="inline-flex items-center gap-1.5 text-xs font-medium px-3 py-1.5 rounded-full transition-colors cursor-pointer"
          :class="pillIdleClass"
          @click="copyProfileUrl"
        >
          <Check v-if="copied" class="size-3.5" />
          <Copy v-else class="size-3.5" />
          <span>{{ copied ? '已复制' : '复制主页链接' }}</span>
        </button>
      </div>

      <!-- Loading -->
      <div v-if="loading" class="py-24 flex flex-col items-center justify-center gap-3 opacity-80">
        <Loader2 class="size-6 animate-spin" />
        <span class="text-sm">正在加载主页...</span>
      </div>

      <!-- Not Found -->
      <div v-else-if="notFound || !data" class="py-24 flex flex-col items-center justify-center text-center gap-4">
        <div class="size-14 rounded-2xl border flex items-center justify-center opacity-70" :class="cardThemeClass">
          <UserRound class="size-7" />
        </div>
        <div class="space-y-1">
          <h1 class="text-xl font-bold">主页不存在</h1>
          <p class="text-sm opacity-70">该公开主页未开启、已禁用或链接有误。</p>
        </div>
        <RouterLink
          to="/"
          class="mt-2 inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-semibold transition-opacity hover:opacity-90"
          :class="pillActiveClass"
        >
          返回 ZenLink 首页
        </RouterLink>
      </div>

      <!-- Profile Content -->
      <div v-else class="space-y-8">
        <!-- Hero -->
        <section class="flex flex-col items-center text-center space-y-4">
          <div class="size-24 sm:size-28 rounded-full overflow-hidden border-2 border-white/25 shadow-xl flex items-center justify-center">
            <img
              v-if="data.profile.avatar_url && !avatarError"
              :src="data.profile.avatar_url"
              :alt="data.profile.display_name"
              referrerpolicy="no-referrer"
              class="w-full h-full object-cover"
              @error="avatarError = true"
            />
            <span
              v-else
              class="w-full h-full flex items-center justify-center text-3xl font-bold text-white"
              :style="{ backgroundColor: getAvatarColor(data.profile.display_name || data.profile.slug) }"
            >
              {{ getAvatarChar(data.profile.display_name, data.profile.slug) }}
            </span>
          </div>

          <div class="space-y-1.5 max-w-xl">
            <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">
              {{ data.profile.display_name || data.profile.slug }}
            </h1>
            <p class="text-xs font-mono opacity-60">@{{ data.profile.slug }}</p>
            <p v-if="data.profile.bio" class="text-sm sm:text-base opacity-80 leading-relaxed pt-1 whitespace-pre-line">
              {{ data.profile.bio }}
            </p>
          </div>

          <!-- Social Links -->
          <div v-if="safeSocialLinks.length > 0" class="flex flex-wrap items-center justify-center gap-2 pt-1">
            <a
              v-for="(link, idx) in safeSocialLinks"
              :key="idx"
              :href="link.href"
              :target="link.href.startsWith('mailto:') ? undefined : '_blank'"
              rel="noopener noreferrer"
              class="inline-flex items-center gap-1.5 h-9 px-4 rounded-full text-xs font-medium border transition-all"
              :class="cardThemeClass"
            >
              <Mail v-if="link.href.startsWith('mailto:')" class="size-3.5 opacity-80" />
              <Globe v-else class="size-3.5 opacity-80" />
              <span>{{ link.label }}</span>
              <ExternalLink v-if="!link.href.startsWith('mailto:')" class="size-3 opacity-60" />
            </a>
          </div>
        </section>

        <!-- Categories & Public Bookmarks -->
        <section v-if="data.bookmarks.length > 0" class="space-y-5">
          <div
            v-if="data.categories.length > 1"
            class="flex flex-wrap items-center justify-center gap-2"
          >
            <button
              type="button"
              class="h-8 px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer"
              :class="activeCategoryId === 'all' ? pillActiveClass : pillIdleClass"
              @click="activeCategoryId = 'all'"
            >
              全部 ({{ data.bookmarks.length }})
            </button>
            <button
              v-for="cat in data.categories"
              :key="cat.id"
              type="button"
              class="h-8 px-3.5 rounded-full text-xs font-medium transition-colors cursor-pointer"
              :class="activeCategoryId === cat.id ? pillActiveClass : pillIdleClass"
              @click="activeCategoryId = cat.id"
            >
              {{ cat.name }}
            </button>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <a
              v-for="bm in filteredBookmarks"
              :key="bm.id"
              :href="bookmarkHref(bm.url)"
              target="_blank"
              rel="noopener noreferrer"
              class="group flex items-start gap-3 p-4 rounded-2xl border transition-all"
              :class="cardThemeClass"
            >
              <div class="size-10 rounded-xl overflow-hidden shrink-0 flex items-center justify-center bg-black/10">
                <img
                  v-if="bm.favicon && !imgErrors[bm.id]"
                  :src="bm.favicon"
                  :alt="bm.title"
                  referrerpolicy="no-referrer"
                  class="size-6 object-contain"
                  @error="imgErrors[bm.id] = true"
                />
                <span
                  v-else
                  class="w-full h-full flex items-center justify-center text-white text-sm font-bold"
                  :style="{ backgroundColor: getAvatarColor(bm.title || bm.url) }"
                >
                  {{ getAvatarChar(bm.title, bm.url) }}
                </span>
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-sm font-semibold truncate">{{ bm.title }}</span>
                  <ExternalLink class="size-3.5 shrink-0 opacity-40 group-hover:opacity-90 transition-opacity" />
                </div>
                <p v-if="bm.description" class="text-xs opacity-70 line-clamp-2 mt-0.5 leading-relaxed">
                  {{ bm.description }}
                </p>
                <span class="block text-[11px] opacity-50 truncate mt-1 font-mono">
                  {{ formatHost(bm.url) }}
                </span>
              </div>
            </a>
          </div>
        </section>

        <footer class="pt-6 text-center text-[11px] opacity-50">
          Powered by ZenLink
        </footer>
      </div>
    </div>
  </div>
</template>
