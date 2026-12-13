<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { noteApi } from '@/api';
import { PluginSubViewHeader, PluginEmptyState, toast, confirmBox } from '@/plugins/sdk';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Share2, Trash2 } from 'lucide-vue-next';

interface NoteShareSummary {
  id: string;
  note_id: number;
  note_title: string;
  has_password: boolean;
  expires_at: string | null;
  burn_after_reading: boolean;
  views_count: number;
  created_at: string;
}

const loading = ref(false);
const shares = ref<NoteShareSummary[]>([]);

function formatDate(iso?: string | null): string {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') || iso.includes('+') ? iso : `${iso}Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function loadShares() {
  loading.value = true;
  try {
    const { data } = await noteApi.getAllShares();
    shares.value = data?.shares || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载公开分享列表失败');
  } finally {
    loading.value = false;
  }
}

async function copyShareUrl(code: string) {
  const url = `${window.location.origin}/s/${code}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success('已复制分享链接');
  } catch {
    toast.error('复制失败');
  }
}

async function revokeShare(code: string, title: string) {
  try {
    await confirmBox(`确定撤销笔记「${title}」的公开分享链接吗？撤销后原链接及附件访问将立即失效。`, '撤销分享');
  } catch {
    return;
  }
  try {
    await noteApi.deleteShare(code);
    shares.value = shares.value.filter((s) => s.id !== code);
    toast.success('已撤销公开分享');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '撤销失败');
  }
}

onMounted(loadShares);
</script>

<template>
  <div class="absolute inset-0 z-20 bg-background overflow-y-auto px-4 sm:px-6 py-4 space-y-3">
    <PluginSubViewHeader title="笔记公开分享管理" :count="shares.length" />

    <PluginEmptyState
      v-if="loading || shares.length === 0"
      :loading="loading"
      loading-text="正在加载生效中的分享..."
      :icon="Share2"
      title="暂无生效中的笔记公开分享"
      description="打开任意笔记点击右上角分享按钮即可生成外链"
    />

    <div v-else class="space-y-2.5 text-xs">
      <div
        v-for="sh in shares"
        :key="sh.id"
        class="rounded-xl border border-border bg-card p-3 flex items-center justify-between gap-3"
      >
        <div class="min-w-0 flex-1 space-y-1">
          <div class="flex items-center gap-1.5 flex-wrap">
            <span class="font-medium text-foreground truncate">{{ sh.note_title }}</span>
            <Badge v-if="sh.has_password" variant="secondary" class="text-[0.625rem] px-1.5 py-0">加密</Badge>
            <Badge v-if="sh.burn_after_reading" variant="destructive" class="text-[0.625rem] px-1.5 py-0">阅后即焚</Badge>
          </div>
          <div class="text-[0.6875rem] text-muted-foreground flex items-center gap-2 flex-wrap font-mono">
            <span>/s/{{ sh.id }}</span>
            <span>· 访问 {{ sh.views_count }} 次</span>
            <span>· {{ sh.expires_at ? `到期 ${formatDate(sh.expires_at)}` : '永久有效' }}</span>
          </div>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <Button
            variant="outline"
            size="sm"
            class="h-7 px-2 text-[0.6875rem] cursor-pointer"
            @click="copyShareUrl(sh.id)"
          >
            复制链接
          </Button>
          <Button
            variant="ghost"
            size="icon"
            class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
            title="撤销分享"
            @click="revokeShare(sh.id, sh.note_title)"
          >
            <Trash2 class="size-3.5" />
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
