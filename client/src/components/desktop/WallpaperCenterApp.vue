<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import {
  Image as ImageIcon,
  ImageOff,
  SlidersHorizontal,
  Upload,
  Download,
  Check,
  RotateCcw,
  Loader2,
  Link2,
  Shuffle,
  RefreshCw,
  X,
  Heart,
  Trash2,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Slider } from '@/components/ui/slider';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { settingsApi } from '@/api';
import { normalizeSameOriginUrl } from '@/utils/safe-url';
import { useAuthStore } from '@/stores/auth';
import { usePluginStore } from '@/stores/plugins';
import { useSiteStore } from '@/stores/site';
import {
  useWallpaperStore,
  THEME_PACK_PRESETS,
  type MyWallpaperItem,
  type RotationMode,
  type AppearanceMode,
  type WidgetRadiusMode,
  type FontScaleMode,
  type IconStyleMode,
  type WidgetThemeMode,
} from '@/stores/wallpaper';

const authStore = useAuthStore();
const wallpaperStore = useWallpaperStore();
const pluginStore = usePluginStore();
const siteStore = useSiteStore();
const backupImportRef = ref<HTMLInputElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

const activeTab = ref<'favorites' | 'thirdparty' | 'effects'>('favorites');
const activeSource = ref<'bing' | 'picsum' | 'unsplash' | 'pexels'>('bing');
type WallpaperStyleTag = 'all' | 'nature' | 'city' | 'dark' | 'minimal';
const styleFilter = ref<WallpaperStyleTag>('all');

const showUrlBar = ref(false);
const urlInput = ref('');
const uploading = ref(false);
const cachingKey = ref<string | null>(null);
const failedThumbs = ref<Record<string, boolean>>({});

function markThumbFailed(key: string) {
  if (!failedThumbs.value[key]) {
    failedThumbs.value = { ...failedThumbs.value, [key]: true };
  }
}

function clearBingThumbFailures() {
  const next: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(failedThumbs.value)) {
    if (!k.startsWith('bing:')) next[k] = v;
  }
  failedThumbs.value = next;
}

const myWallpapers = computed(() => wallpaperStore.myWallpapers);

const NAV_ITEMS = [
  { id: 'favorites', label: '我的壁纸库', icon: Heart },
  { id: 'thirdparty', label: '第三方壁纸', icon: ImageIcon },
  { id: 'effects', label: '外观与轮换', icon: SlidersHorizontal },
] as const;

const SOURCE_TABS: Array<{ id: 'bing' | 'picsum' | 'unsplash' | 'pexels'; label: string; desc: string }> = [
  { id: 'bing', label: 'Bing 每日', desc: '微软必应官方每日精选高清壁纸' },
  { id: 'unsplash', label: 'Unsplash 精选', desc: '全球摄影师高分辨率自然与极简作品' },
  { id: 'pexels', label: 'Pexels 精选', desc: '免费无版权 4K 风景与城市氛围图库' },
  { id: 'picsum', label: 'Picsum 摄影', desc: '精选免鉴权公开高清摄影作品' },
];

const STYLE_FILTERS: Array<{ id: WallpaperStyleTag; label: string }> = [
  { id: 'all', label: '全部风格' },
  { id: 'nature', label: '自然风光' },
  { id: 'city', label: '建筑城市' },
  { id: 'dark', label: '暗色氛围' },
  { id: 'minimal', label: '极简清透' },
];

interface CuratedWallpaperItem {
  id: string;
  title: string;
  style: Exclude<WallpaperStyleTag, 'all'>;
  thumb: string;
  full: string;
}

const UNSPLASH_ITEMS: CuratedWallpaperItem[] = [
  {
    id: 'us-alpine',
    title: '雪峰云岭',
    style: 'nature',
    thumb: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1506744038136-46273834b3fb?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-lake',
    title: '镜湖森林',
    style: 'nature',
    thumb: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1470071459604-3b5ec3a7fe05?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-ocean',
    title: '苍蓝海浪',
    style: 'nature',
    thumb: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1507525428034-b723cf961d3e?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-autumn',
    title: '暮秋山谷',
    style: 'nature',
    thumb: 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1441974231531-c6227db76b6e?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-tokyo',
    title: '霓虹都会',
    style: 'city',
    thumb: 'https://images.unsplash.com/photo-1480714378408-67cf0d13bc1b?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1480714378408-67cf0d13bc1b?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-bridge',
    title: '跨海大桥',
    style: 'city',
    thumb: 'https://images.unsplash.com/photo-1449824913935-59a10b8d2000?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1449824913935-59a10b8d2000?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-arch',
    title: '几何光影建筑',
    style: 'city',
    thumb: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1486406146926-c627a92ad1ab?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-night',
    title: '银河暗夜',
    style: 'dark',
    thumb: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1519681393784-d120267933ba?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-aurora',
    title: '极光夜幕',
    style: 'dark',
    thumb: 'https://images.unsplash.com/photo-1531366936337-7c912a4589a7?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1531366936337-7c912a4589a7?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-darkwave',
    title: '墨色山峦',
    style: 'dark',
    thumb: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-minimal-dune',
    title: '极简沙丘',
    style: 'minimal',
    thumb: 'https://images.unsplash.com/photo-1509316975850-ff9c5deb0cd9?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1509316975850-ff9c5deb0cd9?auto=format&fit=crop&w=1920&q=85',
  },
  {
    id: 'us-minimal-sky',
    title: '浅雾云端',
    style: 'minimal',
    thumb: 'https://images.unsplash.com/photo-1517483000871-1dbf64a6e1c6?auto=format&fit=crop&w=640&q=75',
    full: 'https://images.unsplash.com/photo-1517483000871-1dbf64a6e1c6?auto=format&fit=crop&w=1920&q=85',
  },
];

