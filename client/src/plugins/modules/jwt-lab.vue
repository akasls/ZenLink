<script setup lang="ts">
import { ref, computed } from 'vue';
import { Copy, CheckCircle2, AlertCircle } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

defineProps<{ active?: boolean }>();

const SAMPLE_JWT =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ6ZW5saW5rLTAwMSIsIm5hbWUiOiJaZW5MaW5rIE9TIiwicm9sZSI6ImFkbWluIiwiaWF0IjoxNzY1NTg0MDAwLCJleHAiOjE5MjMzNDQwMDB9.signature_placeholder';

const tokenInput = ref(SAMPLE_JWT);

function decodeB64Url(part: string): string {
  const padded = part.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(part.length / 4) * 4, '=');
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

const decoded = computed(() => {
  const raw = tokenInput.value.trim().replace(/^Bearer\s+/i, '');
  if (!raw) return { valid: false, error: '请粘贴 JWT 令牌' };
  const parts = raw.split('.');
  if (parts.length !== 3) return { valid: false, error: '标准 JWT 必须由点号分隔的 3 段组成 (header.payload.signature)' };
  try {
    const header = JSON.parse(decodeB64Url(parts[0]));
    const payload = JSON.parse(decodeB64Url(parts[1]));
    const nowSec = Math.floor(Date.now() / 1000);
    const exp = typeof payload?.exp === 'number' ? payload.exp : null;
    const iat = typeof payload?.iat === 'number' ? payload.iat : null;
    const isExpired = exp !== null ? exp < nowSec : null;
    return {
      valid: true,
      error: '',
      headerJson: JSON.stringify(header, null, 2),
      payloadJson: JSON.stringify(payload, null, 2),
      alg: String(header?.alg || 'unknown'),
      iatText: iat ? new Date(iat * 1000).toLocaleString('zh-CN', { hour12: false }) : null,
      expText: exp ? new Date(exp * 1000).toLocaleString('zh-CN', { hour12: false }) : null,
      isExpired,
    };
  } catch (e: any) {
    return { valid: false, error: e?.message || 'Base64URL 或 JSON 解析失败' };
  }
});

async function copyJson(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('已复制 JSON');
  } catch {
    toast.error('复制失败');
  }
}
</script>

<template>
  <div class="h-full w-full overflow-y-auto p-5 sm:p-7">
    <div class="max-w-4xl mx-auto space-y-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 class="text-lg font-semibold">JWT 离线解码器</h2>
          <p class="text-xs text-muted-foreground mt-0.5">纯浏览器内存解析，令牌绝不离开本机</p>
        </div>
        <button
          type="button"
          class="h-8 px-3 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium cursor-pointer"
          @click="tokenInput = SAMPLE_JWT"
        >
          填入示例
        </button>
      </div>

      <textarea
        v-model="tokenInput"
        rows="4"
        placeholder="粘贴 eyJ... 开头的 JWT 令牌（支持自动去除 Bearer 前缀）"
        class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs break-all outline-none resize-none"
      />

      <div v-if="!decoded.valid" class="p-3.5 rounded-2xl bg-rose-500/10 text-rose-500 text-xs">
        {{ decoded.error }}
      </div>

      <template v-else>
        <!-- Status Pills -->
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="px-3 py-1 rounded-full bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400 font-mono font-semibold">
            ALG: {{ decoded.alg }}
          </span>
          <span
            v-if="decoded.isExpired !== null"
            class="px-3 py-1 rounded-full font-semibold inline-flex items-center gap-1"
            :class="decoded.isExpired ? 'bg-rose-500/15 text-rose-500' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'"
          >
            <AlertCircle v-if="decoded.isExpired" class="size-3.5" />
            <CheckCircle2 v-else class="size-3.5" />
            <span>{{ decoded.isExpired ? '已过期' : '有效期内' }}</span>
          </span>
          <span v-if="decoded.iatText" class="px-3 py-1 rounded-full bg-muted/60 text-muted-foreground font-mono">
            签发: {{ decoded.iatText }}
          </span>
          <span v-if="decoded.expText" class="px-3 py-1 rounded-full bg-muted/60 text-muted-foreground font-mono">
            过期: {{ decoded.expText }}
          </span>
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div class="rounded-2xl p-4 bg-muted/30 border border-border/50 space-y-2">
            <div class="flex items-center justify-between text-xs font-semibold">
              <span class="text-rose-500">HEADER</span>
              <button type="button" class="text-muted-foreground hover:text-foreground cursor-pointer" @click="copyJson(decoded.headerJson!)">
                <Copy class="size-3.5" />
              </button>
            </div>
            <pre class="font-mono text-xs overflow-x-auto leading-relaxed">{{ decoded.headerJson }}</pre>
          </div>

          <div class="rounded-2xl p-4 bg-muted/30 border border-border/50 space-y-2">
            <div class="flex items-center justify-between text-xs font-semibold">
              <span class="text-fuchsia-500">PAYLOAD</span>
              <button type="button" class="text-muted-foreground hover:text-foreground cursor-pointer" @click="copyJson(decoded.payloadJson!)">
                <Copy class="size-3.5" />
              </button>
            </div>
            <pre class="font-mono text-xs overflow-x-auto leading-relaxed">{{ decoded.payloadJson }}</pre>
          </div>
        </div>
      </template>
    </div>
  </div>
</template>
