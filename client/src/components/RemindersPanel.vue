<script setup lang="ts">
import { ref, reactive, computed, onMounted, watch } from 'vue';
import {
  remindersApi,
  type ReminderItem,
  type ReminderStats,
  type ReminderType,
  type ReminderPriority,
  type BillingCycle,
  type NotifyChannel,
} from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirm as confirmDialog } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import DateTimePicker from '@/components/DateTimePicker.vue';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  CheckCircle2,
  Circle,
  Bell,
  Repeat,
  Clock,
  Pencil,
  Trash2,
  RefreshCw,
  Loader2,
  Send,
  CalendarClock,
  CalendarPlus,
  Copy,
} from 'lucide-vue-next';

const props = withDefaults(
  defineProps<{
    active?: boolean;
  }>(),
  {
    active: false,
  }
);

const emit = defineEmits<{
  stateChange: [state: {
    stats: ReminderStats;
    activeFilter: string;
  }];
}>();

const reminders = ref<ReminderItem[]>([]);
const stats = ref<ReminderStats>({
  totalPending: 0,
  pendingTodos: 0,
  activeSubscriptions: 0,
  upcomingCount: 0,
  completedCount: 0,
  monthlySpendCny: 0,
});
const activeFilter = ref<string>('upcoming');
const searchQuery = ref('');
const loading = ref(false);
const pushingId = ref<string | null>(null);

const showDialog = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);

const showIcsDialog = ref(false);
const icsLoading = ref(false);
const icsResetting = ref(false);
const icsUrl = ref('');

async function openIcsDialog() {
  showIcsDialog.value = true;
  icsLoading.value = true;
  try {
    const { data } = await remindersApi.getIcsToken();
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    icsUrl.value = `${origin}${data.path}`;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '获取日历订阅链接失败');
  } finally {
    icsLoading.value = false;
  }
}

async function copyIcsUrl() {
  if (!icsUrl.value) return;
  try {
    await navigator.clipboard.writeText(icsUrl.value);
    toast.success('已复制 iCalendar (.ics) 订阅地址');
  } catch {
    toast.error('复制失败，请手动选中复制');
  }
}

async function handleResetIcsToken() {
  const ok = await confirmDialog({
    title: '重置日历订阅链接',
    message: '重置后旧的日历订阅链接将立即失效，需在日历客户端重新添加。确定重置吗？',
    confirmText: '确认重置',
    destructive: true,
  });
  if (!ok) return;
  icsResetting.value = true;
  try {
    const { data } = await remindersApi.resetIcsToken();
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    icsUrl.value = `${origin}${data.path}`;
    toast.success('已生成新的私密订阅链接');
  } catch {
    toast.error('重置订阅链接失败');
  } finally {
    icsResetting.value = false;
  }
}

const form = reactive<{
  type: ReminderType;
  title: string;
  notes: string;
  priority: ReminderPriority;
  dueLocal: string;
  advance_days: number;
  billing_cycle: BillingCycle;
  price: string;
  currency: string;
  auto_renew: boolean;
  notify_tg: boolean;
  notify_bark: boolean;
}>({
  type: 'todo',
  title: '',
  notes: '',
  priority: 'medium',
  dueLocal: '',
  advance_days: 0,
  billing_cycle: 'monthly',
  price: '',
  currency: 'CNY',
  auto_renew: true,
  notify_tg: true,
  notify_bark: true,
});

const typeModel = computed({
  get: () => form.type,
  set: (v: string) => {
    const next = v === 'subscription' ? 'subscription' : 'todo';
    form.type = next;
    if (!editingId.value) {
      form.advance_days = next === 'subscription' ? 3 : 0;
    }
  },
});

const priorityModel = computed({
  get: () => form.priority,
  set: (v: string) => {
    form.priority = v === 'high' || v === 'low' ? v : 'medium';
  },
});

const cycleModel = computed({
  get: () => form.billing_cycle,
  set: (v: string) => {
    form.billing_cycle = (['weekly', 'monthly', 'quarterly', 'yearly', 'once'].includes(v)
      ? v
      : 'monthly') as BillingCycle;
  },
});

const currencyModel = computed({
  get: () => form.currency,
  set: (v: string) => {
    form.currency = v || 'CNY';
  },
});

const filterTitleMap: Record<string, string> = {
  upcoming: '近期待办',
  all: '近期待办',
  todo: '待办事项',
  subscription: '订阅续费',
  completed: '已完成',
};

