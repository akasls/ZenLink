<script setup lang="ts">
import { ref, defineAsyncComponent, watch } from 'vue';
import { useAuthStore } from '@/stores/auth';
import { authApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import { Pencil, Unlock, Lock, Key, Loader2 } from 'lucide-vue-next';

const AdminSecuritySessions = defineAsyncComponent(() => import('@/components/AdminSecuritySessions.vue'));

const props = withDefaults(
  defineProps<{
    openAccountSeq?: number;
  }>(),
  {
    openAccountSeq: 0,
  }
);

const emit = defineEmits<{
  goNotifyTab: [];
  refresh: [];
}>();

const authStore = useAuthStore();

const showAccountDialog = ref(false);
const accountForm = ref({
  username: '',
  currentPassword: '',
  newPassword: '',
  confirmPassword: '',
});
const savingAccount = ref(false);

const totpSetup = ref<{ secret: string; qrCodeUrl: string } | null>(null);
const totpCode = ref('');
const settingUpTotp = ref(false);
const registeringPasskey = ref(false);

function openAccountDialog() {
  accountForm.value = {
    username: authStore.user?.username || '',
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  };
  showAccountDialog.value = true;
}

let lastHandledSeq = 0;
watch(
  () => props.openAccountSeq,
  (seq) => {
    if (seq && seq > lastHandledSeq) {
      lastHandledSeq = seq;
      openAccountDialog();
    }
  },
  { immediate: true }
);

async function saveAccountSettings() {
  const f = accountForm.value;
  const usernameChanged = f.username.trim() && f.username.trim() !== authStore.user?.username;
  const passwordChanged = !!f.newPassword;

  if (!usernameChanged && !passwordChanged) {
    showAccountDialog.value = false;
    return;
  }

  if (passwordChanged) {
    if (!f.currentPassword) {
      toast.warning('修改密码需填写当前密码');
      return;
    }
    if (f.newPassword.length < 8) {
      toast.warning('新密码至少需要 8 位');
      return;
    }
    if (f.newPassword !== f.confirmPassword) {
      toast.warning('两次新密码输入不一致');
      return;
    }
  }

  savingAccount.value = true;
  try {
    if (usernameChanged) {
      await authApi.changeUsername({ newUsername: f.username.trim() });
    }
    if (passwordChanged) {
      await authApi.changePassword({ currentPassword: f.currentPassword, newPassword: f.newPassword });
      showAccountDialog.value = false;
      toast.success('密码已修改，所有设备会话已注销，请使用新密码重新登录');
      await authStore.logout();
      emit('refresh');
      return;
    }
    toast.success('账户安全信息更新成功');
    showAccountDialog.value = false;
    authStore.fetchUser();
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.response?.data?.message || '更新失败');
  } finally {
    savingAccount.value = false;
  }
}

const showDisableTotpDialog = ref(false);
const disableTotpPassword = ref('');
const disablingTotp = ref(false);

function openDisableTotpDialog() {
  disableTotpPassword.value = '';
  showDisableTotpDialog.value = true;
}

async function handleDisableTotp() {
  if (!disableTotpPassword.value) {
    toast.warning('请输入当前账户密码确认关闭');
    return;
  }
  disablingTotp.value = true;
  try {
    await authApi.disableTotp(disableTotpPassword.value);
    toast.success('TOTP 两步验证已关闭');
    showDisableTotpDialog.value = false;
    disableTotpPassword.value = '';
    totpSetup.value = null;
    await authStore.fetchUser();
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.response?.data?.message || '密码错误，关闭失败');
  } finally {
    disablingTotp.value = false;
  }
}

async function startTotpSetup() {
  settingUpTotp.value = true;
  try {
    const { data } = await authApi.setupTotp();
    totpSetup.value = { secret: data.secret, qrCodeUrl: data.qrCodeUrl };
  } catch {
    toast.error('获取 2FA 配置失败');
  } finally {
    settingUpTotp.value = false;
  }
}

