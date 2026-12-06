<script setup lang="ts">
import { ref, computed, watch, onUnmounted } from 'vue';
import { vaultApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import {
  VAULT_VERIFIER_PLAINTEXT,
  DEFAULT_PBKDF2_ITERATIONS,
  generateSaltBase64,
  deriveVaultKey,
  encryptTextE2EE,
  decryptTextE2EE,
  getUnlockedVaultKey,
  setUnlockedVaultKey,
  lockVault,
  generateTotpCode,
  parseTotpInput,
} from '@/utils/e2ee';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  ShieldCheck,
  Lock,
  Unlock,
  Plus,
  Copy,
  Eye,
  EyeOff,
  Trash2,
  Pencil,
  KeyRound,
  Search,
  Loader2,
  Pin,
} from 'lucide-vue-next';

interface VaultDecryptedPayload {
  username?: string;
  secret?: string;
  totpSecret?: string;
  url?: string;
  notes?: string;
}

interface DecryptedVaultItem {
  id: string;
  category: 'general' | 'credential' | 'totp' | 'recovery' | 'note';
  title: string;
  payload: VaultDecryptedPayload;
  is_pinned: boolean;
  updated_at: string;
}

const props = defineProps<{
  open: boolean;
}>();

const emit = defineEmits<{
  'update:open': [val: boolean];
  unlocked: [];
}>();

const loading = ref(false);
const initialized = ref(false);
const metaSalt = ref('');
const metaVerifier = ref('');
const metaIterations = ref(DEFAULT_PBKDF2_ITERATIONS);

const isUnlocked = ref(false);
const passphrase = ref('');
const confirmPassphrase = ref('');
const unlocking = ref(false);

const items = ref<DecryptedVaultItem[]>([]);
const activeCat = ref<'all' | 'credential' | 'totp' | 'recovery' | 'note' | 'general'>('all');
const searchQuery = ref('');
const revealedIds = ref<Record<string, boolean>>({});
const totpCodes = ref<Record<string, { code: string; remaining: number; period: number }>>({});
let totpTimer: ReturnType<typeof setInterval> | null = null;

// 新建/编辑表单
const showEditor = ref(false);
const editingId = ref<string | null>(null);
const saving = ref(false);
const formCategory = ref<'general' | 'credential' | 'totp' | 'recovery' | 'note'>('credential');
const formTitle = ref('');
const formUsername = ref('');
const formSecret = ref('');
const formTotpSecret = ref('');
const formUrl = ref('');
const formNotes = ref('');
const formPinned = ref(false);

const CATEGORIES = [
  { id: 'all', label: '全部' },
  { id: 'credential', label: '账号密钥' },
  { id: 'totp', label: '2FA 令牌' },
  { id: 'recovery', label: '恢复码' },
  { id: 'note', label: '私密备忘' },
] as const;

const filteredItems = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  return items.value.filter((it) => {
    if (activeCat.value !== 'all' && it.category !== activeCat.value) return false;
    if (!q) return true;
    return (
      it.title.toLowerCase().includes(q) ||
      (it.payload.username || '').toLowerCase().includes(q) ||
      (it.payload.url || '').toLowerCase().includes(q) ||
      (it.payload.notes || '').toLowerCase().includes(q)
    );
  });
});

async function refreshTotpCodes() {
  const next: Record<string, { code: string; remaining: number; period: number }> = {};
  for (const it of items.value) {
    if (it.payload.totpSecret) {
      try {
        next[it.id] = await generateTotpCode(it.payload.totpSecret);
      } catch {}
    }
  }
  totpCodes.value = next;
}

function startTotpLoop() {
  stopTotpLoop();
  refreshTotpCodes();
  totpTimer = setInterval(() => {
    if (props.open && isUnlocked.value) {
      refreshTotpCodes();
    }
  }, 1000);
}

function stopTotpLoop() {
  if (totpTimer) {
    clearInterval(totpTimer);
    totpTimer = null;
  }
}

