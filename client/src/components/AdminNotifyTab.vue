<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue';
import { remindersApi, type ReminderNotifySettings } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Bell, Send, Smartphone, Check, Loader2, Globe, CalendarClock } from 'lucide-vue-next';

const loading = ref(false);
const saving = ref(false);
const testingChannel = ref<'telegram' | 'bark' | null>(null);
const testingDigest = ref<'daily' | 'weekly' | null>(null);

const WEEKDAY_OPTIONS = [
  { value: 1, label: '每周一' },
  { value: 2, label: '每周二' },
  { value: 3, label: '每周三' },
  { value: 4, label: '每周四' },
  { value: 5, label: '每周五' },
  { value: 6, label: '每周六' },
  { value: 0, label: '每周日' },
];

const form = reactive<ReminderNotifySettings>({
  tg_enabled: false,
  tg_bot_token: '',
  tg_chat_id: '',
  tg_api_base: 'https://api.telegram.org',
  bark_enabled: false,
  bark_url: '',
  bark_group: 'ZenLink',
  bark_sound: '',
  public_base_url: '',
  daily_digest_enabled: false,
  daily_digest_time: '09:00',
  weekly_digest_enabled: false,
  weekly_digest_day: 1,
  weekly_digest_time: '09:00',
});

function fillCurrentOrigin() {
  if (typeof window !== 'undefined' && window.location?.origin) {
    form.public_base_url = window.location.origin;
  }
}

async function loadSettings() {
  loading.value = true;
  try {
    const { data } = await remindersApi.getNotifySettings();
    if (data?.settings) {
      Object.assign(form, data.settings);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载通知配置失败');
  } finally {
    loading.value = false;
  }
}

async function handleSave() {
  saving.value = true;
  try {
    const { data } = await remindersApi.saveNotifySettings({ ...form });
    if (data?.settings) {
      Object.assign(form, data.settings);
    }
    toast.success('通知渠道配置已保存');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存通知配置失败');
  } finally {
    saving.value = false;
  }
}

async function handleTest(channel: 'telegram' | 'bark') {
  testingChannel.value = channel;
  try {
    // 测试前自动保存当前表单
    await remindersApi.saveNotifySettings({ ...form });
    await remindersApi.testNotify(channel);
    toast.success(channel === 'telegram' ? 'Telegram 测试通知已发送' : 'Bark 测试通知已发送');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '发送测试通知失败');
  } finally {
    testingChannel.value = null;
  }
}

async function handleTestDigest(mode: 'daily' | 'weekly') {
  testingDigest.value = mode;
  try {
    await remindersApi.saveNotifySettings({ ...form });
    const { data } = await remindersApi.testDigest(mode, false);
    toast.success(`${mode === 'daily' ? '每日晨报' : '每周简报'}已推送至 ${data.sent.join(' / ')}`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '发送简报失败');
  } finally {
    testingDigest.value = null;
  }
}

onMounted(loadSettings);
</script>

