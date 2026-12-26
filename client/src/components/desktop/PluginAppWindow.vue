<script setup lang="ts">
import { ref, computed, watch, provide, onMounted, onUnmounted } from 'vue';
import { X, Maximize2, Minimize2, PanelLeft, LogOut, Settings } from 'lucide-vue-next';
import { getAppPluginByViewId } from '@/plugins/registry';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useAuthStore } from '@/stores/auth';
import { confirmBox } from '@/utils/confirm';
import { toast } from '@/components/ui/sonner';
import IosAppIcon from './IosAppIcon.vue';
import PluginWindowSidebar from './PluginWindowSidebar.vue';
import {
  IMMERSIVE_VIEWS,
  SELF_SPLIT_VIEWS,
  WINDOW_SIDEBAR_VIEWS,
  STATIC_WINDOW_TITLES,
  PLUGIN_SETTINGS_TITLES,
} from './window-sidebar-config';
import type {
  NoteSummary,
  NotesSidebarState,
  AiSidebarState,
  ImgbedSidebarState,
  ReminderSidebarState,
  ClipboardSidebarState,
  ClipboardFilterType,
  DriveSidebarState,
  SnippetSidebarState,
  SnippetCategoryFilter,
} from '@/types/plugin-events';

const props = defineProps<{
  activeView: string;
  isLoggedIn: boolean;
  selectedAdminTab: string;
  notesData: NotesSidebarState;
  aiData: AiSidebarState;
  imgbedData: ImgbedSidebarState;
  reminderData: ReminderSidebarState;
  clipboardData: ClipboardSidebarState;
  driveData: DriveSidebarState;
  snippetData: SnippetSidebarState;
}>();

const emit = defineEmits<{
  close: [];
  selectAdminTab: [tab: string];
  createNote: [];
  selectNote: [note: NoteSummary];
  filterNoteCategory: [catId: number | null];
  filterNoteTag: [tag: string | null];
  searchNote: [q: string];
  openNoteGraph: [];
  openNoteShares: [];
  openNoteTrash: [];
  openNoteSettings: [];
  newAiChat: [];
  selectAiChat: [id: string];
  deleteAiChat: [id: string];
  selectImgbedCategory: [cid: string | number];
  uploadImgbed: [];
  createImgbedCategory: [];
  openImgbedTrash: [];
  openImgbedSettings: [];
  searchImgbed: [q: string];
  selectReminderFilter: [f: string];
  createReminder: [];
  openReminderIcs: [];
  searchReminder: [q: string];
  selectClipboardType: [t: ClipboardFilterType];
  createClipboard: [];
  openClipboardShares: [];
  openClipboardTrash: [];
  uploadClipboard: [];
  searchClipboard: [q: string];
  selectDriveMount: [mp: string];
  driveUpload: [];
  driveShares: [];
  driveTrash: [];
  driveSettings: [];
  searchDrive: [q: string];
  selectSnippetCategory: [c: SnippetCategoryFilter];
  createSnippet: [];
  openSnippetTrash: [];
  searchSnippet: [q: string];
}>();

const WINDOW_MAX_KEY = 'zl_window_maximized_v1';
function loadWindowMaximized(): boolean {
  try {
    return localStorage.getItem(WINDOW_MAX_KEY) === '1';
  } catch {
    return false;
  }
}

const wallpaperStore = useWallpaperStore();
const authStore = useAuthStore();
const useDarkSurface = computed(() => !wallpaperStore.isLightWallpaper);
const maximized = ref(loadWindowMaximized());
watch(maximized, (val) => {
  try {
    localStorage.setItem(WINDOW_MAX_KEY, val ? '1' : '0');
  } catch {}
});
const mobileListOpen = ref(false);
const customMobileSidebarToggle = ref<(() => void) | null>(null);
provide('zenWindowMobileSidebar', {
  register(fn: (() => void) | null) {
    customMobileSidebarToggle.value = fn;
  },
});
const showMobileSidebarBtn = computed(
  () => hasWindowSidebar.value || customMobileSidebarToggle.value !== null
);
function handleMobileSidebarClick() {
  if (hasWindowSidebar.value) {
    mobileListOpen.value = !mobileListOpen.value;
  } else {
    customMobileSidebarToggle.value?.();
  }
}
const sidebarSearch = ref('');
const sidebarRef = ref<InstanceType<typeof PluginWindowSidebar> | null>(null);

