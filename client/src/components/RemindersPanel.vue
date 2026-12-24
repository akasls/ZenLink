<script setup lang="ts">
import { ref, reactive, computed, onMounted, onUnmounted, watch } from 'vue';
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
import { PluginSubViewHeader } from '@/plugins/sdk';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import DateTimePicker from '@/components/DateTimePicker.vue';
import { getLunarInfo } from '@/utils/lunar';
import { useClockTick } from '@/composables/useClockTick';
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
  Copy,
  Wallet,
  TrendingUp,
  CreditCard,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Coins,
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
  pricedSubscriptions: 0,
  upcomingCount: 0,
  completedCount: 0,
  monthlySpendCny: 0,
  monthlySpendTotalCny: 0,
  yearlySpendTotalCny: 0,
  upcoming30dCount: 0,
  upcoming30dSpendCny: 0,
  hasForeignCurrency: false,
  spendByCurrency: [],
  topSubscriptions: [],
});
const billingCollapsed = ref(false);
const fxPopoverOpen = ref(false);
const fxLoading = ref(false);
const fxSaving = ref(false);
const fxRefreshing = ref(false);
const fxUpdatedAt = ref<string | null>(null);
const fxDraft = reactive<Record<string, string>>({});

const fxDisplayCurrencies = computed(() => {
  const base = ['USD', 'EUR', 'HKD', 'GBP', 'JPY', 'SGD', 'TWD'];
  const activeCodes = (stats.value.spendByCurrency || [])
    .map((c) => c.currency)
    .filter((c) => c && c !== 'CNY');
  return Array.from(new Set([...activeCodes, ...base]));
});

let fxRatesReqSeq = 0;

async function loadFxRates() {
  const seq = ++fxRatesReqSeq;
  fxLoading.value = true;
  try {
    const { data } = await remindersApi.getFxRates();
    if (seq !== fxRatesReqSeq) return;
    fxUpdatedAt.value = data.updatedAt || null;
    for (const code of fxDisplayCurrencies.value) {
      const v = data.rates?.[code];
      fxDraft[code] = typeof v === 'number' ? String(v) : '';
    }
  } catch {
    if (seq === fxRatesReqSeq) toast.error('加载汇率设置失败');
  } finally {
    if (seq === fxRatesReqSeq) fxLoading.value = false;
  }
}

watch(fxPopoverOpen, (open) => {
  if (open) loadFxRates();
});

async function handleSaveFxRates() {
  if (fxSaving.value || fxRefreshing.value) return;
  fxSaving.value = true;
  try {
    const overrides: Record<string, number> = {};
    for (const code of fxDisplayCurrencies.value) {
      const num = Number(fxDraft[code]);
      if (Number.isFinite(num) && num > 0) {
        overrides[code] = num;
      }
    }
    const { data } = await remindersApi.updateFxRates(overrides);
    fxUpdatedAt.value = data.updatedAt || null;
    toast.success('汇率设置已保存并重新核算账单');
    fxPopoverOpen.value = false;
    await loadReminders();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存汇率失败');
  } finally {
    fxSaving.value = false;
  }
}

async function handleRefreshFxRates() {
  if (fxSaving.value || fxRefreshing.value) return;
  fxRefreshing.value = true;
  try {
    const { data } = await remindersApi.refreshFxRates();
    fxUpdatedAt.value = data.updatedAt || null;
    for (const code of fxDisplayCurrencies.value) {
      const v = data.rates?.[code];
      fxDraft[code] = typeof v === 'number' ? String(v) : '';
    }
    toast.success('已同步最新公开参考汇率');
    await loadReminders();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '同步参考汇率失败');
  } finally {
    fxRefreshing.value = false;
  }
}

async function handleResetFxRates() {
  if (fxSaving.value || fxRefreshing.value) return;
  fxSaving.value = true;
  try {
    const { data } = await remindersApi.updateFxRates({});
    fxUpdatedAt.value = data.updatedAt || null;
    for (const code of fxDisplayCurrencies.value) {
      const v = data.rates?.[code];
      fxDraft[code] = typeof v === 'number' ? String(v) : '';
    }
    toast.success('已恢复内置默认参考汇率');
    await loadReminders();
  } catch {
    toast.error('恢复默认汇率失败');
  } finally {
    fxSaving.value = false;
  }
}

const displayMonthlySpendCny = computed(() => {
  const total = stats.value.monthlySpendTotalCny;
  return typeof total === 'number' && total > 0 ? total : stats.value.monthlySpendCny || 0;
});

const displayYearlySpendCny = computed(() => {
  const total = stats.value.yearlySpendTotalCny;
  return typeof total === 'number' && total > 0 ? total : Math.round(displayMonthlySpendCny.value * 12 * 100) / 100;
});

const showBillingDashboard = computed(() => {
  return (
    activeFilter.value === 'subscription' &&
    !searchQuery.value.trim() &&
    stats.value.activeSubscriptions > 0
  );
});

