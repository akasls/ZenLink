<script setup lang="ts">
import { ref, watch } from 'vue';
import {
  useSiteStore,
  DEFAULT_SEARCH_ENGINES,
  isValidSearchEngineUrl,
  type SearchEngineItem,
} from '@/stores/site';
import { useAuthStore } from '@/stores/auth';
import { useWallpaperStore, type SearchStyle, type SearchWidth } from '@/stores/wallpaper';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import SearchEngineIcon from '@/components/desktop/SearchEngineIcon.vue';
import { Plus, Trash2, ArrowUp, ArrowDown, RotateCcw, Check, Save, Search } from 'lucide-vue-next';

const siteStore = useSiteStore();
const authStore = useAuthStore();
const wallpaperStore = useWallpaperStore();

const SEARCH_ENGINE_PRESETS: SearchEngineItem[] = [
  { id: 'google', name: '谷歌', url: 'https://www.google.com/search?q=' },
  { id: 'bing', name: '必应', url: 'https://cn.bing.com/search?q=' },
  { id: 'github', name: 'GitHub', url: 'https://github.com/search?q=' },
  { id: 'baidu', name: '百度', url: 'https://www.baidu.com/s?wd=' },
  { id: 'duckduckgo', name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=' },
  { id: 'zhihu', name: '知乎', url: 'https://www.zhihu.com/search?type=content&q=' },
  { id: 'bilibili', name: 'B站', url: 'https://search.bilibili.com/all?keyword=' },
];

const engines = ref<SearchEngineItem[]>(siteStore.searchEngines.map((e) => ({ ...e })));
const defaultEngine = ref<string>(siteStore.defaultEngine || 'google');
const saving = ref(false);

watch(
  () => [JSON.stringify(siteStore.searchEngines), siteStore.defaultEngine],
  () => {
    engines.value = siteStore.searchEngines.map((e) => ({ ...e }));
    defaultEngine.value = engines.value.some((e) => e.id === siteStore.defaultEngine)
      ? siteStore.defaultEngine
      : (engines.value[0]?.id || 'google');
  }
);

function addSearchEngine(preset?: SearchEngineItem) {
  if (engines.value.length >= 10) {
    toast.warning('最多保留 10 个搜索引擎');
    return;
  }
  if (preset) {
    if (engines.value.some((e) => e.url === preset.url || e.name === preset.name)) {
      toast.info(`${preset.name} 已在列表中`);
      return;
    }
    const baseId = preset.id;
    const uniqueId = engines.value.some((e) => e.id === baseId)
      ? `${baseId}_${Date.now().toString(36)}`
      : baseId;
    engines.value.push({ id: uniqueId, name: preset.name, url: preset.url });
  } else {
    engines.value.push({
      id: `custom_${Date.now().toString(36)}`,
      name: '',
      url: 'https://',
    });
  }
}

function moveSearchEngine(idx: number, delta: number) {
  const next = idx + delta;
  if (next < 0 || next >= engines.value.length) return;
  const list = [...engines.value];
  const [moved] = list.splice(idx, 1);
  list.splice(next, 0, moved);
  engines.value = list;
}

function removeSearchEngine(idx: number) {
  if (engines.value.length <= 1) {
    toast.warning('至少需要保留一个搜索引擎');
    return;
  }
  const removed = engines.value[idx];
  engines.value.splice(idx, 1);
  if (removed && defaultEngine.value === removed.id) {
    defaultEngine.value = engines.value[0]?.id || 'google';
  }
}

function resetSearchEngines() {
  engines.value = DEFAULT_SEARCH_ENGINES.map((e) => ({ ...e }));
  defaultEngine.value = DEFAULT_SEARCH_ENGINES[0].id;
}

async function saveEngines() {
  const cleanEngines: SearchEngineItem[] = [];
  for (const item of engines.value) {
    const name = (item.name || '').trim();
    const url = (item.url || '').trim();
    if (!name) {
      toast.error('请填写搜索引擎名称');
      return;
    }
    if (!isValidSearchEngineUrl(url)) {
      toast.error(`“${name}”的搜索地址必须是有效的 http(s) 链接`);
      return;
    }
    cleanEngines.push({
      id: /^[a-zA-Z0-9_-]{1,32}$/.test(item.id) ? item.id : `eng_${cleanEngines.length + 1}`,
      name: name.slice(0, 20),
      url,
    });
  }
  if (!cleanEngines.length) {
    toast.error('至少需要保留一个搜索引擎');
    return;
  }
  const effectiveDefault = cleanEngines.some((e) => e.id === defaultEngine.value)
    ? defaultEngine.value
    : cleanEngines[0].id;

  saving.value = true;
  try {
    await siteStore.saveSearchEngineSettings(
      { searchEngines: cleanEngines, defaultEngine: effectiveDefault },
      authStore.isLoggedIn
    );
    engines.value = cleanEngines;
    defaultEngine.value = effectiveDefault;
    toast.success(authStore.isLoggedIn ? '搜索引擎配置已同步保存' : '搜索引擎配置已保存至本机');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存搜索引擎配置失败');
  } finally {
    saving.value = false;
  }
}

const STYLE_OPTIONS: Array<{ value: SearchStyle; label: string; desc: string }> = [
  { value: 'pill', label: '胶囊流线', desc: '圆润 iOS 胶囊造型' },
  { value: 'rounded', label: '现代圆角', desc: '精致卡片圆角' },
  { value: 'minimal', label: '极简底线', desc: '通透无框底线' },
];

const WIDTH_OPTIONS: Array<{ value: SearchWidth; label: string }> = [
  { value: 'compact', label: '紧凑' },
  { value: 'normal', label: '标准' },
  { value: 'wide', label: '宽屏' },
];
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto px-4 sm:px-6 py-5">
    <div class="max-w-3xl mx-auto space-y-5 pb-8">
      <!-- 搜索引擎管理 -->
      <Card class="p-4 sm:p-5 border-border/80 shadow-none space-y-4">
        <div class="flex items-start justify-between gap-2 flex-wrap sm:flex-nowrap">
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground m-0 flex items-center gap-1.5">
              <Search class="size-4 text-primary shrink-0" />
              <span class="truncate">搜索引擎管理</span>
            </h3>
            <p class="text-[0.6875rem] text-muted-foreground m-0 mt-1">
              可自定义最多 10 个搜索引擎并调整顺序。URL 支持直接前缀（如 <code class="font-mono">...search?q=</code>）或 <code class="font-mono">{q}</code> 占位符。
            </p>
          </div>
          <div class="flex items-center gap-1.5 shrink-0">
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-[0.6875rem] gap-1 shrink-0 whitespace-nowrap cursor-pointer"
              @click="resetSearchEngines"
            >
              <RotateCcw class="size-3" />
              <span>重置默认</span>
            </Button>
            <Button
              size="sm"
              variant="outline"
              class="h-7 px-2.5 text-[0.6875rem] gap-1 shrink-0 whitespace-nowrap cursor-pointer"
              :disabled="engines.length >= 10"
              @click="addSearchEngine()"
            >
              <Plus class="size-3" />
              <span>新增引擎</span>
            </Button>
          </div>
        </div>

        <div class="space-y-2">
          <div
            v-for="(eng, idx) in engines"
            :key="eng.id"
            class="flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-xl border transition-colors"
            :class="
              defaultEngine === eng.id
                ? 'border-primary/45 bg-primary/[0.04]'
                : 'border-border/70 bg-muted/20'
            "
          >
            <div class="flex items-center gap-2 sm:w-44 shrink-0">
              <button
                type="button"
                class="h-7 px-2 rounded-lg text-[0.6875rem] border transition-colors cursor-pointer shrink-0 flex items-center gap-1"
                :class="
                  defaultEngine === eng.id
                    ? 'bg-primary text-primary-foreground border-primary font-medium'
                    : 'bg-background text-muted-foreground border-border hover:text-foreground'
                "
                title="设为默认搜索引擎"
                @click="defaultEngine = eng.id"
              >
                <Check v-if="defaultEngine === eng.id" class="size-3" />
                <span>{{ defaultEngine === eng.id ? '默认' : '设默认' }}</span>
              </button>
              <SearchEngineIcon :engine-id="eng.id" :engine-url="eng.url" class="shrink-0" />
              <Input
                v-model="eng.name"
                placeholder="名称"
                maxlength="20"
                class="h-7 text-xs flex-1 min-w-0"
              />
            </div>

            <Input
              v-model="eng.url"
              placeholder="https://example.com/search?q="
              class="h-7 text-xs font-mono flex-1 min-w-0"
            />

            <div class="flex items-center justify-end gap-1 shrink-0">
              <Button
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground cursor-pointer"
                :disabled="idx === 0"
                title="上移"
                @click="moveSearchEngine(idx, -1)"
              >
                <ArrowUp class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground cursor-pointer"
                :disabled="idx === engines.length - 1"
                title="下移"
                @click="moveSearchEngine(idx, 1)"
              >
                <ArrowDown class="size-3.5" />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
                :disabled="engines.length <= 1"
                title="删除"
                @click="removeSearchEngine(idx)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <!-- 快捷预设 -->
        <div class="flex items-center gap-1.5 flex-wrap pt-1">
          <span class="text-[0.6875rem] text-muted-foreground">快速添加：</span>
          <button
            v-for="preset in SEARCH_ENGINE_PRESETS"
            :key="preset.id"
            type="button"
            class="h-6 px-2.5 rounded-full text-[0.6875rem] border border-border/80 bg-background hover:bg-muted/70 text-foreground/85 inline-flex items-center gap-1 transition-colors cursor-pointer"
            @click="addSearchEngine(preset)"
          >
            <Plus class="size-2.5 text-muted-foreground" />
            <span>{{ preset.name }}</span>
          </button>
        </div>

        <div class="flex items-center justify-between gap-2 pt-2 border-t border-border/50">
          <Badge variant="secondary" class="text-[0.6875rem] font-normal truncate min-w-0">
            {{ authStore.isLoggedIn ? '保存后自动同步至服务端' : '访客模式：保存于当前浏览器本地' }}
          </Badge>
          <Button size="sm" class="h-8 px-4 text-xs gap-1.5 shrink-0 whitespace-nowrap cursor-pointer" :disabled="saving" @click="saveEngines">
            <Save class="size-3.5" />
            <span>{{ saving ? '保存中...' : '保存搜索引擎' }}</span>
          </Button>
        </div>
      </Card>

      <!-- 搜索框外观样式 -->
      <Card class="p-4 sm:p-5 border-border/80 shadow-none space-y-4">
        <div>
          <h3 class="text-sm font-semibold text-foreground m-0">搜索框样式</h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-1">
            自定义桌面聚合搜索框的造型与通栏宽度，修改后即时生效
          </p>
        </div>

        <div class="space-y-3">
          <div class="space-y-1.5">
            <span class="text-xs font-medium text-foreground">输入框造型</span>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <button
                v-for="opt in STYLE_OPTIONS"
                :key="opt.value"
                type="button"
                class="p-3 rounded-xl border text-left transition-all cursor-pointer"
                :class="
                  wallpaperStore.config.searchStyle === opt.value
                    ? 'border-primary bg-primary/[0.06]'
                    : 'border-border/70 bg-muted/20 hover:bg-muted/40'
                "
                @click="wallpaperStore.updateConfig({ searchStyle: opt.value }, true)"
              >
                <div class="text-xs font-semibold text-foreground">{{ opt.label }}</div>
                <div class="text-[0.6875rem] text-muted-foreground mt-0.5">{{ opt.desc }}</div>
              </button>
            </div>
          </div>

          <div class="space-y-1.5">
            <span class="text-xs font-medium text-foreground">通栏宽度</span>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="wOpt in WIDTH_OPTIONS"
                :key="wOpt.value"
                type="button"
                class="h-9 rounded-xl border text-xs font-medium transition-all cursor-pointer"
                :class="
                  wallpaperStore.config.searchWidth === wOpt.value
                    ? 'border-primary bg-primary text-primary-foreground'
                    : 'border-border/70 bg-muted/20 text-foreground/85 hover:bg-muted/40'
                "
                @click="wallpaperStore.updateConfig({ searchWidth: wOpt.value }, true)"
              >
                {{ wOpt.label }}
              </button>
            </div>
          </div>
        </div>
      </Card>
    </div>
  </div>
</template>
