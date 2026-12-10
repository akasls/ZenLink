<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { backupApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Clock, Download, Trash2, Play, Loader2, HardDrive, Cloud, CheckCircle2, Lock } from 'lucide-vue-next';

interface SnapshotItem {
  filename: string;
  size: number;
  createdAt: string;
}

const loading = ref(false);
const saving = ref(false);
const running = ref(false);

const enabled = ref(false);
const intervalDays = ref('7');
const keepCount = ref('5');
const target = ref<'local' | 'r2' | 'both'>('local');
const lastRunAt = ref<string | null>(null);
const snapshots = ref<SnapshotItem[]>([]);

// WebDAV 云端异地同步配置
const webdavEnabled = ref(false);
const webdavUrl = ref('');
const webdavUsername = ref('');
const webdavPassword = ref('');
const webdavDir = ref('zenlink-backups');
const webdavHasPassword = ref(false);
const testingWebdav = ref(false);

// 自动备份端到端加密（AES-256-GCM）
const encryptEnabled = ref(false);
const encryptPassword = ref('');
const encryptHasPassword = ref(false);

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(iso: string | null): string {
  if (!iso) return '尚未执行';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadAutoBackup() {
  if (loading.value) return;
  loading.value = true;
  try {
    const { data } = await backupApi.getAutoSettings();
    if (data?.settings) {
      enabled.value = Boolean(data.settings.enabled);
      intervalDays.value = String(data.settings.intervalDays || 7);
      keepCount.value = String(data.settings.keepCount || 5);
      target.value = data.settings.target || 'local';
      lastRunAt.value = data.settings.lastRunAt || null;
      webdavEnabled.value = Boolean(data.settings.webdavEnabled);
      webdavUrl.value = data.settings.webdavUrl || '';
      webdavUsername.value = data.settings.webdavUsername || '';
      webdavDir.value = data.settings.webdavDir || 'zenlink-backups';
      webdavHasPassword.value = Boolean(data.settings.webdavHasPassword);
      webdavPassword.value = '';
      encryptEnabled.value = Boolean(data.settings.encryptEnabled);
      encryptHasPassword.value = Boolean(data.settings.encryptHasPassword);
      encryptPassword.value = '';
    }
    snapshots.value = data?.snapshots || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载自动备份配置失败');
  } finally {
    loading.value = false;
  }
}

async function saveAutoBackup(overrides?: Partial<{
  enabled: boolean;
  intervalDays: number;
  keepCount: number;
  target: 'local' | 'r2' | 'both';
  webdavEnabled: boolean;
  encryptEnabled: boolean;
}>) {
  if (saving.value) return;
  saving.value = true;
  try {
    const payload = {
      enabled: overrides?.enabled ?? enabled.value,
      intervalDays: overrides?.intervalDays ?? (Number(intervalDays.value) || 7),
      keepCount: overrides?.keepCount ?? (Number(keepCount.value) || 5),
      target: overrides?.target ?? target.value,
      webdavEnabled: overrides?.webdavEnabled ?? webdavEnabled.value,
      webdavUrl: webdavUrl.value.trim(),
      webdavUsername: webdavUsername.value.trim(),
      webdavDir: webdavDir.value.trim() || 'zenlink-backups',
      ...(webdavPassword.value ? { webdavPassword: webdavPassword.value } : {}),
      encryptEnabled: overrides?.encryptEnabled ?? encryptEnabled.value,
      ...(encryptPassword.value ? { encryptPassword: encryptPassword.value } : {}),
    };
    const { data } = await backupApi.saveAutoSettings(payload);
    if (data?.settings) {
      enabled.value = Boolean(data.settings.enabled);
      intervalDays.value = String(data.settings.intervalDays);
      keepCount.value = String(data.settings.keepCount);
      target.value = data.settings.target;
      lastRunAt.value = data.settings.lastRunAt;
      webdavEnabled.value = Boolean(data.settings.webdavEnabled);
      webdavUrl.value = data.settings.webdavUrl || '';
      webdavUsername.value = data.settings.webdavUsername || '';
      webdavDir.value = data.settings.webdavDir || 'zenlink-backups';
      webdavHasPassword.value = Boolean(data.settings.webdavHasPassword);
      webdavPassword.value = '';
      encryptEnabled.value = Boolean(data.settings.encryptEnabled);
      encryptHasPassword.value = Boolean(data.settings.encryptHasPassword);
      encryptPassword.value = '';
    }
    snapshots.value = data?.snapshots || snapshots.value;
    toast.success('自动备份策略已保存');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存自动备份策略失败');
  } finally {
    saving.value = false;
  }
}

async function handleTestWebDav() {
  if (!webdavUrl.value.trim()) {
    toast.error('请先填写 WebDAV 服务地址');
    return;
  }
  testingWebdav.value = true;
  try {
    await backupApi.testWebDav({
      webdavUrl: webdavUrl.value.trim(),
      webdavUsername: webdavUsername.value.trim(),
      webdavPassword: webdavPassword.value || undefined,
    });
    toast.success('WebDAV 连接与鉴权测试通过');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || 'WebDAV 测试连接失败');
  } finally {
    testingWebdav.value = false;
  }
}