const PEXELS_ITEMS: CuratedWallpaperItem[] = [
  {
    id: 'px-mountain',
    title: '晨雾群山',
    style: 'nature',
    thumb: 'https://images.pexels.com/photos/417074/pexels-photo-417074.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/417074/pexels-photo-417074.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-forest',
    title: '深绿松林',
    style: 'nature',
    thumb: 'https://images.pexels.com/photos/15286/pexels-photo.jpg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/15286/pexels-photo.jpg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-sunset',
    title: '海岸霞光',
    style: 'nature',
    thumb: 'https://images.pexels.com/photos/36717/amazing-animal-beautiful-beautifull.jpg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/36717/amazing-animal-beautiful-beautifull.jpg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-skyline',
    title: '黄昏天际线',
    style: 'city',
    thumb: 'https://images.pexels.com/photos/374870/pexels-photo-374870.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/374870/pexels-photo-374870.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-street',
    title: '城市夜色',
    style: 'city',
    thumb: 'https://images.pexels.com/photos/315191/pexels-photo-315191.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/315191/pexels-photo-315191.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-modern',
    title: '摩登玻璃幕墙',
    style: 'city',
    thumb: 'https://images.pexels.com/photos/323705/pexels-photo-323705.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/323705/pexels-photo-323705.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-stars',
    title: '静谧星空',
    style: 'dark',
    thumb: 'https://images.pexels.com/photos/1252890/pexels-photo-1252890.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/1252890/pexels-photo-1252890.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-dark-peak',
    title: '暗影雪峰',
    style: 'dark',
    thumb: 'https://images.pexels.com/photos/1366919/pexels-photo-1366919.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/1366919/pexels-photo-1366919.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-minimal-sea',
    title: '静海晨曦',
    style: 'minimal',
    thumb: 'https://images.pexels.com/photos/994605/pexels-photo-994605.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/994605/pexels-photo-994605.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
  {
    id: 'px-minimal-leaf',
    title: '素雅光影',
    style: 'minimal',
    thumb: 'https://images.pexels.com/photos/1323550/pexels-photo-1323550.jpeg?auto=compress&cs=tinysrgb&w=640',
    full: 'https://images.pexels.com/photos/1323550/pexels-photo-1323550.jpeg?auto=compress&cs=tinysrgb&w=1920',
  },
];

const PICSUM_ITEMS: CuratedWallpaperItem[] = [
  { id: 'pc-10', title: '松林河谷', style: 'nature', thumb: 'https://picsum.photos/id/10/640/360', full: 'https://picsum.photos/id/10/1920/1080' },
  { id: 'pc-11', title: '山间碧湖', style: 'nature', thumb: 'https://picsum.photos/id/11/640/360', full: 'https://picsum.photos/id/11/1920/1080' },
  { id: 'pc-15', title: '林间瀑布', style: 'nature', thumb: 'https://picsum.photos/id/15/640/360', full: 'https://picsum.photos/id/15/1920/1080' },
  { id: 'pc-28', title: '秋林山径', style: 'nature', thumb: 'https://picsum.photos/id/28/640/360', full: 'https://picsum.photos/id/28/1920/1080' },
  { id: 'pc-29', title: '雪峰云海', style: 'minimal', thumb: 'https://picsum.photos/id/29/640/360', full: 'https://picsum.photos/id/29/1920/1080' },
  { id: 'pc-37', title: '晨光海岸', style: 'minimal', thumb: 'https://picsum.photos/id/37/640/360', full: 'https://picsum.photos/id/37/1920/1080' },
  { id: 'pc-49', title: '地中海白城', style: 'city', thumb: 'https://picsum.photos/id/49/640/360', full: 'https://picsum.photos/id/49/1920/1080' },
  { id: 'pc-58', title: '灯塔黄昏', style: 'city', thumb: 'https://picsum.photos/id/58/640/360', full: 'https://picsum.photos/id/58/1920/1080' },
  { id: 'pc-76', title: '湖畔暮色', style: 'dark', thumb: 'https://picsum.photos/id/76/640/360', full: 'https://picsum.photos/id/76/1920/1080' },
  { id: 'pc-120', title: '夜空星轨', style: 'dark', thumb: 'https://picsum.photos/id/120/640/360', full: 'https://picsum.photos/id/120/1920/1080' },
  { id: 'pc-16', title: '远洋迷雾', style: 'minimal', thumb: 'https://picsum.photos/id/16/640/360', full: 'https://picsum.photos/id/16/1920/1080' },
  { id: 'pc-128', title: '静谧湖光', style: 'dark', thumb: 'https://picsum.photos/id/128/640/360', full: 'https://picsum.photos/id/128/1920/1080' },
];

const activeCuratedList = computed(() => {
  const pool =
    activeSource.value === 'unsplash'
      ? UNSPLASH_ITEMS
      : activeSource.value === 'pexels'
        ? PEXELS_ITEMS
        : PICSUM_ITEMS;
  if (styleFilter.value === 'all') return pool;
  return pool.filter((item) => item.style === styleFilter.value);
});

const activeSourceMeta = computed(
  () => SOURCE_TABS.find((s) => s.id === activeSource.value) ?? SOURCE_TABS[0]
);

const BOOKMARK_VIEW_MODES: Array<{ value: 'comfortable' | 'compact' | 'list'; label: string; desc: string }> = [
  { value: 'comfortable', label: '舒适卡片', desc: '展示图标、标题与简介' },
  { value: 'compact', label: '紧凑网格', desc: '双行浓缩，一屏查看更多' },
  { value: 'list', label: '极简列表', desc: '单行高密度，适合海量书签' },
];

const ROTATION_MODES: Array<{ id: RotationMode; label: string }> = [
  { id: 'fixed', label: '固定当前' },
  { id: 'random_on_load', label: '每次随机' },
  { id: 'interval', label: '定时轮换' },
];

const ROTATION_INTERVALS = [
  { value: 5, label: '5 分钟' },
  { value: 15, label: '15 分钟' },
  { value: 30, label: '30 分钟' },
  { value: 60, label: '1 小时' },
  { value: 1440, label: '每天' },
];

const APPEARANCE_MODES: Array<{ id: AppearanceMode; label: string }> = [
  { id: 'auto', label: '跟随壁纸' },
  { id: 'light', label: '浅色模式' },
  { id: 'dark', label: '深色模式' },
];

const ICON_STYLE_OPTIONS: Array<{ id: IconStyleMode; label: string }> = [
  { id: 'squircle', label: '超椭圆' },
  { id: 'rounded', label: '圆角' },
  { id: 'circle', label: '圆形' },
  { id: 'glass', label: '玻璃' },
];

const WIDGET_THEME_OPTIONS: Array<{ id: WidgetThemeMode; label: string }> = [
  { id: 'glass', label: '毛玻璃' },
  { id: 'solid', label: '纯净实底' },
  { id: 'outline', label: '极简描边' },
  { id: 'translucent', label: '轻透悬浮' },
];

function handleApplyThemePack(packId: string) {
  const pack = THEME_PACK_PRESETS.find((p) => p.id === packId);
  if (!pack) return;
  wallpaperStore.applyThemePack(packId);
  toast.success(`已应用主题包「${pack.name}」`);
}

function isThemePackActive(packId: string): boolean {
  const pack = THEME_PACK_PRESETS.find((p) => p.id === packId);
  if (!pack) return false;
  const c = wallpaperStore.config;
  return (
    c.accentColor.toLowerCase() === pack.apply.accentColor.toLowerCase() &&
    c.iconStyle === pack.apply.iconStyle &&
    c.widgetTheme === pack.apply.widgetTheme &&
    c.appearanceMode === pack.apply.appearanceMode
  );
}

const WIDGET_RADIUS_OPTIONS: Array<{ id: WidgetRadiusMode; label: string }> = [
  { id: 'compact', label: '紧凑 (12px)' },
  { id: 'standard', label: '标准 (17px)' },
  { id: 'soft', label: '柔和 (22px)' },
];

const FONT_SCALE_OPTIONS: Array<{ id: FontScaleMode; label: string }> = [
  { id: 'sm', label: '紧凑' },
  { id: 'md', label: '标准' },
  { id: 'lg', label: '舒展' },
];

const ACCENT_PRESETS = [
  { hex: '#3b82f6', label: '海蓝' },
  { hex: '#6366f1', label: '靛蓝' },
  { hex: '#8b5cf6', label: '紫罗兰' },
  { hex: '#f43f5e', label: '珊瑚红' },
  { hex: '#f97316', label: '活力橙' },
  { hex: '#f59e0b', label: '琥珀' },
  { hex: '#10b981', label: '翠绿' },
  { hex: '#06b6d4', label: '青黛' },
];

function buildBingLibraryItem(item: { index: number; title?: string; thumbUrl?: string }): MyWallpaperItem {
  return {
    id: `bing:${item.index}`,
    label: item.title || `Bing 每日壁纸 #${item.index + 1}`,
    mode: 'bing',
    bingIndex: item.index,
    previewUrl: item.thumbUrl || `/api/settings/wallpapers/bing-image/${item.index}`,
  };
}

function buildUrlLibraryItem(
  url: string,
  label: string,
  mode: 'custom_url' | 'uploaded' = 'custom_url',
  previewUrl?: string
): MyWallpaperItem {
  return {
    id: `${mode}:${url}`,
    label,
    mode,
    customUrl: url,
    previewUrl: previewUrl || url,
  };
}

function toggleLibraryItem(item: MyWallpaperItem) {
  const added = wallpaperStore.toggleInMyLibrary(item);
  if (added) {
    toast.success(
      authStore.isLoggedIn
        ? `已加入「我的壁纸库」并正在本地缓存`
        : `已加入我的壁纸库「${item.label}」`
    );
  } else {
    toast.success(`已从我的壁纸库移除「${item.label}」`);
  }
}

async function selectBing(index: number, title?: string) {
  const key = `bing:${index}`;
  if (authStore.isLoggedIn) {
    cachingKey.value = key;
    try {
      const { data } = await settingsApi.cacheWallpaper({ bingIndex: index });
      if (data?.url) {
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: data.url });
        toast.success(`已应用本地缓存壁纸「${title || `Bing #${index + 1}`}」`);
        return;
      }
    } catch {
      // 回退直连代理
    } finally {
      cachingKey.value = null;
    }
  }
  wallpaperStore.updateConfig({ mode: 'bing', bingIndex: index });
  toast.success(`已应用「${title || `Bing #${index + 1}`}」`);
}

async function selectThirdPartyWallpaper(item: CuratedWallpaperItem) {
  const key = item.id;
  if (authStore.isLoggedIn) {
    cachingKey.value = key;
    try {
      const { data } = await settingsApi.cacheWallpaper({ url: item.full });
      if (data?.url) {
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: data.url });
        toast.success(`已下载缓存并应用「${item.title}」`);
        return;
      }
    } catch {
      // 回退远程地址
    } finally {
      cachingKey.value = null;
    }
  }
  wallpaperStore.updateConfig({ mode: 'custom_url', customUrl: item.full });
  toast.success(`已应用壁纸「${item.title}」`);
}