async function loadMetaAndMaybeDecrypt() {
  loading.value = true;
  try {
    const { data } = await vaultApi.getMeta();
    initialized.value = Boolean(data.initialized);
    metaSalt.value = data.salt || '';
    metaVerifier.value = data.verifier || '';
    metaIterations.value = Number(data.iterations) || DEFAULT_PBKDF2_ITERATIONS;

    const existingKey = getUnlockedVaultKey();
    if (initialized.value && existingKey) {
      try {
        const check = await decryptTextE2EE(metaVerifier.value, existingKey);
        if (check === VAULT_VERIFIER_PLAINTEXT) {
          isUnlocked.value = true;
          await loadAndDecryptItems(existingKey);
          startTotpLoop();
          return;
        }
      } catch {
        lockVault();
      }
    }
    isUnlocked.value = false;
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载加密保险箱失败');
  } finally {
    loading.value = false;
  }
}

async function loadAndDecryptItems(key: CryptoKey) {
  const { data } = await vaultApi.listItems();
  const decrypted: DecryptedVaultItem[] = [];
  for (const raw of data.items || []) {
    try {
      const title = await decryptTextE2EE(raw.title_cipher, key);
      const payloadJson = await decryptTextE2EE(raw.payload_cipher, key);
      const payload = JSON.parse(payloadJson || '{}') as VaultDecryptedPayload;
      decrypted.push({
        id: raw.id,
        category: raw.category || 'general',
        title,
        payload,
        is_pinned: Boolean(raw.is_pinned),
        updated_at: raw.updated_at || '',
      });
    } catch {}
  }
  items.value = decrypted;
}

async function handleSetupVault() {
  const pwd = passphrase.value;
  if (pwd.length < 8) {
    toast.warning('主口令长度至少 8 位');
    return;
  }
  if (pwd !== confirmPassphrase.value) {
    toast.warning('两次输入的主口令不一致');
    return;
  }
  unlocking.value = true;
  try {
    const salt = generateSaltBase64(16);
    const key = await deriveVaultKey(pwd, salt, DEFAULT_PBKDF2_ITERATIONS);
    const verifier = await encryptTextE2EE(VAULT_VERIFIER_PLAINTEXT, key);
    await vaultApi.setup({ salt, verifier, iterations: DEFAULT_PBKDF2_ITERATIONS });
    initialized.value = true;
    metaSalt.value = salt;
    metaVerifier.value = verifier;
    metaIterations.value = DEFAULT_PBKDF2_ITERATIONS;
    setUnlockedVaultKey(key);
    isUnlocked.value = true;
    passphrase.value = '';
    confirmPassphrase.value = '';
    items.value = [];
    startTotpLoop();
    toast.success('零知识加密保险箱初始化成功（主口令仅在本地派生密钥，永不上传服务器）');
    emit('unlocked');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || err?.message || '初始化失败');
  } finally {
    unlocking.value = false;
  }
}

async function handleUnlockVault() {
  if (!passphrase.value) return;
  unlocking.value = true;
  try {
    const key = await deriveVaultKey(passphrase.value, metaSalt.value, metaIterations.value);
    const verified = await decryptTextE2EE(metaVerifier.value, key);
    if (verified !== VAULT_VERIFIER_PLAINTEXT) {
      throw new Error('口令错误');
    }
    setUnlockedVaultKey(key);
    isUnlocked.value = true;
    passphrase.value = '';
    await loadAndDecryptItems(key);
    startTotpLoop();
    emit('unlocked');
  } catch {
    toast.error('主口令错误，无法解密保险箱');
  } finally {
    unlocking.value = false;
  }
}

function handleLockNow() {
  lockVault();
  isUnlocked.value = false;
  items.value = [];
  revealedIds.value = {};
  totpCodes.value = {};
  showEditor.value = false;
  stopTotpLoop();
  toast.info('加密保险箱已锁定，内存密钥已清空');
}

function openCreateForm() {
  editingId.value = null;
  formCategory.value = activeCat.value === 'all' ? 'credential' : activeCat.value;
  formTitle.value = '';
  formUsername.value = '';
  formSecret.value = '';
  formTotpSecret.value = '';
  formUrl.value = '';
  formNotes.value = '';
  formPinned.value = false;
  showEditor.value = true;
}