async function handleRunNow() {
  running.value = true;
  try {
    const { data } = await backupApi.runAutoBackup();
    if (data?.settings) lastRunAt.value = data.settings.lastRunAt;
    snapshots.value = data?.snapshots || [];
    const r = data?.result;
    const dest = [
      r?.savedLocal ? '本机' : '',
      r?.uploadedR2Key ? 'R2' : '',
      r?.uploadedWebDavPath ? 'WebDAV' : '',
    ].filter(Boolean).join(' + ');
    toast.success(`快照已生成 (${formatSize(r?.size || 0)} · ${dest || '完成'})`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '立即备份失败');
  } finally {
    running.value = false;
  }
}

function downloadSnapshot(filename: string) {
  window.open(`/api/backup/snapshots/${encodeURIComponent(filename)}`, '_blank', 'noopener,noreferrer');
}

async function handleDeleteSnapshot(filename: string) {
  try {
    await confirmBox(`确定删除本地快照「${filename}」吗？`, '删除备份快照', {
      confirmText: '确认删除',
      danger: true,
    });
  } catch {
    return;
  }
  try {
    const { data } = await backupApi.deleteSnapshot(filename);
    snapshots.value = data?.snapshots || snapshots.value.filter((s) => s.filename !== filename);
    toast.success('已删除备份快照');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

onMounted(loadAutoBackup);
</script>

<template>
  <div class="pt-4 border-t border-border/60 space-y-3.5">
    <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
      <div class="space-y-0.5 min-w-0">
        <div class="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Clock class="size-3.5 text-primary shrink-0" />
          <span>定时自动备份</span>
          <span class="text-[0.6875rem] font-normal text-muted-foreground">· 最近：{{ formatTime(lastRunAt) }}</span>
        </div>
        <p class="text-[0.6875rem] text-muted-foreground m-0">
          按周期自动打包快照并滚动清理旧档，失败时自动推送告警。
        </p>
      </div>
      <div class="flex items-center gap-2.5 shrink-0">
        <Button
          size="sm"
          variant="outline"
          class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
          :disabled="running || loading"
          @click="handleRunNow"
        >
          <Loader2 v-if="running" class="size-3 animate-spin" />
          <Play v-else class="size-3" />
          <span>{{ running ? '备份中...' : '立即生成快照' }}</span>
        </Button>
        <Switch
          :checked="enabled"
          :disabled="saving || loading"
          @update:checked="(v: boolean) => { enabled = Boolean(v); saveAutoBackup({ enabled: Boolean(v) }); }"
        />
      </div>
    </div>

    <div class="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
      <div class="space-y-1">
        <label class="text-[0.6875rem] text-muted-foreground font-medium">备份周期</label>
        <Select :model-value="intervalDays" @update:model-value="(v) => { intervalDays = String(v); saveAutoBackup({ intervalDays: Number(v) }); }">
          <SelectTrigger class="h-8 text-xs bg-background">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="1">每 1 天</SelectItem>
            <SelectItem value="3">每 3 天</SelectItem>
            <SelectItem value="7">每 7 天（推荐）</SelectItem>
            <SelectItem value="14">每 14 天</SelectItem>
            <SelectItem value="30">每 30 天</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div class="space-y-1">
        <label class="text-[0.6875rem] text-muted-foreground font-medium">滚动保留份数</label>
        <Select :model-value="keepCount" @update:model-value="(v) => { keepCount = String(v); saveAutoBackup({ keepCount: Number(v) }); }">
          <SelectTrigger class="h-8 text-xs bg-background">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="3">保留最近 3 份</SelectItem>
            <SelectItem value="5">保留最近 5 份</SelectItem>
            <SelectItem value="7">保留最近 7 份</SelectItem>
            <SelectItem value="14">保留最近 14 份</SelectItem>
            <SelectItem value="30">保留最近 30 份</SelectItem>
          </SelectContent>
        </Select>
      </div>

      <div class="space-y-1">
        <label class="text-[0.6875rem] text-muted-foreground font-medium">存储目标</label>
        <Select :model-value="target" @update:model-value="(v) => { const next = v as 'local' | 'r2' | 'both'; target = next; saveAutoBackup({ target: next }); }">
          <SelectTrigger class="h-8 text-xs bg-background">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="local">仅本机数据卷 (data/backups)</SelectItem>
            <SelectItem value="r2">仅 Cloudflare R2 (backups/)</SelectItem>
            <SelectItem value="both">本机 + Cloudflare R2 双备份</SelectItem>
          </SelectContent>
        </Select>
      </div>
    </div>

    <!-- WebDAV 云端异地同步（坚果云 / Alist / Nextcloud / 群晖） -->
    <div class="rounded-lg border border-border/70 bg-background/80 p-3 space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Cloud class="size-3.5 text-primary shrink-0" />
          <span>同时同步到 WebDAV（坚果云 / Alist / Nextcloud）</span>
        </div>
        <Switch
          :checked="webdavEnabled"
          :disabled="saving || loading"
          @update:checked="(v: boolean) => { webdavEnabled = Boolean(v); saveAutoBackup({ webdavEnabled: Boolean(v) }); }"
        />
      </div>

      <div v-if="webdavEnabled" class="space-y-2.5 pt-1">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div class="space-y-1">
            <label class="text-[0.6875rem] text-muted-foreground">WebDAV 服务地址</label>
            <Input
              v-model="webdavUrl"
              placeholder="https://dav.jianguoyun.com/dav/"
              class="h-8 text-xs font-mono"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[0.6875rem] text-muted-foreground">远端备份目录</label>
            <Input
              v-model="webdavDir"
              placeholder="zenlink-backups"
              class="h-8 text-xs font-mono"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[0.6875rem] text-muted-foreground">账号 / 用户名</label>
            <Input
              v-model="webdavUsername"
              placeholder="your@email.com"
              class="h-8 text-xs"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[0.6875rem] text-muted-foreground">密码 / 应用专用密码</label>
            <Input
              v-model="webdavPassword"
              type="password"
              :placeholder="webdavHasPassword ? '已安全保存，留空保持不变' : '输入 WebDAV 密码'"
              class="h-8 text-xs"
            />
          </div>
        </div>
        <div class="flex items-center justify-end gap-2">
          <Button
            size="sm"
            variant="outline"
            class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="testingWebdav || !webdavUrl.trim()"
            @click="handleTestWebDav"
          >
            <Loader2 v-if="testingWebdav" class="size-3 animate-spin" />
            <CheckCircle2 v-else class="size-3" />
            <span>测试连通性</span>
          </Button>
          <Button
            size="sm"
            class="h-7 px-3 text-xs cursor-pointer"
            :disabled="saving"
            @click="saveAutoBackup()"
          >
            <Loader2 v-if="saving" class="size-3 animate-spin mr-1" />
            <span>保存 WebDAV 配置</span>
          </Button>
        </div>
      </div>
    </div>

    <!-- 自动备份端到端加密（AES-256-GCM 密文快照） -->
    <div class="rounded-lg border border-border/70 bg-background/80 p-3 space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-1.5 text-xs font-medium text-foreground">
          <Lock class="size-3.5 text-primary shrink-0" />
          <span>自动备份文件端到端加密（AES-256-GCM 密文封包）</span>
        </div>
        <Switch
          :checked="encryptEnabled"
          :disabled="saving || loading"
          @update:checked="(v: boolean) => { encryptEnabled = Boolean(v); saveAutoBackup({ encryptEnabled: Boolean(v) }); }"
        />
      </div>
      <div v-if="encryptEnabled" class="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 pt-1">
        <Input
          v-model="encryptPassword"
          type="password"
          :placeholder="encryptHasPassword ? '已安全设置加密口令（至少 6 位，留空保持不变）' : '输入至少 6 位备份加密口令（还原时必填）'"
          class="h-8 text-xs flex-1"
        />
        <Button
          size="sm"
          class="h-8 px-3 text-xs cursor-pointer shrink-0"
          :disabled="saving"
          @click="saveAutoBackup()"
        >
          <Loader2 v-if="saving" class="size-3 animate-spin mr-1" />
          <span>保存加密口令</span>
        </Button>
      </div>
      <p v-if="encryptEnabled" class="text-[0.6875rem] text-muted-foreground m-0">
        开启后，本机、Cloudflare R2 与 WebDAV 快照都将使用 AES-256-GCM 密文落盘，防止网盘泄露明文数据；请务必牢记口令。
      </p>
    </div>

    <!-- 本地滚动快照列表 -->
    <div v-if="snapshots.length > 0" class="rounded-lg border border-border/70 bg-background divide-y divide-border/60">
      <div
        v-for="snap in snapshots"
        :key="snap.filename"
        class="px-3 py-2 flex items-center justify-between gap-2 text-xs"
      >
        <div class="flex items-center gap-2 min-w-0">
          <HardDrive class="size-3.5 text-muted-foreground shrink-0" />
          <span class="font-mono text-[0.6875rem] text-foreground truncate">{{ snap.filename }}</span>
          <span class="text-[0.65625rem] text-muted-foreground shrink-0">{{ formatSize(snap.size) }}</span>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            class="size-7 text-muted-foreground hover:text-foreground cursor-pointer"
            title="下载快照"
            @click="downloadSnapshot(snap.filename)"
          >
            <Download class="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
            title="删除快照"
            @click="handleDeleteSnapshot(snap.filename)"
          >
            <Trash2 class="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
