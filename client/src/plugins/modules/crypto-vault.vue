<script setup lang="ts">
import { ref, watch, inject, onUnmounted } from 'vue';
import { Lock, Unlock, Fingerprint, Copy, Upload } from 'lucide-vue-next';
import { toast } from '@/components/ui/sonner';

const props = defineProps<{ active?: boolean }>();

const activeTab = ref<'aes' | 'hash'>('aes');
const mobileSidebarOpen = ref(false);

const mobileSidebarHost = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);

const toggleMobileSidebar = () => {
  mobileSidebarOpen.value = !mobileSidebarOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive !== false) {
      mobileSidebarHost?.register(toggleMobileSidebar);
    } else {
      mobileSidebarOpen.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(() => {
  mobileSidebarHost?.register(null);
});

async function copyText(val: string) {
  if (!val) return;
  try {
    await navigator.clipboard.writeText(val);
    toast.success('已复制到剪贴板');
  } catch {
    toast.error('复制失败');
  }
}

// 1. AES-256-GCM (PBKDF2-SHA256)
const passphrase = ref('');
const plainOrCipher = ref('');
const aesOutput = ref('');
const aesError = ref('');

function bytesToB64(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64.trim());
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 100000, hash: 'SHA-256' },
    keyMat,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function handleEncrypt() {
  aesError.value = '';
  if (!passphrase.value) {
    aesError.value = '请输入加密口令';
    return;
  }
  if (!plainOrCipher.value) {
    aesError.value = '请输入要加密的明文';
    return;
  }
  try {
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveKey(passphrase.value, salt);
    const enc = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv },
        key,
        new TextEncoder().encode(plainOrCipher.value)
      )
    );
    const packed = new Uint8Array(salt.length + iv.length + enc.length);
    packed.set(salt, 0);
    packed.set(iv, salt.length);
    packed.set(enc, salt.length + iv.length);
    aesOutput.value = `ZL1:${bytesToB64(packed)}`;
    toast.success('AES-256-GCM 加密成功');
  } catch (e: any) {
    aesError.value = e?.message || '加密失败（需要安全上下文 HTTPS/localhost）';
  }
}

async function handleDecrypt() {
  aesError.value = '';
  if (!passphrase.value) {
    aesError.value = '请输入解密口令';
    return;
  }
  try {
    const raw = plainOrCipher.value.trim().replace(/^ZL1:/, '');
    const packed = b64ToBytes(raw);
    if (packed.length < 29) throw new Error('密文格式无效');
    const salt = packed.slice(0, 16);
    const iv = packed.slice(16, 28);
    const cipher = packed.slice(28);
    const key = await deriveKey(passphrase.value, salt);
    const dec = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
    aesOutput.value = new TextDecoder().decode(dec);
    toast.success('解密成功');
  } catch {
    aesError.value = '解密失败：口令错误或密文已被篡改';
  }
}

// 2. SHA-256 / SHA-512 Hash
const hashText = ref('ZenLink OS');
const sha256Hex = ref('');
const sha512Hex = ref('');
const fileHashName = ref('');
const fileInputRef = ref<HTMLInputElement | null>(null);

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function digestBytes(bytes: ArrayBuffer) {
  const [h256, h512] = await Promise.all([
    crypto.subtle.digest('SHA-256', bytes),
    crypto.subtle.digest('SHA-512', bytes),
  ]);
  sha256Hex.value = toHex(h256);
  sha512Hex.value = toHex(h512);
}

async function computeTextHash() {
  fileHashName.value = '';
  try {
    const encoded = new TextEncoder().encode(hashText.value);
    await digestBytes(encoded.buffer);
  } catch {}
}

async function onFileSelect(e: Event) {
  const input = e.target as HTMLInputElement;
  const f = input.files?.[0];
  input.value = '';
  if (!f) return;
  fileHashName.value = `${f.name} (${(f.size / 1024).toFixed(1)} KB)`;
  const buf = await f.arrayBuffer();
  await digestBytes(buf);
  toast.success('文件哈希计算完成');
}

watch(hashText, computeTextHash, { immediate: true });
</script>