function applyFavorite(fav: MyWallpaperItem) {
  wallpaperStore.applyMyWallpaper(fav);
  if (authStore.isLoggedIn && !(fav.mode === 'uploaded' && fav.customUrl?.startsWith('/api/settings/wallpaper/'))) {
    void wallpaperStore.cacheLibraryItemToLocal(fav);
  }
  toast.success(`已切换壁纸「${fav.label}」`);
}

function removeFavorite(id: string) {
  wallpaperStore.removeFromMyLibrary(id);
  toast.success('已从我的壁纸库移除');
}

function formatBingDate(raw?: string): string {
  const s = (raw || '').trim();
  if (/^\d{8}$/.test(s)) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return s;
}

async function applyCustomUrl() {
  const val = urlInput.value.trim();
  if (!val) {
    toast.warning('请输入图片 URL');
    return;
  }
  if (!/^https?:\/\//i.test(val) && !(val.startsWith('/') && !val.startsWith('//'))) {
    toast.error('仅支持 http(s):// 图片链接或站内图片路径');
    return;
  }
  const normalized = normalizeSameOriginUrl(val);
  let finalUrl = normalized.url;
  let finalMode: 'custom_url' | 'uploaded' = 'custom_url';
  if (authStore.isLoggedIn && !normalized.isSameOrigin && /^https?:\/\//i.test(finalUrl)) {
    uploading.value = true;
    try {
      const { data } = await settingsApi.cacheWallpaper({ url: finalUrl });
      if (data?.url) {
        finalUrl = data.url;
        finalMode = 'uploaded';
      }
    } catch {
      // 回退使用原始外链
    } finally {
      uploading.value = false;
    }
  }
  wallpaperStore.updateConfig({ mode: finalMode, customUrl: finalUrl });
  wallpaperStore.addToMyLibrary(buildUrlLibraryItem(finalUrl, '自定义壁纸', finalMode, finalUrl));
  urlInput.value = '';
  showUrlBar.value = false;
  toast.success('已应用并加入「我的壁纸库」');
}

