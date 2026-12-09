<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from 'vue';
import { Search, X } from 'lucide-vue-next';
import { useSiteStore, DEFAULT_SEARCH_ENGINES, isValidSearchEngineUrl, type SearchEngineItem } from '@/stores/site';

const modelValue = defineModel<string>({ default: '' });
const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  {
    active: true,
  }
);
const siteStore = useSiteStore();

const ENGINE_ACTIVE_KEY = 'zenlink_search_hero_engine';

const searchEngines = computed<SearchEngineItem[]>(() => {
  return siteStore.searchEngines.length > 0 ? siteStore.searchEngines : DEFAULT_SEARCH_ENGINES;
});

function findEngine(id: string | null | undefined): SearchEngineItem {
  return searchEngines.value.find((e) => e.id === id) || searchEngines.value[0] || DEFAULT_SEARCH_ENGINES[0];
}

function getInitialEngine(): SearchEngineItem {
  try {
    const saved = localStorage.getItem(ENGINE_ACTIVE_KEY);
    if (saved && searchEngines.value.some((e) => e.id === saved)) {
      return findEngine(saved);
    }
  } catch {}
  return findEngine(siteStore.defaultEngine);
}

const selectedEngineId = ref<string>(getInitialEngine().id);
const selectedEngine = computed<SearchEngineItem>(() => findEngine(selectedEngineId.value));
const heroContainerRef = ref<HTMLElement | null>(null);
const fxCanvasRef = ref<HTMLCanvasElement | null>(null);
const bgImageLoadFailed = ref(false);

// 后台修改默认搜索引擎或搜索引擎列表时自动同步
watch(
  () => siteStore.defaultEngine,
  (newDefault) => {
    if (!newDefault) return;
    if (searchEngines.value.some((e) => e.id === newDefault)) {
      selectedEngineId.value = newDefault;
      try {
        localStorage.setItem(ENGINE_ACTIVE_KEY, newDefault);
      } catch {}
    }
  }
);

watch(
  () => searchEngines.value.map((e) => e.id).join(','),
  () => {
    if (!searchEngines.value.some((e) => e.id === selectedEngineId.value)) {
      const fallback = findEngine(siteStore.defaultEngine);
      selectedEngineId.value = fallback.id;
    }
  }
);

const searchPlaceholder = computed(() => {
  return `${selectedEngine.value.name}搜索，输入时自动筛选下方站内书签...`;
});

function selectEngine(eng: SearchEngineItem) {
  selectedEngineId.value = eng.id;
  try {
    localStorage.setItem(ENGINE_ACTIVE_KEY, eng.id);
  } catch {}
}

function clearInput() {
  modelValue.value = '';
}

function buildEngineUrl(template: string, query: string): string {
  const encoded = encodeURIComponent(query);
  if (template.includes('{q}')) {
    return template.replace(/\{q\}/g, encoded);
  }
  return template + encoded;
}

function handleSearch() {
  const q = modelValue.value.trim();
  if (!q) return;

  const hasHttpProto = /^https?:\/\//i.test(q);
  const looksLikeDomain = !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(q) && q.includes('.') && !q.includes(' ');
  if (hasHttpProto || looksLikeDomain) {
    const candidate = hasHttpProto ? q : `https://${q}`;
    try {
      const parsed = new URL(candidate);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        window.open(parsed.href, '_blank', 'noopener,noreferrer');
        return;
      }
    } catch {}
  }

  const target = buildEngineUrl(selectedEngine.value.url, q);
  if (isValidSearchEngineUrl(target)) {
    window.open(target, '_blank', 'noopener,noreferrer');
  }
}

