<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted, onActivated, onDeactivated, type Ref } from 'vue';
import { Plus, Check, RotateCcw, Shuffle, Trash2, ArrowLeft, CheckCircle2, X } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const headerActionsEl = inject<Ref<HTMLElement | null>>('studyHeaderActions', ref(null));
const isActivated = ref(true);

interface FlashCard {
  id: string;
  deck: string;
  front: string;
  back: string;
  mastered: boolean;
}

const authStore = useAuthStore();
const activeDeck = ref('全部');
const onlyUnmastered = ref(false);
const currentIndex = ref(0);
const flipped = ref(false);
const showCreate = ref(false);

const formDeck = ref('英语词汇');
const formFront = ref('');
const formBack = ref('');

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
    return Array.isArray(parsed) ? parsed : defaultCards();
  } catch {
    return defaultCards();
  }
}

const cards = ref<FlashCard[]>(loadCards());

function persist() {
  try {
    localStorage.setItem(getKey(), JSON.stringify(cards.value));
    window.dispatchEvent(new CustomEvent('zenlink:flashcards-updated'));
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

const deckAllCards = computed(() =>
  activeDeck.value === '全部' ? cards.value : cards.value.filter((c) => c.deck === activeDeck.value)
);

const visibleCards = computed(() =>
  onlyUnmastered.value ? deckAllCards.value.filter((c) => !c.mastered) : deckAllCards.value
);

const safeIndex = computed(() =>
  visibleCards.value.length > 0 ? currentIndex.value % visibleCards.value.length : 0
);

const currentCard = computed<FlashCard | null>(() => {
  if (visibleCards.value.length === 0) return null;
  return visibleCards.value[safeIndex.value] || null;
});

const masteredCount = computed(() => deckAllCards.value.filter((c) => c.mastered).length);
const masteryPct = computed(() =>
  deckAllCards.value.length > 0 ? Math.round((masteredCount.value / deckAllCards.value.length) * 100) : 0
);

function selectDeck(deck: string) {
  activeDeck.value = deck;
  showCreate.value = false;
  currentIndex.value = 0;
  flipped.value = false;
}

function selectCardAt(idx: number) {
  showCreate.value = false;
  currentIndex.value = idx;
  flipped.value = false;
}

function nextCard() {
  if (visibleCards.value.length === 0) return;
  flipped.value = false;
  currentIndex.value = (safeIndex.value + 1) % visibleCards.value.length;
}

function markMastered(val: boolean) {
  const cur = currentCard.value;
  if (!cur) return;
  cur.mastered = val;
  persist();
  flipped.value = false;
  if (onlyUnmastered.value && val) {
    if (currentIndex.value >= visibleCards.value.length) currentIndex.value = 0;
  } else {
    nextCard();
  }
}

function resetDeckMastery() {
  deckAllCards.value.forEach((c) => {
    c.mastered = false;
  });
  currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已重置本牌组掌握状态');
}

function restoreSamples() {
  cards.value = defaultCards();
  activeDeck.value = '全部';
  onlyUnmastered.value = false;
  currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已恢复示例闪卡');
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
  const targetDeck = formDeck.value.trim() || '自定义';
  cards.value.unshift({
    id: `fc-${Date.now()}`,
    deck: targetDeck,
    front: formFront.value.trim(),
    back: formBack.value.trim(),
    mastered: false,
  });
  formFront.value = '';
  formBack.value = '';
  showCreate.value = false;
  activeDeck.value = targetDeck;
  currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已添加闪卡');
}

function deleteCardById(id: string) {
  cards.value = cards.value.filter((c) => c.id !== id);
  if (currentIndex.value >= visibleCards.value.length) currentIndex.value = 0;
  flipped.value = false;
  persist();
  toast.success('已删除该闪卡');
}

function onKeydown(e: KeyboardEvent) {
  if (!isActivated.value || props.active === false || showCreate.value || !currentCard.value) return;
  const target = e.target as HTMLElement | null;
  const tag = (target?.tagName || '').toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'button') return;
  if (e.code === 'Space') {
    e.preventDefault();
    flipped.value = !flipped.value;
  } else if (e.key === '1' || e.key === 'ArrowLeft') {
    e.preventDefault();
    markMastered(false);
  } else if (e.key === '2' || e.key === 'ArrowRight') {
    e.preventDefault();
    markMastered(true);
  }
}

onActivated(() => {
  isActivated.value = true;
});
onDeactivated(() => {
  isActivated.value = false;
});

onMounted(() => window.addEventListener('keydown', onKeydown));
onUnmounted(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="flex-1 min-h-0 h-full overflow-y-auto lg:overflow-hidden p-4 sm:p-5 select-none">
    <!-- Teleport compact New Card button into unified top bar -->
    <Teleport v-if="isActivated && headerActionsEl" :to="headerActionsEl">
      <button
        type="button"
        class="h-7 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-all"
        :class="showCreate ? 'bg-foreground/[0.1] text-foreground' : 'bg-primary text-primary-foreground shadow-xs hover:opacity-92'"
        @click="showCreate = !showCreate; if (showCreate && activeDeck !== '全部') formDeck = activeDeck"
      >
        <ArrowLeft v-if="showCreate" class="size-3.5" />
        <Plus v-else class="size-3.5" />
        <span>{{ showCreate ? '返回练习' : '新建闪卡' }}</span>
      </button>
    </Teleport>

    <!-- Balanced 2-Column Desktop Layout (Left: Deck & Card Catalog | Right: 3D Study Stage) -->
    <div class="lg:h-full min-h-0 grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4 sm:gap-5">
      <!-- Left Column: Deck Filter + Clickable Card Catalog + Mastery Progress -->
      <section
        class="order-2 lg:order-1 min-h-0 flex flex-col rounded-2xl border overflow-hidden"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <!-- Deck Pills & Filter -->
        <div class="p-3.5 border-b space-y-2.5 shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-center justify-between gap-2">
            <span class="text-xs font-semibold text-foreground">牌组与卡片</span>
            <button
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] font-medium transition-all cursor-pointer"
              :class="
                onlyUnmastered
                  ? 'bg-amber-500/18 text-amber-600 dark:text-amber-400'
                  : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'
              "
              @click="onlyUnmastered = !onlyUnmastered; currentIndex = 0; flipped = false"
            >
              仅看未掌握
            </button>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="d in decks"
              :key="d"
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] whitespace-nowrap inline-flex items-center gap-1 transition-all cursor-pointer"
              :class="
                activeDeck === d
                  ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                  : 'bg-foreground/[0.05] text-muted-foreground hover:text-foreground hover:bg-foreground/[0.1]'
              "
              @click="selectDeck(d)"
            >
              <span>{{ d }}</span>
              <span class="text-[10px] opacity-75 tabular-nums">
                {{ d === '全部' ? cards.length : cards.filter((c) => c.deck === d).length }}
              </span>
            </button>
          </div>
        </div>

        <!-- Scrollable Card Catalog -->
        <div class="flex-1 min-h-[160px] max-h-[260px] lg:max-h-none overflow-y-auto p-2 space-y-1">
          <div
            v-for="(card, idx) in visibleCards"
            :key="card.id"
            class="group flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs cursor-pointer transition-colors"
            :class="
              !showCreate && currentCard?.id === card.id
                ? 'bg-primary/12 text-foreground font-medium ring-1 ring-primary/25'
                : 'hover:bg-foreground/[0.05] text-foreground/85'
            "
            @click="selectCardAt(idx)"
          >
            <div class="min-w-0 flex-1 flex items-center gap-2">
              <span
                class="size-2 rounded-full shrink-0"
                :class="card.mastered ? 'bg-emerald-500' : 'bg-foreground/20'"
              />
              <div class="min-w-0">
                <div class="truncate">{{ card.front }}</div>
                <div v-if="activeDeck === '全部'" class="text-[10px] text-muted-foreground truncate">
                  {{ card.deck }}
                </div>
              </div>
            </div>
            <button
              type="button"
              class="opacity-70 lg:opacity-0 lg:group-hover:opacity-100 size-5 rounded-md flex items-center justify-center text-muted-foreground hover:text-destructive hover:bg-destructive/10 shrink-0 cursor-pointer transition-all"
              title="删除此卡"
              aria-label="删除此卡"
              @click.stop="deleteCardById(card.id)"
            >
              <X class="size-3" />
            </button>
          </div>

          <div v-if="visibleCards.length === 0" class="py-10 text-center text-xs text-muted-foreground">
            {{ deckAllCards.length > 0 ? '已全部掌握' : '暂无闪卡' }}
          </div>
        </div>

        <!-- Mastery Progress Footer -->
        <div
          class="px-3.5 py-3 border-t space-y-1.5 shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
            <span>已掌握 {{ masteredCount }} / {{ deckAllCards.length }}</span>
            <button
              v-if="masteredCount > 0"
              type="button"
              class="hover:text-foreground transition-colors cursor-pointer"
              @click="resetDeckMastery"
            >
              重置进度
            </button>
          </div>
          <div class="h-1.5 w-full rounded-full bg-foreground/[0.07] overflow-hidden">
            <div class="h-full rounded-full bg-emerald-500 transition-all duration-300" :style="{ width: `${masteryPct}%` }" />
          </div>
        </div>
      </section>

      <!-- Right Column: Focused 3D Study / Create Stage -->
      <section
        class="order-1 lg:order-2 min-h-0 flex flex-col rounded-2xl border p-5 sm:p-7 justify-center overflow-y-auto"
        :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
      >
        <!-- Create Form -->
        <form
          v-if="showCreate"
          class="w-full max-w-lg mx-auto space-y-3.5 my-auto"
          @submit.prevent="addCard"
        >
          <h2 class="text-sm font-semibold text-foreground m-0">新建记忆闪卡</h2>
          <input
            v-model="formDeck"
            type="text"
            maxlength="24"
            placeholder="牌组名称（如：英语词汇 / 面试题）"
            class="w-full h-9 px-3.5 rounded-xl bg-foreground/[0.06] text-xs text-foreground outline-none focus:ring-2 focus:ring-primary/35 select-text"
          />
          <textarea
            v-model="formFront"
            rows="3"
            placeholder="正面：问题 / 单词 / 命令..."
            class="w-full p-3.5 rounded-xl bg-foreground/[0.06] text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 resize-none select-text"
          />
          <textarea
            v-model="formBack"
            rows="4"
            placeholder="背面：答案 / 释义 / 解析..."
            class="w-full p-3.5 rounded-xl bg-foreground/[0.06] text-sm text-foreground outline-none focus:ring-2 focus:ring-primary/35 resize-none select-text"
          />
          <div class="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              class="h-8 px-4 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-xs text-foreground cursor-pointer transition-colors"
              @click="showCreate = false"
            >
              取消
            </button>
            <button
              type="submit"
              class="h-8 px-5 rounded-full bg-primary hover:opacity-92 text-primary-foreground text-xs font-semibold cursor-pointer shadow-xs transition-all"
            >
              保存闪卡
            </button>
          </div>
        </form>

        <!-- Study Stage -->
        <div v-else-if="currentCard" class="w-full max-w-2xl mx-auto space-y-5 my-auto">
          <div class="flex items-center justify-between text-xs text-muted-foreground">
            <span class="tabular-nums">
              {{ currentCard.deck }} · 第 {{ safeIndex + 1 }} / {{ visibleCards.length }} 张
            </span>
            <div class="flex items-center gap-1.5">
              <button
                type="button"
                class="h-7 px-2.5 rounded-full bg-foreground/[0.06] hover:bg-foreground/[0.12] text-foreground/85 inline-flex items-center gap-1 cursor-pointer transition-colors"
                @click="shuffleDeck"
              >
                <Shuffle class="size-3" />
                <span>打乱</span>
              </button>
              <button
                type="button"
                class="size-7 rounded-full bg-foreground/[0.06] hover:bg-destructive/15 hover:text-destructive flex items-center justify-center cursor-pointer transition-colors"
                title="删除此卡"
                aria-label="删除此卡"
                @click="deleteCardById(currentCard.id)"
              >
                <Trash2 class="size-3.5" />
              </button>
            </div>
          </div>

          <!-- Tactile 3D-Flip Flashcard -->
          <button
            type="button"
            class="w-full min-h-[240px] sm:min-h-[290px] lg:min-h-[320px] cursor-pointer focus-visible:outline-none [perspective:1200px]"
            aria-label="翻转闪卡"
            @click="flipped = !flipped"
          >
            <div
              class="relative w-full min-h-[240px] sm:min-h-[290px] lg:min-h-[320px] [transform-style:preserve-3d] transition-transform duration-500"
              :style="{ transform: flipped ? 'rotateY(180deg)' : 'rotateY(0deg)' }"
            >
              <div
                class="absolute inset-0 rounded-[24px] border bg-background/70 p-7 sm:p-10 shadow-sm flex flex-col items-center justify-center text-center gap-3 [backface-visibility:hidden]"
                :style="{ borderColor: 'var(--zen-glass-border)' }"
              >
                <span class="text-[11px] font-medium text-muted-foreground tracking-wider">点击或按空格查看答案</span>
                <div class="text-2xl sm:text-3xl lg:text-4xl font-bold text-foreground leading-snug break-words max-w-full">
                  {{ currentCard.front }}
                </div>
                <span
                  v-if="currentCard.mastered"
                  class="mt-1 px-2.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-[11px] font-medium"
                >
                  已掌握
                </span>
              </div>

              <div
                class="absolute inset-0 rounded-[24px] border p-7 sm:p-10 shadow-sm flex flex-col items-center justify-center text-center gap-3 [backface-visibility:hidden] [transform:rotateY(180deg)] bg-primary/[0.08]"
                :style="{ borderColor: 'hsl(var(--primary) / 0.28)' }"
              >
                <span class="text-[11px] font-medium text-primary tracking-wider">答案与解析</span>
                <div class="text-lg sm:text-xl font-semibold text-foreground leading-relaxed break-words max-w-full">
                  {{ currentCard.back }}
                </div>
              </div>
            </div>
          </button>

          <div class="flex items-center justify-center gap-3">
            <button
              type="button"
              class="h-10 px-5 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer active:scale-95 transition-all"
              title="快捷键 1 或 ←"
              @click="markMastered(false)"
            >
              <RotateCcw class="size-3.5" />
              <span>再复习</span>
            </button>
            <button
              type="button"
              class="h-10 px-6 rounded-full bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer active:scale-95 transition-all"
              title="快捷键 2 或 →"
              @click="markMastered(true)"
            >
              <Check class="size-4" />
              <span>已掌握，下一张</span>
            </button>
          </div>
        </div>

        <!-- Empty / All-Mastered State -->
        <div v-else class="w-full max-w-md mx-auto py-10 text-center space-y-3 my-auto">
          <CheckCircle2 class="size-10 mx-auto text-emerald-500/85" />
          <div class="text-sm font-semibold text-foreground">
            {{ deckAllCards.length > 0 ? '本牌组已全部掌握！' : '还没有记忆闪卡' }}
          </div>
          <div class="flex items-center justify-center gap-2 pt-1 flex-wrap">
            <button
              v-if="deckAllCards.length > 0"
              type="button"
              class="h-8 px-4 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer hover:opacity-92 transition-all"
              @click="resetDeckMastery"
            >
              重新复习全部
            </button>
            <button
              v-else
              type="button"
              class="h-8 px-4 rounded-full bg-primary text-primary-foreground text-xs font-medium cursor-pointer hover:opacity-92 transition-all"
              @click="restoreSamples"
            >
              恢复示例卡片
            </button>
            <button
              type="button"
              class="h-8 px-4 rounded-full bg-foreground/[0.07] hover:bg-foreground/[0.13] text-xs text-foreground cursor-pointer transition-colors"
              @click="showCreate = true"
            >
              新建闪卡
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
