<script setup lang="ts">
import { ref, reactive, onMounted, computed } from 'vue';
import { authApi, type UserDeviceSession, type AuditLogItem, type PreferredLoginMethod } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Send,
  Clock,
  Monitor,
  Smartphone,
  LogOut,
  RefreshCw,
  Loader2,
  Check,
  ShieldAlert,
  History,
  Trash2,
  KeyRound,
  Fingerprint,
} from 'lucide-vue-next';

const emit = defineEmits<{
  goNotifyTab: [];
  sessionRevokedCurrent: [];
}>();

const authStore = useAuthStore();
const siteStore = useSiteStore();

const loadingSettings = ref(false);
const savingSettings = ref(false);
const loadingSessions = ref(false);
const revokingId = ref<string | null>(null);
const revokingOthers = ref(false);
const loadingLogs = ref(false);
const auditLogs = ref<AuditLogItem[]>([]);

const settingsForm = reactive({
  tg_login_enabled: false,
  tg_bot_commands_enabled: false,
  login_alert_enabled: false,
  temp_session_minutes: 120,
  preferred_login_method: 'password' as PreferredLoginMethod,
  tg_bot_configured: false,
  notify_any_configured: false,
});

const LOGIN_METHOD_OPTIONS: Array<{
  value: PreferredLoginMethod;
  label: string;
  desc: string;
  icon: any;
}> = [
  { value: 'password', label: '账号密码', desc: '默认显示用户名、密码与两步验证', icon: KeyRound },
  { value: 'passkey', label: 'Passkey 免密', desc: '优先展示指纹 / Face ID / 硬件密钥', icon: Fingerprint },
  { value: 'telegram', label: 'Telegram 审批', desc: '优先展示 TG 数字匹配审批登录', icon: Send },
];

const sessions = ref<UserDeviceSession[]>([]);

const TEMP_DURATION_PRESETS = [
  { label: '30 分钟', minutes: 30 },
  { label: '1 小时', minutes: 60 },
  { label: '2 小时', minutes: 120 },
  { label: '6 小时', minutes: 360 },
  { label: '24 小时', minutes: 1440 },
];

const otherSessionsCount = computed(() => sessions.value.filter((s) => !s.isCurrent).length);