function isSafeBgUrl(raw: string): boolean {
  const v = (raw || '').trim();
  if (!v) return false;
  if (/[\r\n"')]/.test(v)) return false;
  if (v.startsWith('/') && !v.startsWith('//')) return true;
  if (/^https?:\/\//i.test(v)) return true;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,[a-z0-9+/=]+$/i.test(v)) return true;
  return false;
}

const customBgUrl = computed(() => {
  const raw = (siteStore.searchBgImage || '').trim();
  return isSafeBgUrl(raw) ? raw : '';
});

const useCustomBg = computed(() => {
  return siteStore.searchBgMode === 'custom_image' && !!customBgUrl.value && !bgImageLoadFailed.value;
});

watch(customBgUrl, () => {
  bgImageLoadFailed.value = false;
});

// ===== 轻量稀疏彩色微星粒子连线 Canvas（低密度、柔和连线、支持鼠标跟随与低功耗暂停） =====
let animFrameId: number | null = null;
let resizeObserver: ResizeObserver | null = null;
let intersectObserver: IntersectionObserver | null = null;
let isInViewport = true;

const prefersReducedMotion =
  typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
    : false;

function shouldAnimateFx(): boolean {
  return !prefersReducedMotion && !useCustomBg.value && props.active && isInViewport && !document.hidden;
}

interface DotColor {
  r: number;
  g: number;
  b: number;
  style: string;
}

interface FxDot {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  color: DotColor;
}

const focusPoint = {
  x: 0,
  y: 0,
  targetX: 0,
  targetY: 0,
  hasPointer: false,
};

function handlePointerMove(e: MouseEvent) {
  if (useCustomBg.value || !heroContainerRef.value) return;
  const rect = heroContainerRef.value.getBoundingClientRect();
  focusPoint.targetX = e.clientX - rect.left;
  focusPoint.targetY = e.clientY - rect.top;
  focusPoint.hasPointer = true;
}

function handlePointerLeave() {
  focusPoint.hasPointer = false;
  if (heroContainerRef.value) {
    focusPoint.targetX = heroContainerRef.value.offsetWidth * 0.5;
    focusPoint.targetY = heroContainerRef.value.offsetHeight * 0.42;
  }
}

function stopFx() {
  if (animFrameId !== null) {
    cancelAnimationFrame(animFrameId);
    animFrameId = null;
  }
  if (resizeObserver) {
    resizeObserver.disconnect();
    resizeObserver = null;
  }
}

function makeDotColor(min = 75): DotColor {
  const r = Math.min(255, Math.floor(Math.random() * (255 - min) + min));
  const g = Math.min(255, Math.floor(Math.random() * (255 - min) + min));
  const b = Math.min(255, Math.floor(Math.random() * (255 - min) + min));
  return { r, g, b, style: `rgba(${r},${g},${b},0.68)` };
}

function averageStrokeStyle(d1: FxDot, d2: FxDot, alpha: number): string {
  const w1 = d1.radius;
  const w2 = d2.radius;
  const sum = w1 + w2 || 1;
  const r = Math.floor((d1.color.r * w1 + d2.color.r * w2) / sum);
  const g = Math.floor((d1.color.g * w1 + d2.color.g * w2) / sum);
  const b = Math.floor((d1.color.b * w1 + d2.color.b * w2) / sum);
  return `rgba(${r},${g},${b},${alpha.toFixed(3)})`;
}

function initParticleNetworkFx(canvasEl: HTMLCanvasElement) {
  stopFx();
  const ctx = canvasEl.getContext('2d');
  if (!ctx) return;

  let width = 1200;
  let height = 220;
  let dots: FxDot[] = [];
  const connectDistance = 64;
  const connectDistanceSq = connectDistance * connectDistance;
  const clusterRadius = 115;
  const clusterRadiusSq = clusterRadius * clusterRadius;
  const maxLinksPerDot = 2;

  function rebuildScene() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = Math.max(320, canvasEl.offsetWidth || 1200);
    height = Math.max(170, canvasEl.offsetHeight || 220);
    canvasEl.width = Math.round(width * dpr);
    canvasEl.height = Math.round(height * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);

    if (!focusPoint.hasPointer) {
      focusPoint.x = focusPoint.targetX = width * 0.5;
      focusPoint.y = focusPoint.targetY = height * 0.42;
    }

    // 稀疏克制的星点密度（约 26 ~ 56 颗）
    const count = Math.min(56, Math.max(26, Math.round((width * height) / 7200)));
    dots = Array.from({ length: count }, () => ({
      x: Math.random() * width,
      y: Math.random() * height,
      vx: -0.32 + Math.random() * 0.64,
      vy: -0.32 + Math.random() * 0.64,
      radius: 0.8 + Math.random() * 1.15,
      color: makeDotColor(75),
    }));
  }

  rebuildScene();

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => {
      rebuildScene();
    });
    resizeObserver.observe(canvasEl);
  }

  function animateFrame() {
    focusPoint.x += (focusPoint.targetX - focusPoint.x) * 0.1;
    focusPoint.y += (focusPoint.targetY - focusPoint.y) * 0.1;

    ctx!.clearRect(0, 0, width, height);

    // 1. 轻缓移动并边界反弹
    for (let i = 0; i < dots.length; i++) {
      const dot = dots[i];
      dot.x += dot.vx;
      dot.y += dot.vy;
      if (dot.y <= 0 || dot.y >= height) {
        dot.vy = -dot.vy;
        dot.y = Math.max(0, Math.min(height, dot.y));
      }
      if (dot.x <= 0 || dot.x >= width) {
        dot.vx = -dot.vx;
        dot.x = Math.max(0, Math.min(width, dot.x));
      }
    }

    // 2. 仅在焦点附近绘制少量柔和细线（每颗粒子最多 2 条连线，避免蛛网杂乱）
    const linkCounts = new Uint8Array(dots.length);
    ctx!.lineWidth = 0.45;
    for (let i = 0; i < dots.length; i++) {
      if (linkCounts[i] >= maxLinksPerDot) continue;
      const d1 = dots[i];
      const fx = d1.x - focusPoint.x;
      const fy = d1.y - focusPoint.y;
      if (fx * fx + fy * fy > clusterRadiusSq) continue;

      for (let j = i + 1; j < dots.length; j++) {
        if (linkCounts[i] >= maxLinksPerDot) break;
        if (linkCounts[j] >= maxLinksPerDot) continue;
        const d2 = dots[j];
        const dx = d1.x - d2.x;
        const dy = d1.y - d2.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < connectDistanceSq) {
          const alpha = (1 - Math.sqrt(distSq) / connectDistance) * 0.42;
          ctx!.beginPath();
          ctx!.strokeStyle = averageStrokeStyle(d1, d2, alpha);
          ctx!.moveTo(d1.x, d1.y);
          ctx!.lineTo(d2.x, d2.y);
          ctx!.stroke();
          linkCounts[i]++;
          linkCounts[j]++;
        }
      }
    }

    // 3. 绘制微星粒子
    for (let i = 0; i < dots.length; i++) {
      const dot = dots[i];
      ctx!.beginPath();
      ctx!.fillStyle = dot.color.style;
      ctx!.arc(dot.x, dot.y, dot.radius, 0, Math.PI * 2, false);
      ctx!.fill();
    }

    if (shouldAnimateFx()) {
      animFrameId = requestAnimationFrame(animateFrame);
    } else {
      animFrameId = null;
    }
  }

  if (shouldAnimateFx()) {
    animFrameId = requestAnimationFrame(animateFrame);
  }
}

