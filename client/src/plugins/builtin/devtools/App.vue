<script setup lang="ts">
import { defineAsyncComponent } from 'vue';
import {
  Wrench,
  GitCompare,
  ArrowLeftRight,
  Database,
  KeyRound,
  ShieldCheck,
  Lock,
  Binary,
  Radio,
  Globe,
  Clock,
  Network,
  Terminal,
  Gauge,
  Type,
  CaseSensitive,
  Table2,
  Grid2x2,
  FlaskConical,
  FileText,
  Smile,
} from 'lucide-vue-next';
import { PluginSuiteShell, type SuiteToolItem } from '@/plugins/sdk';

defineProps<{ active?: boolean }>();

const TOOLS: SuiteToolItem[] = [
  { id: 'core', label: '常用编解码', group: '编解码与格式', icon: Wrench, component: defineAsyncComponent(() => import('@/plugins/modules/devtools-core.vue')) },
  { id: 'json-diff', label: 'JSON 结构对比', group: '编解码与格式', icon: GitCompare, component: defineAsyncComponent(() => import('@/plugins/modules/json-diff.vue')) },
  { id: 'format-bridge', label: '格式互转桥', group: '编解码与格式', icon: ArrowLeftRight, component: defineAsyncComponent(() => import('@/plugins/modules/format-bridge.vue')) },
  { id: 'sql-format', label: 'SQL 美化器', group: '编解码与格式', icon: Database, component: defineAsyncComponent(() => import('@/plugins/modules/sql-format.vue')) },
  { id: 'jwt-lab', label: 'JWT 解码器', group: '编解码与格式', icon: KeyRound, component: defineAsyncComponent(() => import('@/plugins/modules/jwt-lab.vue')) },

  { id: 'crypto-vault', label: '加密与哈希', group: '安全与运算', icon: Lock, component: defineAsyncComponent(() => import('@/plugins/modules/crypto-vault.vue')) },
  { id: 'pass-audit', label: '密码安全检测', group: '安全与运算', icon: ShieldCheck, component: defineAsyncComponent(() => import('@/plugins/modules/pass-audit.vue')) },
  { id: 'base-bitwise', label: '进制与位运算', group: '安全与运算', icon: Binary, component: defineAsyncComponent(() => import('@/plugins/modules/base-bitwise.vue')) },
  { id: 'morse-lab', label: '摩斯电码', group: '安全与运算', icon: Radio, component: defineAsyncComponent(() => import('@/plugins/modules/morse-lab.vue')) },

  { id: 'curl-lab', label: 'cURL 解析器', group: '网络与运维', icon: Globe, component: defineAsyncComponent(() => import('@/plugins/modules/curl-lab.vue')) },
  { id: 'cron-lab', label: 'Cron 与状态码', group: '网络与运维', icon: Clock, component: defineAsyncComponent(() => import('@/plugins/modules/cron-lab.vue')) },
  { id: 'ip-subnet', label: '网络与子网', group: '网络与运维', icon: Network, component: defineAsyncComponent(() => import('@/plugins/modules/ip-subnet.vue')) },
  { id: 'linux-kit', label: 'Linux 工具箱', group: '网络与运维', icon: Terminal, component: defineAsyncComponent(() => import('@/plugins/modules/linux-kit.vue')) },
  { id: 'bandwidth-calc', label: '传输速度估算', group: '网络与运维', icon: Gauge, component: defineAsyncComponent(() => import('@/plugins/modules/bandwidth-calc.vue')) },

  { id: 'text-studio', label: '文本工坊', group: '文本与数据', icon: Type, component: defineAsyncComponent(() => import('@/plugins/modules/text-studio.vue')) },
  { id: 'case-studio', label: '命名风格转换', group: '文本与数据', icon: CaseSensitive, component: defineAsyncComponent(() => import('@/plugins/modules/case-studio.vue')) },
  { id: 'data-viewer', label: '数据表格工坊', group: '文本与数据', icon: Table2, component: defineAsyncComponent(() => import('@/plugins/modules/data-viewer.vue')) },
  { id: 'table-builder', label: 'Markdown 表格', group: '文本与数据', icon: Grid2x2, component: defineAsyncComponent(() => import('@/plugins/modules/table-builder.vue')) },
  { id: 'mock-data', label: '测试数据生成', group: '文本与数据', icon: FlaskConical, component: defineAsyncComponent(() => import('@/plugins/modules/mock-data.vue')) },
  { id: 'lorem-studio', label: '占位文本工坊', group: '文本与数据', icon: FileText, component: defineAsyncComponent(() => import('@/plugins/modules/lorem-studio.vue')) },
  { id: 'symbol-picker', label: '符号与表情', group: '文本与数据', icon: Smile, component: defineAsyncComponent(() => import('@/plugins/modules/symbol-picker.vue')) },
];
</script>

<template>
  <PluginSuiteShell
    suite-key="devtools"
    :tools="TOOLS"
    default-tool-id="core"
    :active="active"
    searchable
    search-placeholder="搜索 20+ 开发工具... (/)"
  />
</template>