<template>
  <div class="space-y-4">
    <!-- 1. Telegram Bot 通知配置 -->
    <div class="rounded-xl border border-border bg-card p-4 space-y-3.5">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 text-foreground">
            <Send class="h-4 w-4" />
          </div>
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground m-0">Telegram 通知</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5 truncate">
              配置 Telegram Bot，用于向指定会话推送消息与各类通知提醒
            </p>
          </div>
        </div>
        <Switch :checked="form.tg_enabled" @update:checked="form.tg_enabled = $event" />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground/80">Bot Token</label>
          <Input
            v-model="form.tg_bot_token"
            type="password"
            placeholder="123456789:AAH..."
            class="h-9 text-xs font-mono"
          />
        </div>
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground/80">Chat ID</label>
          <Input
            v-model="form.tg_chat_id"
            placeholder="-1001234567890 或个人数字 ID"
            class="h-9 text-xs font-mono"
          />
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div class="space-y-1.5 flex-1">
          <label class="text-xs font-medium text-foreground/80">Telegram API 地址（可选反代）</label>
          <Input
            v-model="form.tg_api_base"
            placeholder="https://api.telegram.org"
            class="h-9 text-xs"
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          class="h-9 text-xs gap-1.5 shrink-0 cursor-pointer"
          :disabled="testingChannel === 'telegram'"
          @click="handleTest('telegram')"
        >
          <Loader2 v-if="testingChannel === 'telegram'" class="h-3.5 w-3.5 animate-spin" />
          <Bell v-else class="h-3.5 w-3.5" />
          <span>发送 TG 测试</span>
        </Button>
      </div>
      <p class="text-[11px] text-muted-foreground leading-relaxed m-0">
        提示：Telegram 规定 Bot 无法主动发起私聊。个人推送前请先在 Telegram 中打开你的 Bot 并发送 <code class="px-1 py-0.5 rounded bg-muted text-foreground">/start</code> 建立会话；若推送至群组/频道，请填写 <code class="px-1 py-0.5 rounded bg-muted text-foreground">-100</code> 开头的 ID 并将 Bot 设为成员/管理员。推送失败详情可在「系统日志 → 推送日志」查看。
      </p>
    </div>

    <!-- 2. Bark 推送通知配置 (iOS) -->
    <div class="rounded-xl border border-border bg-card p-4 space-y-3.5">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 text-foreground">
            <Smartphone class="h-4 w-4" />
          </div>
          <div class="min-w-0">
            <h3 class="text-sm font-semibold text-foreground m-0">Bark 通知</h3>
            <p class="text-xs text-muted-foreground m-0 mt-0.5 truncate">
              配置 Bark 个人推送链接，实时送达 iPhone / iPad 系统级通知
            </p>
          </div>
        </div>
        <Switch :checked="form.bark_enabled" @update:checked="form.bark_enabled = $event" />
      </div>

      <div class="space-y-1.5">
        <label class="text-xs font-medium text-foreground/80">Bark 推送地址 (含 Key)</label>
        <Input
          v-model="form.bark_url"
          placeholder="https://api.day.app/你的DeviceKey"
          class="h-9 text-xs font-mono"
        />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground/80">通知分组 (Group)</label>
          <Input v-model="form.bark_group" placeholder="ZenLink" class="h-9 text-xs" />
        </div>
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground/80">提示铃声（可选）</label>
          <Input v-model="form.bark_sound" placeholder="如 bell / minuet" class="h-9 text-xs" />
        </div>
        <Button
          size="sm"
          variant="outline"
          class="h-9 text-xs gap-1.5 cursor-pointer"
          :disabled="testingChannel === 'bark'"
          @click="handleTest('bark')"
        >
          <Loader2 v-if="testingChannel === 'bark'" class="h-3.5 w-3.5 animate-spin" />
          <Bell v-else class="h-3.5 w-3.5" />
          <span>发送 Bark 测试</span>
        </Button>
      </div>
    </div>

    <!-- 3. 推送快捷完成回调设置 -->
    <div class="rounded-xl border border-border bg-card p-4 space-y-3">
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 text-foreground">
          <Globe class="h-4 w-4" />
        </div>
        <div class="min-w-0">
          <h3 class="text-sm font-semibold text-foreground m-0">推送快捷操作回调地址</h3>
          <p class="text-xs text-muted-foreground m-0 mt-0.5 truncate">
            Telegram 通知支持内置交互按钮直接回调；配置此处外部地址后，Bark 通知也可点击直达处理
          </p>
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center gap-2">
        <Input
          v-model="form.public_base_url"
          placeholder="如 https://nav.example.com（Bark 推送点击直达完成用）"
          class="h-9 text-xs flex-1"
        />
        <Button
          size="sm"
          variant="outline"
          class="h-9 text-xs shrink-0 cursor-pointer"
          type="button"
          @click="fillCurrentOrigin"
        >
          填入当前地址
        </Button>
      </div>
    </div>

    <!-- 4. 每日晨报 / 每周订阅简报定时汇总推送 -->
    <div class="rounded-xl border border-border bg-card p-4 space-y-3.5">
      <div class="flex items-center gap-2.5 min-w-0">
        <div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 text-foreground">
          <CalendarClock class="h-4 w-4" />
        </div>
        <div class="min-w-0">
          <h3 class="text-sm font-semibold text-foreground m-0">每日晨报与每周订阅简报</h3>
          <p class="text-xs text-muted-foreground m-0 mt-0.5 truncate">
            定时汇总推送今日/本周待办与近期续费订阅，自动发送到已启用的 Telegram / Bark 渠道（北京时间）
          </p>
        </div>
      </div>

      <!-- 每日晨报 -->
      <div class="rounded-lg border border-border/70 bg-muted/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <Switch :checked="!!form.daily_digest_enabled" @update:checked="form.daily_digest_enabled = $event" />
          <div class="min-w-0">
            <div class="text-xs font-medium text-foreground">每日晨报</div>
            <div class="text-[11px] text-muted-foreground">汇总今日到期/逾期待办 + 近 7 天待续费订阅</div>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <Input
            v-model="form.daily_digest_time"
            type="time"
            class="h-8 w-28 text-xs font-mono"
          />
          <Button
            size="sm"
            variant="outline"
            class="h-8 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="testingDigest === 'daily'"
            @click="handleTestDigest('daily')"
          >
            <Loader2 v-if="testingDigest === 'daily'" class="h-3.5 w-3.5 animate-spin" />
            <Bell v-else class="h-3.5 w-3.5" />
            <span>立即推送</span>
          </Button>
        </div>
      </div>

      <!-- 每周简报 -->
      <div class="rounded-lg border border-border/70 bg-muted/20 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-center gap-2.5 min-w-0">
          <Switch :checked="!!form.weekly_digest_enabled" @update:checked="form.weekly_digest_enabled = $event" />
          <div class="min-w-0">
            <div class="text-xs font-medium text-foreground">每周订阅与待办周报</div>
            <div class="text-[11px] text-muted-foreground">汇总近 7 天待办 + 近 30 天待续费订阅与预计支出</div>
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0 flex-wrap">
          <select
            v-model.number="form.weekly_digest_day"
            class="h-8 rounded-md border border-input bg-background px-2 text-xs text-foreground outline-none"
          >
            <option v-for="opt in WEEKDAY_OPTIONS" :key="opt.value" :value="opt.value">{{ opt.label }}</option>
          </select>
          <Input
            v-model="form.weekly_digest_time"
            type="time"
            class="h-8 w-28 text-xs font-mono"
          />
          <Button
            size="sm"
            variant="outline"
            class="h-8 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="testingDigest === 'weekly'"
            @click="handleTestDigest('weekly')"
          >
            <Loader2 v-if="testingDigest === 'weekly'" class="h-3.5 w-3.5 animate-spin" />
            <Bell v-else class="h-3.5 w-3.5" />
            <span>立即推送</span>
          </Button>
        </div>
      </div>
    </div>

    <div class="flex items-center justify-end">
      <Button size="sm" class="h-9 px-4 text-xs gap-1.5 cursor-pointer" :disabled="saving || loading" @click="handleSave">
        <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
        <Check v-else class="h-3.5 w-3.5" />
        <span>保存通知配置</span>
      </Button>
    </div>
  </div>
</template>
