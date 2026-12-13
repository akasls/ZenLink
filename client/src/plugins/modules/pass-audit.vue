<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { ShieldCheck, KeyRound, Copy, RefreshCw, Eye, EyeOff, AlertTriangle } from 'lucide-vue-next';
import { Slider } from '@/components/ui/slider';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'audit' | 'passphrase'>('audit');
const mobileSidebarOpen = ref(false);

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

async function copyText(val: string) {
  if (!val) return;
  try {
    await navigator.clipboard.writeText(val);
    toast.success('已复制到剪贴板');
  } catch {
    toast.error('复制失败');
  }
}

// 1. Entropy Auditor
const candidate = ref('');
const reveal = ref(true);

const auditResult = computed(() => {
  const pwd = candidate.value;
  if (!pwd) {
    return {
      entropy: 0,
      pool: 0,
      score: 0,
      label: '等待输入',
      color: '#94a3b8',
      crackTime: '-',
      warnings: [] as string[],
    };
  }
  const hasLower = /[a-z]/.test(pwd);
  const hasUpper = /[A-Z]/.test(pwd);
  const hasDigit = /\d/.test(pwd);
  const hasSymbol = /[^a-zA-Z0-9]/.test(pwd);
  let pool = 0;
  if (hasLower) pool += 26;
  if (hasUpper) pool += 26;
  if (hasDigit) pool += 10;
  if (hasSymbol) pool += 33;
  if (pool === 0) pool = 10;

  const entropy = Math.round(pwd.length * Math.log2(pool));
  const warnings: string[] = [];
  if (pwd.length < 12) warnings.push('长度不足 12 位，建议至少 14 位以上');
  if (/^(123456|password|admin|qwerty|111111)/i.test(pwd)) warnings.push('命中高频弱口令前缀，极易被字典秒破');
  if (/(.)\1{2,}/.test(pwd)) warnings.push('包含连续重复字符，会显著降低实际熵值');
  if (!hasSymbol && pwd.length < 16) warnings.push('未包含特殊符号或足够长度');

  // Offline fast GPU cracking estimate (~1e10 guesses/sec)
  const seconds = Math.pow(2, Math.max(0, entropy - 1)) / 1e10;
  let crackTime = '瞬间';
  if (seconds >= 3.15e7 * 1e6) crackTime = '百万年以上';
  else if (seconds >= 3.15e7 * 100) crackTime = `${Math.round(seconds / 3.15e7).toLocaleString()} 年`;
  else if (seconds >= 3.15e7) crackTime = `${(seconds / 3.15e7).toFixed(1)} 年`;
  else if (seconds >= 86400) crackTime = `${Math.round(seconds / 86400)} 天`;
  else if (seconds >= 3600) crackTime = `${Math.round(seconds / 3600)} 小时`;
  else if (seconds >= 60) crackTime = `${Math.round(seconds / 60)} 分钟`;
  else if (seconds >= 1) crackTime = `${Math.round(seconds)} 秒`;

  let score = 1;
  let label = '极弱';
  let color = '#ef4444';
  if (entropy >= 80 && warnings.length === 0) {
    score = 4;
    label = '极强';
    color = '#10b981';
  } else if (entropy >= 60) {
    score = 3;
    label = '较强';
    color = '#0ea5e9';
  } else if (entropy >= 40) {
    score = 2;
    label = '中等';
    color = '#f59e0b';
  }

  return { entropy, pool, score, label, color, crackTime, warnings };
});

// 2. Passphrase Generator
const WORDLIST = [
  'alpine', 'amber', 'anchor', 'aurora', 'bamboo', 'beacon', 'breeze', 'canyon',
  'cedar', 'citrus', 'cobalt', 'comet', 'coral', 'crystal', 'delta', 'ember',
  'falcon', 'fjord', 'forest', 'galaxy', 'glacier', 'harbor', 'horizon', 'indigo',
  'island', 'ivory', 'jasper', 'lagoon', 'lantern', 'lotus', 'maple', 'meadow',
  'meteor', 'mirror', 'nebula', 'nectar', 'oasis', 'ocean', 'olive', 'orchid',
  'pebble', 'phoenix', 'planet', 'prism', 'quartz', 'ripple', 'river', 'saffron',
  'saturn', 'silver', 'solar', 'spruce', 'summit', 'timber', 'topaz', 'velvet',
  'voyage', 'willow', 'zephyr', 'zenith',
];

const wordCount = ref([4]);
const separator = ref('-');
const capitalize = ref(true);
const appendNumber = ref(true);
const passphrases = ref<string[]>([]);

function generatePassphrases() {
  const count = wordCount.value[0] || 4;
  const out: string[] = [];
  for (let row = 0; row < 5; row++) {
    const buf = new Uint32Array(count + 1);
    crypto.getRandomValues(buf);
    const words: string[] = [];
    for (let i = 0; i < count; i++) {
      let w = WORDLIST[buf[i] % WORDLIST.length];
      if (capitalize.value) w = w.charAt(0).toUpperCase() + w.slice(1);
      words.push(w);
    }
    if (appendNumber.value) {
      words.push(String((buf[count] % 900) + 100));
    }
    out.push(words.join(separator.value));
  }
  passphrases.value = out;
}

