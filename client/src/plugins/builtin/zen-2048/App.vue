<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { RotateCcw, Trophy } from 'lucide-vue-next';
import { useAuthStore } from '@/stores/auth';

const props = defineProps<{ active?: boolean }>();
const authStore = useAuthStore();

function bestKey(): string {
  return authStore.isLoggedIn ? 'zl_2048_best_v1' : 'zl_2048_best_guest_v1';
}

function loadBest(): number {
  try {
    return Number(localStorage.getItem(bestKey())) || 0;
  } catch {
    return 0;
  }
}

const grid = ref<number[][]>(Array.from({ length: 4 }, () => [0, 0, 0, 0]));
const score = ref(0);
const best = ref(loadBest());
const gameOver = ref(false);
const won = ref(false);

watch(() => authStore.isLoggedIn, () => {
  best.value = loadBest();
});

function spawnTile(board: number[][]) {
  const empty: Array<[number, number]> = [];
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (board[r][c] === 0) empty.push([r, c]);
    }
  }
  if (empty.length === 0) return;
  const [r, c] = empty[Math.floor(Math.random() * empty.length)];
  board[r][c] = Math.random() < 0.9 ? 2 : 4;
}

function resetGame() {
  const b = Array.from({ length: 4 }, () => [0, 0, 0, 0]);
  spawnTile(b);
  spawnTile(b);
  grid.value = b;
  score.value = 0;
  gameOver.value = false;
  won.value = false;
}

function slideLine(line: number[]): { next: number[]; gained: number } {
  const vals = line.filter((x) => x !== 0);
  const out: number[] = [];
  let gained = 0;
  for (let i = 0; i < vals.length; i++) {
    if (i + 1 < vals.length && vals[i] === vals[i + 1]) {
      const merged = vals[i] * 2;
      out.push(merged);
      gained += merged;
      if (merged === 2048) won.value = true;
      i++;
    } else {
      out.push(vals[i]);
    }
  }
  while (out.length < 4) out.push(0);
  return { next: out, gained };
}

function hasMoves(b: number[][]): boolean {
  for (let r = 0; r < 4; r++) {
    for (let c = 0; c < 4; c++) {
      if (b[r][c] === 0) return true;
      if (c < 3 && b[r][c] === b[r][c + 1]) return true;
      if (r < 3 && b[r][c] === b[r + 1][c]) return true;
    }
  }
  return false;
}

function move(dir: 'left' | 'right' | 'up' | 'down') {
  if (gameOver.value) return;
  const b = grid.value.map((r) => [...r]);
  let moved = false;
  let totalGained = 0;

  for (let i = 0; i < 4; i++) {
    let line: number[] = [];
    if (dir === 'left') line = [b[i][0], b[i][1], b[i][2], b[i][3]];
    else if (dir === 'right') line = [b[i][3], b[i][2], b[i][1], b[i][0]];
    else if (dir === 'up') line = [b[0][i], b[1][i], b[2][i], b[3][i]];
    else line = [b[3][i], b[2][i], b[1][i], b[0][i]];

    const { next, gained } = slideLine(line);
    totalGained += gained;
    if (next.some((v, idx) => v !== line[idx])) moved = true;

    for (let j = 0; j < 4; j++) {
      if (dir === 'left') b[i][j] = next[j];
      else if (dir === 'right') b[i][3 - j] = next[j];
      else if (dir === 'up') b[j][i] = next[j];
      else b[3 - j][i] = next[j];
    }
  }

  if (!moved) return;
  spawnTile(b);
  grid.value = b;
  score.value += totalGained;
  if (score.value > best.value) {
    best.value = score.value;
    try {
      localStorage.setItem(bestKey(), String(best.value));
    } catch {}
  }
  if (!hasMoves(b)) {
    gameOver.value = true;
  }
}

const TILE_STYLES: Record<number, string> = {
  0: 'bg-foreground/[0.06] text-transparent',
  2: 'bg-amber-100 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100',
  4: 'bg-amber-200 text-zinc-900 dark:bg-zinc-700 dark:text-amber-100',
  8: 'bg-orange-400 text-white',
  16: 'bg-orange-500 text-white',
  32: 'bg-rose-500 text-white',
  64: 'bg-red-600 text-white',
  128: 'bg-amber-400 text-zinc-950',
  256: 'bg-amber-500 text-white',
  512: 'bg-yellow-500 text-zinc-950',
  1024: 'bg-indigo-500 text-white',
  2048: 'bg-gradient-to-br from-amber-400 to-rose-500 text-white shadow-lg',
};

