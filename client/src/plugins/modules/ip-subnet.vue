<script setup lang="ts">
import { ref, computed, watch, inject, onUnmounted } from 'vue';
import { Network, Server, Search, Copy } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'cidr' | 'ports'>('cidr');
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
  try {
    await navigator.clipboard.writeText(val);
    toast.success(`已复制 ${val}`);
  } catch {
    toast.error('复制失败');
  }
}

// 1. CIDR Subnet Calculator
const cidrInput = ref('192.168.1.10/24');

function intToIp(n: number): string {
  return [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255].join('.');
}

const subnetInfo = computed(() => {
  const m = cidrInput.value.trim().match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})\/(\d{1,2})$/);
  if (!m) return { valid: false, error: '请输入合法 IPv4 CIDR，例如 192.168.1.10/24' };
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  const prefix = Number(m[5]);
  if (octets.some((o) => o < 0 || o > 255) || prefix < 0 || prefix > 32) {
    return { valid: false, error: 'IP 段须在 0–255，掩码前缀须在 0–32' };
  }
  const ipInt = (((octets[0] << 24) | (octets[1] << 16) | (octets[2] << 8) | octets[3]) >>> 0);
  const maskInt = prefix === 0 ? 0 : ((0xffffffff << (32 - prefix)) >>> 0);
  const wildcardInt = (~maskInt) >>> 0;
  const networkInt = (ipInt & maskInt) >>> 0;
  const broadcastInt = (networkInt | wildcardInt) >>> 0;
  const totalAddrs = Math.pow(2, 32 - prefix);
  const usableHosts = prefix >= 31 ? (prefix === 32 ? 1 : 2) : Math.max(0, totalAddrs - 2);
  const firstHost = prefix >= 31 ? networkInt : (networkInt + 1) >>> 0;
  const lastHost = prefix >= 31 ? broadcastInt : (broadcastInt - 1) >>> 0;

  let scope = '公网地址';
  if (octets[0] === 10 || (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) || (octets[0] === 192 && octets[1] === 168)) {
    scope = 'RFC 1918 内网私有地址';
  } else if (octets[0] === 127) {
    scope = '本地环回地址 (Loopback)';
  } else if (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) {
    scope = 'CGNAT 共享地址 (RFC 6598)';
  }

  return {
    valid: true,
    error: '',
    rows: [
      { label: '网络地址', val: `${intToIp(networkInt)}/${prefix}` },
      { label: '广播地址', val: intToIp(broadcastInt) },
      { label: '子网掩码', val: intToIp(maskInt) },
      { label: '通配符掩码', val: intToIp(wildcardInt) },
      { label: '可用主机范围', val: `${intToIp(firstHost)} – ${intToIp(lastHost)}` },
      { label: '可用主机数量', val: usableHosts.toLocaleString('en-US') },
      { label: '网段类型', val: scope },
      { label: '二进制掩码', val: maskInt.toString(2).padStart(32, '0').match(/.{8}/g)?.join('.') || '' },
    ],
  };
});

// 2. Common Ports
const portQuery = ref('');
const PORTS = [
  { port: '21', proto: 'TCP', service: 'FTP', desc: '文件传输协议控制端口' },
  { port: '22', proto: 'TCP', service: 'SSH / SFTP', desc: '安全远程登录与文件传输' },
  { port: '25 / 465 / 587', proto: 'TCP', service: 'SMTP', desc: '电子邮件发送与 STARTTLS' },
  { port: '53', proto: 'TCP/UDP', service: 'DNS', desc: '域名解析服务' },
  { port: '80', proto: 'TCP', service: 'HTTP', desc: '超文本传输协议（明文）' },
  { port: '443', proto: 'TCP/UDP', service: 'HTTPS / QUIC', desc: '加密 Web 与 HTTP/3 流量' },
  { port: '3000', proto: 'TCP', service: 'Node / ZenLink', desc: '常见 Web 后端与开发服务' },
  { port: '3306', proto: 'TCP', service: 'MySQL / MariaDB', desc: '关系型数据库默认端口' },
  { port: '3389', proto: 'TCP', service: 'RDP', desc: 'Windows 远程桌面协议' },
  { port: '5173', proto: 'TCP', service: 'Vite Dev', desc: 'Vite 前端开发服务器' },
  { port: '5432', proto: 'TCP', service: 'PostgreSQL', desc: 'PostgreSQL 数据库默认端口' },
  { port: '6379', proto: 'TCP', service: 'Redis', desc: '内存键值缓存数据库' },
  { port: '8080', proto: 'TCP', service: 'HTTP-Alt', desc: '常用代理与备用 Web 服务' },
  { port: '27017', proto: 'TCP', service: 'MongoDB', desc: 'NoSQL 文档数据库' },
];