const currentFilterTitle = computed(() => {
  if (searchQuery.value.trim()) return '搜索结果';
  return filterTitleMap[activeFilter.value] || '近期待办';
});

const currencyOptions: Array<{ code: string; label: string }> = [
  // 常用币种优先前置
  { code: 'CNY', label: 'CNY 人民币 (¥)' },
  { code: 'USD', label: 'USD 美元 ($)' },
  { code: 'HKD', label: 'HKD 港币 (HK$)' },
  { code: 'EUR', label: 'EUR 欧元 (€)' },
  { code: 'GBP', label: 'GBP 英镑 (£)' },
  { code: 'JPY', label: 'JPY 日元 (¥)' },
  { code: 'TWD', label: 'TWD 新台币 (NT$)' },
  { code: 'SGD', label: 'SGD 新加坡元 (S$)' },
  // 其他常见国际币种
  { code: 'KRW', label: 'KRW 韩元 (₩)' },
  { code: 'CAD', label: 'CAD 加元 (C$)' },
  { code: 'AUD', label: 'AUD 澳元 (A$)' },
  { code: 'CHF', label: 'CHF 瑞士法郎' },
  { code: 'MOP', label: 'MOP 澳门元' },
  { code: 'MYR', label: 'MYR 马来西亚林吉特' },
  { code: 'THB', label: 'THB 泰铢 (฿)' },
  { code: 'VND', label: 'VND 越南盾 (₫)' },
  { code: 'PHP', label: 'PHP 菲律宾比索 (₱)' },
  { code: 'IDR', label: 'IDR 印尼盾' },
  { code: 'INR', label: 'INR 印度卢比 (₹)' },
  { code: 'RUB', label: 'RUB 俄罗斯卢布 (₽)' },
  { code: 'TRY', label: 'TRY 土耳其里拉 (₺)' },
  { code: 'AED', label: 'AED 阿联酋迪拉姆' },
  { code: 'SAR', label: 'SAR 沙特里亚尔' },
  { code: 'NZD', label: 'NZD 新西兰元' },
  { code: 'SEK', label: 'SEK 瑞典克朗' },
  { code: 'NOK', label: 'NOK 挪威克朗' },
  { code: 'DKK', label: 'DKK 丹麦克朗' },
  { code: 'PLN', label: 'PLN 波兰兹罗提' },
  { code: 'BRL', label: 'BRL 巴西雷亚尔' },
  { code: 'MXN', label: 'MXN 墨西哥比索' },
];

const dialogTitleText = computed(() => {
  if (editingId.value) {
    return form.type === 'subscription' ? '编辑订阅提醒' : '编辑待办';
  }
  return form.type === 'subscription' ? '新建订阅提醒' : '新建待办';
});

const cycleLabelMap: Record<BillingCycle, string> = {
  weekly: '每周',
  monthly: '每月',
  quarterly: '每季',
  yearly: '每年',
  once: '一次性',
};

