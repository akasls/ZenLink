<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { storageApi, backupApi, type StorageStats } from '@/api';
import { toast } from '@/components/ui/sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Cloud, FolderOpen, Network, Loader2, Database, Trash2, Sparkles } from 'lucide-vue-next';

const storageSettings = ref({
  storage_type: 'local',
  r2_account_id: '',
  r2_access_key_id: '',
  r2_secret_access_key: '',
  r2_bucket_name: '',
  r2_public_domain: '',
  r2_secret_access_key_masked: '',
});
const savingStorage = ref(false);
const testingR2 = ref(false);

const storageStats = ref<StorageStats | null>(null);
const loadingStats = ref(false);
const cleaningOrphans = ref(false);
const vacuumingDb = ref(false);

const topTables = computed(() => (storageStats.value?.dbTables || []).slice(0, 5));

function formatBytes(bytes?: number): string {
  const n = Number(bytes || 0);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

async function loadStorageSettings() {
  try {
    const { data } = await storageApi.getSettings();
    const cfg = data?.settings || data;
    if (cfg && typeof cfg === 'object') {
      const isMasked =
        cfg.r2_secret_access_key === '••••••••••••••••' ||
        String(cfg.r2_secret_access_key || '').includes('••••');
      storageSettings.value = {
        ...storageSettings.value,
        storage_type: cfg.storage_type || 'local',
        r2_account_id: cfg.r2_account_id || '',
        r2_access_key_id: cfg.r2_access_key_id || '',
        r2_bucket_name: cfg.r2_bucket_name || '',
        r2_public_domain: cfg.r2_public_domain || '',
        r2_secret_access_key: '',
        r2_secret_access_key_masked: isMasked ? '••••••••••••••••' : '',
      };
    }
  } catch (e) {
    console.error('加载存储配置失败', e);
  }
}

async function loadStorageStats() {
  loadingStats.value = true;
  try {
    const { data } = await backupApi.getStorageStats();
    storageStats.value = data?.stats || null;
  } catch {
    // 保持静默，不阻塞站点常规设置页渲染
  } finally {
    loadingStats.value = false;
  }
}

async function reload() {
  await Promise.all([loadStorageSettings(), loadStorageStats()]);
}

async function testR2() {
  testingR2.value = true;
  try {
    const { data } = await storageApi.testConnection({
      r2_account_id: storageSettings.value.r2_account_id,
      r2_access_key_id: storageSettings.value.r2_access_key_id,
      r2_secret_access_key: storageSettings.value.r2_secret_access_key || undefined,
      r2_bucket_name: storageSettings.value.r2_bucket_name,
    });
    if (data?.success === false) {
      toast.error(data.message || '连接 Cloudflare R2 失败，请检查配置');
    } else {
      toast.success(data.message || 'Cloudflare R2 存储桶连通成功！');
    }
  } catch (err: any) {
    toast.error(err.response?.data?.error || '连接 Cloudflare R2 失败，请检查配置');
  } finally {
    testingR2.value = false;
  }
}

async function saveStorage() {
  savingStorage.value = true;
  try {
    await storageApi.saveSettings({
      storage_type: storageSettings.value.storage_type,
      r2_account_id: storageSettings.value.r2_account_id,
      r2_access_key_id: storageSettings.value.r2_access_key_id,
      r2_secret_access_key: storageSettings.value.r2_secret_access_key || undefined,
      r2_bucket_name: storageSettings.value.r2_bucket_name,
      r2_public_domain: storageSettings.value.r2_public_domain,
    });
    toast.success('附件存储配置已保存');
    await loadStorageSettings();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存存储配置失败');
  } finally {
    savingStorage.value = false;
  }
}

async function runOrphanCleanup() {
  cleaningOrphans.value = true;
  try {
    const { data } = await backupApi.cleanup({ cleanTmp: true, cleanOrphans: true });
    toast.success(`已清理 ${data.removedCount} 个临时/孤儿文件，释放 ${formatBytes(data.freedBytes)}`);
    await loadStorageStats();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '清理孤儿文件失败');
  } finally {
    cleaningOrphans.value = false;
  }
}

