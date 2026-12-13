<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Plus, Check, RotateCcw, Shuffle, Trash2 } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

interface FlashCard {
  id: string;
  deck: string;
  front: string;
  back: string;
  mastered: boolean;
}

const authStore = useAuthStore();
const mobileSidebarOpen = ref(false);
const activeDeck = ref('全部');
const currentIndex = ref(0);
const flipped = ref(false);
const showCreate = ref(false);

const formDeck = ref('英语词汇');
const formFront = ref('');
const formBack = ref('');

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

function getKey() {
  return authStore.isLoggedIn ? 'zl_flashcards_v1' : 'zl_flashcards_guest_v1';
}

function defaultCards(): FlashCard[] {
  return [
    { id: 'fc-1', deck: '英语词汇', front: 'Idempotent', back: '幂等的：同一操作执行一次或多次产生相同结果', mastered: false },
    { id: 'fc-2', deck: '英语词汇', front: 'Ephemeral', back: '短暂的、瞬息的（常用于描述临时存储或容器）', mastered: false },
    { id: 'fc-3', deck: 'Linux 命令', front: 'lsof -i :3000', back: '列出当前占用 3000 端口的进程与 PID', mastered: false },
    { id: 'fc-4', deck: 'Linux 命令', front: 'tar -czvf a.tar.gz dir/', back: '将目录打包并使用 gzip 压缩归档', mastered: false },
    { id: 'fc-5', deck: '前端面试', front: 'HTTP 304 Not Modified', back: '资源未变更，命中 ETag / Last-Modified 协商缓存，复用本地副本', mastered: false },
    { id: 'fc-6', deck: '前端面试', front: 'CSS contain: layout paint', back: '将元素的布局与绘制隔离开，减少全局重排与重绘开销', mastered: false },
  ];
}

function loadCards(): FlashCard[] {
  try {
    const raw = localStorage.getItem(getKey());
    if (!raw) return defaultCards();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : defaultCards();
  } catch {
    return defaultCards();
  }
}

const cards = ref<FlashCard[]>(loadCards());

function persist() {
  try {
    localStorage.setItem(getKey(), JSON.stringify(cards.value));
  } catch {}
}

watch(
  () => authStore.isLoggedIn,
  () => {
    cards.value = loadCards();
    currentIndex.value = 0;
    flipped.value = false;
  }
);

const decks = computed(() => {
  const set = new Set<string>(['全部']);
  cards.value.forEach((c) => set.add(c.deck));
  return Array.from(set);
});

const deckCards = computed(() =>
  activeDeck.value === '全部' ? cards.value : cards.value.filter((c) => c.deck === activeDeck.value)
);

const currentCard = computed<FlashCard | null>(() => {
  if (deckCards.value.length === 0) return null;
  const safeIdx = currentIndex.value % deckCards.value.length;
  return deckCards.value[safeIdx] || null;
});

const masteredCount = computed(() => deckCards.value.filter((c) => c.mastered).length);

function nextCard() {
  if (deckCards.value.length === 0) return;
  flipped.value = false;
  currentIndex.value = (currentIndex.value + 1) % deckCards.value.length;
}

function markMastered(val: boolean) {
  if (!currentCard.value) return;
  currentCard.value.mastered = val;
  persist();
  nextCard();
}

function shuffleDeck() {
  for (let i = cards.value.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [cards.value[i], cards.value[j]] = [cards.value[j], cards.value[i]];
  }
  currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已打乱牌组顺序');
}

function addCard() {
  if (!formFront.value.trim() || !formBack.value.trim()) {
    toast.error('请填写正面问题与背面答案');
    return;
  }
  cards.value.unshift({
    id: `fc-${Date.now()}`,
    deck: formDeck.value.trim() || '自定义',
    front: formFront.value.trim(),
    back: formBack.value.trim(),
    mastered: false,
  });
  formFront.value = '';
  formBack.value = '';
  showCreate.value = false;
  currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已添加闪卡');
}