function syncFxState() {
  if (!shouldAnimateFx()) {
    if (animFrameId !== null) {
      cancelAnimationFrame(animFrameId);
      animFrameId = null;
    }
    if (useCustomBg.value) {
      stopFx();
    }
    return;
  }
  nextTick(() => {
    if (shouldAnimateFx() && fxCanvasRef.value && animFrameId === null) {
      initParticleNetworkFx(fxCanvasRef.value);
    }
  });
}

function handleVisibilityChange() {
  syncFxState();
}

watch([useCustomBg, () => props.active], () => {
  syncFxState();
});

onMounted(() => {
  if (typeof IntersectionObserver !== 'undefined' && heroContainerRef.value) {
    intersectObserver = new IntersectionObserver(
      (entries) => {
        isInViewport = entries.some((entry) => entry.isIntersecting);
        syncFxState();
      },
      { threshold: 0 }
    );
    intersectObserver.observe(heroContainerRef.value);
  }
  syncFxState();
  document.addEventListener('visibilitychange', handleVisibilityChange);
});

onUnmounted(() => {
  stopFx();
  if (intersectObserver) {
    intersectObserver.disconnect();
    intersectObserver = null;
  }
  document.removeEventListener('visibilitychange', handleVisibilityChange);
});
</script>

<template>
  <section
    ref="heroContainerRef"
    class="relative w-full overflow-hidden select-none pt-6 pb-10 sm:pt-11 sm:pb-14 md:pt-12 md:pb-16 px-3.5 sm:px-6 flex flex-col items-center justify-center bg-background"
    @mousemove="handlePointerMove"
    @mouseleave="handlePointerLeave"
  >
    <!-- 顶部背景层：底部刻意内缩 2px，彻底杜绝移动端高 DPR 子像素渲染露出 1px 黑色底边线 -->
    <div class="absolute inset-x-0 top-0 bottom-[2px] overflow-hidden bg-[#1B1D1F] pointer-events-none" aria-hidden="true">
      <!-- 模式 A：自定义背景图 + 暗色遮罩 -->
      <template v-if="useCustomBg">
        <img
          :src="customBgUrl"
          alt=""
          class="w-full h-full object-cover object-center"
          @error="bgImageLoadFailed = true"
        />
        <div class="absolute inset-0 bg-black/35" />
      </template>

      <!-- 模式 B：稀疏动态微星粒子网络 Canvas -->
      <canvas
        v-else
        ref="fxCanvasRef"
        class="w-full h-full block"
      />
    </div>

    <!-- 底部丝滑渐变过渡融入页面背景（使用有效 hsl(var(--background)) 语法，末端 100% 实色衔接且无移动端黑边线） -->
    <div
      class="absolute inset-x-0 -bottom-px h-24 sm:h-28 pointer-events-none"
      style="background: linear-gradient(to bottom, hsl(var(--background) / 0) 0%, hsl(var(--background) / 0.25) 35%, hsl(var(--background) / 0.72) 70%, hsl(var(--background)) 93%, hsl(var(--background)) 100%);"
      aria-hidden="true"
    />

    <!-- 居中搜索主容器 -->
    <div class="relative z-10 w-full max-w-[42.5rem] flex flex-col items-center gap-3.5 sm:gap-4">
      <!-- 顶部精简搜索引擎切换栏（可在系统设置 -> 站点设置中自定义增删与排序） -->
      <nav
        class="flex items-center justify-center gap-5 sm:gap-7 flex-wrap"
        aria-label="搜索引擎切换"
      >
        <button
          v-for="eng in searchEngines"
          :key="eng.id"
          type="button"
          class="relative pb-1.5 text-xs sm:text-[0.8125rem] tracking-wide transition-colors cursor-pointer bg-transparent border-0"
          :class="
            selectedEngine.id === eng.id
              ? 'text-white font-semibold'
              : 'text-white/75 hover:text-white font-normal'
          "
          @click="selectEngine(eng)"
        >
          <span>{{ eng.name }}</span>
          <span
            v-if="selectedEngine.id === eng.id"
            class="absolute left-1/2 -translate-x-1/2 bottom-0 w-5 h-[2px] rounded-full bg-white shadow-[0_0_8px_rgba(255,255,255,0.85)]"
          />
        </button>
      </nav>

      <!-- 居中暗色毛玻璃胶囊搜索框（输入即自动筛选下方站内书签，回车/点击按钮跳转所选引擎） -->
      <div
        class="w-full h-11 sm:h-12 rounded-full bg-black/50 hover:bg-black/55 focus-within:bg-black/60 backdrop-blur-md border border-white/15 focus-within:border-white/35 shadow-[0_8px_30px_rgba(0,0,0,0.28)] flex items-center pl-5 pr-2 transition-all duration-200"
      >
        <input
          v-model="modelValue"
          type="text"
          class="flex-1 min-w-0 bg-transparent text-[0.8125rem] sm:text-sm text-white placeholder:text-white/60 outline-none"
          :placeholder="searchPlaceholder"
          autocomplete="off"
          @keyup.enter="handleSearch"
        />
        <button
          v-if="modelValue"
          type="button"
          class="size-7 rounded-full flex items-center justify-center text-white/60 hover:text-white hover:bg-white/10 transition-colors cursor-pointer bg-transparent border-0 mr-0.5 shrink-0"
          title="清空"
          @click="clearInput"
        >
          <X class="size-3.5" />
        </button>
        <button
          type="button"
          class="size-8 sm:size-9 rounded-full flex items-center justify-center text-white/85 hover:text-white hover:bg-white/15 transition-colors cursor-pointer bg-transparent border-0 shrink-0"
          :title="`使用 ${selectedEngine.name} 搜索 (Enter)`"
          @click="handleSearch"
        >
          <Search class="size-4" />
        </button>
      </div>
    </div>
  </section>
</template>