async function handleFileUpload(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    toast.error('请选择图片文件 (PNG / JPG / WebP / GIF)');
    return;
  }
  if (file.size > 10 * 1024 * 1024) {
    toast.error('壁纸大小不能超过 10MB');
    return;
  }
  const cleanName = file.name.replace(/\.[^.]+$/, '').slice(0, 20) || '本地上传壁纸';
  uploading.value = true;
  try {
    if (authStore.isLoggedIn) {
      const { data } = await settingsApi.uploadWallpaper(file);
      if (data?.url) {
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: data.url });
        wallpaperStore.addToMyLibrary(buildUrlLibraryItem(data.url, cleanName, 'uploaded', data.url));
        toast.success('壁纸已上传并加入「我的壁纸库」');
        return;
      }
    }
    if (file.size > 2 * 1024 * 1024) {
      toast.warning('未登录状态下本地壁纸请小于 2MB，或登录后上传高清壁纸');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (result) {
        wallpaperStore.updateConfig({ mode: 'uploaded', customUrl: result }, false);
        wallpaperStore.addToMyLibrary(buildUrlLibraryItem(result, cleanName, 'uploaded', result));
        toast.success('已应用并加入「我的壁纸库」');
      }
    };
    reader.readAsDataURL(file);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '上传壁纸失败');
  } finally {
    uploading.value = false;
  }
}

async function handleSelectBookmarkViewMode(mode: 'comfortable' | 'compact' | 'list') {
  try {
    await siteStore.saveBookmarkViewMode(mode, authStore.isLoggedIn);
    toast.success('书签展示视图已更新');
  } catch {
    toast.error('保存书签展示视图失败');
  }
}