function openEditForm(item: DecryptedVaultItem) {
  editingId.value = item.id;
  formCategory.value = item.category;
  formTitle.value = item.title;
  formUsername.value = item.payload.username || '';
  formSecret.value = item.payload.secret || '';
  formTotpSecret.value = item.payload.totpSecret || '';
  formUrl.value = item.payload.url || '';
  formNotes.value = item.payload.notes || '';
  formPinned.value = item.is_pinned;
  showEditor.value = true;
}

function onTotpInputBlur() {
  const raw = formTotpSecret.value.trim();
  if (/^otpauth:\/\/totp\//i.test(raw)) {
    const parsed = parseTotpInput(raw);
    if (!formTitle.value.trim() && (parsed.issuer || parsed.account)) {
      formTitle.value = [parsed.issuer, parsed.account].filter(Boolean).join(' · ');
    }
    if (!formUsername.value.trim() && parsed.account) {
      formUsername.value = parsed.account;
    }
  }
}

async function handleSaveItem() {
  const key = getUnlockedVaultKey();
  if (!key) {
    handleLockNow();
    return;
  }
  const title = formTitle.value.trim();
  if (!title) {
    toast.warning('请输入条目标题');
    return;
  }
  saving.value = true;
  try {
    const payload: VaultDecryptedPayload = {
      username: formUsername.value.trim() || undefined,
      secret: formSecret.value || undefined,
      totpSecret: formTotpSecret.value.trim() || undefined,
      url: formUrl.value.trim() || undefined,
      notes: formNotes.value.trim() || undefined,
    };
    const title_cipher = await encryptTextE2EE(title, key);
    const payload_cipher = await encryptTextE2EE(JSON.stringify(payload), key);
    if (editingId.value) {
      await vaultApi.updateItem(editingId.value, {
        category: formCategory.value,
        title_cipher,
        payload_cipher,
        is_pinned: formPinned.value,
      });
      toast.success('加密条目已更新');
    } else {
      await vaultApi.createItem({
        category: formCategory.value,
        title_cipher,
        payload_cipher,
        is_pinned: formPinned.value,
      });
      toast.success('已加密写入保险箱');
    }
    showEditor.value = false;
    await loadAndDecryptItems(key);
    await refreshTotpCodes();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存加密条目失败');
  } finally {
    saving.value = false;
  }
}

async function handleDeleteItem(item: DecryptedVaultItem) {
  try {
    await confirmBox(`确定永久删除加密条目「${item.title}」吗？删除后无法恢复。`, '删除保险箱条目', {
      confirmText: '确认删除',
      danger: true,
    });
  } catch {
    return;
  }
  try {
    await vaultApi.deleteItem(item.id);
    items.value = items.value.filter((x) => x.id !== item.id);
    toast.success('已删除');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

async function copySecretText(text: string, label = '内容') {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`已复制${label}`);
  } catch {
    toast.error('复制失败');
  }
}

watch(
  () => props.open,
  (val) => {
    if (val) {
      loadMetaAndMaybeDecrypt();
    } else {
      stopTotpLoop();
      passphrase.value = '';
      confirmPassphrase.value = '';
      showEditor.value = false;
    }
  },
  { immediate: true }
);