const MONEY_FORMATTER = new Intl.NumberFormat('zh-CN', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

function formatMoney(n: number | null | undefined): string {
  const v = Number(n || 0);
  return MONEY_FORMATTER.format(v);
}

function openTopSubscription(id: string) {
  const target = reminders.value.find((r) => r.id === id);
  if (target) openEdit(target);
}
const activeFilter = ref<string>('calendar');
const calCursor = ref(new Date());
const selectedCalDateKey = ref<string | null>(null);
const CAL_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function toYmdKey(y: number, mZero: number, d: number): string {
  return `${y}-${String(mZero + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

const { now: liveNow } = useClockTick(false);
const todayYmdKey = computed(() => {
  const n = liveNow.value;
  return toYmdKey(n.getFullYear(), n.getMonth(), n.getDate());
});

const remindersByDay = computed(() => {
  const map = new Map<string, ReminderItem[]>();
  for (const r of reminders.value) {
    const raw = r.due_at || '';
    const m = raw.match(/^(\d{4}-\d{2}-\d{2})/);
    const key = m ? m[1] : todayYmdKey.value;
    const arr = map.get(key) || [];
    arr.push(r);
    map.set(key, arr);
  }
  return map;
});

const calYear = computed(() => calCursor.value.getFullYear());
const calMonth = computed(() => calCursor.value.getMonth() + 1);
const todayLunarInfo = computed(() => {
  const [y, m, d] = todayYmdKey.value.split('-').map(Number);
  return getLunarInfo(new Date(y, (m || 1) - 1, d || 1));
});

const calCells = computed(() => {
  const y = calCursor.value.getFullYear();
  const m = calCursor.value.getMonth();
  const firstDow = new Date(y, m, 1).getDay();
  const daysCount = new Date(y, m + 1, 0).getDate();
  const cells: Array<{ key: string; day: number | null; lunar: string; isToday: boolean; isSelected: boolean; count: number }> = [];
  for (let i = 0; i < firstDow; i++) {
    cells.push({ key: `pad-${i}`, day: null, lunar: '', isToday: false, isSelected: false, count: 0 });
  }
  for (let d = 1; d <= daysCount; d++) {
    const k = toYmdKey(y, m, d);
    const lInfo = getLunarInfo(new Date(y, m, d));
    cells.push({
      key: k,
      day: d,
      lunar: lInfo.shortText,
      isToday: k === todayYmdKey.value,
      isSelected: selectedCalDateKey.value === k,
      count: remindersByDay.value.get(k)?.length || 0,
    });
  }
  return cells;
});

function shiftCalMonth(delta: number) {
  calCursor.value = new Date(calCursor.value.getFullYear(), calCursor.value.getMonth() + delta, 1);
}

function jumpCalToday() {
  calCursor.value = new Date();
  selectedCalDateKey.value = null;
}

function toggleCalDate(key: string) {
  selectedCalDateKey.value = selectedCalDateKey.value === key ? null : key;
}

const visibleReminders = computed(() => {
  if (activeFilter.value !== 'calendar' || !selectedCalDateKey.value) {
    return reminders.value;
  }
  return remindersByDay.value.get(selectedCalDateKey.value) || [];
});
const searchQuery = ref('');
const loading = ref(false);
const pushingId = ref<string | null>(null);

const showDialog = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);

const DUE_QUICK_PRESETS = [
  { label: '今天 18:00', offsetDays: 0, hour: 18 },
  { label: '明天 09:00', offsetDays: 1, hour: 9 },
  { label: '3 天后', offsetDays: 3, hour: 9 },
  { label: '7 天后', offsetDays: 7, hour: 9 },
] as const;

function applyDueQuickPreset(offsetDays: number, hour: number) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  d.setHours(hour, 0, 0, 0);
  form.dueLocal = toLocalDatetimeInput(d.toISOString());
}

const showIcsDialog = ref(false);
const icsLoading = ref(false);
const icsResetting = ref(false);
const icsUrl = ref('');

let icsReqSeq = 0;

async function openIcsDialog() {
  showDialog.value = false;
  showIcsDialog.value = true;
  const seq = ++icsReqSeq;
  icsLoading.value = true;
  try {
    const { data } = await remindersApi.getIcsToken();
    if (seq !== icsReqSeq) return;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    icsUrl.value = `${origin}${data.path}`;
  } catch (err: any) {
    if (seq === icsReqSeq) toast.error(err?.response?.data?.error || '获取日历订阅链接失败');
  } finally {
    if (seq === icsReqSeq) icsLoading.value = false;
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

let loadRemindersReqSeq = 0;

async function loadReminders() {
  const seq = ++loadRemindersReqSeq;
  loading.value = true;
  try {
    const params: { filter?: string; search?: string } = {};
    if (activeFilter.value && activeFilter.value !== 'all' && activeFilter.value !== 'calendar') {
      params.filter = activeFilter.value;
    }
    if (searchQuery.value.trim()) {
      params.search = searchQuery.value.trim();
    }
    const { data } = await remindersApi.getAll(params);
    if (seq !== loadRemindersReqSeq) return;
    reminders.value = data.reminders || [];
    if (data.stats) stats.value = data.stats;
    emitState();
  } catch (err: any) {
    if (seq === loadRemindersReqSeq) toast.error(err?.response?.data?.error || '加载待办提醒失败');
  } finally {
    if (seq === loadRemindersReqSeq) loading.value = false;
  }
}

function openCreate(defaultType?: ReminderType) {
  editingId.value = null;
  const t: ReminderType = defaultType || (activeFilter.value === 'subscription' ? 'subscription' : 'todo');
  form.type = t;
  form.title = '';
  form.notes = '';
  form.priority = 'medium';
  const defDate = selectedCalDateKey.value && t !== 'subscription'
    ? new Date(`${selectedCalDateKey.value}T09:00:00`)
    : new Date();
  if (!selectedCalDateKey.value || t === 'subscription' || Number.isNaN(defDate.getTime())) {
    const fallback = new Date();
    if (t === 'subscription') {
      fallback.setMonth(fallback.getMonth() + 1);
    } else {
      fallback.setDate(fallback.getDate() + 1);
    }
    fallback.setHours(9, 0, 0, 0);
    form.dueLocal = toLocalDatetimeInput(fallback.toISOString());
  } else {
    form.dueLocal = toLocalDatetimeInput(defDate.toISOString());
  }
  form.advance_days = t === 'subscription' ? 3 : 0;
  form.billing_cycle = 'monthly';
  form.price = '';
  form.currency = 'CNY';
  form.auto_renew = true;
  form.notify_tg = true;
  form.notify_bark = true;
  showIcsDialog.value = false;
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
  showIcsDialog.value = false;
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
  showIcsDialog.value = false;
  showDialog.value = false;
  activeFilter.value = filter;
  emitState();
  loadReminders();
}

function setSearchQuery(q: string) {
  showIcsDialog.value = false;
  showDialog.value = false;
  searchQuery.value = q;
}

defineExpose({
  openCreate,
  openIcsDialog,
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
onUnmounted(() => {
  loadRemindersReqSeq++;
  fxRatesReqSeq++;
  icsReqSeq++;
  if (searchTimer) {
    clearTimeout(searchTimer);
    searchTimer = null;
  }
});
</script>

<template>
  <div
    class="flex-1 flex flex-col w-full min-w-0 bg-transparent text-foreground"
    :class="showDialog ? 'min-h-0 h-full' : 'min-h-full'"
  >
    <!-- 右侧内嵌：iCalendar (.ics) 日历订阅视图（无弹窗、无返回按钮、无标题图标，点击左侧菜单自由切换） -->
    <div v-if="showIcsDialog" class="flex-1 w-full min-w-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-10 space-y-4 box-border">
      <PluginSubViewHeader title="iCalendar (.ics) 日历订阅" />

      <div class="max-w-xl space-y-4">
        <p class="text-xs text-muted-foreground m-0">
          将此私密只读链接添加到系统日历，自动同步你的待办与订阅到期提醒
        </p>

        <div class="rounded-2xl border border-border/70 bg-card p-4 sm:p-5 space-y-4 shadow-xs">
          <div v-if="icsLoading" class="py-8 flex items-center justify-center gap-2 text-xs text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin" />
            <span>正在生成私密订阅地址...</span>
          </div>
          <template v-else>
            <div class="space-y-1.5">
              <label class="text-xs font-medium text-foreground/80">订阅地址 (URL)</label>
              <div class="flex items-center gap-2">
                <Input :model-value="icsUrl" readonly class="h-9 text-xs font-mono flex-1" />
                <Button size="sm" class="h-9 px-3.5 text-xs gap-1.5 cursor-pointer shrink-0" @click="copyIcsUrl">
                  <Copy class="h-3.5 w-3.5" />
                  <span>复制</span>
                </Button>
              </div>
            </div>

            <div class="rounded-xl bg-muted/40 border border-border/50 p-3 text-xs text-muted-foreground leading-relaxed space-y-1">
              <div>• iPhone / Mac：打开「日历 → 添加订阅日历」，粘贴上述 URL 即可。</div>
              <div>• 该链接包含私密访问令牌，请勿公开分享；如怀疑泄漏可随时重置。</div>
            </div>

            <div class="pt-1 flex items-center justify-between">
              <Button
                size="sm"
                variant="outline"
                class="h-8 text-xs gap-1.5 text-destructive hover:text-destructive cursor-pointer"
                :disabled="icsResetting || icsLoading"
                @click="handleResetIcsToken"
              >
                <Loader2 v-if="icsResetting" class="h-3.5 w-3.5 animate-spin" />
                <RefreshCw v-else class="h-3.5 w-3.5" />
                <span>重置私密链接</span>
              </Button>
            </div>
          </template>
        </div>
      </div>
    </div>

    <!-- 右侧内嵌：备忘录同款沉浸式新建 / 编辑画布 -->
    <div v-else-if="showDialog" class="flex-1 min-h-0 flex flex-col px-5 sm:px-8 pt-5 pb-4">
      <!-- 顶部极简类型分段 + 优先级药丸 -->
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3 shrink-0">
        <div class="inline-flex items-center p-0.5 rounded-full bg-foreground/[0.06]">
          <button
            type="button"
            class="h-7 px-3 rounded-full text-xs font-medium transition-all cursor-pointer"
            :class="typeModel === 'todo' ? 'bg-card text-foreground shadow-xs font-semibold' : 'text-muted-foreground hover:text-foreground'"
            @click="typeModel = 'todo'"
          >
            待办提醒
          </button>
          <button
            type="button"
            class="h-7 px-3 rounded-full text-xs font-medium transition-all cursor-pointer"
            :class="typeModel === 'subscription' ? 'bg-card text-foreground shadow-xs font-semibold' : 'text-muted-foreground hover:text-foreground'"
            @click="typeModel = 'subscription'"
          >
            订阅续费
          </button>
        </div>

        <div class="inline-flex items-center gap-1">
          <button
            v-for="p in ([
              { id: 'low', label: '低' },
              { id: 'medium', label: '普通' },
              { id: 'high', label: '重要' },
            ] as const)"
            :key="p.id"
            type="button"
            class="h-7 px-2.5 rounded-full text-[11px] font-medium transition-all cursor-pointer"
            :class="
              priorityModel === p.id
                ? p.id === 'high'
                  ? 'bg-rose-500 text-white shadow-xs'
                  : 'bg-primary text-primary-foreground shadow-xs'
                : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'
            "
            @click="priorityModel = p.id"
          >
            {{ p.label }}
          </button>
        </div>
      </div>

      <!-- 无边框大号标题 -->
      <input
        v-model="form.title"
        type="text"
        autofocus
        :placeholder="form.type === 'subscription' ? '输入订阅名称，如 Cloudflare / VPS / Apple Music...' : '准备做什么？输入待办标题...'"
        class="w-full bg-transparent text-xl sm:text-2xl font-bold text-foreground placeholder:text-muted-foreground/45 outline-none mb-3 shrink-0"
        @keyup.enter="handleSave"
      />

      <!-- 轻量融合时间与订阅属性条 -->
      <div class="space-y-2.5 pb-3.5 mb-3 border-b shrink-0" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex flex-wrap items-center gap-2">
          <div class="w-52 sm:w-56">
            <DateTimePicker v-model="form.dueLocal" :placeholder="form.type === 'subscription' ? '选择下次到期时间' : '选择截止 / 提醒时间'" />
          </div>
          <label class="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-full bg-foreground/[0.06] text-[11px] text-muted-foreground">
            <span>提前</span>
            <input
              v-model.number="form.advance_days"
              type="number"
              min="0"
              max="365"
              class="w-10 bg-transparent text-center font-mono font-semibold text-foreground outline-none"
            />
            <span>天提醒</span>
          </label>
          <div class="flex items-center gap-1 flex-wrap">
            <button
              v-for="preset in DUE_QUICK_PRESETS"
              :key="preset.label"
              type="button"
              class="h-7 px-2.5 rounded-full bg-foreground/[0.05] hover:bg-foreground/[0.11] active:scale-95 text-[11px] text-muted-foreground hover:text-foreground transition-all cursor-pointer"
              @click="applyDueQuickPreset(preset.offsetDays, preset.hour)"
            >
              {{ preset.label }}
            </button>
          </div>
        </div>

        <!-- 订阅专属紧凑药丸条 -->
        <div v-if="form.type === 'subscription'" class="flex flex-wrap items-center gap-2">
          <Select v-model="cycleModel">
            <SelectTrigger
              aria-label="计费周期"
              class="h-8 w-auto min-w-[5.25rem] px-3 rounded-full border-0 bg-foreground/[0.06] hover:bg-foreground/[0.1] shadow-none text-xs font-medium focus:ring-0 focus:ring-offset-0"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="weekly" class="text-xs">每周</SelectItem>
              <SelectItem value="monthly" class="text-xs">每月</SelectItem>
              <SelectItem value="quarterly" class="text-xs">每季</SelectItem>
              <SelectItem value="yearly" class="text-xs">每年</SelectItem>
              <SelectItem value="once" class="text-xs">一次性</SelectItem>
            </SelectContent>
          </Select>
          <div class="inline-flex items-center h-8 pl-1.5 pr-3 rounded-full bg-foreground/[0.06] gap-1">
            <Select v-model="currencyModel">
              <SelectTrigger
                aria-label="币种"
                class="h-6 w-auto min-w-[3.6rem] px-2 rounded-full border-0 bg-transparent shadow-none text-xs font-mono font-semibold focus:ring-0 focus:ring-offset-0"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem v-for="c in currencyOptions" :key="c.code" :value="c.code" class="text-xs font-mono">
                  {{ c.code }}
                </SelectItem>
              </SelectContent>
            </Select>
            <input
              v-model="form.price"
              type="number"
              step="0.01"
              min="0"
              placeholder="0.00"
              class="w-20 bg-transparent text-xs font-mono text-foreground placeholder:text-muted-foreground/50 outline-none"
            />
          </div>
          <button
            type="button"
            class="h-8 px-3 rounded-full text-xs transition-colors cursor-pointer"
            :class="form.auto_renew ? 'bg-primary/15 text-primary font-medium' : 'bg-foreground/[0.06] text-muted-foreground'"
            @click="form.auto_renew = !form.auto_renew"
          >
            {{ form.auto_renew ? '到期自动顺延' : '仅提醒一次' }}
          </button>
        </div>
      </div>

      <!-- 无边框全高备注画布（与备忘录完全一致） -->
      <textarea
        v-model="form.notes"
        placeholder="添加备注、账号、续费入口或补充说明..."
        class="flex-1 w-full min-h-[160px] resize-none bg-transparent text-sm leading-7 text-foreground/90 placeholder:text-muted-foreground/50 outline-none"
      />

      <!-- 底部统一极简状态与操作栏 -->
      <div
        class="pt-3 mt-2 border-t text-[11px] text-muted-foreground flex flex-wrap items-center justify-between gap-2 shrink-0"
        :style="{ borderColor: 'var(--zen-glass-border)' }"
      >
        <div class="flex items-center gap-1.5">
          <button
            type="button"
            class="h-7 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer"
            :class="form.notify_tg ? 'bg-primary/15 text-primary font-medium' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
            @click="form.notify_tg = !form.notify_tg"
          >
            Telegram {{ form.notify_tg ? '开' : '关' }}
          </button>
          <button
            type="button"
            class="h-7 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer"
            :class="form.notify_bark ? 'bg-primary/15 text-primary font-medium' : 'bg-foreground/[0.06] text-muted-foreground hover:text-foreground'"
            @click="form.notify_bark = !form.notify_bark"
          >
            Bark {{ form.notify_bark ? '开' : '关' }}
          </button>
        </div>

        <div class="flex items-center gap-1.5 ml-auto shrink-0">
          <button
            type="button"
            class="h-7 px-3 rounded-full text-xs text-muted-foreground hover:text-foreground hover:bg-foreground/[0.06] transition-colors cursor-pointer"
            @click="showDialog = false"
          >
            取消
          </button>
          <button
            type="button"
            class="h-7 px-4 rounded-full bg-primary text-primary-foreground text-xs font-medium hover:opacity-90 active:scale-95 disabled:opacity-50 shadow-xs transition-all cursor-pointer"
            :disabled="saving"
            @click="handleSave"
          >
            {{ editingId ? '保存' : '创建' }}
          </button>
        </div>
      </div>
    </div>

    <div v-else class="flex-1 w-full min-w-0 px-4 sm:px-6 pt-4 sm:pt-5 pb-10 space-y-4 box-border">
      <!-- 交互式 iOS 月历视图（紧凑布局，为下方待办留出更多空间） -->
      <section
        v-if="activeFilter === 'calendar'"
        class="rounded-2xl border border-border/70 bg-card px-3.5 py-2.5 shadow-xs space-y-2 select-none"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 flex-wrap">
            <span class="text-xs sm:text-sm font-bold tracking-tight tabular-nums text-foreground">
              {{ calYear }}年{{ calMonth }}月
            </span>
            <span class="text-[11px] text-muted-foreground">
              {{ todayLunarInfo.weekday }}<template v-if="todayLunarInfo.fullText"> · 农历{{ todayLunarInfo.fullText }}</template>
            </span>
            <span v-if="selectedCalDateKey" class="inline-flex items-center gap-1 text-xs text-primary font-medium tabular-nums">
              <span>· 已选 {{ selectedCalDateKey }}</span>
              <button
                type="button"
                class="px-1.5 py-0.5 rounded-full bg-primary/10 hover:bg-primary/20 text-[10px] text-primary transition-colors cursor-pointer"
                @click="selectedCalDateKey = ''"
              >
                清除
              </button>
            </span>
          </div>
          <div class="flex items-center gap-1">
            <button
              type="button"
              class="h-6 px-2.5 rounded-full text-[11px] font-medium bg-foreground/[0.06] hover:bg-foreground/[0.12] active:scale-95 text-foreground transition-all cursor-pointer"
              @click="jumpCalToday"
            >
              今天
            </button>
            <button
              type="button"
              class="size-6 rounded-full hover:bg-foreground/[0.08] active:scale-95 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all cursor-pointer"
              title="上个月"
              aria-label="上个月"
              @click="shiftCalMonth(-1)"
            >
              <ChevronLeft class="size-3.5" />
            </button>
            <button
              type="button"
              class="size-6 rounded-full hover:bg-foreground/[0.08] active:scale-95 text-muted-foreground hover:text-foreground flex items-center justify-center transition-all cursor-pointer"
              title="下个月"
              aria-label="下个月"
              @click="shiftCalMonth(1)"
            >
              <ChevronRight class="size-3.5" />
            </button>
          </div>
        </div>

        <div class="grid grid-cols-7 gap-0.5 text-center">
          <span
            v-for="(w, wi) in CAL_WEEKDAYS"
            :key="w"
            class="text-[10px] font-semibold py-0.5"
            :class="wi === 0 || wi === 6 ? 'text-rose-400' : 'text-muted-foreground'"
          >
            {{ w }}
          </span>
          <button
            v-for="cell in calCells"
            :key="cell.key"
            type="button"
            :disabled="!cell.day"
            class="relative mx-auto w-full max-w-[2.6rem] h-8 sm:h-9 rounded-lg flex flex-col items-center justify-center tabular-nums transition-all"
            :class="
              cell.isSelected && cell.day
                ? 'bg-primary text-primary-foreground font-bold shadow-sm cursor-pointer'
                : cell.isToday
                  ? 'bg-rose-500 text-white font-bold shadow-xs cursor-pointer'
                  : cell.day
                    ? 'text-foreground/85 hover:bg-foreground/[0.07] cursor-pointer'
                    : 'opacity-0 pointer-events-none'
            "
            @click="cell.day && toggleCalDate(cell.key)"
          >
            <span class="text-[11px] leading-none">{{ cell.day ?? '' }}</span>
            <span
              v-if="cell.day && cell.lunar"
              class="text-[8.5px] leading-none mt-0.5 truncate max-w-full"
              :class="cell.isSelected || cell.isToday ? 'text-white/85 font-normal' : 'text-muted-foreground/75 font-normal'"
            >
              {{ cell.lunar }}
            </span>
            <span
              v-if="cell.count > 0 && cell.day"
              class="absolute top-0.5 right-0.5 size-1.5 rounded-full"
              :class="cell.isSelected || cell.isToday ? 'bg-white' : 'bg-primary'"
            />
          </button>
        </div>
      </section>

      <!-- 订阅账单支出统计仪表盘（订阅视图展示） -->
      <section
        v-if="showBillingDashboard"
        class="rounded-xl border border-border/80 bg-card p-3.5 sm:p-4 space-y-3"
      >
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 min-w-0">
            <Wallet class="h-4 w-4 text-primary shrink-0" />
            <span class="text-xs font-semibold text-foreground">订阅支出概览</span>
            <span
              v-if="stats.hasForeignCurrency"
              class="text-[0.625rem] text-muted-foreground hidden sm:inline"
            >
              含多币种参考汇率折算 (CNY)
            </span>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <Popover v-model:open="fxPopoverOpen">
              <PopoverTrigger as-child>
                <button
                  type="button"
                  class="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                  title="自定义外币折算汇率或一键同步参考汇率"
                >
                  <Coins class="h-3.5 w-3.5" />
                  <span>汇率设置</span>
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" class="w-72 p-3.5 space-y-3">
                <div class="flex items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-foreground">外币折算汇率 (→ CNY)</span>
                  <Button
                    size="sm"
                    variant="outline"
                    class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                    :disabled="fxRefreshing || fxLoading"
                    @click="handleRefreshFxRates"
                  >
                    <Loader2 v-if="fxRefreshing" class="size-3 animate-spin" />
                    <RefreshCw v-else class="size-3" />
                    <span>同步参考汇率</span>
                  </Button>
                </div>

                <div v-if="fxLoading" class="py-4 flex items-center justify-center text-muted-foreground text-xs gap-1.5">
                  <Loader2 class="size-3.5 animate-spin" />
                  <span>读取汇率中...</span>
                </div>
                <div v-else class="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto px-0.5">
                  <div v-for="code in fxDisplayCurrencies" :key="code" class="space-y-0.5">
                    <label class="text-[0.65625rem] font-mono text-muted-foreground">1 {{ code }} = ¥</label>
                    <Input
                      v-model="fxDraft[code]"
                      type="number"
                      step="0.001"
                      min="0.00001"
                      class="h-7 text-xs font-mono"
                    />
                  </div>
                </div>

                <div v-if="fxUpdatedAt" class="text-[0.625rem] text-muted-foreground">
                  上次更新：{{ new Date(fxUpdatedAt).toLocaleString('zh-CN') }}
                </div>

                <div class="flex items-center justify-between gap-2 pt-1 border-t border-border/60">
                  <Button
                    size="sm"
                    variant="ghost"
                    class="h-7 px-2 text-[0.6875rem] text-muted-foreground cursor-pointer"
                    :disabled="fxSaving"
                    @click="handleResetFxRates"
                  >
                    恢复默认
                  </Button>
                  <Button
                    size="sm"
                    class="h-7 px-3 text-xs cursor-pointer"
                    :disabled="fxSaving || fxLoading"
                    @click="handleSaveFxRates"
                  >
                    <Loader2 v-if="fxSaving" class="size-3 animate-spin mr-1" />
                    <span>保存汇率</span>
                  </Button>
                </div>
              </PopoverContent>
            </Popover>

            <button
              type="button"
              class="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              @click="billingCollapsed = !billingCollapsed"
            >
              <span>{{ billingCollapsed ? '展开统计' : '收起' }}</span>
              <ChevronDown v-if="billingCollapsed" class="h-3.5 w-3.5" />
              <ChevronUp v-else class="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        <template v-if="!billingCollapsed">
          <div class="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div class="rounded-lg bg-muted/40 border border-border/60 px-3 py-2.5">
              <div class="text-[0.6875rem] text-muted-foreground flex items-center gap-1">
                <CreditCard class="h-3 w-3 shrink-0" />
                <span>月均固定支出</span>
              </div>
              <div class="mt-1 text-base sm:text-lg font-semibold font-mono text-foreground tracking-tight">
                ¥{{ formatMoney(displayMonthlySpendCny) }}
              </div>
            </div>

            <div class="rounded-lg bg-muted/40 border border-border/60 px-3 py-2.5">
              <div class="text-[0.6875rem] text-muted-foreground flex items-center gap-1">
                <TrendingUp class="h-3 w-3 shrink-0" />
                <span>年度预估支出</span>
              </div>
              <div class="mt-1 text-base sm:text-lg font-semibold font-mono text-foreground tracking-tight">
                ¥{{ formatMoney(displayYearlySpendCny) }}
              </div>
            </div>

            <div class="rounded-lg bg-muted/40 border border-border/60 px-3 py-2.5">
              <div class="text-[0.6875rem] text-muted-foreground flex items-center gap-1">
                <Clock class="h-3 w-3 shrink-0" />
                <span>近 30 天待续费</span>
              </div>
              <div class="mt-1 flex items-baseline gap-1.5">
                <span class="text-base sm:text-lg font-semibold font-mono text-foreground tracking-tight">
                  ¥{{ formatMoney(stats.upcoming30dSpendCny) }}
                </span>
                <span class="text-[0.6875rem] text-muted-foreground">{{ stats.upcoming30dCount || 0 }} 笔</span>
              </div>
            </div>

            <div class="rounded-lg bg-muted/40 border border-border/60 px-3 py-2.5">
              <div class="text-[0.6875rem] text-muted-foreground flex items-center gap-1">
                <Repeat class="h-3 w-3 shrink-0" />
                <span>活跃订阅 / 已定价</span>
              </div>
              <div class="mt-1 flex items-baseline gap-1.5">
                <span class="text-base sm:text-lg font-semibold font-mono text-foreground tracking-tight">
                  {{ stats.activeSubscriptions }}
                </span>
                <span class="text-[0.6875rem] text-muted-foreground">
                  ({{ stats.pricedSubscriptions ?? 0 }} 项含费用)
                </span>
              </div>
            </div>
          </div>

          <!-- 多币种原币种明细 -->
          <div
            v-if="stats.spendByCurrency && stats.spendByCurrency.length > 0"
            class="flex flex-wrap items-center gap-1.5 pt-0.5"
          >
            <span class="text-[0.6875rem] text-muted-foreground mr-1">币种明细:</span>
            <span
              v-for="c in stats.spendByCurrency"
              :key="c.currency"
              class="inline-flex items-center gap-1 rounded-md border border-border/70 bg-background px-2 py-0.5 text-[0.6875rem] font-mono text-foreground"
            >
              <span class="font-semibold">{{ c.currency }}</span>
              <span>{{ formatMoney(c.monthly) }}/月</span>
              <span class="text-muted-foreground">· {{ formatMoney(c.yearly) }}/年</span>
              <span class="text-[0.625rem] text-muted-foreground">({{ c.count }}项)</span>
            </span>
          </div>

          <!-- Top 订阅支出占比条 -->
          <div
            v-if="stats.topSubscriptions && stats.topSubscriptions.length > 0 && displayMonthlySpendCny > 0"
            class="space-y-1.5 pt-1 border-t border-border/60"
          >
            <div class="text-[0.6875rem] text-muted-foreground">主要订阅支出占比（按月折算）</div>
            <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-2">
              <button
                v-for="sub in stats.topSubscriptions"
                :key="sub.id"
                type="button"
                class="text-left group cursor-pointer space-y-1"
                @click="openTopSubscription(sub.id)"
              >
                <div class="flex items-center justify-between gap-2 text-[0.6875rem]">
                  <span class="truncate font-medium text-foreground group-hover:text-primary transition-colors">
                    {{ sub.title }}
                  </span>
                  <span class="shrink-0 font-mono text-muted-foreground">
                    {{ sub.currency }} {{ sub.price }}/{{ cycleLabelMap[sub.billing_cycle]?.replace('每', '') || '周期' }}
                    <template v-if="sub.monthlyCny !== null">
                      ({{ Math.min(100, Math.round((sub.monthlyCny / displayMonthlySpendCny) * 100)) }}%)
                    </template>
                  </span>
                </div>
                <div class="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                  <div
                    class="h-full rounded-full bg-primary/80 transition-all"
                    :style="{
                      width:
                        sub.monthlyCny !== null
                          ? `${Math.max(4, Math.min(100, Math.round((sub.monthlyCny / displayMonthlySpendCny) * 100)))}%`
                          : '4%',
                    }"
                  />
                </div>
              </button>
            </div>
          </div>
        </template>
      </section>

      <!-- 列表 -->
      <div v-if="loading && !reminders.length" class="py-24 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="h-6 w-6 animate-spin mb-2" />
        <span class="text-xs">加载中...</span>
      </div>

      <div v-else-if="!visibleReminders.length" class="py-16 flex flex-col items-center justify-center text-muted-foreground text-center px-4 gap-2.5">
        <CalendarClock class="h-9 w-9 stroke-[1.5] opacity-35" />
        <span class="text-xs">
          {{ selectedCalDateKey ? `${selectedCalDateKey} 暂无待办事项` : (searchQuery.trim() ? '未找到匹配事项' : '暂无待办或订阅，点击左侧栏「+」新建') }}
        </span>
        <div class="flex items-center gap-2">
          <Button
            v-if="selectedCalDateKey"
            size="xs"
            variant="outline"
            class="h-7 px-3 text-xs cursor-pointer"
            @click="selectedCalDateKey = ''"
          >
            显示全部日期
          </Button>
          <Button
            size="xs"
            class="h-7 px-3 text-xs cursor-pointer"
            @click="openCreate()"
          >
            新建待办
          </Button>
        </div>
      </div>

      <div v-else class="grid grid-cols-1 xl:grid-cols-[repeat(auto-fill,minmax(28.75rem,1fr))] gap-2.5">
        <div
          v-for="item in visibleReminders"
          :key="item.id"
          class="rounded-xl border border-border/80 bg-card px-3.5 py-3 flex items-start sm:items-center justify-between gap-3 transition-all hover:border-foreground/25 hover:shadow-xs"
          :class="{ 'opacity-60': item.status === 'completed' }"
        >
          <div class="flex items-start gap-3 min-w-0 flex-1">
            <button
              type="button"
              class="mt-0.5 text-muted-foreground hover:text-foreground active:scale-90 transition-all cursor-pointer shrink-0"
              :title="item.status === 'completed' ? '标记为未完成' : '标记为已完成'"
              :aria-label="item.status === 'completed' ? '标记为未完成' : '标记为已完成'"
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

                <Badge v-if="item.type === 'subscription'" variant="secondary" class="text-[0.625rem] h-4 px-1.5 gap-0.5">
                  <Repeat class="h-2.5 w-2.5" />
                  <span>{{ cycleLabelMap[item.billing_cycle] }}</span>
                </Badge>
                <Badge v-if="item.type === 'subscription' && item.price !== null" variant="outline" class="text-[0.625rem] h-4 px-1.5 font-mono">
                  {{ item.currency }} {{ item.price }}
                </Badge>
                <Badge v-if="item.priority === 'high' && item.status !== 'completed'" variant="destructive" class="text-[0.625rem] h-4 px-1.5">
                  重要
                </Badge>
                <Badge v-if="item.source === 'ai'" variant="outline" class="text-[0.625rem] h-4 px-1.5 text-muted-foreground">
                  AI
                </Badge>

                <template v-if="getDueBadgeInfo(item)">
                  <span
                    class="text-[0.625rem] px-1.5 py-0.5 rounded font-medium"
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

              <div class="flex items-center gap-3 text-[0.6875rem] text-muted-foreground flex-wrap tabular-nums">
                <span class="inline-flex items-center gap-1">
                  <Clock class="h-3 w-3" />
                  <span>{{ formatDueDisplay(item.due_at) }}</span>
                  <span v-if="item.advance_days > 0" class="opacity-75">(提前 {{ item.advance_days }} 天通知)</span>
                </span>
                <span v-if="item.notify_channels.length" class="inline-flex items-center gap-1">
                  <Bell class="h-3 w-3" />
                  <span>{{ item.notify_channels.map((c) => (c === 'telegram' ? 'TG' : 'Bark')).join('+') }}</span>
                </span>
                <span v-if="item.notes" class="truncate max-w-[20rem]">{{ item.notes }}</span>
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <Button
              v-if="item.type === 'subscription' && item.billing_cycle !== 'once'"
              size="sm"
              variant="outline"
              class="h-7 px-2 text-[0.6875rem] gap-1 cursor-pointer"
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

  </div>
</template>