function toLocalDatetimeInput(isoStr: string | null): string {
  if (!isoStr) return '';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDueDisplay(isoStr: string | null): string {
  if (!isoStr) return '未设置时间';
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function getDueBadgeInfo(item: ReminderItem): { label: string; tone: 'danger' | 'warn' | 'normal' } | null {
  if (!item.due_at || item.status === 'completed') return null;
  const diffMs = new Date(item.due_at).getTime() - Date.now();
  const diffDays = Math.ceil(diffMs / 86400_000);
  if (diffMs < 0) return { label: '已逾期', tone: 'danger' };
  if (diffDays <= 1) return { label: '今天/明天', tone: 'danger' };
  if (diffDays <= 7) return { label: `${diffDays} 天内`, tone: 'warn' };
  return { label: `${diffDays} 天后`, tone: 'normal' };
}

function emitState() {
  emit('stateChange', {
    stats: stats.value,
    activeFilter: activeFilter.value,
  });
}

async function loadReminders() {
  loading.value = true;
  try {
    const params: { filter?: string; search?: string } = {};
    if (activeFilter.value && activeFilter.value !== 'all') {
      params.filter = activeFilter.value;
    }
    if (searchQuery.value.trim()) {
      params.search = searchQuery.value.trim();
    }
    const { data } = await remindersApi.getAll(params);
    reminders.value = data.reminders || [];
    if (data.stats) stats.value = data.stats;
    emitState();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载待办提醒失败');
  } finally {
    loading.value = false;
  }
}

function openCreate(defaultType?: ReminderType) {
  editingId.value = null;
  const t: ReminderType = defaultType || (activeFilter.value === 'subscription' ? 'subscription' : 'todo');
  form.type = t;
  form.title = '';
  form.notes = '';
  form.priority = 'medium';
  const defDate = new Date();
  if (t === 'subscription') {
    defDate.setMonth(defDate.getMonth() + 1);
  } else {
    defDate.setDate(defDate.getDate() + 1);
  }
  defDate.setHours(9, 0, 0, 0);
  form.dueLocal = toLocalDatetimeInput(defDate.toISOString());
  form.advance_days = t === 'subscription' ? 3 : 0;
  form.billing_cycle = 'monthly';
  form.price = '';
  form.currency = 'CNY';
  form.auto_renew = true;
  form.notify_tg = true;
  form.notify_bark = true;
  showDialog.value = true;
}

function openEdit(item: ReminderItem) {
  editingId.value = item.id;
  form.type = item.type;
  form.title = item.title;
  form.notes = item.notes || '';
  form.priority = item.priority;
  form.dueLocal = toLocalDatetimeInput(item.due_at);
  form.advance_days = item.advance_days || 0;
  form.billing_cycle = item.billing_cycle || 'monthly';
  form.price = item.price !== null ? String(item.price) : '';
  form.currency = item.currency || 'CNY';
  form.auto_renew = item.auto_renew !== false;
  form.notify_tg = item.notify_channels.includes('telegram');
  form.notify_bark = item.notify_channels.includes('bark');
  showDialog.value = true;
}

async function handleSave() {
  if (!form.title.trim()) {
    toast.error('请填写事项标题');
    return;
  }
  const channels: NotifyChannel[] = [];
  if (form.notify_tg) channels.push('telegram');
  if (form.notify_bark) channels.push('bark');

  const dueIso = form.dueLocal ? new Date(form.dueLocal).toISOString() : null;
  const rawPrice = String(form.price ?? '').trim();
  const priceNum = rawPrice !== '' && Number.isFinite(Number(rawPrice)) ? Number(rawPrice) : null;

  saving.value = true;
  try {
    const payload = {
      type: form.type,
      title: form.title.trim(),
      notes: form.notes.trim(),
      priority: form.priority,
      due_at: dueIso,
      advance_days: Math.max(0, Number(form.advance_days) || 0),
      billing_cycle: form.billing_cycle,
      price: priceNum,
      currency: form.currency || 'CNY',
      auto_renew: form.auto_renew,
      notify_channels: channels,
    };
    if (editingId.value) {
      await remindersApi.update(editingId.value, payload);
      toast.success('已更新');
    } else {
      await remindersApi.create(payload);
      toast.success(form.type === 'subscription' ? '已添加订阅续费提醒' : '已添加待办提醒');
    }
    showDialog.value = false;
    await loadReminders();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存失败');
  } finally {
    saving.value = false;
  }
}

async function toggleComplete(item: ReminderItem) {
  const nextStatus = item.status === 'completed' ? 'pending' : 'completed';
  try {
    await remindersApi.update(item.id, { status: nextStatus });
    toast.success(nextStatus === 'completed' ? '已标记完成' : '已恢复待办');
    await loadReminders();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新失败');
  }
}

async function handleRenew(item: ReminderItem) {
  try {
    await remindersApi.renew(item.id);
    toast.success(`「${item.title}」已顺延至下一计费周期`);
    await loadReminders();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '续期失败');
  }
}

async function handleNotifyNow(item: ReminderItem) {
  if (pushingId.value) return;
  pushingId.value = item.id;
  try {
    const { data } = await remindersApi.notifyNow(item.id);
    const ch = (data.sent || []).map((c) => (c === 'telegram' ? 'TG' : 'Bark')).join(' / ');
    toast.success(`已通过 ${ch} 发送提醒`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '发送提醒失败');
  } finally {
    pushingId.value = null;
  }
}

async function handleDelete(item: ReminderItem) {
  const ok = await confirmDialog({
    title: '删除事项',
    message: `确定删除「${item.title}」吗？`,
    confirmText: '删除',
    destructive: true,
  });
  if (!ok) return;
  try {
    await remindersApi.delete(item.id);
    toast.success('已删除');
    await loadReminders();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

function selectFilter(filter: string) {
  activeFilter.value = filter;
  emitState();
  loadReminders();
}

function setSearchQuery(q: string) {
  searchQuery.value = q;
}

defineExpose({
  openCreate,
  selectFilter,
  setSearchQuery,
  reload: loadReminders,
});

let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(searchQuery, () => {
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadReminders(), 180);
});

watch(
  () => props.active,
  (isActive) => {
    if (isActive) loadReminders();
  }
);

onMounted(loadReminders);
</script>

<template>
  <div class="flex-1 flex flex-col min-h-screen w-full min-w-0 bg-[#f8f9fa] dark:bg-background text-foreground">
    <!-- 统一极简顶栏（无分割线，对齐 AI/笔记/图床/闪传） -->
    <div
      class="px-4 sm:px-6 flex items-center justify-between gap-2 shrink-0 sticky top-0 z-10 w-full min-w-0 max-w-full bg-[#f8f9fa]/90 dark:bg-background/90 backdrop-blur-xs"
      style="min-height: calc(3rem + env(safe-area-inset-top, 0px)); padding-top: env(safe-area-inset-top, 0px);"
    >
      <div class="flex items-center gap-2 min-w-0">
        <h1 class="text-sm font-semibold tracking-tight text-foreground m-0 truncate">
          {{ currentFilterTitle }}
        </h1>
        <span class="text-[11px] font-mono text-muted-foreground">({{ reminders.length }})</span>
        <Badge v-if="stats.monthlySpendCny > 0" variant="secondary" class="text-[10px] h-5 px-2 font-mono">
          月均订阅 ¥{{ stats.monthlySpendCny.toFixed(2) }}
        </Badge>
      </div>

      <Tooltip>
        <TooltipTrigger as-child>
          <Button
            size="icon"
            variant="ghost"
            class="size-8 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
            @click="openIcsDialog"
          >
            <CalendarPlus class="size-4" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">日历订阅 (.ics)</TooltipContent>
      </Tooltip>
    </div>

    <div class="flex-1 w-full max-w-[1600px] mx-auto px-4 sm:px-6 pt-2 pb-10 space-y-4 box-border">

      <!-- 列表 -->
      <div v-if="loading && !reminders.length" class="py-24 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="h-6 w-6 animate-spin mb-2" />
        <span class="text-xs">加载中...</span>
      </div>

      <div v-else-if="!reminders.length" class="py-24 flex flex-col items-center justify-center text-muted-foreground text-center px-4">
        <CalendarClock class="h-9 w-9 mb-2.5 stroke-[1.5] opacity-35" />
        <span class="text-xs">
          {{ searchQuery.trim() ? '未找到匹配事项' : '暂无待办或订阅，点击左侧栏「+」新建或在 AI 对话中输入「提醒我明天上午10点交房租」快速创建' }}
        </span>
      </div>

      <div v-else class="space-y-2">
        <div
          v-for="item in reminders"
          :key="item.id"
          class="rounded-xl border border-border/80 bg-card px-3.5 py-3 flex items-start sm:items-center justify-between gap-3 transition-colors hover:border-foreground/25"
          :class="{ 'opacity-60': item.status === 'completed' }"
        >
          <div class="flex items-start gap-3 min-w-0 flex-1">
            <button
              type="button"
              class="mt-0.5 text-muted-foreground hover:text-foreground transition-colors cursor-pointer shrink-0"
              :title="item.status === 'completed' ? '标记为未完成' : '标记为已完成'"
              @click="toggleComplete(item)"
            >
              <CheckCircle2 v-if="item.status === 'completed'" class="h-4.5 w-4.5 text-primary" />
              <Circle v-else class="h-4.5 w-4.5" />
            </button>

            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span
                  class="text-sm font-medium text-foreground break-all"
                  :class="{ 'line-through text-muted-foreground': item.status === 'completed' }"
                >
                  {{ item.title }}
                </span>

                <Badge v-if="item.type === 'subscription'" variant="secondary" class="text-[10px] h-4 px-1.5 gap-0.5">
                  <Repeat class="h-2.5 w-2.5" />
                  <span>{{ cycleLabelMap[item.billing_cycle] }}</span>
                </Badge>
                <Badge v-if="item.type === 'subscription' && item.price !== null" variant="outline" class="text-[10px] h-4 px-1.5 font-mono">
                  {{ item.currency }} {{ item.price }}
                </Badge>
                <Badge v-if="item.priority === 'high' && item.status !== 'completed'" variant="destructive" class="text-[10px] h-4 px-1.5">
                  重要
                </Badge>
                <Badge v-if="item.source === 'ai'" variant="outline" class="text-[10px] h-4 px-1.5 text-muted-foreground">
                  AI
                </Badge>

                <template v-if="getDueBadgeInfo(item)">
                  <span
                    class="text-[10px] px-1.5 py-0.5 rounded font-medium"
                    :class="
                      getDueBadgeInfo(item)?.tone === 'danger'
                        ? 'bg-destructive/15 text-destructive'
                        : getDueBadgeInfo(item)?.tone === 'warn'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          : 'bg-muted text-muted-foreground'
                    "
                  >
                    {{ getDueBadgeInfo(item)?.label }}
                  </span>
                </template>
              </div>

              <div class="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap">
                <span class="inline-flex items-center gap-1">
                  <Clock class="h-3 w-3" />
                  <span>{{ formatDueDisplay(item.due_at) }}</span>
                  <span v-if="item.advance_days > 0" class="opacity-75">(提前 {{ item.advance_days }} 天通知)</span>
                </span>
                <span v-if="item.notify_channels.length" class="inline-flex items-center gap-1">
                  <Bell class="h-3 w-3" />
                  <span>{{ item.notify_channels.map((c) => (c === 'telegram' ? 'TG' : 'Bark')).join('+') }}</span>
                </span>
                <span v-if="item.notes" class="truncate max-w-[320px]">{{ item.notes }}</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <Button
              v-if="item.type === 'subscription' && item.billing_cycle !== 'once'"
              size="sm"
              variant="outline"
              class="h-7 px-2 text-[11px] gap-1 cursor-pointer"
              title="标记已续费并顺延至下一周期"
              @click="handleRenew(item)"
            >
              <RefreshCw class="h-3 w-3" />
              <span class="hidden sm:inline">已续费</span>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 text-muted-foreground hover:text-foreground cursor-pointer"
              title="立即推送一次 TG/Bark 通知"
              :disabled="pushingId === item.id"
              @click="handleNotifyNow(item)"
            >
              <Loader2 v-if="pushingId === item.id" class="h-3.5 w-3.5 animate-spin" />
              <Send v-else class="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 text-muted-foreground hover:text-foreground cursor-pointer"
              title="编辑"
              @click="openEdit(item)"
            >
              <Pencil class="h-3.5 w-3.5" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              class="h-7 w-7 p-0 text-muted-foreground hover:text-destructive cursor-pointer"
              title="删除"
              @click="handleDelete(item)"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <!-- 新建 / 编辑待办或订阅弹窗 -->
    <Dialog v-model:open="showDialog">
      <DialogContent class="sm:max-w-[520px]">
        <DialogHeader>
          <DialogTitle>{{ dialogTitleText }}</DialogTitle>
          <DialogDescription class="sr-only">创建或编辑待办与订阅提醒</DialogDescription>
        </DialogHeader>

        <div class="space-y-3.5 py-1">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">类型</label>
              <Select v-model="typeModel">
                <SelectTrigger class="w-full h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="todo">待办提醒 (Todo)</SelectItem>
                  <SelectItem value="subscription">订阅续费 (Subscription)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">优先级</label>
              <Select v-model="priorityModel">
                <SelectTrigger class="w-full h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="low">低</SelectItem>
                  <SelectItem value="medium">普通</SelectItem>
                  <SelectItem value="high">重要 / 紧急</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="text-xs font-medium text-foreground/80">事项标题 <span class="text-destructive">*</span></label>
            <Input
              v-model="form.title"
              :placeholder="form.type === 'subscription' ? '如：Cloudflare 域名 / VPS / Apple Music' : '如：下午 3 点产品评审会议'"
              class="h-9 text-xs"
            />
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">
                {{ form.type === 'subscription' ? '下次到期时间' : '截止 / 提醒时间' }}
              </label>
              <DateTimePicker v-model="form.dueLocal" placeholder="选择日期与时间" />
            </div>
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">提前几天推送通知</label>
              <Input v-model.number="form.advance_days" type="number" min="0" max="365" placeholder="0" class="h-9 text-xs font-mono" />
            </div>
          </div>

          <!-- 订阅专属字段 -->
          <template v-if="form.type === 'subscription'">
            <div class="grid grid-cols-3 gap-3">
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">计费周期</label>
                <Select v-model="cycleModel">
                  <SelectTrigger class="w-full h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="weekly">每周</SelectItem>
                    <SelectItem value="monthly">每月</SelectItem>
                    <SelectItem value="quarterly">每季</SelectItem>
                    <SelectItem value="yearly">每年</SelectItem>
                    <SelectItem value="once">一次性</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">费用金额</label>
                <Input v-model="form.price" type="number" step="0.01" min="0" placeholder="0.00" class="h-9 text-xs font-mono" />
              </div>
              <div class="space-y-1.5">
                <label class="text-xs font-medium text-foreground/80">币种</label>
                <Select v-model="currencyModel">
                  <SelectTrigger class="w-full h-9 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent class="max-h-60">
                    <SelectItem v-for="c in currencyOptions" :key="c.code" :value="c.code" class="text-xs">
                      {{ c.label }}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div class="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
              <div class="space-y-0.5 pr-3">
                <div class="text-xs font-medium text-foreground">到期自动顺延至下个周期</div>
                <div class="text-[11px] text-muted-foreground">关闭后仅提醒一次，需手动点击「已续费」才会推进周期</div>
              </div>
              <Switch :checked="form.auto_renew" @update:checked="form.auto_renew = $event" />
            </div>
          </template>

          <div class="space-y-1.5">
            <label class="text-xs font-medium text-foreground/80">备注说明（可选）</label>
            <Textarea v-model="form.notes" :rows="2" placeholder="账号、续费入口或补充事项..." class="text-xs resize-none" />
          </div>

          <div class="grid grid-cols-2 gap-3">
            <div class="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
              <span class="text-xs font-medium text-foreground">Telegram 通知</span>
              <Switch :checked="form.notify_tg" @update:checked="form.notify_tg = $event" />
            </div>
            <div class="flex items-center justify-between rounded-lg border border-border/60 bg-muted/30 px-3 py-2">
              <span class="text-xs font-medium text-foreground">Bark 通知</span>
              <Switch :checked="form.notify_bark" @update:checked="form.notify_bark = $event" />
            </div>
          </div>
        </div>

        <DialogFooter class="gap-2">
          <Button variant="outline" size="sm" class="cursor-pointer" @click="showDialog = false">取消</Button>
          <Button size="sm" class="cursor-pointer" :disabled="saving" @click="handleSave">
            {{ editingId ? '保存修改' : '确认创建' }}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- iCalendar (.ics) 日历订阅弹窗 -->
    <Dialog :open="showIcsDialog" @update:open="showIcsDialog = $event">
      <DialogContent class="w-[calc(100%-2rem)] max-w-[440px]">
        <DialogHeader>
          <DialogTitle>iCalendar (.ics) 日历订阅</DialogTitle>
          <DialogDescription class="text-xs text-muted-foreground">
            将此私密只读链接添加到 Apple 日历、Google Calendar 或 Outlook，待办与订阅到期日将自动同步至系统日历。
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-3 py-1">
          <div v-if="icsLoading" class="py-6 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <span>正在生成私密订阅地址...</span>
          </div>
          <template v-else>
            <div class="flex items-center gap-2">
              <Input :model-value="icsUrl" readonly class="h-8 text-xs font-mono flex-1" />
              <Button size="sm" class="h-8 px-3 text-xs gap-1 cursor-pointer shrink-0" @click="copyIcsUrl">
                <Copy class="h-3.5 w-3.5" />
                <span>复制</span>
              </Button>
            </div>
            <p class="text-[11px] text-muted-foreground leading-relaxed m-0">
              • iPhone / Mac：打开「日历 → 添加订阅日历」粘贴上述 URL 即可。<br />
              • 该链接包含私密访问令牌，请勿公开分享；如怀疑泄漏可随时重置。
            </p>
          </template>
        </div>

        <DialogFooter class="flex items-center justify-between sm:justify-between gap-2">
          <Button
            size="sm"
            variant="outline"
            class="h-8 text-xs gap-1 text-destructive hover:text-destructive cursor-pointer"
            :disabled="icsResetting || icsLoading"
            @click="handleResetIcsToken"
          >
            <Loader2 v-if="icsResetting" class="h-3.5 w-3.5 animate-spin" />
            <RefreshCw v-else class="h-3.5 w-3.5" />
            <span>重置链接</span>
          </Button>
          <Button size="sm" variant="secondary" class="h-8 text-xs cursor-pointer" @click="showIcsDialog = false">
            关闭
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
