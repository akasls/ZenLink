<script setup lang="ts">
import { ref, reactive, nextTick, watch } from 'vue';
import { useRouter, useRoute } from 'vue-router';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { authApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { User, Lock, Key, Fingerprint, Loader2, AlertCircle, Send } from 'lucide-vue-next';
import TelegramLoginForm from '@/components/TelegramLoginForm.vue';
import WallpaperLayer from '@/components/desktop/WallpaperLayer.vue';
import { useWallpaperStore } from '@/stores/wallpaper';
import { useThemeStore } from '@/stores/theme';
import { computed } from 'vue';

const router = useRouter();
const route = useRoute();
const authStore = useAuthStore();
const siteStore = useSiteStore();
const wallpaperStore = useWallpaperStore();
const themeStore = useThemeStore();
const useDarkSurface = computed(() =>
  themeStore.mode === 'dark' || (themeStore.mode === 'system' && (!wallpaperStore.isLightWallpaper || themeStore.isDark))
);

function getSafeRedirectTarget(): string {
  const raw = route.query.redirect;
  if (typeof raw === 'string' && raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\')) {
    return raw;
  }
  return '/';
}

const form = reactive({
  username: '',
  password: '',
  totpCode: '',
  temporary: false,
});

const loginMode = ref<'password' | 'passkey' | 'telegram'>(siteStore.preferredLoginMethod || 'password');
const hasUserSwitchedMode = ref(false);
watch(
  () => siteStore.preferredLoginMethod,
  (m) => {
    if (!hasUserSwitchedMode.value) {
      loginMode.value = m || 'password';
    }
  }
);
function switchLoginMode(mode: 'password' | 'passkey' | 'telegram') {
  hasUserSwitchedMode.value = true;
  loginMode.value = mode;
  generalError.value = '';
}
const loading = ref(false);
const passkeyLoading = ref(false);
const generalError = ref('');
const errors = reactive<Record<string, string>>({});
const usernameInputRef = ref<any>(null);
const passwordInputRef = ref<any>(null);
const totpInputRef = ref<any>(null);

// 密码登录
async function handleLogin(e?: Event) {
  if (e) e.preventDefault();
  if (loading.value) return;
  generalError.value = '';
  Object.keys(errors).forEach((key) => delete errors[key]);

  // 兜底读取原生 DOM input 值（防止部分移动端如 iOS Safari 自动填充钥匙串未触发 Vue v-model 事件）
  const domUser = usernameInputRef.value?.$el?.querySelector('input')?.value ?? usernameInputRef.value?.value ?? '';
  const domPass = passwordInputRef.value?.$el?.querySelector('input')?.value ?? passwordInputRef.value?.value ?? '';
  const u = (form.username || domUser).trim();
  const p = form.password || domPass;
  form.username = u;
  form.password = p;

  if (!u) {
    errors.username = '请输入用户名';
    generalError.value = '请输入用户名';
    toast.error('请输入用户名');
    return;
  }
  if (!p) {
    errors.password = '请输入密码';
    generalError.value = '请输入密码';
    toast.error('请输入密码');
    return;
  }

  const cleanTotp = form.totpCode ? form.totpCode.replace(/\D/g, '').slice(0, 6) : undefined;

  loading.value = true;
  try {
    const result = await authStore.login(
      u,
      p,
      cleanTotp,
      form.temporary
    );

    if (result.requireTotp) {
      errors.totp = '该账户已开启两步验证，请输入 6 位 TOTP 动态码';
      generalError.value = '该账户已开启两步验证，请输入 6 位动态验证码';
      toast.warning('该账户已开启两步验证，请输入 6 位动态验证码');
      nextTick(() => {
        const el = totpInputRef.value?.$el || totpInputRef.value;
        if (el?.focus) el.focus();
        else if (el?.querySelector) el.querySelector('input')?.focus();
      });
    } else {
      toast.success('登录成功，欢迎回来');
      await authStore.fetchUser();
      router.push(getSafeRedirectTarget());
    }
  } catch (err: any) {
    const message = err.response?.data?.error || err.message || '登录失败，请检查网络或账号密码';
    generalError.value = message;
    toast.error(message);
  } finally {
    loading.value = false;
  }
}

// Passkey 登录
async function handlePasskeyLogin() {
  passkeyLoading.value = true;
  try {
    const [{ data: options }, { startAuthentication }] = await Promise.all([
      authApi.getWebAuthnLoginOptions(),
      import('@simplewebauthn/browser'),
    ]);
    const credential = await startAuthentication(options);
    await authStore.loginWithPasskey(credential);
    toast.success('通过 Passkey 验证登录成功');
    router.push(getSafeRedirectTarget());
  } catch (err: any) {
    const message = err.response?.data?.error || err.message || 'Passkey 登录失败';
    toast.error(message);
  } finally {
    passkeyLoading.value = false;
  }
}
</script>

<template>
  <div class="relative min-h-screen min-h-dvh flex items-center justify-center px-4 py-8 overflow-hidden" :class="useDarkSurface ? 'dark' : ''">
    <WallpaperLayer />
    <div class="relative z-10 w-full max-w-sm">
      <!-- Logo -->
      <div class="text-center mb-6">
        <router-link to="/" class="inline-flex items-center gap-2 no-underline">
          <img :src="siteStore.siteLogo || '/favicon.svg'" :alt="siteStore.siteName" class="w-11 h-11 rounded-2xl shadow-md object-contain" />
        </router-link>
        <h1
          class="text-lg font-semibold tracking-tight mt-3"
          :class="wallpaperStore.isLightWallpaper ? 'text-zinc-900' : 'text-white drop-shadow-sm'"
        >
          登录 {{ siteStore.siteName }}
        </h1>
        <p
          class="text-xs mt-1"
          :class="wallpaperStore.isLightWallpaper ? 'text-zinc-600' : 'text-white/75'"
        >
          管理你的个人桌面插件、书签、笔记与工作台
        </p>
      </div>

      <!-- 登录表单卡片 -->
      <Card class="shadow-2xl border-white/20 dark:border-white/15 bg-card/90 backdrop-blur-2xl">
        <CardContent class="p-6">
          <!-- Telegram 数字匹配审批登录模式 -->
          <TelegramLoginForm
            v-if="loginMode === 'telegram'"
            :initial-username="form.username"
            @back="switchLoginMode('password')"
            @success="router.push(getSafeRedirectTarget())"
          />

          <!-- Passkey 优先登录模式 -->
          <div v-else-if="loginMode === 'passkey'" class="space-y-4">
            <div
              v-if="generalError"
              class="p-2.5 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-center gap-2"
            >
              <AlertCircle class="h-4 w-4 shrink-0" />
              <span class="leading-tight">{{ generalError }}</span>
            </div>

            <div class="rounded-xl border border-border bg-muted/30 p-5 text-center space-y-2.5">
              <div class="size-12 rounded-full bg-primary/10 text-primary flex items-center justify-center mx-auto">
                <Fingerprint class="size-6" />
              </div>
              <div class="text-sm font-semibold text-foreground">Passkey 免密登录</div>
              <p class="text-[0.6875rem] text-muted-foreground leading-relaxed m-0">
                使用设备指纹、面容 ID 或硬件安全密钥一键完成身份验证
              </p>
            </div>

            <Button
              type="button"
              class="w-full gap-2 cursor-pointer touch-manipulation"
              :disabled="passkeyLoading"
              @click="handlePasskeyLogin"
            >
              <Loader2 v-if="passkeyLoading" class="h-4 w-4 animate-spin" />
              <Fingerprint v-else class="h-4 w-4" />
              <span>{{ passkeyLoading ? '正在验证 Passkey...' : '使用 Passkey 登录' }}</span>
            </Button>

            <div class="my-3 flex items-center gap-2.5">
              <span class="h-px flex-1 bg-border/80" />
              <span class="text-[0.6875rem] text-muted-foreground shrink-0">或使用其他方式登录</span>
              <span class="h-px flex-1 bg-border/80" />
            </div>

            <div class="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                class="w-full gap-1.5 text-xs cursor-pointer"
                @click="switchLoginMode('password')"
              >
                <Lock class="h-3.5 w-3.5" />
                <span>账号密码</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                class="w-full gap-1.5 text-xs cursor-pointer"
                @click="switchLoginMode('telegram')"
              >
                <Send class="h-3.5 w-3.5" />
                <span>TG 审批</span>
              </Button>
            </div>
          </div>

          <template v-else>
          <!-- 错误提示横幅 (确保移动端或无 Toast 情况下清晰可见) -->
          <div
            v-if="generalError"
            class="p-2.5 rounded-lg bg-destructive/10 border border-destructive/20 text-destructive text-xs flex items-center gap-2 mb-4"
          >
            <AlertCircle class="h-4 w-4 shrink-0" />
            <span class="leading-tight">{{ generalError }}</span>
          </div>

          <form @submit.prevent="handleLogin" class="space-y-4">
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">用户名</label>
              <div class="relative">
                <User class="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  ref="usernameInputRef"
                  v-model="form.username"
                  placeholder="请输入用户名"
                  class="pl-9"
                  autofocus
                  autocomplete="username"
                  @input="generalError = ''"
                />
              </div>
              <p v-if="errors.username" class="text-xs text-destructive">{{ errors.username }}</p>
            </div>

            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">密码</label>
              <div class="relative">
                <Lock class="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  ref="passwordInputRef"
                  v-model="form.password"
                  type="password"
                  placeholder="请输入密码"
                  class="pl-9"
                  autocomplete="current-password"
                  @input="generalError = ''"
                />
              </div>
              <p v-if="errors.password" class="text-xs text-destructive">{{ errors.password }}</p>
            </div>

            <!-- TOTP 输入框 -->
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">两步验证码 (未启用2FA可留空)</label>
              <div class="relative">
                <Key class="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  ref="totpInputRef"
                  v-model="form.totpCode"
                  placeholder="6 位动态验证码"
                  inputmode="numeric"
                  autocomplete="one-time-code"
                  class="pl-9 font-mono tracking-wider"
                  @input="form.totpCode = form.totpCode.replace(/\D/g, '').slice(0, 6); generalError = ''"
                />
              </div>
              <p v-if="errors.totp" class="text-xs text-destructive font-medium">{{ errors.totp }}</p>
            </div>

            <label class="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer select-none">
              <input
                v-model="form.temporary"
                type="checkbox"
                class="h-3.5 w-3.5 rounded border-border accent-primary cursor-pointer"
              />
              <span>临时会话登录（短期自动失效）</span>
            </label>

            <Button
              type="submit"
              class="w-full gap-2 cursor-pointer touch-manipulation"
              :disabled="loading"
            >
              <Loader2 v-if="loading" class="h-4 w-4 animate-spin" />
              <span>{{ loading ? '登录中...' : '立即登录' }}</span>
            </Button>

            <div class="my-3 flex items-center gap-2.5">
              <span class="h-px flex-1 bg-border/80" />
              <span class="text-[0.6875rem] text-muted-foreground shrink-0">或使用免密方式登录</span>
              <span class="h-px flex-1 bg-border/80" />
            </div>

            <!-- 免密登录按钮组 -->
            <div class="grid grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                class="w-full gap-1.5 text-xs cursor-pointer"
                :disabled="passkeyLoading"
                @click="handlePasskeyLogin"
              >
                <Loader2 v-if="passkeyLoading" class="h-3.5 w-3.5 animate-spin" />
                <Fingerprint v-else class="h-3.5 w-3.5" />
                <span>{{ passkeyLoading ? '验证中...' : 'Passkey' }}</span>
              </Button>
              <Button
                type="button"
                variant="outline"
                class="w-full gap-1.5 text-xs cursor-pointer"
                @click="switchLoginMode('telegram')"
              >
                <Send class="h-3.5 w-3.5" />
                <span>TG 审批</span>
              </Button>
            </div>

            <p class="text-[0.6875rem] text-muted-foreground text-center mt-2 mb-0">
              支持硬件密钥免密与 Telegram 数字匹配审批登录
            </p>
          </form>
          </template>
        </CardContent>
      </Card>

      <!-- 返回首页 -->
      <div class="text-center mt-4">
        <router-link to="/" class="text-xs text-muted-foreground hover:text-foreground no-underline transition-colors">
          ← 返回导航主页
        </router-link>
      </div>
    </div>
  </div>
</template>