<template>
  <div class="h-full w-full flex relative overflow-hidden">
    <!-- Left Sidebar -->
    <aside
      class="w-[228px] shrink-0 border-r border-border/60 flex flex-col bg-muted/20 z-20"
      :class="
        mobileSidebarOpen
          ? 'absolute inset-y-0 left-0 bg-background/95 backdrop-blur-xl shadow-xl'
          : 'hidden md:flex'
      "
    >
      <div class="flex-1 overflow-y-auto p-2.5 space-y-1">
        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'aes' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'aes'; mobileSidebarOpen = false"
        >
          <Lock class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">AES-256-GCM 加解密</div>
            <div class="text-[10.5px] opacity-70 truncate">PBKDF2 认证加密</div>
          </div>
        </button>

        <button
          type="button"
          class="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-left transition-colors cursor-pointer"
          :class="activeTab === 'hash' ? 'bg-primary text-primary-foreground shadow-xs' : 'bg-transparent hover:bg-muted/60 text-foreground'"
          @click="activeTab = 'hash'; mobileSidebarOpen = false"
        >
          <Fingerprint class="size-4 shrink-0" />
          <div class="min-w-0">
            <div class="text-xs font-semibold">SHA-256 / 512 哈希</div>
            <div class="text-[10.5px] opacity-70 truncate">文本与本地文件校验</div>
          </div>
        </button>
      </div>
    </aside>

    <div
      v-if="mobileSidebarOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/30"
      @click="mobileSidebarOpen = false"
    />

    <!-- Right Stage -->
    <main class="flex-1 min-w-0 overflow-y-auto p-5 sm:p-7">
      <!-- 1. AES -->
      <div v-if="activeTab === 'aes'" class="max-w-3xl mx-auto space-y-4">
        <div>
          <h2 class="text-lg font-semibold">AES-256-GCM 离线端到端加密</h2>
          <p class="text-xs text-muted-foreground mt-0.5">
            每次加密自动生成随机 128-bit 盐与 96-bit IV，全程浏览器本地运算零上传
          </p>
        </div>

        <input
          v-model="passphrase"
          type="password"
          placeholder="输入共享加密口令..."
          autocomplete="off"
          class="w-full h-10 px-3.5 rounded-xl bg-muted/40 border border-border/60 text-xs outline-none"
        />

        <textarea
          v-model="plainOrCipher"
          rows="5"
          placeholder="粘贴明文或 ZL1:... 密文"
          class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none"
        />

        <div class="flex flex-wrap items-center gap-2">
          <button type="button" class="h-9 px-4 rounded-full bg-primary text-primary-foreground text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer" @click="handleEncrypt">
            <Lock class="size-3.5" />加密
          </button>
          <button type="button" class="h-9 px-4 rounded-full bg-muted hover:bg-muted/80 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer" @click="handleDecrypt">
            <Unlock class="size-3.5" />解密
          </button>
          <button v-if="aesOutput" type="button" class="h-9 px-3.5 rounded-full bg-muted hover:bg-muted/80 text-xs font-medium inline-flex items-center gap-1 cursor-pointer ml-auto" @click="copyText(aesOutput)">
            <Copy class="size-3.5" />复制结果
          </button>
        </div>

        <p v-if="aesError" class="text-xs text-rose-500 bg-rose-500/10 px-3 py-2 rounded-xl">{{ aesError }}</p>

        <textarea
          :value="aesOutput"
          readonly
          rows="5"
          placeholder="加密或解密结果将显示在此"
          class="w-full p-3.5 rounded-2xl bg-muted/25 border border-border/60 font-mono text-xs outline-none resize-none"
        />
      </div>

      <!-- 2. Hash -->
      <div v-else class="max-w-3xl mx-auto space-y-5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 class="text-lg font-semibold">SHA-256 / SHA-512 校验和</h2>
            <p class="text-xs text-muted-foreground mt-0.5">
              {{ fileHashName ? `当前文件：${fileHashName}` : '实时计算文本或任意本地文件的密码学摘要' }}
            </p>
          </div>
          <div>
            <input ref="fileInputRef" type="file" class="hidden" @change="onFileSelect" />
            <button
              type="button"
              class="h-8 px-3.5 rounded-full bg-primary text-primary-foreground text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              @click="fileInputRef?.click()"
            >
              <Upload class="size-3.5" />校验本地文件
            </button>
          </div>
        </div>

        <textarea
          v-model="hashText"
          rows="4"
          placeholder="输入任意文本..."
          class="w-full p-3.5 rounded-2xl bg-muted/40 border border-border/60 font-mono text-xs outline-none resize-none"
        />

        <div class="space-y-2.5">
          <button
            type="button"
            class="w-full rounded-2xl p-4 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left space-y-1 cursor-pointer"
            @click="copyText(sha256Hex)"
          >
            <div class="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>SHA-256</span>
              <Copy class="size-3" />
            </div>
            <div class="font-mono text-xs break-all text-foreground">{{ sha256Hex }}</div>
          </button>

          <button
            type="button"
            class="w-full rounded-2xl p-4 bg-muted/30 hover:bg-muted/55 border border-border/50 text-left space-y-1 cursor-pointer"
            @click="copyText(sha512Hex)"
          >
            <div class="flex items-center justify-between text-[11px] font-semibold text-muted-foreground">
              <span>SHA-512</span>
              <Copy class="size-3" />
            </div>
            <div class="font-mono text-xs break-all text-foreground">{{ sha512Hex }}</div>
          </button>
        </div>
      </div>
    </main>
  </div>
</template>