function exportDesktopThemeBundle() {
  try {
    const bundle = {
      schema: 'zenlink-desktop-bundle-v1',
      exportedAt: new Date().toISOString(),
      wallpaper: wallpaperStore.config,
      widgets: pluginStore.widgets,
      enabledPluginIds: pluginStore.allPlugins
        .filter((p) => pluginStore.isPluginEnabled(p.id))
        .map((p) => p.id),
    };
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `zenlink-desktop-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    toast.success('已导出桌面布局与主题配置');
  } catch {
    toast.error('导出配置失败');
  }
}

async function handleImportDesktopBundle(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    if (!parsed || parsed.schema !== 'zenlink-desktop-bundle-v1') {
      toast.error('无效的桌面配置文件格式');
      return;
    }
    if (parsed.wallpaper && typeof parsed.wallpaper === 'object') {
      wallpaperStore.updateConfig(parsed.wallpaper);
    }
    if (Array.isArray(parsed.widgets) && parsed.widgets.length > 0) {
      pluginStore.importWidgets(parsed.widgets);
    }
    toast.success('已成功导入桌面布局与主题配置');
  } catch {
    toast.error('解析配置文件失败');
  }
}

function handleRotateNow() {
  const ok = wallpaperStore.rotateWallpaper(true);
  if (ok) {
    toast.success('已从「我的壁纸库」随机切换壁纸');
  } else {
    toast.info('我的壁纸库为空，请先收藏或上传壁纸到壁纸库');
  }
}

function resetAll() {
  wallpaperStore.resetConfig();
  toast.success('已恢复默认壁纸与外观');
}

let sliderRafId = 0;
let pendingSliderPatch: Partial<{ blur: number; overlayOpacity: number; glassOpacity: number }> = {};

function onSliderPreview(key: 'blur' | 'overlayOpacity' | 'glassOpacity', raw: string) {
  pendingSliderPatch[key] = Number(raw);
  if (!sliderRafId) {
    sliderRafId = requestAnimationFrame(() => {
      sliderRafId = 0;
      const patch = pendingSliderPatch;
      pendingSliderPatch = {};
      wallpaperStore.updateConfig(patch, false);
    });
  }
}

function onSliderCommit(key: 'blur' | 'overlayOpacity' | 'glassOpacity', raw: string) {
  if (sliderRafId) {
    cancelAnimationFrame(sliderRafId);
    sliderRafId = 0;
    pendingSliderPatch = {};
  }
  wallpaperStore.updateConfig({ [key]: Number(raw) }, true);
}

watch(activeSource, () => {
  styleFilter.value = 'all';
});

onMounted(() => {
  wallpaperStore.fetchBingWallpapers();
  wallpaperStore.preloadMyWallpapers();
});

onUnmounted(() => {
  if (sliderRafId) {
    cancelAnimationFrame(sliderRafId);
    sliderRafId = 0;
  }
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col md:flex-row overflow-hidden">
    <!-- Left Navigation Sidebar (Desktop) / Compact Top Strip (Mobile) -->
    <aside
      class="w-full md:w-52 lg:w-56 border-b md:border-b-0 md:border-r flex flex-col shrink-0 overflow-hidden"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="flex md:hidden items-center justify-end gap-1.5 px-2.5 pt-2 shrink-0">
        <button
          type="button"
          class="size-8 rounded-xl bg-primary text-primary-foreground inline-flex items-center justify-center hover:opacity-90 transition-opacity cursor-pointer"
          title="随机换一张"
          @click="handleRotateNow"
        >
          <Shuffle class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-8 rounded-xl border text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] inline-flex items-center justify-center transition-colors cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          title="恢复默认"
          @click="resetAll"
        >
          <RotateCcw class="size-3.5" />
        </button>
      </div>

      <nav class="flex md:flex-col items-center md:items-stretch gap-1 md:gap-0.5 overflow-x-auto md:overflow-y-auto px-2.5 md:px-2 py-2 md:py-3 scrollbar-none md:flex-1">
        <button
          v-for="item in NAV_ITEMS"
          :key="item.id"
          type="button"
          class="shrink-0 md:shrink md:w-full flex items-center gap-2 md:gap-2.5 px-3 py-1.5 md:py-2 rounded-full md:rounded-xl text-xs transition-colors cursor-pointer text-left whitespace-nowrap"
          :class="
            activeTab === item.id
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:bg-foreground/[0.06]'
          "
          @click="activeTab = item.id"
        >
          <component :is="item.icon" class="size-3.5 shrink-0 opacity-85" />
          <span class="truncate">{{ item.label }}</span>
        </button>
      </nav>

      <div
        class="hidden md:block p-3 border-t space-y-1.5 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl bg-primary text-primary-foreground text-xs font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
          @click="handleRotateNow"
        >
          <Shuffle class="size-3.5" />
          <span>随机换一张</span>
        </button>
        <button
          type="button"
          class="w-full h-8 px-3 rounded-xl border text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
          @click="resetAll"
        >
          <RotateCcw class="size-3.5" />
          <span>恢复默认</span>
        </button>
      </div>
    </aside>

    <!-- Right Gallery & Controls Workspace -->
    <section class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-6 space-y-5">
      <!-- TAB 1: 我的壁纸库 -->
      <template v-if="activeTab === 'favorites'">
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h3 class="text-sm font-semibold text-foreground m-0">
              我的壁纸库
              <span class="text-xs font-mono text-muted-foreground ml-1">({{ myWallpapers.length }})</span>
            </h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5">
              轮换仅在此库内切换，收藏的第三方壁纸会自动本地缓存，切换秒开
            </p>
          </div>
          <div class="flex items-center gap-1.5">
            <input ref="fileInputRef" type="file" accept="image/*" class="hidden" @change="handleFileUpload" />
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
              @click="showUrlBar = !showUrlBar"
            >
              <Link2 class="size-3.5" />
              <span>图片链接</span>
            </Button>
            <Button
              size="sm"
              class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
              :disabled="uploading"
              @click="fileInputRef?.click()"
            >
              <Loader2 v-if="uploading" class="size-3.5 animate-spin" />
              <Upload v-else class="size-3.5" />
              <span>{{ uploading ? '上传中...' : '上传壁纸' }}</span>
            </Button>
          </div>
        </div>

        <!-- Inline URL Add Bar -->
        <div
          v-if="showUrlBar"
          class="rounded-2xl border p-3 flex items-center gap-2"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="relative flex-1">
            <Input
              v-model="urlInput"
              placeholder="输入高清壁纸链接 (https://...)，将自动缓存到本地"
              class="h-8 text-xs pr-7"
              @keyup.enter="applyCustomUrl"
            />
            <button
              v-if="urlInput"
              type="button"
              aria-label="清空链接"
              class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              @click="urlInput = ''"
            >
              <X class="size-2.5" />
            </button>
          </div>
          <Button size="sm" class="h-8 px-3 text-xs shrink-0" :disabled="uploading" @click="applyCustomUrl">
            保存并应用
          </Button>
        </div>

        <div
          v-if="myWallpapers.length === 0"
          class="py-16 px-4 text-center text-xs text-muted-foreground rounded-2xl border border-dashed space-y-3"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div>我的壁纸库还是空的</div>
          <div class="text-[11px] opacity-80">可前往「第三方壁纸」点击卡片左上角红心加入，或直接点击右上角上传本地壁纸</div>
          <div class="flex items-center justify-center gap-2 pt-1">
            <Button size="sm" variant="outline" class="h-7 text-xs cursor-pointer" @click="activeTab = 'thirdparty'">
              浏览第三方壁纸
            </Button>
          </div>
        </div>

        <div v-else class="grid grid-cols-2 sm:grid-cols-3 2xl:grid-cols-4 gap-3">
          <div
            v-for="fav in myWallpapers"
            :key="fav.id"
            class="group relative h-32 rounded-2xl overflow-hidden border cursor-pointer flex flex-col justify-end p-3 transition-transform hover:-translate-y-0.5"
            :style="{
              borderColor: 'var(--zen-glass-border)',
              backgroundColor: fav.mode === 'solid' ? fav.solidColor : '#18181b',
            }"
            @click="applyFavorite(fav)"
          >
            <img
              v-if="fav.previewUrl && !failedThumbs[`fav:${fav.id}`]"
              :src="fav.previewUrl"
              :alt="fav.label"
              class="absolute inset-0 w-full h-full object-cover"
              loading="lazy"
              @error="markThumbFailed(`fav:${fav.id}`)"
            />
            <div
              v-else-if="fav.previewUrl && failedThumbs[`fav:${fav.id}`]"
              class="absolute inset-0 flex flex-col items-center justify-center gap-1 text-white/55 bg-zinc-900/70 pb-4"
            >
              <ImageOff class="size-4 opacity-70" />
              <span class="text-[10px]">预览暂不可达</span>
            </div>
            <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/15 to-transparent" />
            <span
              v-if="fav.customUrl?.startsWith('/api/settings/wallpaper/')"
              class="absolute top-2 left-2 z-10 px-1.5 py-0.5 rounded-full bg-black/50 backdrop-blur-sm text-[10px] text-white/90"
            >
              本地缓存
            </span>
            <button
              type="button"
              class="absolute top-2 right-2 z-20 size-6 rounded-full bg-black/50 hover:bg-rose-500 text-white flex items-center justify-center opacity-80 sm:opacity-0 sm:group-hover:opacity-100 transition-all cursor-pointer"
              title="移出我的壁纸库"
              @click.stop="removeFavorite(fav.id)"
            >
              <Trash2 class="size-3" />
            </button>
            <div class="relative z-10 text-xs font-semibold text-white truncate">{{ fav.label }}</div>
          </div>
        </div>
      </template>

      <!-- TAB 2: 第三方壁纸（多源 Tab + 风格筛选 + 本地缓存加速） -->
      <template v-else-if="activeTab === 'thirdparty'">
        <!-- 第三方壁纸源切换 Tab -->
        <div class="flex items-center justify-between gap-3 flex-wrap">
          <div class="inline-flex items-center p-1 rounded-xl bg-foreground/[0.06] gap-1 overflow-x-auto max-w-full">
            <button
              v-for="src in SOURCE_TABS"
              :key="src.id"
              type="button"
              class="h-7 px-3 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap"
              :class="
                activeSource === src.id
                  ? 'bg-card text-foreground shadow-xs font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              "
              @click="activeSource = src.id"
            >
              {{ src.label }}
            </button>
          </div>

          <Button
            v-if="activeSource === 'bing'"
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1.5 cursor-pointer"
            :disabled="wallpaperStore.loadingBing"
            @click="clearBingThumbFailures(); wallpaperStore.fetchBingWallpapers(true)"
          >
            <RefreshCw class="size-3" :class="{ 'animate-spin': wallpaperStore.loadingBing }" />
            <span>刷新</span>
          </Button>
        </div>

        <!-- 风格筛选条（Unsplash / Pexels / Picsum）：移动端折叠为紧凑下拉，杜绝三层横排胶囊 -->
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <p class="text-xs text-muted-foreground m-0">{{ activeSourceMeta.desc }}</p>
          <div v-if="activeSource !== 'bing'" class="sm:hidden">
            <Select
              :model-value="styleFilter"
              @update:model-value="(v) => { styleFilter = (v as WallpaperStyleTag) || 'all'; }"
            >
              <SelectTrigger
                aria-label="筛选壁纸风格"
                class="h-7 w-auto min-w-[6.5rem] px-2.5 rounded-lg border-0 bg-foreground/[0.06] hover:bg-foreground/[0.1] shadow-none text-xs font-medium text-foreground focus:ring-0"
              >
                <SelectValue placeholder="筛选风格" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="sf in STYLE_FILTERS" :key="sf.id" :value="sf.id" class="text-xs">
                  风格：{{ sf.label }}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div
            v-if="activeSource !== 'bing'"
            class="hidden sm:inline-flex items-center gap-1 flex-wrap"
          >
            <button
              v-for="sf in STYLE_FILTERS"
              :key="sf.id"
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer"
              :class="
                styleFilter === sf.id
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/70 text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05]'
              "
              @click="styleFilter = sf.id"
            >
              {{ sf.label }}
            </button>
          </div>
        </div>

        <!-- Source: Bing -->
        <template v-if="activeSource === 'bing'">
          <div
            v-if="wallpaperStore.loadingBing && wallpaperStore.bingItems.length === 0"
            class="py-16 flex items-center justify-center gap-2 text-xs text-muted-foreground"
          >
            <Loader2 class="size-4 animate-spin" />
            <span>正在加载 Bing 每日壁纸...</span>
          </div>

          <div
            v-else-if="wallpaperStore.bingItems.length === 0"
            class="py-16 px-4 text-center text-xs text-muted-foreground rounded-2xl border border-dashed space-y-2.5"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div>暂未获取到 Bing 每日壁纸</div>
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-3 text-xs gap-1.5 cursor-pointer"
              @click="wallpaperStore.fetchBingWallpapers(true)"
            >
              <RefreshCw class="size-3" />
              <span>重新加载</span>
            </Button>
          </div>

          <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4 gap-3.5">
            <div
              v-for="item in wallpaperStore.bingItems"
              :key="item.index"
              role="button"
              tabindex="0"
              class="group relative h-32 rounded-2xl overflow-hidden border text-left transition-all active:scale-[0.985] cursor-pointer"
              :aria-label="`选择 Bing 壁纸 ${item.title || item.index + 1}`"
              :class="
                wallpaperStore.config.mode === 'bing' && wallpaperStore.config.bingIndex === item.index
                  ? 'border-primary ring-2 ring-primary/35'
                  : 'border-border/70 hover:border-foreground/40'
              "
              @click="selectBing(item.index, item.title)"
            >
              <img
                v-if="!failedThumbs[`bing:${item.index}`]"
                :src="item.thumbUrl"
                :alt="item.title"
                class="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                loading="lazy"
                @error="markThumbFailed(`bing:${item.index}`)"
              />
              <div
                v-else
                class="w-full h-full flex flex-col items-center justify-center gap-1 bg-muted/50 text-muted-foreground pb-5"
              >
                <ImageOff class="size-4 opacity-60" />
                <span class="text-[10.5px]">预览暂不可达</span>
              </div>
              <div
                v-if="cachingKey === `bing:${item.index}`"
                class="absolute inset-0 z-30 bg-black/55 backdrop-blur-xs flex items-center justify-center gap-1.5 text-xs text-white"
              >
                <Loader2 class="size-3.5 animate-spin" />
                <span>缓存中...</span>
              </div>
              <button
                type="button"
                class="absolute top-2 left-2 z-20 size-7 rounded-full backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
                :class="
                  wallpaperStore.isInMyLibrary(`bing:${item.index}`)
                    ? 'bg-rose-500 text-white shadow'
                    : 'bg-black/45 text-white/85 hover:bg-black/65 opacity-85 sm:opacity-0 sm:group-hover:opacity-100'
                "
                :title="wallpaperStore.isInMyLibrary(`bing:${item.index}`) ? '移出我的壁纸库' : '加入我的壁纸库'"
                @click.stop="toggleLibraryItem(buildBingLibraryItem(item))"
              >
                <Heart class="size-3.5" :class="wallpaperStore.isInMyLibrary(`bing:${item.index}`) ? 'fill-current' : ''" />
              </button>
              <div class="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/75 via-black/35 to-transparent p-2.5 pt-6">
                <div class="text-xs font-medium text-white truncate">{{ item.title || `Bing #${item.index + 1}` }}</div>
                <div v-if="item.date" class="text-[10px] text-white/70 font-mono tabular-nums">{{ formatBingDate(item.date) }}</div>
              </div>
              <span
                v-if="wallpaperStore.config.mode === 'bing' && wallpaperStore.config.bingIndex === item.index"
                class="absolute top-2 right-2 size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shadow"
              >
                <Check class="size-3" />
              </span>
            </div>
          </div>
        </template>

        <!-- Source: Unsplash / Pexels / Picsum -->
        <div v-else class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          <div
            v-for="item in activeCuratedList"
            :key="item.id"
            role="button"
            tabindex="0"
            class="group relative aspect-video rounded-2xl overflow-hidden border text-left transition-all cursor-pointer bg-muted/40"
            :class="
              wallpaperStore.config.customUrl === item.full
                ? 'border-primary ring-2 ring-primary/35'
                : 'border-border/70 hover:border-foreground/40'
            "
            @click="selectThirdPartyWallpaper(item)"
          >
            <img
              v-if="!failedThumbs[item.id]"
              :src="item.thumb"
              :alt="item.title"
              loading="lazy"
              decoding="async"
              class="w-full h-full object-cover transition-transform duration-500 group-hover:scale-105"
              @error="markThumbFailed(item.id)"
            />
            <div
              v-else
              class="w-full h-full flex flex-col items-center justify-center gap-1.5 bg-foreground/[0.04] text-muted-foreground pb-5 px-3 text-center"
            >
              <ImageOff class="size-5 opacity-55" />
              <span class="text-[11px]">预览暂不可达</span>
            </div>
            <div
              v-if="cachingKey === item.id"
              class="absolute inset-0 z-30 bg-black/55 backdrop-blur-xs flex items-center justify-center gap-1.5 text-xs text-white"
            >
              <Loader2 class="size-3.5 animate-spin" />
              <span>本地缓存中...</span>
            </div>
            <button
              type="button"
              class="absolute top-2 left-2 z-20 size-7 rounded-full backdrop-blur-md flex items-center justify-center transition-all cursor-pointer"
              :class="
                wallpaperStore.isInMyLibrary(`custom_url:${item.full}`)
                  ? 'bg-rose-500 text-white shadow'
                  : 'bg-black/45 text-white/85 hover:bg-black/65 opacity-85 sm:opacity-0 sm:group-hover:opacity-100'
              "
              :title="wallpaperStore.isInMyLibrary(`custom_url:${item.full}`) ? '移出我的壁纸库' : '加入我的壁纸库'"
              @click.stop="toggleLibraryItem(buildUrlLibraryItem(item.full, item.title, 'custom_url', item.thumb))"
            >
              <Heart class="size-3.5" :class="wallpaperStore.isInMyLibrary(`custom_url:${item.full}`) ? 'fill-current' : ''" />
            </button>
            <div class="absolute inset-0 bg-gradient-to-t from-black/70 via-black/10 to-transparent" />
            <div class="absolute inset-x-0 bottom-0 p-3 flex items-end justify-between gap-2">
              <div class="text-xs font-semibold text-white truncate">{{ item.title }}</div>
              <span
                v-if="wallpaperStore.config.customUrl === item.full"
                class="size-5 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 shadow"
              >
                <Check class="size-3" />
              </span>
            </div>
          </div>
        </div>
      </template>

      <!-- TAB 3: 外观与轮换 -->
      <template v-else>
        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="space-y-2">
            <div class="text-xs font-semibold text-foreground">一键主题包</div>
            <div class="grid grid-cols-2 sm:grid-cols-3 gap-2">
              <button
                v-for="pack in THEME_PACK_PRESETS"
                :key="pack.id"
                type="button"
                class="flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all cursor-pointer"
                :class="
                  isThemePackActive(pack.id)
                    ? 'border-primary bg-primary/10 ring-1 ring-primary/40'
                    : 'border-border/80 hover:bg-foreground/[0.05]'
                "
                @click="handleApplyThemePack(pack.id)"
              >
                <span
                  class="size-7 rounded-lg shrink-0 border border-white/25 shadow-xs"
                  :style="{ background: `linear-gradient(135deg, ${pack.swatch[0]}, ${pack.swatch[1]})` }"
                />
                <span class="min-w-0">
                  <span class="block text-xs font-semibold text-foreground truncate">{{ pack.name }}</span>
                  <span class="block text-[10px] text-muted-foreground truncate">
                    {{ ICON_STYLE_OPTIONS.find((o) => o.id === pack.apply.iconStyle)?.label }} ·
                    {{ WIDGET_THEME_OPTIONS.find((o) => o.id === pack.apply.widgetTheme)?.label }}
                  </span>
                </span>
              </button>
            </div>
          </div>

          <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="text-xs font-semibold text-foreground">外观明暗模式</div>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="am in APPEARANCE_MODES"
                :key="am.id"
                type="button"
                class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
                :class="
                  wallpaperStore.config.appearanceMode === am.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                "
                @click="wallpaperStore.updateConfig({ appearanceMode: am.id })"
              >
                {{ am.label }}
              </button>
            </div>
          </div>

          <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="flex items-center justify-between gap-2">
              <span class="text-xs font-semibold text-foreground">主题强调色</span>
              <span class="text-[11px] font-mono text-muted-foreground">
                {{ wallpaperStore.config.accentColor || '#3b82f6' }}
              </span>
            </div>
            <div class="flex items-center flex-wrap gap-2 p-1">
              <button
                v-for="ap in ACCENT_PRESETS"
                :key="ap.label"
                type="button"
                class="h-7 px-2.5 rounded-full text-[11px] font-medium inline-flex items-center gap-1.5 border transition-all cursor-pointer"
                :class="
                  wallpaperStore.config.accentColor === ap.hex
                    ? 'border-primary bg-primary/15 text-primary'
                    : 'border-border/70 bg-foreground/[0.04] text-foreground/85 hover:bg-foreground/[0.08]'
                "
                @click="wallpaperStore.updateConfig({ accentColor: ap.hex })"
              >
                <span
                  v-if="ap.hex"
                  class="size-3 rounded-full shrink-0 border border-white/25"
                  :style="{ backgroundColor: ap.hex }"
                />
                <span>{{ ap.label }}</span>
              </button>
              <label class="h-7 px-2.5 rounded-full border border-border/70 bg-foreground/[0.04] hover:bg-foreground/[0.08] inline-flex items-center gap-1.5 text-[11px] text-muted-foreground cursor-pointer transition-colors">
                <input
                  type="color"
                  :value="wallpaperStore.config.accentColor || '#3b82f6'"
                  class="size-3.5 border-0 bg-transparent p-0 cursor-pointer"
                  @input="(e) => wallpaperStore.updateConfig({ accentColor: (e.target as HTMLInputElement).value })"
                />
                <span>自定义</span>
              </label>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="space-y-2">
              <div class="text-xs font-semibold text-foreground">组件圆角风格</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="rd in WIDGET_RADIUS_OPTIONS"
                  :key="rd.id"
                  type="button"
                  class="h-8 px-1.5 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer truncate"
                  :class="
                    wallpaperStore.config.widgetRadius === rd.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ widgetRadius: rd.id })"
                >
                  {{ rd.label.split(' ')[0] }}
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <div class="text-xs font-semibold text-foreground">全局字体缩放</div>
              <div class="grid grid-cols-3 gap-1.5">
                <button
                  v-for="fs in FONT_SCALE_OPTIONS"
                  :key="fs.id"
                  type="button"
                  class="h-8 px-1.5 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer"
                  :class="
                    wallpaperStore.config.fontScale === fs.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ fontScale: fs.id })"
                >
                  {{ fs.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="space-y-2">
              <div class="text-xs font-semibold text-foreground">图标风格</div>
              <div class="grid grid-cols-4 gap-1.5">
                <button
                  v-for="opt in ICON_STYLE_OPTIONS"
                  :key="opt.id"
                  type="button"
                  class="h-8 px-1 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer truncate"
                  :class="
                    wallpaperStore.config.iconStyle === opt.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ iconStyle: opt.id })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>

            <div class="space-y-2">
              <div class="text-xs font-semibold text-foreground">组件材质</div>
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  v-for="opt in WIDGET_THEME_OPTIONS"
                  :key="opt.id"
                  type="button"
                  class="h-8 px-1 rounded-xl text-[11px] font-medium border transition-colors cursor-pointer truncate"
                  :class="
                    wallpaperStore.config.widgetTheme === opt.id
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ widgetTheme: opt.id })"
                >
                  {{ opt.label }}
                </button>
              </div>
            </div>
          </div>

          <div class="space-y-2 pt-3 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
            <div class="flex items-center justify-between gap-2">
              <div class="text-xs font-semibold text-foreground">壁纸轮换模式</div>
              <button
                type="button"
                class="text-[11px] text-primary hover:underline cursor-pointer"
                @click="activeTab = 'favorites'"
              >
                仅在「我的壁纸库」轮换（{{ myWallpapers.length }} 张）
              </button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="rm in ROTATION_MODES"
                :key="rm.id"
                type="button"
                class="h-8 rounded-xl text-xs font-medium border transition-colors cursor-pointer"
                :class="
                  wallpaperStore.config.rotationMode === rm.id
                    ? 'bg-primary text-primary-foreground border-primary'
                    : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                "
                @click="wallpaperStore.updateConfig({ rotationMode: rm.id })"
              >
                {{ rm.label }}
              </button>
            </div>
          </div>

          <div v-if="wallpaperStore.config.rotationMode === 'interval'" class="space-y-3 pt-1">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <span class="text-xs text-muted-foreground">轮换间隔</span>
              <div class="flex items-center gap-1.5 flex-wrap">
                <button
                  v-for="iv in ROTATION_INTERVALS"
                  :key="iv.value"
                  type="button"
                  class="px-2.5 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors"
                  :class="
                    wallpaperStore.config.rotationIntervalMinutes === iv.value
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'border-border/80 text-muted-foreground hover:text-foreground'
                  "
                  @click="wallpaperStore.updateConfig({ rotationIntervalMinutes: iv.value })"
                >
                  {{ iv.label }}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div
          class="rounded-2xl border p-4 space-y-4"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">壁纸柔和模糊</span>
              <div class="flex items-center gap-2">
                <button
                  v-if="wallpaperStore.config.blur > 0"
                  type="button"
                  class="text-[10px] text-primary hover:underline cursor-pointer"
                  @click="onSliderCommit('blur', '0')"
                >
                  归零
                </button>
                <span class="font-mono tabular-nums text-foreground">{{ wallpaperStore.config.blur }}px</span>
              </div>
            </div>
            <Slider
              :model-value="[wallpaperStore.config.blur]"
              :min="0"
              :max="24"
              :step="1"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && onSliderPreview('blur', String(v[0]))"
              @value-commit="(v) => v && onSliderCommit('blur', String(v[0]))"
            />
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">暗色压暗遮罩</span>
              <div class="flex items-center gap-2">
                <button
                  v-if="wallpaperStore.config.overlayOpacity > 0"
                  type="button"
                  class="text-[10px] text-primary hover:underline cursor-pointer"
                  @click="onSliderCommit('overlayOpacity', '0')"
                >
                  归零
                </button>
                <span class="font-mono tabular-nums text-foreground">{{ wallpaperStore.config.overlayOpacity }}%</span>
              </div>
            </div>
            <Slider
              :model-value="[wallpaperStore.config.overlayOpacity]"
              :min="0"
              :max="75"
              :step="1"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && onSliderPreview('overlayOpacity', String(v[0]))"
              @value-commit="(v) => v && onSliderCommit('overlayOpacity', String(v[0]))"
            />
          </div>

          <div class="space-y-1.5">
            <div class="flex items-center justify-between text-xs">
              <span class="text-muted-foreground">窗口与组件不透明度</span>
              <div class="flex items-center gap-2">
                <button
                  v-if="wallpaperStore.config.glassOpacity !== 94"
                  type="button"
                  class="text-[10px] text-primary hover:underline cursor-pointer"
                  @click="onSliderCommit('glassOpacity', '94')"
                >
                  默认
                </button>
                <span class="font-mono tabular-nums text-foreground">{{ wallpaperStore.config.glassOpacity }}%</span>
              </div>
            </div>
            <Slider
              :model-value="[wallpaperStore.config.glassOpacity]"
              :min="60"
              :max="100"
              :step="1"
              class="py-1 cursor-pointer"
              @update:model-value="(v) => v && onSliderPreview('glassOpacity', String(v[0]))"
              @value-commit="(v) => v && onSliderCommit('glassOpacity', String(v[0]))"
            />
          </div>
        </div>

        <!-- 书签展示视图 -->
        <div
          class="rounded-2xl border p-4 space-y-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div>
            <div class="text-xs font-semibold text-foreground">书签展示视图</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">
              控制网址导航页的书签排版密度，即时生效
            </div>
          </div>
          <div class="grid grid-cols-3 gap-2">
            <button
              v-for="bm in BOOKMARK_VIEW_MODES"
              :key="bm.value"
              type="button"
              class="p-2.5 rounded-xl border text-left transition-all cursor-pointer"
              :class="
                siteStore.bookmarkViewMode === bm.value
                  ? 'border-primary bg-primary/[0.08]'
                  : 'border-border/80 hover:bg-foreground/[0.04]'
              "
              @click="handleSelectBookmarkViewMode(bm.value)"
            >
              <div class="text-xs font-semibold text-foreground">{{ bm.label }}</div>
              <div class="text-[10px] text-muted-foreground mt-0.5 leading-snug">{{ bm.desc }}</div>
            </button>
          </div>
        </div>

        <!-- 桌面主题与排版配置导入/导出 -->
        <div
          class="rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3"
          :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="min-w-0">
            <div class="text-xs font-semibold text-foreground">桌面配置备份与迁移</div>
            <div class="text-[11px] text-muted-foreground mt-0.5">
              导出或恢复当前壁纸主题、配色与桌面插件排版
            </div>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <input
              ref="backupImportRef"
              type="file"
              accept="application/json,.json"
              class="hidden"
              @change="handleImportDesktopBundle"
            />
            <Button size="sm" variant="outline" class="h-8 px-3 text-xs" @click="exportDesktopThemeBundle">
              <Download class="size-3.5 mr-1" />
              导出 JSON
            </Button>
            <Button size="sm" variant="secondary" class="h-8 px-3 text-xs" @click="backupImportRef?.click()">
              <Upload class="size-3.5 mr-1" />
              导入恢复
            </Button>
          </div>
        </div>
      </template>
    </section>
  </div>
</template>
