<script setup lang="ts">
import { ref, computed, watch, inject, onMounted, onUnmounted } from 'vue';
import { Shield, Terminal, Copy, Check, Search, X } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

type TabId = 'chmod' | 'cheatsheet';
const activeTab = ref<TabId>('chmod');
const mobileSidebarOpen = ref(false);

// 1. Chmod 3x3 matrix [owner, group, public] -> [r, w, x]
const bits = ref<[boolean[], boolean[], boolean[]]>([
  [true, true, true],
  [true, false, true],
  [true, false, true],
]);
const targetPath = ref('/var/www/app');
const recursive = ref(false);
const copiedCmd = ref('');

const ROLES = ['所有者 (Owner)', '用户组 (Group)', '其他用户 (Public)'];
const PERMS = [
  { idx: 0, label: '读取 (r)', val: 4 },
  { idx: 1, label: '写入 (w)', val: 2 },
  { idx: 2, label: '执行 (x)', val: 1 },
];

const octal = computed(() =>
  bits.value
    .map((row) => (row[0] ? 4 : 0) + (row[1] ? 2 : 0) + (row[2] ? 1 : 0))
    .join('')
);

const symbolic = computed(() =>
  bits.value
    .map((row) => `${row[0] ? 'r' : '-'}${row[1] ? 'w' : '-'}${row[2] ? 'x' : '-'}`)
    .join('')
);

const chmodCommand = computed(
  () => `chmod ${recursive.value ? '-R ' : ''}${octal.value} ${targetPath.value.trim() || 'file'}`
);

function applyPreset(code: string) {
  const digits = code.split('').map(Number);
  bits.value = [
    [(digits[0] & 4) !== 0, (digits[0] & 2) !== 0, (digits[0] & 1) !== 0],
    [(digits[1] & 4) !== 0, (digits[1] & 2) !== 0, (digits[1] & 1) !== 0],
    [(digits[2] & 4) !== 0, (digits[2] & 2) !== 0, (digits[2] & 1) !== 0],
  ];
}

// 2. Curated Self-Host & Dev Cheatsheet
const query = ref('');
const CHEATS = [
  { group: 'Docker', cmd: 'docker compose up -d --build', desc: '重新构建并在后台启动全部容器' },
  { group: 'Docker', cmd: 'docker logs -f --tail 100 <container>', desc: '实时跟踪容器最近 100 行日志' },
  { group: 'Docker', cmd: 'docker system prune -af', desc: '清理未使用的镜像、容器与构建缓存' },
  { group: 'Docker', cmd: 'docker exec -it <container> sh', desc: '进入正在运行的容器交互终端' },
  { group: 'Systemd', cmd: 'systemctl status <service> --no-pager', desc: '查看系统服务运行状态' },
  { group: 'Systemd', cmd: 'journalctl -u <service> -n 80 -f', desc: '实时查看 systemd 服务日志' },
  { group: 'Network', cmd: 'ss -tulpn', desc: '查看当前所有监听端口及对应进程 PID' },
  { group: 'Network', cmd: 'curl -I https://example.com', desc: '仅请求并打印目标站点的 HTTP 响应头' },
  { group: 'Git', cmd: 'git log --oneline --graph -n 15', desc: '图形化查看最近 15 条简洁提交记录' },
  { group: 'Git', cmd: 'git reset --soft HEAD~1', desc: '撤销最近一次提交但保留暂存区改动' },
  { group: 'Disk', cmd: 'du -sh * | sort -hr | head -n 15', desc: '按体积降序统计当前目录前 15 大文件/文件夹' },
  { group: 'SSH', cmd: 'ssh-keygen -t ed25519 -C "zenlink"', desc: '生成更安全快速的 Ed25519 SSH 密钥对' },
];