async function confirmTotp() {
  const code = totpCode.value ? totpCode.value.replace(/\D/g, '').slice(0, 6) : '';
  if (code.length !== 6) {
    toast.warning('请输入 6 位纯数字验证码');
    return;
  }
  try {
    await authApi.verifyTotp(code);
    toast.success('TOTP 两步验证已成功启用');
    totpSetup.value = null;
    totpCode.value = '';
    await authStore.fetchUser();
  } catch (e: any) {
    toast.error(e?.response?.data?.error || e?.response?.data?.message || '验证码错误，请确保时间同步并重试');
  }
}

async function registerPasskey() {
  registeringPasskey.value = true;
  try {
    const [{ data: options }, { startRegistration }] = await Promise.all([
      authApi.getWebAuthnRegisterOptions(),
      import('@simplewebauthn/browser'),
    ]);
    const regResult = await startRegistration(options);
    await authApi.verifyWebAuthnRegister(regResult);
    toast.success('Passkey 绑定成功');
    authStore.fetchUser();
  } catch (e: any) {
    if (e.name !== 'NotAllowedError') {
      toast.error(e?.response?.data?.error || e?.response?.data?.message || 'Passkey 注册失败');
    }
  } finally {
    registeringPasskey.value = false;
  }
}
</script>

<template>
  <div class="space-y-6">
    <!-- 1. 账户与多重身份认证 -->
    <div class="space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="space-y-0.5">
          <h3 class="text-xs font-semibold text-foreground m-0">账户与多重认证</h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0">
            当前管理员：<strong class="text-foreground font-semibold">{{ authStore.user?.username }}</strong>
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          class="h-8 gap-1.5 text-xs font-medium cursor-pointer w-full sm:w-auto"
          @click="openAccountDialog"
        >
          <Pencil class="h-3.5 w-3.5" />
          <span>修改密码 / 用户名</span>
        </Button>
      </div>

      <div class="divide-y divide-border/60 border-t border-border/60">
        <!-- 两步验证 (TOTP) -->
        <div class="flex items-center justify-between py-2.5 first:pt-0 gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs font-medium text-foreground">两步验证 (TOTP)</span>
            <Badge
              :variant="authStore.user?.totp_enabled ? 'default' : 'secondary'"
              class="text-[0.625rem] px-1.5 py-0"
            >
              {{ authStore.user?.totp_enabled ? '已启用' : '未启用' }}
            </Badge>
          </div>
          <div class="flex items-center gap-1.5">
            <Button
              v-if="authStore.user?.totp_enabled"
              variant="outline"
              size="sm"
              class="h-7 px-2.5 gap-1 text-xs font-medium text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer shrink-0"
              @click="openDisableTotpDialog"
            >
              <Unlock class="h-3 w-3" />
              <span>关闭 2FA</span>
            </Button>
            <Button
              v-else
              variant="outline"
              size="sm"
              class="h-7 px-2.5 gap-1 text-xs font-medium cursor-pointer shrink-0"
              :disabled="settingUpTotp"
              @click="startTotpSetup"
            >
              <Lock class="h-3 w-3" />
              <span>配置 2FA</span>
            </Button>
          </div>
        </div>

        <!-- TOTP 配置中区域 -->
        <div v-if="!authStore.user?.totp_enabled && totpSetup" class="space-y-3 py-3 border border-border/60 bg-muted/20 p-3 rounded-lg my-2">
          <div class="flex justify-center"><img :src="totpSetup.qrCodeUrl" class="w-32 h-32 border rounded-md shadow-sm bg-white p-1" /></div>
          <p class="text-[0.6875rem] text-muted-foreground text-center break-all font-mono select-all">密钥: {{ totpSetup.secret }}</p>
          <div class="flex gap-2 max-w-sm mx-auto">
            <Input
              v-model="totpCode"
              placeholder="输入 6 位验证码"
              inputmode="numeric"
              class="flex-1 h-8 text-xs font-mono tracking-wider"
              @input="totpCode = totpCode.replace(/\D/g, '').slice(0, 6)"
              @keyup.enter="confirmTotp"
            />
            <Button size="sm" class="h-8 text-xs cursor-pointer" @click="confirmTotp">确认绑定</Button>
            <Button variant="ghost" size="sm" class="h-8 text-xs cursor-pointer" @click="totpSetup = null; totpCode = ''">取消</Button>
          </div>
        </div>

        <!-- Passkey 免密登录 -->
        <div class="flex items-center justify-between pt-2.5 gap-2">
          <div class="flex items-center gap-2">
            <span class="text-xs font-medium text-foreground">Passkey 硬件免密登录</span>
            <Badge
              :variant="authStore.user?.webauthn_enabled ? 'default' : 'secondary'"
              class="text-[0.625rem] px-1.5 py-0"
            >
              {{ authStore.user?.webauthn_enabled ? '已绑定' : '未绑定' }}
            </Badge>
          </div>
          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2.5 gap-1 text-xs font-medium cursor-pointer shrink-0"
            :disabled="registeringPasskey"
            @click="registerPasskey"
          >
            <Key class="h-3 w-3" />
            <span>绑定 Passkey</span>
          </Button>
        </div>
      </div>
    </div>

    <AdminSecuritySessions
      @go-notify-tab="emit('goNotifyTab')"
      @session-revoked-current="emit('refresh')"
    />

    <!-- 对话框：账户安全 -->
    <Dialog :open="showAccountDialog" @update:open="showAccountDialog = $event">
      <DialogContent class="sm:max-w-[26.25rem]">
        <DialogHeader>
          <DialogTitle>账户安全设置</DialogTitle>
          <DialogDescription class="sr-only">修改管理员用户名或登录密码</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">用户名</label>
            <Input v-model="accountForm.username" placeholder="管理员用户名" class="h-8 text-xs" />
          </div>

          <div class="pt-2 border-t border-border/60 space-y-3">
            <p class="text-xs text-muted-foreground">如无需修改密码，以下密码项留空即可：</p>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">当前密码</label>
              <Input v-model="accountForm.currentPassword" type="password" placeholder="修改密码时需验证当前密码" class="h-8 text-xs" />
            </div>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">新密码</label>
              <Input v-model="accountForm.newPassword" type="password" placeholder="输入新密码（至少8位）" class="h-8 text-xs" />
            </div>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground/90">确认新密码</label>
              <Input v-model="accountForm.confirmPassword" type="password" placeholder="再次输入新密码" class="h-8 text-xs" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showAccountDialog = false">取消</Button>
          <Button size="sm" :disabled="savingAccount" @click="saveAccountSettings">
            <Loader2 v-if="savingAccount" class="h-3.5 w-3.5 animate-spin mr-1" />
            <span>保存修改</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 对话框：关闭 2FA -->
    <Dialog :open="showDisableTotpDialog" @update:open="showDisableTotpDialog = $event">
      <DialogContent class="sm:max-w-[22.5rem]">
        <DialogHeader>
          <DialogTitle>关闭 TOTP 两步验证</DialogTitle>
          <DialogDescription class="sr-only">
            请输入当前管理员登录密码以确认关闭两步验证
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2">
          <Input
            v-model="disableTotpPassword"
            type="password"
            placeholder="当前账户密码"
            class="h-8 text-xs"
            autofocus
            @keyup.enter="handleDisableTotp"
          />
        </div>
        <DialogFooter class="gap-2 sm:gap-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showDisableTotpDialog = false">取消</Button>
          <Button variant="destructive" size="sm" class="h-8 text-xs cursor-pointer" :disabled="disablingTotp" @click="handleDisableTotp">
            <Loader2 v-if="disablingTotp" class="size-3.5 animate-spin mr-1" />
            <span>确认关闭</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