// 关闭离场动画期间保留最后一次打开的视图标识，避免标题栏短暂闪现 "? · 应用"
const displayView = ref<string>(props.activeView && props.activeView !== 'home' ? props.activeView : '');
watch(
  () => props.activeView,
  (v) => {
    if (v && v !== 'home') {
      displayView.value = v;
    }
  }
);
const resolvedView = computed(() => (props.activeView && props.activeView !== 'home' ? props.activeView : displayView.value || props.activeView));

const isImmersiveApp = computed(() => IMMERSIVE_VIEWS.has(resolvedView.value));
const isSelfSplitApp = computed(() => SELF_SPLIT_VIEWS.has(resolvedView.value));
const hasWindowSidebar = computed(() => {
  if (isSelfSplitApp.value) return false;
  if (resolvedView.value === 'imgbed' && !authStore.isAdmin) return false;
  return WINDOW_SIDEBAR_VIEWS.has(resolvedView.value);
});

async function handleWindowLogout() {
  try {
    await confirmBox('确定要退出当前账号吗？', '退出登录', {
      confirmText: '退出',
      destructive: true,
    });
  } catch {
    return;
  }
  emit('close');
  await authStore.logout();
  toast.success('已退出登录');
}

function handleHeaderDblClick(e: MouseEvent) {
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, input, a, select')) return;
  maximized.value = !maximized.value;
}

const activeBottomView = ref<string | null>(null);

const hasPluginSettingsBtn = computed(
  () =>
    ['cinema', 'ytmusic', 'decision-wheel', 'snippets'].includes(props.activeView) ||
    (props.isLoggedIn && props.activeView === 'notes') ||
    (authStore.isAdmin && ['imgbed', 'openlist'].includes(props.activeView))
);

const isPluginSettingsActive = computed(
  () =>
    (props.activeView === 'notes' && activeBottomView.value === 'note-settings') ||
    (props.activeView === 'imgbed' && activeBottomView.value === 'img-settings') ||
    (props.activeView === 'openlist' && activeBottomView.value === 'drive-settings') ||
    (props.activeView === 'cinema' && activeBottomView.value === 'cinema-settings') ||
    (props.activeView === 'ytmusic' && activeBottomView.value === 'ytmusic-settings') ||
    (props.activeView === 'decision-wheel' && activeBottomView.value === 'decision-wheel-settings') ||
    (props.activeView === 'snippets' && activeBottomView.value === 'snippets-settings')
);

const pluginSettingsTitle = computed(() => PLUGIN_SETTINGS_TITLES[props.activeView] || '插件设置');

function handleOpenPluginSettings() {
  mobileListOpen.value = false;
  if (props.activeView === 'notes') {
    activeBottomView.value = 'note-settings';
    emit('openNoteSettings');
  } else if (props.activeView === 'imgbed') {
    activeBottomView.value = 'img-settings';
    emit('openImgbedSettings');
  } else if (props.activeView === 'openlist') {
    activeBottomView.value = 'drive-settings';
    emit('driveSettings');
  } else if (
    props.activeView === 'cinema' ||
    props.activeView === 'ytmusic' ||
    props.activeView === 'decision-wheel' ||
    props.activeView === 'snippets'
  ) {
    const key = `${props.activeView}-settings`;
    activeBottomView.value = activeBottomView.value === key ? null : key;
    window.dispatchEvent(
      new CustomEvent('zenlink:plugin-settings-toggle', {
        detail: { viewId: props.activeView, open: activeBottomView.value === key },
      })
    );
  }
}

const sheetDragY = ref(0);
const sheetDragging = ref(false);
let sheetStartY = 0;
let sheetStartX = 0;

function onSheetTouchStart(e: TouchEvent) {
  if (typeof window === 'undefined' || window.innerWidth >= 640 || e.touches.length !== 1) return;
  const target = e.target as HTMLElement | null;
  if (target?.closest('button, input, a, select')) return;
  sheetStartY = e.touches[0].clientY;
  sheetStartX = e.touches[0].clientX;
  sheetDragging.value = true;
}

function onSheetTouchMove(e: TouchEvent) {
  if (!sheetDragging.value || e.touches.length !== 1) return;
  const dy = e.touches[0].clientY - sheetStartY;
  const dx = e.touches[0].clientX - sheetStartX;
  if (dy > 0 && dy > Math.abs(dx)) {
    sheetDragY.value = Math.min(260, dy);
  }
}

function onSheetTouchEnd() {
  if (!sheetDragging.value) return;
  const pulled = sheetDragY.value;
  sheetDragging.value = false;
  if (pulled > 76) {
    sheetDragY.value = 0;
    emit('close');
  } else {
    sheetDragY.value = 0;
  }
}