const flatTiles = computed(() => grid.value.flat());

let touchStartX = 0;
let touchStartY = 0;
function onTouchStart(e: TouchEvent) {
  touchStartX = e.touches[0]?.clientX ?? 0;
  touchStartY = e.touches[0]?.clientY ?? 0;
}
function onTouchEnd(e: TouchEvent) {
  const dx = (e.changedTouches[0]?.clientX ?? 0) - touchStartX;
  const dy = (e.changedTouches[0]?.clientY ?? 0) - touchStartY;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  if (Math.abs(dx) > Math.abs(dy)) move(dx > 0 ? 'right' : 'left');
  else move(dy > 0 ? 'down' : 'up');
}

function onKeydown(e: KeyboardEvent) {
  if (props.active === false) return;
  const target = e.target as HTMLElement | null;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { e.preventDefault(); move('left'); }
  else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { e.preventDefault(); move('right'); }
  else if (e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') { e.preventDefault(); move('up'); }
  else if (e.key === 'ArrowDown' || e.key === 's' || e.key === 'S') { e.preventDefault(); move('down'); }
}

onMounted(() => {
  resetGame();
  window.addEventListener('keydown', onKeydown);
});
onUnmounted(() => {
  window.removeEventListener('keydown', onKeydown);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex flex-col items-center justify-center p-5 overflow-y-auto select-none">
    <div class="w-full max-w-sm space-y-4">
      <!-- Score & Restart Header -->
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <div class="rounded-xl bg-foreground/[0.06] px-3.5 py-1.5 text-center">
            <div class="text-[10px] text-muted-foreground">当前分数</div>
            <div class="text-base font-bold font-mono tabular-nums text-foreground">{{ score }}</div>
          </div>
          <div class="rounded-xl bg-amber-500/12 px-3.5 py-1.5 text-center">
            <div class="text-[10px] text-amber-600 dark:text-amber-400 inline-flex items-center gap-0.5"><Trophy class="size-2.5" /> 最高分</div>
            <div class="text-base font-bold font-mono tabular-nums text-foreground">{{ best }}</div>
          </div>
        </div>
        <button
          type="button"
          class="h-9 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:opacity-90 active:scale-95 transition-all"
          @click="resetGame"
        >
          <RotateCcw class="size-3.5" />
          <span>新局</span>
        </button>
      </div>

      <!-- 4x4 Board -->
      <div
        class="relative rounded-3xl border bg-card/90 p-3 grid grid-cols-4 gap-2.5 aspect-square shadow-sm touch-none"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
        @touchstart.passive="onTouchStart"
        @touchend.passive="onTouchEnd"
      >
        <div
          v-for="(val, idx) in flatTiles"
          :key="idx"
          class="rounded-2xl flex items-center justify-center font-bold font-mono tabular-nums transition-all duration-150"
          :class="[
            TILE_STYLES[val] || 'bg-purple-600 text-white',
            val >= 1024 ? 'text-xl' : val >= 128 ? 'text-2xl' : 'text-3xl',
          ]"
        >
          {{ val || '' }}
        </div>

        <!-- Game Over Overlay -->
        <div
          v-if="gameOver"
          class="absolute inset-0 rounded-3xl bg-black/65 backdrop-blur-sm flex flex-col items-center justify-center gap-3 text-white"
        >
          <div class="text-xl font-bold">{{ won ? '恭喜达成 2048!' : '游戏结束' }}</div>
          <div class="text-xs opacity-80">本局得分：{{ score }}</div>
          <button
            type="button"
            class="h-9 px-5 rounded-full bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold cursor-pointer"
            @click="resetGame"
          >
            再来一局
          </button>
        </div>
      </div>

      <p class="text-center text-[11px] text-muted-foreground m-0">
        使用键盘方向键 / WASD 或滑动棋盘合并相同数字
      </p>
    </div>
  </div>
</template>