function deleteCurrent() {
  if (!currentCard.value) return;
  cards.value = cards.value.filter((c) => c.id !== currentCard.value!.id);
  currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已删除该闪卡');
}
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="p-3">
        <button
          type="button"
          class="w-full h-9 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
          @click="showCreate = true; mobileSidebarOpen = false"
        >
          <Plus class="size-3.5" />新建闪卡
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2.5 space-y-1">
        <button
          v-for="d in decks"
          :key="d"
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center justify-between text-xs font-medium transition-colors cursor-pointer"
          :class="
            activeDeck === d && !showCreate
              ? 'bg-primary text-primary-foreground shadow-xs'
              : 'bg-transparent hover:bg-muted/60 text-foreground'
          "
          @click="activeDeck = d; showCreate = false; currentIndex = 0; flipped = false; mobileSidebarOpen = false"
        >
          <span class="truncate">{{ d }}</span>
          <span class="text-[10.5px] opacity-75 tabular-nums">
            {{ d === '全部' ? cards.length : cards.filter((c) => c.deck === d).length }}
          </span>
        </button>
      </div>

      <div class="p-3 border-t border-border/60 text-xs text-muted-foreground flex items-center justify-between tabular-nums">
        <span>已掌握</span>
        <span class="font-semibold text-foreground">{{ masteredCount }} / {{ deckCards.length }}</span>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-8 flex flex-col items-center justify-center">
      <!-- Inline Create -->
      <div v-if="showCreate" class="w-full max-w-lg space-y-4">
        <div class="flex items-center justify-between">
          <h2 class="text-lg font-semibold">新建记忆闪卡</h2>
          <button type="button" class="text-xs text-muted-foreground hover:text-foreground cursor-pointer" @click="showCreate = false">返回练习</button>
        </div>
        <div class="space-y-3">
          <input v-model="formDeck" type="text" placeholder="牌组名称（如：英语词汇 / 面试题）" class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 text-xs outline-none" />
          <textarea v-model="formFront" rows="3" placeholder="正面（问题 / 单词 / 命令）..." class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 text-sm outline-none resize-none" />
          <textarea v-model="formBack" rows="4" placeholder="背面（答案 / 释义 / 解析）..." class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 text-sm outline-none resize-none" />
          <button type="button" class="h-9 px-5 rounded-full bg-primary text-primary-foreground text-xs font-semibold cursor-pointer" @click="addCard">保存闪卡</button>
        </div>
      </div>

      <!-- Flashcard Study Stage -->
      <div v-else-if="currentCard" class="w-full max-w-xl space-y-6">
        <div class="flex items-center justify-between text-xs text-muted-foreground">
          <span>{{ currentCard.deck }} · 第 {{ (currentIndex % deckCards.length) + 1 }} / {{ deckCards.length }} 张</span>
          <div class="flex items-center gap-1.5">
            <button type="button" class="h-7 px-2.5 rounded-full bg-muted hover:bg-muted/80 inline-flex items-center gap-1 cursor-pointer" @click="shuffleDeck">
              <Shuffle class="size-3" />打乱
            </button>
            <button type="button" class="size-7 rounded-full bg-muted hover:bg-rose-500/15 hover:text-rose-500 flex items-center justify-center cursor-pointer" title="删除卡片" @click="deleteCurrent">
              <Trash2 class="size-3.5" />
            </button>
          </div>
        </div>

        <!-- Flippable Card -->
        <button
          type="button"
          class="w-full min-h-[240px] rounded-[28px] p-7 sm:p-9 border transition-all duration-300 flex flex-col items-center justify-center text-center gap-3 cursor-pointer shadow-lg select-none"
          :class="
            flipped
              ? 'bg-gradient-to-br from-violet-600 to-indigo-700 text-white border-white/20'
              : 'bg-muted/40 hover:bg-muted/55 text-foreground border-border/60'
          "
          @click="flipped = !flipped"
        >
          <span class="text-[11px] font-semibold uppercase tracking-widest opacity-70">
            {{ flipped ? '答案与解析' : '点击翻面查看答案' }}
          </span>
          <div class="text-xl sm:text-2xl font-bold leading-relaxed break-words max-w-full">
            {{ flipped ? currentCard.back : currentCard.front }}
          </div>
          <span v-if="currentCard.mastered" class="mt-2 px-2.5 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[11px] font-semibold">
            已掌握
          </span>
        </button>

        <!-- Study Controls -->
        <div class="flex items-center justify-center gap-3">
          <button
            type="button"
            class="h-10 px-5 rounded-full bg-amber-500/15 text-amber-600 dark:text-amber-400 hover:bg-amber-500/25 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            @click="markMastered(false)"
          >
            <RotateCcw class="size-3.5" />再复习
          </button>
          <button
            type="button"
            class="h-10 px-6 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
            @click="markMastered(true)"
          >
            <Check class="size-4" />已掌握，下一张
          </button>
        </div>
      </div>
    </main>
  </div>
</template>