watch(
  () => props.activeView,
  () => {
    sidebarSearch.value = '';
    mobileListOpen.value = false;
    activeBottomView.value = null;
    sheetDragY.value = 0;
    sheetDragging.value = false;
  }
);

watch(sidebarSearch, (q) => {
  if (q.trim()) activeBottomView.value = null;
  if (props.activeView === 'notes') emit('searchNote', q);
  else if (props.activeView === 'clipboard') emit('searchClipboard', q);
  else if (props.activeView === 'reminders') emit('searchReminder', q);
  else if (props.activeView === 'snippets') emit('searchSnippet', q);
  else if (props.activeView === 'openlist') emit('searchDrive', q);
  else if (props.activeView === 'imgbed') emit('searchImgbed', q);
});

const activePlugin = computed(() => getAppPluginByViewId(resolvedView.value));

const windowTitle = computed(
  () => STATIC_WINDOW_TITLES[resolvedView.value] || activePlugin.value?.name || '应用'
);

function onKeydown(e: KeyboardEvent) {
  if (props.activeView === 'home' || e.defaultPrevented) return;
  if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
    e.preventDefault();
    maximized.value = !maximized.value;
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && hasWindowSidebar.value) {
    if (window.innerWidth < 768) {
      e.preventDefault();
      mobileListOpen.value = true;
      requestAnimationFrame(() => sidebarRef.value?.focusSearch());
      return;
    }
    if (sidebarRef.value?.focusSearch()) {
      e.preventDefault();
      return;
    }
  }
  if (e.key === 'Escape') {
    if (mobileListOpen.value) {
      mobileListOpen.value = false;
      return;
    }
    const activeEl = document.activeElement as HTMLElement | null;
    if (
      activeEl &&
      (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA' || activeEl.isContentEditable)
    ) {
      activeEl.blur();
      return;
    }
    const hasVisibleSubDialog = Array.from(
      document.querySelectorAll<HTMLElement>('[role="dialog"]:not([data-zen-window-shell]), [role="alertdialog"]')
    ).some((el) => {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
        return false;
      }
      const rect = el.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    });
    if (!hasVisibleSubDialog) {
      emit('close');
    }
  }
}

function onPluginSettingsState(e: Event) {
  const detail = (e as CustomEvent<{ viewId?: string; open?: boolean }>)?.detail;
  if (!detail?.viewId || detail.viewId !== props.activeView) return;
  const key = `${detail.viewId}-settings`;
  activeBottomView.value = detail.open ? key : null;
}

let previousFocusEl: HTMLElement | null = null;

onMounted(() => {
  previousFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  window.addEventListener('keydown', onKeydown);
  window.addEventListener('zenlink:plugin-settings-state', onPluginSettingsState);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
  window.removeEventListener('zenlink:plugin-settings-state', onPluginSettingsState);
  if (previousFocusEl && document.contains(previousFocusEl)) {
    try {
      previousFocusEl.focus({ preventScroll: true });
    } catch {}
  }
  previousFocusEl = null;
});
</script>