function formatDurationLabel(minutes: number): string {
  if (minutes < 60) return `${minutes} 分钟`;
  if (minutes % 1440 === 0) return `${minutes / 1440} 天`;
  if (minutes % 60 === 0) return `${minutes / 60} 小时`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分钟`;
}

function formatMethodLabel(method: string): string {
  if (method === 'telegram') return 'TG 审批';
  if (method === 'passkey') return 'Passkey';
  return '密码登录';
}

function isMobileDevice(deviceName: string): boolean {
  return /iPhone|iPad|Android/i.test(deviceName || '');
}

function formatRelativeTime(raw: string): string {
  if (!raw) return '-';
  const iso = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return raw;
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return '刚刚';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} 分钟前`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} 小时前`;
  return `${Math.floor(diffSec / 86400)} 天前`;
}

function formatRemainingExpiry(expiresAt: string): string {
  const ts = new Date(expiresAt).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(1, Math.ceil((ts - Date.now()) / 60000));
  if (diffMin < 60) return `剩余 ${diffMin} 分钟`;
  if (diffMin < 1440) return `剩余 ${Math.ceil(diffMin / 60)} 小时`;
  return `剩余 ${Math.ceil(diffMin / 1440)} 天`;
}

async function loadSecuritySettings() {
  if (loadingSettings.value) return;
  loadingSettings.value = true;
  try {
    const { data } = await authApi.getSecuritySettings();
    if (data?.settings) {
      settingsForm.tg_login_enabled = data.settings.tg_login_enabled;
      settingsForm.tg_bot_commands_enabled = data.settings.tg_bot_commands_enabled;
      settingsForm.login_alert_enabled = data.settings.login_alert_enabled;
      settingsForm.temp_session_minutes = data.settings.temp_session_minutes;
      settingsForm.preferred_login_method = data.settings.preferred_login_method || 'password';
      settingsForm.tg_bot_configured = data.settings.tg_bot_configured;
      settingsForm.notify_any_configured = data.settings.notify_any_configured;
      siteStore.setPreferredLoginMethod(settingsForm.preferred_login_method);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载登录安全配置失败');
  } finally {
    loadingSettings.value = false;
  }
}

async function saveSecuritySettings() {
  const mins = Math.round(Number(settingsForm.temp_session_minutes));
  if (!Number.isFinite(mins) || mins < 5 || mins > 10080) {
    toast.error('临时会话时长需在 5 ~ 10080 分钟（7 天）之间');
    return;
  }
  savingSettings.value = true;
  try {
    const { data } = await authApi.saveSecuritySettings({
      tg_login_enabled: settingsForm.tg_login_enabled,
      tg_bot_commands_enabled: settingsForm.tg_bot_commands_enabled,
      login_alert_enabled: settingsForm.login_alert_enabled,
      temp_session_minutes: mins,
      preferred_login_method: settingsForm.preferred_login_method,
    });
    if (data?.settings) {
      settingsForm.tg_login_enabled = data.settings.tg_login_enabled;
      settingsForm.tg_bot_commands_enabled = data.settings.tg_bot_commands_enabled;
      settingsForm.login_alert_enabled = data.settings.login_alert_enabled;
      settingsForm.temp_session_minutes = data.settings.temp_session_minutes;
      settingsForm.preferred_login_method = data.settings.preferred_login_method || 'password';
      settingsForm.tg_bot_configured = data.settings.tg_bot_configured;
      settingsForm.notify_any_configured = data.settings.notify_any_configured;
      siteStore.setPreferredLoginMethod(settingsForm.preferred_login_method);
    }
    toast.success('登录安全与临时会话设置已保存');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存安全设置失败');
    await loadSecuritySettings();
  } finally {
    savingSettings.value = false;
  }
}

async function handleSelectPreferredLoginMethod(method: PreferredLoginMethod) {
  if (savingSettings.value || loadingSettings.value) return;
  if (settingsForm.preferred_login_method === method) return;
  if (method === 'telegram' && !settingsForm.tg_login_enabled) {
    toast.warning('请先开启下方的「Telegram 数字匹配审批登录」开关');
    return;
  }
  settingsForm.preferred_login_method = method;
  await saveSecuritySettings();
}

async function handleToggleTgLogin(checked: boolean) {
  if (checked && !settingsForm.tg_bot_configured) {
    toast.warning('请先在「通知渠道」中启用并配置 Telegram Bot Token 与 Chat ID');
    return;
  }
  settingsForm.tg_login_enabled = checked;
  if (!checked && settingsForm.preferred_login_method === 'telegram') {
    settingsForm.preferred_login_method = 'password';
  }
  await saveSecuritySettings();
}

async function handleToggleTgBotCommands(checked: boolean) {
  if (checked && !settingsForm.tg_bot_configured) {
    toast.warning('请先在「通知渠道」中启用并配置 Telegram Bot Token 与 Chat ID');
    return;
  }
  settingsForm.tg_bot_commands_enabled = checked;
  await saveSecuritySettings();
}

async function handleToggleLoginAlert(checked: boolean) {
  if (checked && !settingsForm.notify_any_configured) {
    toast.warning('请先在「通知渠道」中启用并配置 Telegram 或 Bark 通知渠道');
    return;
  }
  settingsForm.login_alert_enabled = checked;
  await saveSecuritySettings();
}

async function loadSessions() {
  loadingSessions.value = true;
  try {
    const { data } = await authApi.getSessions();
    sessions.value = data?.sessions || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '获取已登录设备失败');
  } finally {
    loadingSessions.value = false;
  }
}

async function handleRevokeSession(sess: UserDeviceSession) {
  try {
    await confirmBox(
      sess.isCurrent
        ? '踢出当前设备将立即退出本地登录状态，确定继续吗？'
        : `确定强制下线设备「${sess.deviceName}」(${sess.ipAddress}) 吗？该设备的登录态将立即失效。`,
      '强制设备下线',
      { confirmText: '确认踢下线', danger: true }
    );
  } catch {
    return;
  }

  revokingId.value = sess.id;
  try {
    const { data } = await authApi.revokeSession(sess.id);
    if (data.revokedCurrent) {
      authStore.clearLocalAuth();
      toast.info('当前设备已下线');
      emit('sessionRevokedCurrent');
      return;
    }
    sessions.value = sessions.value.filter((s) => s.id !== sess.id);
    toast.success(`已强制下线 ${sess.deviceName}`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '下线设备失败');
  } finally {
    revokingId.value = null;
  }
}

async function handleRevokeOthers() {
  if (otherSessionsCount.value === 0) return;
  try {
    await confirmBox(
      `确定强制下线除当前设备外的全部 ${otherSessionsCount.value} 台设备吗？`,
      '下线其他全部设备',
      { confirmText: '全部踢下线', danger: true }
    );
  } catch {
    return;
  }

  revokingOthers.value = true;
  try {
    const { data } = await authApi.revokeOtherSessions();
    toast.success(`已强制下线 ${data.revokedCount || 0} 台其他设备`);
    await loadSessions();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '批量下线失败');
  } finally {
    revokingOthers.value = false;
  }
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  login_password: '密码登录',
  login_passkey: 'Passkey 登录',
  login_telegram: 'TG 审批登录',
  login_failed: '登录失败',
  tg_auth_approved: 'TG 审批通过',
  tg_auth_rejected: 'TG 审批拦截',
  session_revoked: '踢出单设备',
  sessions_revoked_others: '下线其他设备',
  password_changed: '修改密码',
  backup_export: '导出完整备份',
  backup_import: '还原完整备份',
  storage_cleanup: '磁盘空间瘦身',
  tg_bot_command: 'TG 双向指令',
  audit_logs_cleared: '清空日志',
};

function formatAuditAction(action: string): string {
  return AUDIT_ACTION_LABELS[action] || action;
}

async function loadAuditLogs() {
  loadingLogs.value = true;
  try {
    const { data } = await authApi.getAuditLogs(50);
    auditLogs.value = data?.logs || [];
  } catch {
  } finally {
    loadingLogs.value = false;
  }
}

async function handleClearAuditLogs() {
  try {
    await confirmBox('确定清空历史安全审计日志吗？', '清空审计日志', { confirmText: '确认清空', danger: true });
  } catch {
    return;
  }
  try {
    await authApi.clearAuditLogs();
    toast.success('已清空历史安全审计日志');
    await loadAuditLogs();
  } catch {
    toast.error('清空日志失败');
  }
}

onMounted(() => {
  loadSecuritySettings();
  loadSessions();
  loadAuditLogs();
});
</script>

<template>
  <div class="space-y-6">
    <div class="border-t border-border/60" />

    <!-- 2. 登录方式与安全策略 -->
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="space-y-0.5">
          <h3 class="text-xs font-semibold text-foreground m-0">优先登录方式</h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0">登录页默认展示的首选验证方式</p>
        </div>
        <div class="inline-grid grid-cols-3 rounded-lg bg-muted p-0.5 border border-border/50 w-full sm:w-auto sm:min-w-[17.5rem] shrink-0">
          <button
            v-for="opt in LOGIN_METHOD_OPTIONS"
            :key="opt.value"
            type="button"
            class="inline-flex items-center justify-center gap-1 h-7 px-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer"
            :class="
              settingsForm.preferred_login_method === opt.value
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            "
            :disabled="savingSettings || loadingSettings"
            @click="handleSelectPreferredLoginMethod(opt.value)"
          >
            <component :is="opt.icon" class="size-3 shrink-0" />
            <span class="truncate">{{ opt.label }}</span>
          </button>
        </div>
      </div>

      <div class="pt-3 border-t border-border/60 space-y-2.5">
        <div
          v-if="!settingsForm.tg_bot_configured"
          class="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-muted/30 px-3 py-2 text-[0.6875rem] text-muted-foreground"
        >
          <span class="flex items-center gap-1.5">
            <ShieldAlert class="h-3.5 w-3.5 shrink-0 text-amber-500" />
            <span>启用 Telegram 相关功能需先在「通知渠道」配置 Bot</span>
          </span>
          <Button
            size="sm"
            variant="outline"
            class="h-6 px-2 text-[0.6875rem] shrink-0 cursor-pointer"
            @click="emit('goNotifyTab')"
          >
            前往配置
          </Button>
        </div>

        <div class="divide-y divide-border/60">
          <!-- Telegram 审批登录 -->
          <div class="flex items-center justify-between py-2.5 first:pt-0 gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-medium text-foreground">Telegram 数字审批登录</span>
                <Badge :variant="settingsForm.tg_bot_configured ? 'secondary' : 'outline'" class="text-[0.625rem] px-1.5 py-0">
                  {{ settingsForm.tg_bot_configured ? 'Bot 就绪' : '未配置' }}
                </Badge>
              </div>
              <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
                新设备仅输用户名，在 Telegram 点击匹配数字放行
              </p>
            </div>
            <Switch
              :checked="settingsForm.tg_login_enabled"
              :disabled="savingSettings || loadingSettings"
              @update:checked="handleToggleTgLogin"
            />
          </div>

          <!-- Telegram 双向指令 -->
          <div class="flex items-center justify-between py-2.5 gap-2">
            <div class="min-w-0">
              <span class="text-xs font-medium text-foreground">Telegram 双向随手记</span>
              <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
                向 Bot 发链接存书签，发 /note /todo /clip 快捷同步
              </p>
            </div>
            <Switch
              :checked="settingsForm.tg_bot_commands_enabled"
              :disabled="savingSettings || loadingSettings"
              @update:checked="handleToggleTgBotCommands"
            />
          </div>

          <!-- 新设备登录告警 -->
          <div class="flex items-center justify-between py-2.5 gap-2">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-medium text-foreground">新设备登录告警</span>
                <Badge :variant="settingsForm.notify_any_configured ? 'secondary' : 'outline'" class="text-[0.625rem] px-1.5 py-0">
                  {{ settingsForm.notify_any_configured ? '通知就绪' : '未配置' }}
                </Badge>
              </div>
              <p class="text-[0.6875rem] text-muted-foreground m-0 mt-0.5">
                任意设备登录成功时自动推送设备信息与 IP
              </p>
            </div>
            <Switch
              :checked="settingsForm.login_alert_enabled"
              :disabled="savingSettings || loadingSettings"
              @update:checked="handleToggleLoginAlert"
            />
          </div>

          <!-- 临时会话时长 -->
          <div class="pt-2.5 space-y-2">
            <div class="flex items-center justify-between gap-2 flex-wrap">
              <div class="flex items-center gap-1.5">
                <Clock class="h-3.5 w-3.5 text-muted-foreground" />
                <span class="text-xs font-medium text-foreground">临时会话有效期</span>
                <span class="text-[0.6875rem] text-muted-foreground">({{ formatDurationLabel(settingsForm.temp_session_minutes) }})</span>
              </div>
              <div class="flex items-center gap-1.5">
                <Input
                  v-model.number="settingsForm.temp_session_minutes"
                  type="number"
                  min="5"
                  max="10080"
                  class="h-7 w-20 text-xs font-mono bg-background"
                />
                <span class="text-[0.6875rem] text-muted-foreground">分钟</span>
                <Button
                  size="sm"
                  variant="outline"
                  class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
                  :disabled="savingSettings"
                  @click="saveSecuritySettings"
                >
                  <Loader2 v-if="savingSettings" class="h-3 w-3 animate-spin" />
                  <Check v-else class="h-3 w-3" />
                  <span>保存</span>
                </Button>
              </div>
            </div>
            <div class="flex items-center gap-1.5 flex-wrap">
              <Button
                v-for="preset in TEMP_DURATION_PRESETS"
                :key="preset.minutes"
                type="button"
                size="sm"
                :variant="settingsForm.temp_session_minutes === preset.minutes ? 'default' : 'outline'"
                class="h-6 px-2 text-[0.6875rem] cursor-pointer"
                @click="settingsForm.temp_session_minutes = preset.minutes"
              >
                {{ preset.label }}
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 3. 已登录设备管理 -->
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-1.5">
          <Monitor class="size-3.5 text-primary" />
          <h3 class="text-xs font-semibold text-foreground m-0">已登录设备</h3>
          <Badge variant="secondary" class="text-[0.625rem] px-1.5 py-0">
            {{ sessions.length }} 台在线
          </Badge>
        </div>
        <div class="flex items-center gap-1.5">
          <Button
            v-if="otherSessionsCount > 0"
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1 text-destructive hover:text-destructive hover:bg-destructive/10 cursor-pointer"
            :disabled="revokingOthers"
            @click="handleRevokeOthers"
          >
            <Loader2 v-if="revokingOthers" class="h-3 w-3 animate-spin" />
            <LogOut v-else class="h-3 w-3" />
            <span>下线其他设备</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="h-7 w-7 p-0 cursor-pointer"
            title="刷新设备列表"
            :disabled="loadingSessions"
            @click="loadSessions"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loadingSessions }" />
          </Button>
        </div>
      </div>

      <div v-if="loadingSessions && sessions.length === 0" class="py-5 text-center text-xs text-muted-foreground">
        正在加载在线设备...
      </div>

      <div v-else-if="sessions.length === 0" class="py-4 text-center text-xs text-muted-foreground">
        暂无独立会话记录
      </div>

      <div v-else class="divide-y divide-border/60 rounded-lg border border-border/60 bg-background/60 overflow-hidden">
        <div
          v-for="sess in sessions"
          :key="sess.id"
          class="flex items-center justify-between gap-3 px-3 py-2.5"
        >
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="h-8 w-8 rounded-lg bg-muted flex items-center justify-center shrink-0 text-foreground/80">
              <Smartphone v-if="isMobileDevice(sess.deviceName)" class="h-4 w-4" />
              <Monitor v-else class="h-4 w-4" />
            </div>
            <div class="min-w-0 space-y-0.5">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-medium text-foreground truncate">{{ sess.deviceName }}</span>
                <Badge v-if="sess.isCurrent" variant="default" class="text-[0.625rem] px-1.5 py-0">
                  当前设备
                </Badge>
                <Badge variant="secondary" class="text-[0.625rem] px-1.5 py-0">
                  {{ formatMethodLabel(sess.loginMethod) }}
                </Badge>
                <Badge v-if="sess.isTemporary" variant="outline" class="text-[0.625rem] px-1.5 py-0">
                  临时 · {{ formatRemainingExpiry(sess.expiresAt) }}
                </Badge>
              </div>
              <p class="text-[0.6875rem] text-muted-foreground m-0 truncate">
                IP: {{ sess.ipAddress }} · 活跃: {{ formatRelativeTime(sess.lastActiveAt) }}
              </p>
            </div>
          </div>

          <Button
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1 shrink-0 cursor-pointer"
            :class="sess.isCurrent ? '' : 'text-destructive hover:text-destructive hover:bg-destructive/10'"
            :disabled="revokingId === sess.id"
            @click="handleRevokeSession(sess)"
          >
            <Loader2 v-if="revokingId === sess.id" class="h-3 w-3 animate-spin" />
            <LogOut v-else class="h-3 w-3" />
            <span>{{ sess.isCurrent ? '退出' : '踢下线' }}</span>
          </Button>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 4. 安全审计日志 -->
    <div class="space-y-3">
      <div class="flex items-center justify-between gap-2 flex-wrap">
        <div class="flex items-center gap-1.5">
          <History class="size-3.5 text-primary" />
          <h3 class="text-xs font-semibold text-foreground m-0">安全审计日志</h3>
          <Badge variant="secondary" class="text-[0.625rem] px-1.5 py-0">
            最近 {{ auditLogs.length }} 条
          </Badge>
        </div>
        <div class="flex items-center gap-1.5">
          <Button
            v-if="auditLogs.length > 0"
            size="sm"
            variant="ghost"
            class="h-7 px-2 text-xs text-muted-foreground hover:text-destructive gap-1 cursor-pointer"
            @click="handleClearAuditLogs"
          >
            <Trash2 class="h-3 w-3" />
            <span>清空</span>
          </Button>
          <Button
            size="sm"
            variant="ghost"
            class="h-7 w-7 p-0 cursor-pointer"
            title="刷新日志"
            :disabled="loadingLogs"
            @click="loadAuditLogs"
          >
            <RefreshCw class="h-3.5 w-3.5" :class="{ 'animate-spin': loadingLogs }" />
          </Button>
        </div>
      </div>

      <div v-if="auditLogs.length === 0" class="py-4 text-center text-xs text-muted-foreground">
        暂无安全审计记录
      </div>

      <div v-else class="divide-y divide-border/60 rounded-lg border border-border/60 bg-background/60 max-h-60 overflow-y-auto scrollbar-none">
        <div
          v-for="log in auditLogs"
          :key="log.id"
          class="flex items-start justify-between gap-2 px-3 py-2 text-xs"
        >
          <div class="min-w-0 space-y-0.5">
            <div class="flex items-center gap-1.5 flex-wrap">
              <Badge
                :variant="log.status === 'success' ? 'secondary' : 'destructive'"
                class="text-[0.625rem] px-1.5 py-0"
              >
                {{ formatAuditAction(log.action) }}
              </Badge>
              <span class="text-foreground/90 truncate">{{ log.detail || log.actor }}</span>
            </div>
            <p class="text-[0.6875rem] text-muted-foreground m-0 truncate">
              {{ log.actor || '-' }} · IP: {{ log.ip_address || '-' }}<span v-if="log.device_name"> · {{ log.device_name }}</span>
            </p>
          </div>
          <span class="text-[0.625rem] text-muted-foreground shrink-0 whitespace-nowrap">
            {{ formatRelativeTime(log.created_at) }}
          </span>
        </div>
      </div>
    </div>
  </div>
</template>
