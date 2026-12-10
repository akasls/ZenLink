<script setup lang="ts">
import { ref, reactive, onMounted } from 'vue';
import { remindersApi, type ReminderNotifySettings } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Bell, Send, Smartphone, Check, Loader2, Globe, Eye, EyeOff } from 'lucide-vue-next';

const loading = ref(false);
const saving = ref(false);
const testingChannel = ref<'telegram' | 'bark' | null>(null);
const showTgToken = ref(false);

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
    toast.success('已填入当前站点地址');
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

onMounted(loadSettings);
</script>

<template>
  <div class="space-y-6">
    <!-- 1. Telegram Bot 通知配置 -->
    <div class="space-y-3.5">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <Send class="h-4 w-4 text-primary shrink-0" />
          <div class="min-w-0">
            <h3 class="text-xs font-semibold text-foreground m-0">Telegram 通知</h3>
            <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5 truncate">
              配置 Bot Token 与 Chat ID，支持消息推送与交互式确认按钮
            </p>
          </div>
        </div>
        <Switch :checked="form.tg_enabled" @update:checked="form.tg_enabled = $event" />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground">Bot Token</label>
          <div class="relative">
            <Input
              v-model="form.tg_bot_token"
              :type="showTgToken ? 'text' : 'password'"
              placeholder="123456789:AAH..."
              class="h-8 pr-8 text-xs font-mono bg-background"
            />
            <button
              type="button"
              :aria-label="showTgToken ? '隐藏 Bot Token' : '显示 Bot Token'"
              class="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
              @click="showTgToken = !showTgToken"
            >
              <EyeOff v-if="showTgToken" class="size-3.5" />
              <Eye v-else class="size-3.5" />
            </button>
          </div>
        </div>
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground">Chat ID</label>
          <Input
            v-model="form.tg_chat_id"
            placeholder="-1001234567890 或个人数字 ID"
            class="h-8 text-xs font-mono bg-background"
          />
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div class="space-y-1.5 flex-1">
          <label class="text-xs font-medium text-foreground">Telegram API 地址（可选反代）</label>
          <Input
            v-model="form.tg_api_base"
            placeholder="https://api.telegram.org"
            class="h-8 text-xs bg-background"
          />
        </div>
        <Button
          size="sm"
          variant="outline"
          class="h-8 text-xs gap-1.5 shrink-0 active:scale-95 transition-all cursor-pointer"
          :disabled="testingChannel === 'telegram'"
          @click="handleTest('telegram')"
        >
          <Loader2 v-if="testingChannel === 'telegram'" class="h-3.5 w-3.5 animate-spin" />
          <Bell v-else class="h-3.5 w-3.5" />
          <span>发送 TG 测试</span>
        </Button>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 2. Bark 推送通知配置 (iOS) -->
    <div class="space-y-3.5">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2 min-w-0">
          <Smartphone class="h-4 w-4 text-primary shrink-0" />
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <h3 class="text-xs font-semibold text-foreground m-0">Bark 通知</h3>
              <span
                class="text-[10px] px-1.5 py-0.5 rounded-full font-medium"
                :class="form.bark_enabled ? 'bg-emerald-500/12 text-emerald-600 dark:text-emerald-400' : 'bg-muted text-muted-foreground'"
              >
                {{ form.bark_enabled ? '已启用' : '未启用' }}
              </span>
            </div>
            <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5 truncate">
              配置 Bark 推送链接，实时送达 iPhone / iPad 通知
            </p>
          </div>
        </div>
        <Switch :checked="form.bark_enabled" @update:checked="form.bark_enabled = $event" />
      </div>

      <div class="space-y-1.5">
        <label class="text-xs font-medium text-foreground">Bark 推送地址 (含 Key)</label>
        <Input
          v-model="form.bark_url"
          placeholder="https://api.day.app/你的DeviceKey"
          class="h-8 text-xs font-mono bg-background"
        />
      </div>

      <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground">通知分组 (Group)</label>
          <Input v-model="form.bark_group" placeholder="ZenLink" class="h-8 text-xs bg-background" />
        </div>
        <div class="space-y-1.5">
          <label class="text-xs font-medium text-foreground">提示铃声（可选）</label>
          <Input v-model="form.bark_sound" placeholder="如 bell / minuet" class="h-8 text-xs bg-background" />
        </div>
        <Button
          size="sm"
          variant="outline"
          class="h-8 text-xs gap-1.5 cursor-pointer"
          :disabled="testingChannel === 'bark'"
          @click="handleTest('bark')"
        >
          <Loader2 v-if="testingChannel === 'bark'" class="h-3.5 w-3.5 animate-spin" />
          <Bell v-else class="h-3.5 w-3.5" />
          <span>发送 Bark 测试</span>
        </Button>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 3. Bark 推送快捷完成回调地址 -->
    <div class="space-y-2.5">
      <div class="flex items-center gap-2 min-w-0">
        <Globe class="h-4 w-4 text-primary shrink-0" />
        <div class="min-w-0">
          <h3 class="text-xs font-semibold text-foreground m-0">Bark 快捷操作回调地址</h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5 truncate">
            点击 Bark 待办/订阅提醒通知时，用于一键回调标记「已完成 / 已续费」的本站公网地址
          </p>
        </div>
      </div>

      <div class="flex flex-col sm:flex-row sm:items-center gap-2">
        <Input
          v-model="form.public_base_url"
          placeholder="如 https://nav.example.com"
          class="h-8 text-xs flex-1 bg-background"
          @keyup.enter="handleSave"
        />
        <Button
          size="sm"
          variant="outline"
          class="h-8 text-xs shrink-0 active:scale-95 transition-all cursor-pointer"
          type="button"
          @click="fillCurrentOrigin"
        >
          填入当前地址
        </Button>
      </div>
    </div>

    <div class="pt-2 border-t border-border/60 flex items-center justify-end">
      <Button size="sm" class="h-8 px-4 text-xs gap-1.5 active:scale-95 transition-all cursor-pointer" :disabled="saving || loading" @click="handleSave">
        <Loader2 v-if="saving" class="h-3.5 w-3.5 animate-spin" />
        <Check v-else class="h-3.5 w-3.5" />
        <span>保存通知配置</span>
      </Button>
    </div>
  </div>
</template>