<template>
  <div
    class="fixed inset-0 z-40 flex items-center justify-center bg-black/40 backdrop-blur-md p-1.5 sm:p-4 lg:p-5 2xl:p-6"
    @mousedown.self="emit('close')"
  >
    <div
      :role="activeView !== 'home' ? 'dialog' : undefined"
      :aria-modal="activeView !== 'home' ? 'true' : undefined"
      :aria-label="windowTitle"
      data-zen-window-shell="true"
      class="zen-window-shell zen-os-surface relative flex flex-col backdrop-blur-2xl text-foreground border overflow-hidden shadow-2xl transition-[width,height,max-width,border-radius,transform] duration-200"
      :style="sheetDragY > 0 ? { transform: `translateY(${sheetDragY}px)`, transition: sheetDragging ? 'none' : undefined } : undefined"
      :class="[
        (useDarkSurface && !isImmersiveApp) || activeView === 'cinema' || activeView === 'ytmusic' ? 'dark' : '',
        activeView === 'cinema'
          ? '!border-white/10 !bg-[#111215]'
          : activeView === 'ytmusic'
            ? '!border-white/10 !bg-[#100e13]'
            : '',
        maximized
          ? 'w-full h-[94dvh] sm:h-full rounded-2xl sm:rounded-xl'
          : activeView === 'decision-wheel' || activeView === 'pomodoro' || activeView === 'countdown'
            ? 'w-full h-[88dvh] max-h-[88dvh] sm:max-w-[min(92vw,56rem)] 2xl:max-w-[min(86vw,64rem)] sm:h-[min(82vh,46rem)] 2xl:h-[min(82vh,52rem)] rounded-2xl'
            : activeView === 'weather' || activeView === 'memo' || activeView === 'plugins' || activeView === 'wallpapers'
              ? 'w-full h-[90dvh] max-h-[90dvh] sm:max-w-[min(94vw,66rem)] 2xl:max-w-[min(88vw,78rem)] 3xl:max-w-[min(86vw,86rem)] sm:h-[min(86vh,58rem)] rounded-2xl'
              : 'w-full h-[90dvh] max-h-[90dvh] sm:max-w-[min(94vw,84rem)] 2xl:max-w-[min(92vw,96rem)] 3xl:max-w-[min(88vw,108rem)] sm:h-[min(88vh,64rem)] rounded-2xl',
      ]"
    >
      <!-- Immersive App Mobile Top Swipe-Down Grab Handle -->
      <div
        v-if="isImmersiveApp"
        class="sm:hidden absolute top-0 inset-x-16 h-6 z-20 flex items-center justify-center touch-pan-y"
        @touchstart.passive="onSheetTouchStart"
        @touchmove.passive="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchEnd"
      >
        <span class="w-9 h-1 rounded-full bg-white/30" />
      </div>

      <!-- Immersive App Floating Top-Right Controls -->
      <div
        v-if="isImmersiveApp"
        class="absolute top-3.5 right-4 z-30 flex items-center gap-2 select-none"
      >
        <button
          v-if="hasPluginSettingsBtn"
          type="button"
          class="size-7 rounded-full active:scale-95 backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
          :class="
            isPluginSettingsActive
              ? 'bg-white text-zinc-950'
              : 'bg-white/15 hover:bg-white/25 text-white/90 hover:text-white'
          "
          :title="pluginSettingsTitle"
          :aria-label="pluginSettingsTitle"
          @click="handleOpenPluginSettings"
        >
          <Settings class="size-3.5" />
        </button>
        <button
          type="button"
          class="hidden sm:flex size-7 rounded-full bg-white/15 hover:bg-white/25 active:scale-95 text-white/90 hover:text-white backdrop-blur-md items-center justify-center transition-all cursor-pointer"
          :title="maximized ? '还原窗口' : '全屏展开'"
          :aria-label="maximized ? '还原窗口' : '全屏展开'"
          @click="maximized = !maximized"
        >
          <Minimize2 v-if="maximized" class="size-3.5" />
          <Maximize2 v-else class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-7 rounded-full bg-white/15 hover:bg-white/30 active:scale-95 text-white/90 hover:text-white backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
          title="关闭窗口 (ESC)"
          aria-label="关闭窗口"
          @click="emit('close')"
        >
          <X class="size-3.5" />
        </button>
      </div>

      <!-- Ultra-Clean Native App Header -->
      <header
        v-else
        class="relative h-12 px-4 sm:px-5 border-b backdrop-blur-xl flex items-center justify-between gap-3 shrink-0 select-none"
        :style="{
          backgroundColor: 'var(--zen-window-header)',
          borderColor: 'var(--zen-glass-border)',
        }"
        @dblclick="handleHeaderDblClick"
        @touchstart.passive="onSheetTouchStart"
        @touchmove.passive="onSheetTouchMove"
        @touchend="onSheetTouchEnd"
        @touchcancel="onSheetTouchEnd"
      >
        <span
          aria-hidden="true"
          class="sm:hidden absolute top-1.5 left-1/2 -translate-x-1/2 w-9 h-1 rounded-full bg-foreground/25 pointer-events-none"
        />
        <div class="flex items-center gap-2.5 min-w-0 shrink-0">
          <button
            v-if="showMobileSidebarBtn"
            type="button"
            class="md:hidden size-7 rounded-lg hover:bg-foreground/10 active:scale-95 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all cursor-pointer"
            title="展开导航栏"
            aria-label="展开导航栏"
            :aria-expanded="mobileListOpen"
            @click="handleMobileSidebarClick"
          >
            <PanelLeft class="size-4" />
          </button>

          <span
            class="zen-os-squircle size-7 rounded-[9px] overflow-hidden shrink-0 items-center justify-center"
            :class="showMobileSidebarBtn ? 'hidden md:flex' : 'flex'"
          >
            <IosAppIcon :plugin-id="activePlugin?.id || resolvedView" size="sm" class="!size-full !rounded-[inherit]" />
          </span>
          <span class="text-sm sm:text-[15px] font-semibold text-foreground truncate">
            {{ windowTitle }}
          </span>
        </div>

        <div class="flex items-center gap-2 shrink-0">
          <button
            v-if="hasPluginSettingsBtn"
            type="button"
            class="size-7 rounded-full active:scale-95 flex items-center justify-center transition-all cursor-pointer"
            :class="
              isPluginSettingsActive
                ? 'bg-primary text-primary-foreground shadow-sm'
                : 'bg-foreground/[0.08] hover:bg-foreground/15 text-muted-foreground hover:text-foreground'
            "
            :title="pluginSettingsTitle"
            :aria-label="pluginSettingsTitle"
            @click="handleOpenPluginSettings"
          >
            <Settings class="size-3.5" />
          </button>

          <button
            v-if="activeView === 'admin' && isLoggedIn"
            type="button"
            class="size-7 rounded-full bg-foreground/[0.08] hover:bg-destructive/15 active:scale-95 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer"
            title="退出登录"
            aria-label="退出登录"
            @click="handleWindowLogout"
          >
            <LogOut class="size-3.5" />
          </button>

          <button
            type="button"
            class="hidden sm:flex size-7 rounded-full bg-foreground/[0.08] hover:bg-foreground/15 active:scale-95 text-muted-foreground hover:text-foreground items-center justify-center transition-all cursor-pointer"
            :title="maximized ? '还原窗口 (双击顶栏)' : '全屏展开 (双击顶栏)'"
            :aria-label="maximized ? '还原窗口' : '全屏展开'"
            @click="maximized = !maximized"
          >
            <Minimize2 v-if="maximized" class="size-3.5" />
            <Maximize2 v-else class="size-3.5" />
          </button>
          <button
            type="button"
            class="size-7 rounded-full bg-foreground/[0.08] hover:bg-destructive/15 active:scale-95 text-muted-foreground hover:text-destructive flex items-center justify-center transition-all cursor-pointer"
            title="关闭并返回主页 (ESC)"
            aria-label="关闭窗口"
            @click="emit('close')"
          >
            <X class="size-3.5" />
          </button>
        </div>
      </header>

      <!-- Window Body: Unified Left Native Navigation Sidebar + Right Content Stage -->
      <div class="relative flex-1 min-h-0 flex overflow-hidden">
        <div
          v-if="hasWindowSidebar && mobileListOpen"
          class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px] transition-opacity"
          aria-hidden="true"
          @click="mobileListOpen = false"
        />

        <PluginWindowSidebar
          v-if="hasWindowSidebar"
          ref="sidebarRef"
          v-model:mobile-list-open="mobileListOpen"
          v-model:sidebar-search="sidebarSearch"
          v-model:active-bottom-view="activeBottomView"
          :active-view="activeView"
          :selected-admin-tab="selectedAdminTab"
          :notes-data="notesData"
          :ai-data="aiData"
          :imgbed-data="imgbedData"
          :reminder-data="reminderData"
          :clipboard-data="clipboardData"
          :drive-data="driveData"
          :snippet-data="snippetData"
          @select-admin-tab="emit('selectAdminTab', $event)"
          @create-note="emit('createNote')"
          @filter-note-category="emit('filterNoteCategory', $event)"
          @filter-note-tag="emit('filterNoteTag', $event)"
          @open-note-graph="emit('openNoteGraph')"
          @open-note-shares="emit('openNoteShares')"
          @open-note-trash="emit('openNoteTrash')"
          @new-ai-chat="emit('newAiChat')"
          @select-ai-chat="emit('selectAiChat', $event)"
          @delete-ai-chat="emit('deleteAiChat', $event)"
          @select-imgbed-category="emit('selectImgbedCategory', $event)"
          @upload-imgbed="emit('uploadImgbed')"
          @open-imgbed-trash="emit('openImgbedTrash')"
          @select-reminder-filter="emit('selectReminderFilter', $event)"
          @create-reminder="emit('createReminder')"
          @open-reminder-ics="emit('openReminderIcs')"
          @select-clipboard-type="emit('selectClipboardType', $event)"
          @create-clipboard="emit('createClipboard')"
          @open-clipboard-shares="emit('openClipboardShares')"
          @open-clipboard-trash="emit('openClipboardTrash')"
          @select-drive-mount="emit('selectDriveMount', $event)"
          @drive-upload="emit('driveUpload')"
          @drive-shares="emit('driveShares')"
          @drive-trash="emit('driveTrash')"
          @select-snippet-category="emit('selectSnippetCategory', $event)"
          @create-snippet="emit('createSnippet')"
          @open-snippet-trash="emit('openSnippetTrash')"
        />

        <!-- Active Plugin App Body -->
        <div class="zen-plugin-stage flex-1 min-w-0 min-h-0 overflow-y-auto flex flex-col">
          <slot />
        </div>
      </div>
    </div>
  </div>
</template>