const filteredCheats = computed(() => {
  const q = query.value.trim().toLowerCase();
  if (!q) return CHEATS;
  return CHEATS.filter(
    (c) =>
      c.group.toLowerCase().includes(q) ||
      c.cmd.toLowerCase().includes(q) ||
      c.desc.toLowerCase().includes(q)
  );
});

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    copiedCmd.value = text;
    setTimeout(() => {
      if (copiedCmd.value === text) copiedCmd.value = '';
    }, 1400);
    toast.success('已复制命令');
  } catch {
    toast.error('复制失败');
  }
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>('zenWindowMobileSidebar', null);
function syncMobileSidebar() {
  if (props.active === false) return;
  windowMobileSidebar?.register(() => {
    mobileSidebarOpen.value = !mobileSidebarOpen.value;
  });
}
watch(() => props.active, (val) => {
  if (val !== false) syncMobileSidebar();
});
onMounted(syncMobileSidebar);
onUnmounted(() => {
  if (props.active !== false) windowMobileSidebar?.register(null);
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px]"
      aria-hidden="true"
      @click="mobileSidebarOpen = false"
    />

    <!-- Left Sidebar -->
    <aside
      class="w-56 border-r flex-col shrink-0 overflow-y-auto z-20 p-3 space-y-1.5"
      :class="mobileSidebarOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{ backgroundColor: 'var(--zen-window-header)', borderColor: 'var(--zen-glass-border)' }"
    >
      <button
        type="button"
        class="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors"
        :class="activeTab === 'chmod' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground/80 hover:bg-foreground/[0.06]'"
        @click="activeTab = 'chmod'; mobileSidebarOpen = false"
      >
        <Shield class="size-3.5" />
        <span>Chmod 权限计算</span>
      </button>
      <button
        type="button"
        class="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium cursor-pointer transition-colors"
        :class="activeTab === 'cheatsheet' ? 'bg-primary text-primary-foreground shadow-sm' : 'text-foreground/80 hover:bg-foreground/[0.06]'"
        @click="activeTab = 'cheatsheet'; mobileSidebarOpen = false"
      >
        <Terminal class="size-3.5" />
        <span>高频命令速查</span>
      </button>
    </aside>

    <!-- Main Stage -->
    <section class="flex-1 min-w-0 p-5 overflow-y-auto">
      <!-- TAB 1: Chmod Calculator -->
      <div v-if="activeTab === 'chmod'" class="max-w-2xl mx-auto space-y-5">
        <!-- Octal & Symbolic Banner -->
        <div class="rounded-2xl border bg-card/85 p-5 flex flex-wrap items-center justify-between gap-4" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex items-baseline gap-4">
            <span class="text-5xl font-bold font-mono tabular-nums text-primary">{{ octal }}</span>
            <span class="text-lg font-mono text-muted-foreground tracking-wider">{{ symbolic }}</span>
          </div>
          <div class="flex items-center gap-1.5 flex-wrap">
            <button
              v-for="p in [
                { code: '755', tip: '目录/脚本' },
                { code: '644', tip: '常规文件' },
                { code: '600', tip: 'SSH 私钥' },
                { code: '777', tip: '全员读写' },
              ]"
              :key="p.code"
              type="button"
              class="px-2.5 py-1 rounded-full text-xs font-mono cursor-pointer transition-all"
              :class="octal === p.code ? 'bg-primary text-primary-foreground font-semibold' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
              :title="p.tip"
              @click="applyPreset(p.code)"
            >
              {{ p.code }}
            </button>
          </div>
        </div>

        <!-- 3x3 Permission Grid -->
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div
            v-for="(role, rIdx) in ROLES"
            :key="role"
            class="rounded-2xl border bg-card/85 p-4 space-y-2.5"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="text-xs font-semibold text-foreground">{{ role }}</div>
            <label
              v-for="perm in PERMS"
              :key="perm.idx"
              class="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-foreground/[0.04] hover:bg-foreground/[0.08] cursor-pointer text-xs transition-colors"
            >
              <span class="text-foreground/90">{{ perm.label }}</span>
              <input v-model="bits[rIdx][perm.idx]" type="checkbox" class="accent-primary size-4 cursor-pointer" />
            </label>
          </div>
        </div>

        <!-- Command Preview -->
        <div class="rounded-2xl border bg-card/85 p-4 space-y-3" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <div class="flex flex-wrap items-center gap-2">
            <input
              v-model="targetPath"
              type="text"
              placeholder="目标路径..."
              class="flex-1 min-w-[160px] h-8 px-3 rounded-xl bg-foreground/[0.06] text-xs font-mono text-foreground outline-none"
            />
            <label class="inline-flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer px-2">
              <input v-model="recursive" type="checkbox" class="accent-primary" />
              <span>递归 (-R)</span>
            </label>
          </div>
          <div class="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-foreground/[0.05] font-mono text-xs text-foreground">
            <span class="truncate">{{ chmodCommand }}</span>
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-primary text-primary-foreground text-[11px] font-sans font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
              @click="copyText(chmodCommand)"
            >
              <Check v-if="copiedCmd === chmodCommand" class="size-3" />
              <Copy v-else class="size-3" />
              <span>{{ copiedCmd === chmodCommand ? '已复制' : '复制' }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- TAB 2: Command Cheatsheet -->
      <div v-else class="max-w-3xl mx-auto space-y-4">
        <div class="relative">
          <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="query"
            type="text"
            placeholder="搜索 Docker / Systemd / Git / SSH / 端口..."
            class="w-full h-9 pl-9 pr-8 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1]"
          />
          <button v-if="query" type="button" class="absolute right-2.5 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 flex items-center justify-center cursor-pointer" @click="query = ''">
            <X class="size-2.5" />
          </button>
        </div>

        <div class="grid grid-cols-1 gap-2.5">
          <div
            v-for="item in filteredCheats"
            :key="item.cmd"
            class="rounded-2xl border bg-card/85 px-4 py-3 flex items-center justify-between gap-3 hover:border-primary/35 transition-colors"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <div class="min-w-0">
              <div class="flex items-center gap-2">
                <span class="px-1.5 py-0.5 rounded-md bg-primary/12 text-primary text-[10px] font-semibold shrink-0">{{ item.group }}</span>
                <code class="text-xs font-mono font-semibold text-foreground truncate">{{ item.cmd }}</code>
              </div>
              <div class="text-[11px] text-muted-foreground mt-1">{{ item.desc }}</div>
            </div>
            <button
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.07] hover:bg-primary hover:text-primary-foreground text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
              @click="copyText(item.cmd)"
            >
              <Check v-if="copiedCmd === item.cmd" class="size-3" />
              <Copy v-else class="size-3" />
              <span>{{ copiedCmd === item.cmd ? '已复制' : '复制' }}</span>
            </button>
          </div>
        </div>
      </div>
    </section>
  </div>
</template>