onUnmounted(stopTotpLoop);
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent class="sm:max-w-[700px] p-0 gap-0 overflow-hidden max-h-[86vh] flex flex-col">
      <DialogHeader class="px-5 py-4 border-b border-border shrink-0">
        <div class="flex items-center justify-between gap-2 pr-7">
          <div class="flex items-center gap-2.5 min-w-0">
            <div class="size-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <ShieldCheck class="size-4" />
            </div>
            <div class="min-w-0">
              <DialogTitle class="text-sm font-semibold">零知识端到端加密保险箱</DialogTitle>
              <DialogDescription class="text-[11px] text-muted-foreground mt-0.5 truncate">
                浏览器本地 AES-256-GCM 加解密 · 支持高敏凭据、恢复码与离线 2FA 动态口令 · 15 分钟自动上锁
              </DialogDescription>
            </div>
          </div>
          <div v-if="isUnlocked" class="flex items-center gap-1.5 shrink-0">
            <Button size="sm" class="h-7 px-2.5 text-xs gap-1 cursor-pointer" @click="openCreateForm">
              <Plus class="size-3.5" />
              <span>新建</span>
            </Button>
            <Button size="sm" variant="outline" class="h-7 px-2.5 text-xs gap-1 cursor-pointer" @click="handleLockNow">
              <Lock class="size-3.5" />
              <span>锁定</span>
            </Button>
          </div>
        </div>
      </DialogHeader>

      <div v-if="loading" class="py-16 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="size-6 animate-spin mb-2 text-primary" />
        <span class="text-xs">正在加载加密保险箱...</span>
      </div>

      <!-- 首次初始化主口令 -->
      <div v-else-if="!initialized" class="p-6 max-w-md mx-auto w-full space-y-4">
        <div class="text-center space-y-1.5">
          <div class="size-11 rounded-2xl bg-primary/10 text-primary mx-auto flex items-center justify-center">
            <KeyRound class="size-5" />
          </div>
          <h4 class="text-sm font-semibold m-0">设置独立保险箱主口令</h4>
          <p class="text-xs text-muted-foreground m-0 leading-relaxed">
            主口令仅在你的浏览器中通过 PBKDF2-SHA256（21 万次迭代）派生密钥，<strong>永不上传服务器</strong>。同时用于保护「端到端加密笔记」。请务必牢记，遗忘后无法找回。
          </p>
        </div>
        <div class="space-y-2.5">
          <Input
            v-model="passphrase"
            type="password"
            placeholder="设置保险箱主口令（至少 8 位）"
            class="h-9 text-xs"
            @keyup.enter="handleSetupVault"
          />
          <Input
            v-model="confirmPassphrase"
            type="password"
            placeholder="再次确认主口令"
            class="h-9 text-xs"
            @keyup.enter="handleSetupVault"
          />
          <Button class="w-full h-9 text-xs cursor-pointer" :disabled="unlocking" @click="handleSetupVault">
            <Loader2 v-if="unlocking" class="size-3.5 animate-spin mr-1.5" />
            <span>启用端到端加密保险箱</span>
          </Button>
        </div>
      </div>

      <!-- 已锁定：输入主口令解锁 -->
      <div v-else-if="!isUnlocked" class="p-6 max-w-sm mx-auto w-full space-y-4">
        <div class="text-center space-y-1.5">
          <div class="size-11 rounded-2xl bg-muted text-foreground mx-auto flex items-center justify-center">
            <Lock class="size-5" />
          </div>
          <h4 class="text-sm font-semibold m-0">保险箱已锁定</h4>
          <p class="text-xs text-muted-foreground m-0">输入主口令在本地内存中解密你的凭据与 2FA 令牌</p>
        </div>
        <div class="space-y-2.5">
          <Input
            v-model="passphrase"
            type="password"
            placeholder="输入保险箱主口令"
            class="h-9 text-xs"
            autofocus
            @keyup.enter="handleUnlockVault"
          />
          <Button class="w-full h-9 text-xs gap-1.5 cursor-pointer" :disabled="unlocking || !passphrase" @click="handleUnlockVault">
            <Loader2 v-if="unlocking" class="size-3.5 animate-spin" />
            <Unlock v-else class="size-3.5" />
            <span>本地解密解锁</span>
          </Button>
        </div>
      </div>

      <!-- 已解锁：编辑器或条目列表 -->
      <div v-else class="flex-1 min-h-0 flex flex-col overflow-hidden">
        <!-- 新建 / 编辑条目表单 -->
        <div v-if="showEditor" class="flex-1 overflow-y-auto p-5 space-y-3">
          <div class="flex items-center justify-between">
            <h4 class="text-xs font-semibold m-0">{{ editingId ? '编辑加密条目' : '新建加密条目' }}</h4>
            <Button size="sm" variant="ghost" class="h-7 text-xs cursor-pointer" @click="showEditor = false">返回列表</Button>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div class="space-y-1">
              <label class="text-[11px] text-muted-foreground">标题 *</label>
              <Input v-model="formTitle" placeholder="如：Cloudflare 恢复码 / GitHub 2FA" class="h-8 text-xs" />
            </div>
            <div class="space-y-1">
              <label class="text-[11px] text-muted-foreground">分类</label>
              <select v-model="formCategory" class="w-full h-8 rounded-md border border-input bg-background px-2 text-xs">
                <option value="credential">账号密钥</option>
                <option value="totp">2FA 动态令牌</option>
                <option value="recovery">恢复码 / 激活码</option>
                <option value="note">私密备忘</option>
                <option value="general">其他</option>
              </select>
            </div>
            <div class="space-y-1">
              <label class="text-[11px] text-muted-foreground">账号 / 标识（可选）</label>
              <Input v-model="formUsername" placeholder="用户名 / 邮箱 / Key ID" class="h-8 text-xs" />
            </div>
            <div class="space-y-1">
              <label class="text-[11px] text-muted-foreground">关联网址（可选）</label>
              <Input v-model="formUrl" placeholder="https://..." class="h-8 text-xs" />
            </div>
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">密码 / 密钥 / 授权码（可选）</label>
            <Input v-model="formSecret" type="password" placeholder="高敏口令或 API Secret" class="h-8 text-xs font-mono" />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">TOTP 2FA 密钥或 otpauth:// 链接（可选，自动实时生成 6 位动态码）</label>
            <Input
              v-model="formTotpSecret"
              placeholder="JBSWY3DPEHPK3PXP 或 otpauth://totp/..."
              class="h-8 text-xs font-mono"
              @blur="onTotpInputBlur"
            />
          </div>
          <div class="space-y-1">
            <label class="text-[11px] text-muted-foreground">恢复码 / 私密备注（可选）</label>
            <Textarea v-model="formNotes" rows="4" placeholder="SSH 恢复码、2FA 备用码或其他高敏备注..." class="text-xs font-mono" />
          </div>
          <div class="flex items-center justify-between pt-1">
            <label class="inline-flex items-center gap-1.5 text-xs cursor-pointer select-none">
              <input v-model="formPinned" type="checkbox" class="rounded" />
              <span>置顶此条目</span>
            </label>
            <div class="flex items-center gap-2">
              <Button size="sm" variant="outline" class="h-8 text-xs cursor-pointer" @click="showEditor = false">取消</Button>
              <Button size="sm" class="h-8 text-xs cursor-pointer" :disabled="saving" @click="handleSaveItem">
                <Loader2 v-if="saving" class="size-3.5 animate-spin mr-1" />
                <span>加密保存</span>
              </Button>
            </div>
          </div>
        </div>

        <!-- 已解密列表 -->
        <template v-else>
          <div class="px-4 py-2.5 border-b border-border/70 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shrink-0">
            <div class="flex items-center gap-1 overflow-x-auto scrollbar-none">
              <button
                v-for="cat in CATEGORIES"
                :key="cat.id"
                type="button"
                class="h-7 px-2.5 rounded-full text-[11px] transition-colors cursor-pointer shrink-0"
                :class="activeCat === cat.id ? 'bg-primary text-primary-foreground font-medium' : 'bg-muted/70 text-muted-foreground hover:text-foreground'"
                @click="activeCat = cat.id"
              >
                {{ cat.label }}
              </button>
            </div>
            <div class="relative w-full sm:w-48">
              <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <Input v-model="searchQuery" placeholder="本地检索解密条目..." class="h-7 pl-8 text-xs" />
            </div>
          </div>

          <div class="flex-1 overflow-y-auto p-4 space-y-2.5">
            <div v-if="filteredItems.length === 0" class="py-14 text-center text-muted-foreground">
              <ShieldCheck class="size-8 mx-auto mb-2 opacity-40" />
              <p class="text-xs m-0">暂无加密条目，点击右上角「新建」安全存放高敏凭据或 2FA 密钥</p>
            </div>

            <div
              v-for="item in filteredItems"
              :key="item.id"
              class="rounded-lg border border-border/80 bg-card p-3 space-y-2 hover:border-foreground/25 transition-colors"
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 flex items-center gap-1.5">
                  <Pin v-if="item.is_pinned" class="size-3 text-primary shrink-0" />
                  <span class="text-xs font-semibold text-foreground truncate">{{ item.title }}</span>
                  <span v-if="item.payload.username" class="text-[11px] text-muted-foreground truncate">
                    · {{ item.payload.username }}
                  </span>
                </div>
                <div class="flex items-center gap-1 shrink-0">
                  <Button variant="ghost" size="icon" class="size-6 cursor-pointer" title="编辑" @click="openEditForm(item)">
                    <Pencil class="size-3" />
                  </Button>
                  <Button variant="ghost" size="icon" class="size-6 text-muted-foreground hover:text-destructive cursor-pointer" title="删除" @click="handleDeleteItem(item)">
                    <Trash2 class="size-3" />
                  </Button>
                </div>
              </div>

              <!-- 实时 2FA 动态验证码行 -->
              <div
                v-if="totpCodes[item.id]"
                class="flex items-center justify-between gap-2 rounded-md bg-primary/8 border border-primary/20 px-2.5 py-1.5"
              >
                <div class="flex items-center gap-2">
                  <span class="text-[10px] font-medium text-primary/80">2FA 动态码</span>
                  <span class="font-mono text-base font-bold tracking-[0.2em] text-primary">
                    {{ totpCodes[item.id].code.slice(0, 3) }} {{ totpCodes[item.id].code.slice(3) }}
                  </span>
                  <span class="text-[10px] font-mono text-muted-foreground">{{ totpCodes[item.id].remaining }}s</span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  class="h-6 px-2 text-[11px] gap-1 cursor-pointer"
                  @click="copySecretText(totpCodes[item.id].code, '2FA 验证码')"
                >
                  <Copy class="size-3" />
                  <span>复制</span>
                </Button>
              </div>

              <!-- 密钥行 -->
              <div v-if="item.payload.secret" class="flex items-center justify-between gap-2 text-xs bg-muted/40 rounded px-2.5 py-1.5">
                <span class="font-mono truncate text-foreground/90">
                  {{ revealedIds[item.id] ? item.payload.secret : '••••••••••••••••' }}
                </span>
                <div class="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    class="p-1 text-muted-foreground hover:text-foreground cursor-pointer"
                    :title="revealedIds[item.id] ? '隐藏' : '明文查看'"
                    @click="revealedIds[item.id] = !revealedIds[item.id]"
                  >
                    <EyeOff v-if="revealedIds[item.id]" class="size-3.5" />
                    <Eye v-else class="size-3.5" />
                  </button>
                  <button
                    type="button"
                    class="p-1 text-muted-foreground hover:text-primary cursor-pointer"
                    title="复制密钥"
                    @click="copySecretText(item.payload.secret!, '密钥')"
                  >
                    <Copy class="size-3.5" />
                  </button>
                </div>
              </div>

              <!-- 备注 / 恢复码 -->
              <div v-if="item.payload.notes" class="text-[11px] font-mono bg-muted/30 rounded px-2.5 py-1.5 whitespace-pre-wrap break-all text-foreground/85 relative">
                <div class="flex items-start justify-between gap-2">
                  <span>{{ revealedIds[item.id] ? item.payload.notes : '••••（点击右侧眼睛查看恢复码/备注）' }}</span>
                  <div class="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      class="p-0.5 text-muted-foreground hover:text-foreground cursor-pointer"
                      @click="revealedIds[item.id] = !revealedIds[item.id]"
                    >
                      <EyeOff v-if="revealedIds[item.id]" class="size-3.5" />
                      <Eye v-else class="size-3.5" />
                    </button>
                    <button
                      type="button"
                      class="p-0.5 text-muted-foreground hover:text-primary cursor-pointer"
                      @click="copySecretText(item.payload.notes!, '备注内容')"
                    >
                      <Copy class="size-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </template>
      </div>
    </DialogContent>
  </Dialog>
</template>
