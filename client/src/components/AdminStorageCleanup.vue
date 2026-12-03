<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { backupApi, type StorageStats } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { HardDrive, RefreshCw, Trash2, Loader2 } from 'lucide-vue-next';

const stats = ref<StorageStats | null>(null);
const loading = ref(false);
const cleaning = ref(false);

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function loadStats() {
  loading.value = true;
  try {
    const { data } = await backupApi.getStorageStats();
    stats.value = data.stats;
  } catch (err: any) {
    toast.error(err.response?.data?.error || '扫描磁盘占用失败');
  } finally {
    loading.value = false;
  }
}

async function runCleanup(includeFavicons: boolean) {
  const msg = includeFavicons
    ? '将清理所有遗留数据库 .tmp 临时文件、未被引用的孤儿附件/图床/剪贴板文件，并清空本地图标缓存（访问时会自动重新抓取）。确认执行？'
    : '将安全清理遗留数据库 .tmp 临时文件及未被引用的孤儿附件/图床/剪贴板文件（不会影响有效数据及 30 天回收站内笔记附件）。确认执行？';
  try {
    await confirmBox(msg, includeFavicons ? '深度清理磁盘与图标缓存' : '一键清理孤儿与临时文件');
  } catch {
    return;
  }

  cleaning.value = true;
  try {
    const { data } = await backupApi.cleanup({
      cleanTmp: true,
      cleanOrphans: true,
      cleanFavicons: includeFavicons,
    });
    if (data.removedCount === 0) {
      toast.info('当前磁盘很干净，无可清理的孤儿或临时文件');
    } else {
      toast.success(`清理完成：删除 ${data.removedCount} 个文件，释放 ${formatBytes(data.freedBytes)}`);
    }
    await loadStats();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '清理失败');
  } finally {
    cleaning.value = false;
  }
}

onMounted(() => {
  loadStats();
});
</script>

<template>
  <div class="space-y-3">
    <div class="flex items-center justify-between gap-2">
      <h3 class="text-xs font-semibold text-foreground flex items-center gap-1.5 m-0">
        <HardDrive class="size-4 text-primary" />
        <span>磁盘空间统计与孤儿文件瘦身</span>
      </h3>
      <Button
        variant="ghost"
        size="sm"
        class="h-7 px-2 text-xs text-muted-foreground hover:text-foreground cursor-pointer gap-1"
        :disabled="loading"
        @click="loadStats"
      >
        <RefreshCw class="size-3.5" :class="{ 'animate-spin': loading }" />
        <span>刷新扫描</span>
      </Button>
    </div>

    <div v-if="stats" class="grid grid-cols-2 sm:grid-cols-3 gap-2 text-xs">
      <div class="rounded-lg border border-border bg-muted/20 px-3 py-2">
        <div class="text-[11px] text-muted-foreground">数据目录总占用</div>
        <div class="font-mono font-semibold text-foreground mt-0.5">{{ formatBytes(stats.totalBytes) }}</div>
        <div class="text-[10px] text-muted-foreground mt-0.5">数据库 {{ formatBytes(stats.dbBytes) }}</div>
      </div>

      <div class="rounded-lg border border-border bg-muted/20 px-3 py-2">
        <div class="text-[11px] text-muted-foreground">可清理孤儿 / 临时文件</div>
        <div
          class="font-mono font-semibold mt-0.5"
          :class="stats.reclaimableOrphanCount > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'"
        >
          {{ stats.reclaimableOrphanCount }} 个 · {{ formatBytes(stats.reclaimableOrphanBytes) }}
        </div>
        <div class="text-[10px] text-muted-foreground mt-0.5">
          .tmp {{ stats.staleTmpCount }} · 附件 {{ stats.uploadsOrphanCount }} · 图床 {{ stats.imgbedOrphanCount }} · 剪贴板 {{ stats.clipboardOrphanCount }}
        </div>
      </div>

      <div class="rounded-lg border border-border bg-muted/20 px-3 py-2 col-span-2 sm:col-span-1">
        <div class="text-[11px] text-muted-foreground">图标缓存 (Favicons)</div>
        <div class="font-mono font-semibold text-foreground mt-0.5">
          {{ stats.faviconsCount }} 个 · {{ formatBytes(stats.faviconsBytes) }}
        </div>
        <div class="text-[10px] text-muted-foreground mt-0.5">
          附件 {{ stats.uploadsCount }} · 图床 {{ stats.imgbedCount }} · 剪贴板 {{ stats.clipboardCount }}
        </div>
      </div>
    </div>

    <div class="flex flex-wrap items-center gap-2 pt-0.5">
      <Button
        size="sm"
        variant="outline"
        class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
        :disabled="cleaning || !stats"
        @click="runCleanup(false)"
      >
        <Loader2 v-if="cleaning" class="h-3.5 w-3.5 animate-spin" />
        <Trash2 v-else class="h-3.5 w-3.5" />
        <span>清理孤儿与 .tmp 临时文件</span>
      </Button>
      <Button
        size="sm"
        variant="ghost"
        class="h-8 gap-1.5 text-xs text-muted-foreground hover:text-destructive cursor-pointer"
        :disabled="cleaning || !stats || stats.faviconsCount === 0"
        @click="runCleanup(true)"
      >
        <span>同时清空图标缓存</span>
      </Button>
    </div>
    <p class="text-[11px] text-muted-foreground m-0">
      服务每次启动会自动清理异常遗留的 <code>zenlink.db.*.tmp</code>；孤儿检测会自动保留所有有效及回收站内笔记/图床/剪贴板引用的文件，避免误删。
    </p>
  </div>
</template>
