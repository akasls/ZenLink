<script setup lang="ts">
import { ref, onUnmounted } from 'vue';
import { authApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { User, Send, Loader2, ShieldCheck, ArrowLeft, Clock } from 'lucide-vue-next';

const props = defineProps<{
  initialUsername?: string;
}>();

const emit = defineEmits<{
  back: [];
  success: [];
}>();

const authStore = useAuthStore();

const username = ref(props.initialUsername || '');
const temporary = ref(true);
const requesting = ref(false);
const errorMsg = ref('');

const pending = ref<{
  requestId: string;
  pollSecret: string;
  verifyCode: string;
  remainingSeconds: number;
} | null>(null);

let pollTimer: ReturnType<typeof setInterval> | null = null;
let countdownTimer: ReturnType<typeof setInterval> | null = null;
let isPollingNow = false;

function stopTimers() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

async function cancelPending(silent = false) {
  const cur = pending.value;
  stopTimers();
  pending.value = null;
  if (cur) {
    await authApi.cancelTelegramLogin({ requestId: cur.requestId, pollSecret: cur.pollSecret }).catch(() => {});
    if (!silent) {
      toast.info('已取消本次 Telegram 登录审批');
    }
  }
}

async function pollOnce() {
  if (!pending.value || isPollingNow) return;
  isPollingNow = true;
  const cur = pending.value;
  try {
    const { data } = await authApi.pollTelegramLogin({
      requestId: cur.requestId,
      pollSecret: cur.pollSecret,
    });
    if (!pending.value || pending.value.requestId !== cur.requestId) return;

    if (data.status === 'approved' && data.token && data.user) {
      stopTimers();
      pending.value = null;
      authStore.completeTokenLogin(data.token, data.user);
      await authStore.fetchUser();
      toast.success('Telegram 审批通过，登录成功');
      emit('success');
      return;
    }

    if (data.status === 'rejected') {
      stopTimers();
      pending.value = null;
      errorMsg.value = '登录请求已被拒绝或数字不匹配，请确认后重试';
      toast.error(errorMsg.value);
      return;
    }

    if (data.status === 'expired') {
      stopTimers();
      pending.value = null;
      errorMsg.value = '审批已超时，请重新发起请求';
      toast.warning(errorMsg.value);
      return;
    }

    if (typeof data.remainingSeconds === 'number') {
      pending.value.remainingSeconds = data.remainingSeconds;
    }
  } catch (err: any) {
    if (err?.response?.status === 404) {
      stopTimers();
      pending.value = null;
      errorMsg.value = '审批已失效，请重新发起';
    }
  } finally {
    isPollingNow = false;
  }
}

async function handleRequest() {
  if (requesting.value) return;
  const cleanUser = username.value.trim();
  if (!cleanUser) {
    errorMsg.value = '请输入管理员用户名';
    return;
  }

  errorMsg.value = '';
  requesting.value = true;
  try {
    const { data } = await authApi.requestTelegramLogin({
      username: cleanUser,
      temporary: temporary.value,
    });
    pending.value = {
      requestId: data.requestId,
      pollSecret: data.pollSecret,
      verifyCode: data.verifyCode,
      remainingSeconds: data.expiresIn || 120,
    };

    stopTimers();
    countdownTimer = setInterval(() => {
      if (!pending.value) {
        stopTimers();
        return;
      }
      if (pending.value.remainingSeconds > 1) {
        pending.value.remainingSeconds -= 1;
      } else {
        pending.value.remainingSeconds = 0;
        if (countdownTimer) {
          clearInterval(countdownTimer);
          countdownTimer = null;
        }
        pollOnce();
      }
    }, 1000);

    pollTimer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
      pollOnce();
    }, 2000);
  } catch (err: any) {
    errorMsg.value = err?.response?.data?.error || '发起 Telegram 审批失败';
    toast.error(errorMsg.value);
  } finally {
    requesting.value = false;
  }
}

async function handleBack() {
  await cancelPending(true);
  emit('back');
}

onUnmounted(() => {
  cancelPending(true);
});
</script>

<template>
  <div class="space-y-3.5">
    <div
      v-if="errorMsg"
      class="p-2.5 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs leading-snug"
    >
      {{ errorMsg }}
    </div>

    <!-- 状态 1：输入用户名发起审批 -->
    <form v-if="!pending" class="space-y-3.5" @submit.prevent="handleRequest">
      <div class="space-y-1.5">
        <label class="block text-xs font-medium text-foreground/80">管理员用户名</label>
        <div class="relative">
          <User class="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            v-model="username"
            placeholder="请输入用户名"
            class="pl-9"
            autofocus
            autocomplete="username"
            @input="errorMsg = ''"
          />
        </div>
      </div>

      <label class="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
        <input
          v-model="temporary"
          type="checkbox"
          class="h-3.5 w-3.5 rounded border-border accent-primary cursor-pointer"
        />
        <span>临时会话登录（短期自动失效，适合陌生或公用设备）</span>
      </label>

      <Button
        type="submit"
        class="w-full gap-2 cursor-pointer touch-manipulation"
        :disabled="requesting"
      >
        <Loader2 v-if="requesting" class="h-4 w-4 animate-spin" />
        <Send v-else class="h-4 w-4" />
        <span>{{ requesting ? '正在发送审批...' : '发送 Telegram 审批请求' }}</span>
      </Button>

      <Button
        type="button"
        variant="ghost"
        size="sm"
        class="w-full gap-1.5 text-xs text-muted-foreground cursor-pointer"
        @click="handleBack"
      >
        <ArrowLeft class="h-3.5 w-3.5" />
        <span>返回密码登录</span>
      </Button>
    </form>

    <!-- 状态 2：展示 2 位数字核对码并等待手机 Telegram 点击确认 -->
    <div v-else class="space-y-4">
      <div class="rounded-xl border border-border bg-muted/30 p-4 text-center space-y-2.5">
        <div class="inline-flex items-center gap-1.5 text-xs font-medium text-foreground">
          <ShieldCheck class="h-4 w-4 text-primary" />
          <span>请在 Telegram 中点击下方对应数字</span>
        </div>

        <div class="text-4xl font-bold font-mono tracking-[0.2em] text-foreground py-2 select-none">
          {{ pending.verifyCode }}
        </div>

        <p class="text-[0.6875rem] text-muted-foreground leading-relaxed m-0">
          若账号匹配且已开启 Telegram 审批登录，消息已发送至您的 Telegram。<br />
          请核对设备与 IP 后点击对应数字，点错或拒绝将立即拦截。
        </p>

        <div class="inline-flex items-center gap-1.5 text-[0.6875rem] text-muted-foreground pt-1">
          <Loader2 class="h-3 w-3 animate-spin" />
          <span>等待审批中 · 剩余 {{ pending.remainingSeconds }} 秒</span>
          <span v-if="temporary" class="inline-flex items-center gap-0.5 text-foreground/80">
            · <Clock class="h-3 w-3" /> 临时会话
          </span>
        </div>
      </div>

      <div class="flex gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          class="flex-1 text-xs cursor-pointer"
          @click="cancelPending(false)"
        >
          取消审批
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          class="flex-1 text-xs text-muted-foreground cursor-pointer"
          @click="handleBack"
        >
          返回密码登录
        </Button>
      </div>
    </div>
  </div>
</template>