async function runVacuumDb() {
  vacuumingDb.value = true;
  try {
    const { data } = await backupApi.cleanup({
      cleanTmp: true,
      cleanOrphans: false,
      vacuumDb: true,
    });
    const prunedTotal = (data.detail?.prunedSessions || 0) + (data.detail?.prunedNoteShares || 0);
    toast.success(
      `数据库维护完成：裁剪过期记录 ${prunedTotal} 条，释放 ${formatBytes(data.detail?.dbFreedBytes || 0)}`
    );
    await loadStorageStats();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '数据库压缩维护失败');
  } finally {
    vacuumingDb.value = false;
  }
}

defineExpose({ reload });

onMounted(() => {
  void reload();
});
</script>

<template>
  <div class="space-y-5">
    <!-- 附件存储驱动 -->
    <div class="space-y-4">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="space-y-0.5 min-w-0">
          <h3 class="text-xs font-semibold text-foreground flex items-center gap-1.5 m-0">
            <Cloud class="size-3.5 text-primary shrink-0" />
            <span>附件存储驱动</span>
          </h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0">
            {{ storageSettings.storage_type === 'r2' ? '使用 Cloudflare R2 对象存储（支持 CDN 加速）' : '保存在本机 data/uploads 与 data/clipboard 目录' }}
          </p>
        </div>

        <Tabs
          :model-value="storageSettings.storage_type"
          class="w-full sm:w-64 shrink-0"
          @update:model-value="(val) => (storageSettings.storage_type = val === 'r2' ? 'r2' : 'local')"
        >
          <TabsList class="h-8 w-full grid grid-cols-2">
            <TabsTrigger value="local" class="text-xs px-2 gap-1 cursor-pointer">
              <FolderOpen class="size-3 shrink-0" />
              <span>本地存储</span>
            </TabsTrigger>
            <TabsTrigger value="r2" class="text-xs px-2 gap-1 cursor-pointer">
              <Cloud class="size-3 shrink-0" />
              <span>Cloudflare R2</span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <!-- R2 参数 -->
      <div v-if="storageSettings.storage_type === 'r2'" class="space-y-3.5 p-3.5 rounded-lg border border-border/70 bg-background">
        <div class="flex items-center justify-between pb-2 border-b border-border/60">
          <span class="text-xs font-medium text-foreground">Cloudflare R2 凭据</span>
          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2 text-xs font-medium gap-1 cursor-pointer"
            :disabled="testingR2"
            @click="testR2"
          >
            <Loader2 v-if="testingR2" class="h-3 w-3 animate-spin text-primary" />
            <Network v-else class="h-3 w-3 text-muted-foreground" />
            <span>{{ testingR2 ? '测试中...' : '测试连接' }}</span>
          </Button>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          <div class="space-y-1.5">
            <label class="block text-xs font-medium text-foreground">Account ID</label>
            <Input v-model="storageSettings.r2_account_id" placeholder="例如：a1b2c3d4e5f6..." class="text-xs h-8 bg-background" />
          </div>

          <div class="space-y-1.5">
            <label class="block text-xs font-medium text-foreground">Bucket Name</label>
            <Input v-model="storageSettings.r2_bucket_name" placeholder="例如：zenlink-notes" class="text-xs h-8 bg-background" />
          </div>

          <div class="space-y-1.5">
            <label class="block text-xs font-medium text-foreground">Access Key ID</label>
            <Input v-model="storageSettings.r2_access_key_id" placeholder="R2 Access Key ID" class="text-xs h-8 bg-background" />
          </div>

          <div class="space-y-1.5">
            <label class="block text-xs font-medium text-foreground">Secret Access Key</label>
            <Input
              v-model="storageSettings.r2_secret_access_key"
              type="password"
              class="text-xs h-8 bg-background"
              :placeholder="storageSettings.r2_secret_access_key_masked ? `已配置 (${storageSettings.r2_secret_access_key_masked})，留空不变` : 'R2 Secret Access Key'"
            />
          </div>

          <div class="space-y-1.5 md:col-span-2">
            <label class="block text-xs font-medium text-foreground">公开访问域名 / 自定义 CDN（可选）</label>
            <Input v-model="storageSettings.r2_public_domain" placeholder="https://pub-xxxx.r2.dev 或 https://cdn.yourdomain.com" class="text-xs h-8 bg-background" />
          </div>
        </div>
      </div>

      <div class="flex items-center justify-between">
        <span class="text-xs text-muted-foreground">
          当前驱动：<strong class="text-foreground font-semibold">{{ storageSettings.storage_type === 'r2' ? 'Cloudflare R2' : '本地服务器' }}</strong>
        </span>
        <Button size="sm" class="cursor-pointer" :disabled="savingStorage" @click="saveStorage">
          <Loader2 v-if="savingStorage" class="h-3.5 w-3.5 animate-spin mr-1.5" />
          <span>{{ savingStorage ? '保存中...' : '保存存储设置' }}</span>
        </Button>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 数据库与磁盘健康 -->
    <div class="space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div class="space-y-0.5 min-w-0">
          <h3 class="text-xs font-semibold text-foreground flex items-center gap-1.5 m-0">
            <Database class="size-3.5 text-primary shrink-0" />
            <span>数据库与磁盘健康</span>
          </h3>
          <p class="text-[0.6875rem] text-muted-foreground m-0">
            查看 SQLite 单文件体积、表记录分布与可回收空间，支持一键压缩（VACUUM）
          </p>
        </div>
        <div class="flex items-center gap-2 shrink-0 flex-wrap">
          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="cleaningOrphans || loadingStats"
            @click="runOrphanCleanup"
          >
            <Loader2 v-if="cleaningOrphans" class="size-3 animate-spin" />
            <Trash2 v-else class="size-3" />
            <span>清理孤儿文件</span>
          </Button>
          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2.5 text-xs gap-1 cursor-pointer"
            :disabled="vacuumingDb || loadingStats"
            @click="runVacuumDb"
          >
            <Loader2 v-if="vacuumingDb" class="size-3 animate-spin" />
            <Sparkles v-else class="size-3 text-primary" />
            <span>压缩数据库 (VACUUM)</span>
          </Button>
        </div>
      </div>

      <div v-if="storageStats" class="space-y-2.5">
        <div class="grid grid-cols-3 gap-2">
          <div class="rounded-lg border border-border/70 bg-background px-3 py-2">
            <div class="text-[0.6875rem] text-muted-foreground">zenlink.db</div>
            <div class="text-xs font-semibold font-mono tabular-nums text-foreground mt-0.5">
              {{ formatBytes(storageStats.dbBytes) }}
            </div>
          </div>
          <div class="rounded-lg border border-border/70 bg-background px-3 py-2">
            <div class="text-[0.6875rem] text-muted-foreground">总磁盘占用</div>
            <div class="text-xs font-semibold font-mono tabular-nums text-foreground mt-0.5">
              {{ formatBytes(storageStats.totalBytes) }}
            </div>
          </div>
          <div class="rounded-lg border border-border/70 bg-background px-3 py-2">
            <div class="text-[0.6875rem] text-muted-foreground">可回收孤儿/临时</div>
            <div class="text-xs font-semibold font-mono tabular-nums text-foreground mt-0.5">
              {{ formatBytes(storageStats.reclaimableOrphanBytes) }}
              <span class="text-[0.625rem] font-normal text-muted-foreground">({{ storageStats.reclaimableOrphanCount }})</span>
            </div>
          </div>
        </div>

        <div v-if="topTables.length > 0" class="rounded-lg border border-border/70 bg-background px-3 py-2">
          <div class="text-[0.6875rem] text-muted-foreground mb-1.5">记录数 Top 5 数据表</div>
          <div class="flex flex-wrap gap-1.5">
            <span
              v-for="t in topTables"
              :key="t.table"
              class="inline-flex items-center gap-1 rounded-md bg-muted px-2 py-0.5 text-[0.6875rem] font-mono tabular-nums text-foreground"
            >
              <span class="text-muted-foreground">{{ t.table }}</span>
              <strong class="font-semibold">{{ t.rows }}</strong>
            </span>
          </div>
        </div>
      </div>
      <div v-else-if="loadingStats" class="text-[0.6875rem] text-muted-foreground flex items-center gap-1.5 py-2">
        <Loader2 class="size-3 animate-spin" />
        <span>正在统计数据库与磁盘空间...</span>
      </div>
    </div>
  </div>
</template>