const filteredPorts = computed(() => {
  const q = portQuery.value.trim().toLowerCase();
  if (!q) return PORTS;
  return PORTS.filter(
    (p) =>
      p.port.toLowerCase().includes(q) ||
      p.service.toLowerCase().includes(q) ||
      p.desc.toLowerCase().includes(q)
  );
});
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
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'cidr' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'cidr'; mobileSidebarOpen = false"
        >
          <Network class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">CIDR 子网计算</div>
            <div class="text-[10.5px] opacity-70 truncate">网段、掩码与可用主机</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'ports' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'ports'; mobileSidebarOpen = false"
        >
          <Server class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">常用端口速查</div>
            <div class="text-[10.5px] opacity-70 truncate">TCP / UDP 协议一览</div>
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
      <!-- CIDR -->
      <div v-if="activeTab === 'cidr'" class="max-w-2xl mx-auto space-y-5">
        <div>
          <h2 class="text-lg font-semibold">IPv4 CIDR 子网计算器</h2>
          <p class="text-xs text-muted-foreground mt-0.5">输入 IP/掩码位，自动推算网段边界与可用主机范围</p>
        </div>

        <input
          v-model="cidrInput"
          type="text"
          placeholder="192.168.1.10/24"
          class="w-full h-12 px-4 rounded-2xl bg-muted/40 border border-border/60 font-mono text-lg font-bold text-center outline-none"
        />

        <div class="flex flex-wrap gap-1.5">
          <button
            v-for="preset in ['192.168.1.0/24', '10.0.0.0/16', '172.16.0.0/20', '100.64.0.0/10', '8.8.8.8/32']"
            :key="preset"
            type="button"
            class="h-7 px-3 rounded-full bg-muted/60 hover:bg-muted font-mono text-xs cursor-pointer"
            @click="cidrInput = preset"
          >
            {{ preset }}
          </button>
        </div>

        <div v-if="!subnetInfo.valid" class="p-3.5 rounded-2xl bg-rose-500/10 text-rose-500 text-xs">
          {{ subnetInfo.error }}
        </div>

        <div v-else class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            v-for="row in subnetInfo.rows"
            :key="row.label"
            type="button"
            class="rounded-2xl p-3.5 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left space-y-1 cursor-pointer"
            :class="row.label === '二进制掩码' ? 'sm:col-span-2' : ''"
            @click="copyText(row.val)"
          >
            <div class="flex items-center justify-between text-[11px] text-muted-foreground">
              <span>{{ row.label }}</span>
              <Copy class="size-3 opacity-60" />
            </div>
            <div class="font-mono text-xs font-semibold break-all text-foreground">{{ row.val }}</div>
          </button>
        </div>
      </div>

      <!-- Ports -->
      <div v-else class="max-w-3xl mx-auto space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <h2 class="text-lg font-semibold">常用网络端口速查</h2>
          <div class="relative w-56">
            <Search class="size-3.5 text-muted-foreground absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              v-model="portQuery"
              type="text"
              placeholder="搜索端口或服务名..."
              class="w-full h-8 pl-8 pr-3 rounded-full bg-muted/55 text-xs outline-none"
            />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div
            v-for="item in filteredPorts"
            :key="item.port"
            class="rounded-2xl p-3.5 bg-muted/30 border border-border/50 flex items-start gap-3"
          >
            <span class="px-2 py-1 rounded-lg bg-sky-500/15 text-sky-600 dark:text-sky-400 font-mono text-xs font-bold shrink-0">
              {{ item.port }}
            </span>
            <div class="min-w-0">
              <div class="text-xs font-semibold">{{ item.service }} <span class="text-[10px] font-mono text-muted-foreground">({{ item.proto }})</span></div>
              <div class="text-[11px] text-muted-foreground mt-0.5">{{ item.desc }}</div>
            </div>
          </div>
        </div>
      </div>
    </main>
  </div>
</template>
