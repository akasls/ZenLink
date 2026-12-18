<script setup lang="ts">
import { ref } from 'vue';
import { Globe, Activity, Loader2, Plus, Check, Trash2 } from 'lucide-vue-next';
import { Switch } from '@/components/ui/switch';
import type { CmsSource, SourcePingResult } from './types';

defineProps<{
  isLoggedIn: boolean;
  cinemaPublicEnabled: boolean;
  savingGuestAccess: boolean;
  sources: CmsSource[];
  pingResults: Record<string, SourcePingResult>;
  pingingSources: boolean;
}>();

const emit = defineEmits<{
  toggleGuestAccess: [next: boolean];
  pingAll: [];
  resetDefaults: [];
  addSource: [payload: { name: string; apiUrl: string }];
  toggleSource: [id: string];
  removeSource: [id: string];
}>();

const newSourceName = ref('');
const newSourceUrl = ref('');

function submitAddSource() {
  const name = newSourceName.value.trim();
  const apiUrl = newSourceUrl.value.trim();
  if (!name || !apiUrl) {
    emit('addSource', { name, apiUrl });
    return;
  }
  emit('addSource', { name, apiUrl });
  if (/^https?:\/\//i.test(apiUrl)) {
    newSourceName.value = '';
    newSourceUrl.value = '';
  }
}
</script>

<template>
  <div class="max-w-3xl mx-auto space-y-4 pb-2">
    <div
      v-if="isLoggedIn"
      class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3.5 flex items-center justify-between gap-3"
    >
      <div class="flex items-center gap-2.5 min-w-0">
        <Globe class="size-4 text-white/70 shrink-0" />
        <div class="min-w-0">
          <div class="text-xs font-medium text-white">开放给游客使用</div>
          <div class="text-[11px] text-white/50 mt-0.5">
            关闭后未登录访客将无法打开在线观影或调用片单/搜索/流媒体接口
          </div>
        </div>
      </div>
      <Switch
        :model-value="cinemaPublicEnabled"
        :disabled="savingGuestAccess"
        aria-label="开放在线观影给游客"
        @update:model-value="(v: boolean) => emit('toggleGuestAccess', Boolean(v))"
      />
    </div>

    <div class="flex items-center justify-between gap-2 flex-nowrap">
      <div class="min-w-0">
        <h3 class="text-sm font-medium text-white m-0 truncate">苹果 CMS 资源站</h3>
        <p class="text-xs text-white/45 m-0 mt-0.5 truncate">支持标准苹果 CMS v10 JSON 采集接口（/api.php/provide/vod/）</p>
      </div>
      <div class="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/85 inline-flex items-center gap-1 shrink-0 whitespace-nowrap cursor-pointer transition-colors disabled:opacity-50"
          :disabled="pingingSources"
          @click="emit('pingAll')"
        >
          <Loader2 v-if="pingingSources" class="size-3 animate-spin" />
          <Activity v-else class="size-3" />
          <span>测速</span>
        </button>
        <button
          type="button"
          class="h-7 px-3 rounded-full bg-white/[0.07] hover:bg-white/[0.14] text-xs text-white/85 shrink-0 whitespace-nowrap cursor-pointer transition-colors"
          @click="emit('resetDefaults')"
        >
          恢复默认
        </button>
      </div>
    </div>

    <div class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.08] p-3 flex flex-col sm:flex-row sm:items-center gap-2">
      <input
        v-model="newSourceName"
        type="text"
        placeholder="资源站名称"
        class="w-full sm:w-36 h-8 px-3 rounded-lg bg-white/[0.07] text-xs text-white placeholder:text-white/40 outline-none focus:bg-white/[0.11]"
      />
      <input
        v-model="newSourceUrl"
        type="text"
        placeholder="https://.../api.php/provide/vod/"
        class="w-full sm:flex-1 h-8 px-3 rounded-lg bg-white/[0.07] text-xs text-white placeholder:text-white/40 outline-none focus:bg-white/[0.11]"
        @keyup.enter="submitAddSource"
      />
      <button
        type="button"
        class="h-8 px-3.5 rounded-lg bg-white text-zinc-950 text-xs font-medium inline-flex items-center justify-center gap-1 shrink-0 whitespace-nowrap cursor-pointer hover:bg-white/90 transition-colors"
        @click="submitAddSource"
      >
        <Plus class="size-3.5" />
        <span>添加</span>
      </button>
    </div>

    <div class="space-y-1.5">
      <div
        v-for="src in sources"
        :key="src.id"
        class="rounded-xl bg-white/[0.04] ring-1 ring-white/[0.07] px-3.5 py-2.5 flex items-center justify-between gap-3"
      >
        <div class="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            class="size-5 rounded-md flex items-center justify-center shrink-0 transition-colors cursor-pointer"
            :class="src.enabled ? 'bg-white text-zinc-950' : 'ring-1 ring-white/25 bg-transparent'"
            @click="emit('toggleSource', src.id)"
          >
            <Check v-if="src.enabled" class="size-3 stroke-[2.5]" />
          </button>
          <div class="min-w-0">
            <div class="flex items-center gap-2">
              <span class="text-xs font-medium text-white truncate">{{ src.name }}</span>
              <span
                v-if="pingResults[src.id]"
                class="px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums shrink-0"
                :class="
                  pingResults[src.id].ok
                    ? pingResults[src.id].latencyMs < 1200
                      ? 'bg-emerald-400/15 text-emerald-300'
                      : 'bg-amber-400/15 text-amber-300'
                    : 'bg-rose-500/20 text-rose-300'
                "
              >
                {{ pingResults[src.id].ok ? `${pingResults[src.id].latencyMs}ms` : '不可用' }}
              </span>
            </div>
            <div class="text-[11px] font-mono text-white/40 truncate">{{ src.apiUrl }}</div>
          </div>
        </div>
        <button
          type="button"
          class="size-7 rounded-full hover:bg-white/10 hover:text-rose-300 text-white/40 flex items-center justify-center shrink-0 cursor-pointer transition-colors"
          title="删除资源站"
          @click="emit('removeSource', src.id)"
        >
          <Trash2 class="size-3.5" />
        </button>
      </div>
    </div>
  </div>
</template>