generatePassphrases();
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[232px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'audit' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'audit'; mobileSidebarOpen = false"
        >
          <ShieldCheck class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">密码强度体检</div>
            <div class="text-[10.5px] opacity-70 truncate">熵值与抗破解评估</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'passphrase' ? 'bg-primary text-primary-foreground' : 'hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'passphrase'; mobileSidebarOpen = false"
        >
          <KeyRound class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">易记词组密码</div>
            <div class="text-[10.5px] opacity-70 truncate">高熵 Diceware 风格</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- 1. Audit -->
      <div v-if="activeTab === 'audit'" class="max-w-2xl mx-auto space-y-5">
        <div>
          <h2 class="text-lg font-semibold">本地密码强度与信息熵体检</h2>
          <p class="text-xs text-muted-foreground mt-0.5">全程 100% 浏览器内存本地运算，绝不上传或保存任何输入</p>
        </div>

        <div class="relative">
          <input
            v-model="candidate"
            :type="reveal ? 'text' : 'password'"
            placeholder="输入待评估的密码..."
            autocomplete="off"
            class="w-full h-12 pl-4 pr-12 rounded-2xl bg-muted/40 border border-border/60 font-mono text-base outline-none"
          />
          <button
            type="button"
            class="size-9 rounded-xl hover:bg-muted absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted-foreground cursor-pointer"
            @click="reveal = !reveal"
          >
            <EyeOff v-if="reveal" class="size-4" />
            <Eye v-else class="size-4" />
          </button>
        </div>

        <!-- 4-segment Strength Bar -->
        <div class="space-y-1.5">
          <div class="grid grid-cols-4 gap-1.5">
            <div
              v-for="n in 4"
              :key="n"
              class="h-2 rounded-full transition-colors"
              :style="{ backgroundColor: n <= auditResult.score ? auditResult.color : undefined }"
              :class="n <= auditResult.score ? '' : 'bg-muted'"
            />
          </div>
          <div class="flex justify-between text-xs">
            <span class="font-semibold" :style="{ color: auditResult.color }">{{ auditResult.label }}</span>
            <span class="text-muted-foreground tabular-nums">字符长度：{{ candidate.length }}</span>
          </div>
        </div>

        <div class="grid grid-cols-3 gap-3">
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">信息熵</div>
            <div class="text-xl font-bold tabular-nums mt-1">{{ auditResult.entropy }} bits</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">字符空间</div>
            <div class="text-xl font-bold tabular-nums mt-1">{{ auditResult.pool }}</div>
          </div>
          <div class="rounded-2xl p-4 bg-muted/35 border border-border/50">
            <div class="text-[11px] text-muted-foreground">离线暴力估算</div>
            <div class="text-base font-bold mt-1.5 truncate">{{ auditResult.crackTime }}</div>
          </div>
        </div>

        <div v-if="auditResult.warnings.length > 0" class="rounded-2xl p-4 bg-amber-500/10 border border-amber-500/20 space-y-1.5">
          <div class="flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400">
            <AlertTriangle class="size-3.5" />安全建议
          </div>
          <ul class="text-xs text-foreground/85 space-y-1 list-disc pl-5">
            <li v-for="(w, i) in auditResult.warnings" :key="i">{{ w }}</li>
          </ul>
        </div>
      </div>

      <!-- 2. Passphrase -->
      <div v-else class="max-w-2xl mx-auto space-y-5">
        <div class="flex items-center justify-between gap-2">
          <div>
            <h2 class="text-lg font-semibold">易记词组密码生成器</h2>
            <p class="text-xs text-muted-foreground mt-0.5">比传统乱码更容易记忆，同时拥有超高抗暴力破解熵值</p>
          </div>
          <button
            type="button"
            class="h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            @click="generatePassphrases"
          >
            <RefreshCw class="size-3.5" />重新生成
          </button>
        </div>

        <div class="rounded-2xl p-4 bg-muted/35 border border-border/50 space-y-3.5">
          <div class="space-y-1.5">
            <div class="flex justify-between text-xs">
              <span>单词数量</span>
              <span class="font-mono font-semibold">{{ wordCount[0] }} 个词</span>
            </div>
            <Slider v-model="wordCount" :min="3" :max="7" :step="1" @value-commit="generatePassphrases" />
          </div>

          <div class="flex flex-wrap items-center gap-4 text-xs">
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input v-model="capitalize" type="checkbox" @change="generatePassphrases" />
              <span>首字母大写</span>
            </label>
            <label class="inline-flex items-center gap-1.5 cursor-pointer">
              <input v-model="appendNumber" type="checkbox" @change="generatePassphrases" />
              <span>追加随机数字</span>
            </label>
            <div class="flex items-center gap-1">
              <span class="text-muted-foreground">分隔符：</span>
              <button
                v-for="sep in ['-', '.', '_', ' ']"
                :key="sep"
                type="button"
                class="size-7 rounded-lg font-mono text-xs cursor-pointer"
                :class="separator === sep ? 'bg-primary text-primary-foreground' : 'bg-muted'"
                @click="separator = sep; generatePassphrases()"
              >
                {{ sep === ' ' ? '空' : sep }}
              </button>
            </div>
          </div>
        </div>

        <div class="space-y-2">
          <button
            v-for="(item, idx) in passphrases"
            :key="idx"
            type="button"
            class="w-full rounded-2xl px-4 py-3 bg-muted/30 hover:bg-muted/60 border border-border/50 flex items-center justify-between gap-3 font-mono text-xs sm:text-sm cursor-pointer text-left"
            @click="copyText(item)"
          >
            <span class="truncate">{{ item }}</span>
            <Copy class="size-3.5 text-muted-foreground shrink-0" />
          </button>
        </div>
      </div>
    </main>
  </div>
</template>
