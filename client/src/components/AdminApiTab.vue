<script setup lang="ts">
import { ref, onMounted, computed } from 'vue';
import { apiKeysApi, type ApiKeyItem, type ApiKeyScope } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Switch } from '@/components/ui/switch';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  KeyRound,
  Plus,
  Copy,
  Pencil,
  Trash2,
  Loader2,
  Check,
  ShieldAlert,
  Terminal,
} from 'lucide-vue-next';

const SCOPE_MODULES: Array<{
  key: string;
  label: string;
  read: ApiKeyScope;
  write: ApiKeyScope;
  desc: string;
}> = [
  { key: 'bookmarks', label: '网址书签', read: 'bookmarks:read', write: 'bookmarks:write', desc: '书签与分类的读取、新增、修改、删除' },
  { key: 'notes', label: '云笔记', read: 'notes:read', write: 'notes:write', desc: '笔记、笔记分类、分享与附件读写' },
  { key: 'reminders', label: '待办提醒', read: 'reminders:read', write: 'reminders:write', desc: '待办与周期订阅增删改查（不含通知密钥）' },
  { key: 'imgbed', label: '我的图床', read: 'imgbed:read', write: 'imgbed:write', desc: '图床图片上传、改分类、查询与删除（不含通道密钥）' },
  { key: 'clipboard', label: '跨设备闪传', read: 'clipboard:read', write: 'clipboard:write', desc: '闪传文本/附件上传、修改、分享与删除' },
];

const SCOPE_LABEL_MAP: Record<string, string> = {
  'bookmarks:read': '书签读',
  'bookmarks:write': '书签写',
  'notes:read': '笔记读',
  'notes:write': '笔记写',
  'reminders:read': '待办读',
  'reminders:write': '待办写',
  'imgbed:read': '图床读',
  'imgbed:write': '图床写',
  'clipboard:read': '闪传导读',
  'clipboard:write': '闪传写',
};

const keys = ref<ApiKeyItem[]>([]);
const loading = ref(false);
const saving = ref(false);

const showFormDialog = ref(false);
const editingId = ref<string | null>(null);
const formName = ref('');
const formScopes = ref<ApiKeyScope[]>([]);
const formExpiryDays = ref<string>('0');

const createdPlainKey = ref('');
const createdKeyScopes = ref<ApiKeyScope[]>([]);
const showCreatedDialog = ref(false);
const copiedKey = ref(false);
const copiedCurl = ref(false);

const createdQuickCurl = computed(() => {
  const origin = currentOrigin.value;
  const key = createdPlainKey.value || 'zlk_YOUR_API_KEY';
  const sc = createdKeyScopes.value;
  if (sc.includes('bookmarks:read')) {
    return `curl -H "Authorization: Bearer ${key}" "${origin}/api/bookmarks"`;
  }
  if (sc.includes('notes:read')) {
    return `curl -H "Authorization: Bearer ${key}" "${origin}/api/notes"`;
  }
  if (sc.includes('reminders:read')) {
    return `curl -H "Authorization: Bearer ${key}" "${origin}/api/reminders"`;
  }
  if (sc.includes('imgbed:read')) {
    return `curl -H "Authorization: Bearer ${key}" "${origin}/api/imgbed/items"`;
  }
  if (sc.includes('clipboard:read')) {
    return `curl -H "Authorization: Bearer ${key}" "${origin}/api/clipboard"`;
  }
  if (sc.includes('clipboard:write')) {
    return `curl -X POST -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" -d '{"content":"API 连通测试"}' "${origin}/api/clipboard"`;
  }
  if (sc.includes('bookmarks:write')) {
    return `curl -X POST -H "Authorization: Bearer ${key}" -H "Content-Type: application/json" -d '{"title":"示例站点","url":"https://example.com"}' "${origin}/api/bookmarks"`;
  }
  return `curl -H "Authorization: Bearer ${key}" "${origin}/api/bookmarks"`;
});

const currentOrigin = computed(() =>
  typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://your-zenlink.com'
);

const curlSample = computed(
  () =>
    `curl -H "Authorization: Bearer <你的API_KEY>" \\\n  "${currentOrigin.value}/api/bookmarks"`
);

function formatDate(raw: string | null): string {
  if (!raw) return '永不过期';
  const normalized = raw.includes('T') ? raw : `${raw.replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return raw;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function isExpired(expiresAt: string | null): boolean {
  if (!expiresAt) return false;
  const t = new Date(expiresAt).getTime();
  return Number.isFinite(t) && t <= Date.now();
}

async function loadKeys() {
  loading.value = true;
  try {
    const { data } = await apiKeysApi.list();
    keys.value = data.keys || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载 API Key 列表失败');
  } finally {
    loading.value = false;
  }
}

function openCreateDialog() {
  editingId.value = null;
  formName.value = '';
  formScopes.value = ['bookmarks:read', 'notes:read', 'clipboard:read', 'clipboard:write'];
  formExpiryDays.value = '0';
  showFormDialog.value = true;
}

function openEditDialog(item: ApiKeyItem) {
  editingId.value = item.id;
  formName.value = item.name;
  formScopes.value = [...item.scopes];
  formExpiryDays.value = 'keep';
  showFormDialog.value = true;
}

function toggleScope(scope: ApiKeyScope) {
  const idx = formScopes.value.indexOf(scope);
  if (idx >= 0) formScopes.value.splice(idx, 1);
  else formScopes.value.push(scope);
}

function selectAllRead() {
  formScopes.value = SCOPE_MODULES.map((m) => m.read);
}

function selectAllScopes() {
  formScopes.value = SCOPE_MODULES.flatMap((m) => [m.read, m.write]);
}

async function handleSaveForm() {
  const name = formName.value.trim();
  if (!name) {
    toast.error('请填写 API Key 名称');
    return;
  }
  if (!formScopes.value.length) {
    toast.error('请至少勾选一项接口权限');
    return;
  }

  saving.value = true;
  try {
    if (editingId.value) {
      const payload: any = { name, scopes: formScopes.value };
      if (formExpiryDays.value !== 'keep') {
        payload.expiresInDays = Number(formExpiryDays.value);
      }
      await apiKeysApi.update(editingId.value, payload);
      toast.success('API Key 权限与配置已更新');
      showFormDialog.value = false;
    } else {
      const { data } = await apiKeysApi.create({
        name,
        scopes: formScopes.value,
        expiresInDays: Number(formExpiryDays.value) || 0,
      });
      showFormDialog.value = false;
      createdPlainKey.value = data.plainKey;
      createdKeyScopes.value = [...formScopes.value];
      copiedKey.value = false;
      copiedCurl.value = false;
      showCreatedDialog.value = true;
      toast.success('API Key 已生成，请立即妥善保存');
    }
    await loadKeys();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存 API Key 失败');
  } finally {
    saving.value = false;
  }
}

async function handleToggleActive(item: ApiKeyItem, nextVal: boolean) {
  try {
    await apiKeysApi.update(item.id, { isActive: nextVal });
    item.isActive = nextVal;
    toast.success(nextVal ? '已启用该 API Key' : '已禁用该 API Key');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新状态失败');
  }
}

async function handleDelete(item: ApiKeyItem) {
  try {
    await confirmBox(`确定吊销并删除 API Key「${item.name}」吗？所有使用该密钥的外部接入将立即失效。`, '吊销 API Key', {
      confirmText: '确认吊销',
      danger: true,
    });
  } catch {
    return;
  }
  try {
    await apiKeysApi.remove(item.id);
    keys.value = keys.value.filter((k) => k.id !== item.id);
    toast.success('API Key 已吊销');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '吊销失败');
  }
}

async function copyText(text: string, isKey = false) {
  try {
    await navigator.clipboard.writeText(text);
    if (isKey) copiedKey.value = true;
    toast.success('已复制到剪贴板');
  } catch {
    toast.error('复制失败');
  }
}

const mcpConfigSample = computed(() => {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://nav.example.com';
  return JSON.stringify(
    {
      mcpServers: {
        zenlink: {
          url: `${origin}/api/mcp`,
          headers: {
            Authorization: 'Bearer zlk_你的API密钥',
          },
        },
      },
    },
    null,
    2
  );
});

onMounted(loadKeys);
</script>

<template>
  <div class="space-y-6">
    <!-- 顶部说明与创建按钮 -->
    <div class="space-y-3">
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div class="space-y-0.5 min-w-0">
          <div class="flex items-center gap-1.5">
            <KeyRound class="size-4 text-primary shrink-0" />
            <h3 class="text-xs font-semibold text-foreground m-0">API Keys</h3>
            <span class="text-[10px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground">
              {{ keys.length }}
            </span>
          </div>
          <p class="text-[0.6875rem] text-muted-foreground m-0">
            按模块细粒度分配读/写权限，密钥仅存 SHA-256 哈希，不开放账号安全与备份配置。
          </p>
        </div>
        <Button size="sm" aria-label="生成 API Key" class="h-8 px-3 text-xs gap-1.5 shrink-0 active:scale-95 transition-all cursor-pointer" @click="openCreateDialog">
          <Plus class="size-3.5" />
          <span>生成 API Key</span>
        </Button>
      </div>

      <!-- API Key 列表 -->
      <div class="rounded-xl border border-border/70 bg-background overflow-hidden">
      <div v-if="loading && keys.length === 0" class="py-12 flex flex-col items-center justify-center text-muted-foreground">
        <Loader2 class="size-5 animate-spin mb-2" />
        <span class="text-xs">正在加载 API Key 列表...</span>
      </div>

      <div v-else-if="keys.length === 0" class="py-12 text-center px-4 space-y-3">
        <div>
          <KeyRound class="size-8 mx-auto mb-2.5 text-muted-foreground/50 stroke-[1.5]" />
          <p class="text-xs font-medium text-foreground/80 m-0 mb-1">尚未创建任何 API Key</p>
          <p class="text-[0.6875rem] text-muted-foreground m-0">点击按钮为自动化工具、MCP 或脚本授权接入</p>
        </div>
        <Button size="sm" class="h-7 px-3 text-xs gap-1 cursor-pointer" @click="openCreateDialog">
          <Plus class="size-3.5" />
          <span>立即生成 API Key</span>
        </Button>
      </div>

      <div v-else class="divide-y divide-border/70">
        <div
          v-for="item in keys"
          :key="item.id"
          class="p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-muted/20 transition-colors"
        >
          <div class="min-w-0 space-y-1.5 flex-1">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="text-xs font-semibold text-foreground">{{ item.name }}</span>
              <button
                type="button"
                class="text-[0.6875rem] font-mono px-1.5 py-0.5 rounded bg-muted hover:bg-muted/80 text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
                title="点击复制密钥前缀"
                @click="copyText(item.keyPrefix)"
              >
                {{ item.keyPrefix }}
              </button>
              <Badge v-if="isExpired(item.expiresAt)" variant="destructive" class="text-[0.625rem] px-1.5 py-0">已过期</Badge>
              <Badge v-else-if="!item.isActive" variant="secondary" class="text-[0.625rem] px-1.5 py-0">已禁用</Badge>
              <Badge v-else variant="outline" class="text-[0.625rem] px-1.5 py-0 text-emerald-600 dark:text-emerald-400 border-emerald-500/35">生效中</Badge>
            </div>

            <div class="flex items-center gap-1 flex-wrap">
              <span
                v-for="sc in item.scopes"
                :key="sc"
                class="text-[0.625rem] px-1.5 py-0.5 rounded bg-muted/80 text-foreground/80 border border-border/60"
              >
                {{ SCOPE_LABEL_MAP[sc] || sc }}
              </span>
            </div>

            <div class="flex items-center gap-3 flex-wrap text-[0.6875rem] text-muted-foreground">
              <span>到期：{{ formatDate(item.expiresAt) }}</span>
              <span v-if="item.lastUsedAt">最近使用：{{ formatDate(item.lastUsedAt) }} ({{ item.lastUsedIp || '-' }})</span>
              <span v-else>尚未使用</span>
            </div>
          </div>

          <div class="flex items-center gap-2 shrink-0">
            <Switch
              :checked="item.isActive"
              @update:checked="(v: boolean) => handleToggleActive(item, Boolean(v))"
            />
            <Button
              variant="outline"
              size="icon"
              class="size-7 cursor-pointer"
              title="编辑权限"
              @click="openEditDialog(item)"
            >
              <Pencil class="size-3.5" />
            </Button>
            <Button
              variant="outline"
              size="icon"
              class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
              title="吊销并删除"
              @click="handleDelete(item)"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 快捷接入示例 -->
    <div class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Terminal class="size-3.5 text-muted-foreground" />
          <span>快速接入示例</span>
        </div>
        <Button variant="ghost" size="sm" class="h-7 px-2 text-xs gap-1 cursor-pointer" @click="copyText(curlSample)">
          <Copy class="size-3" />
          <span>复制命令</span>
        </Button>
      </div>
      <pre class="text-[0.6875rem] font-mono bg-background border border-border/70 rounded-lg p-3 overflow-x-auto m-0 text-foreground/90 leading-relaxed">{{ curlSample }}</pre>
    </div>

    <div class="border-t border-border/60" />

    <!-- MCP Server 接入指南 -->
    <div class="space-y-2.5">
      <div class="flex items-center justify-between gap-2">
        <div class="flex items-center gap-2 text-xs font-semibold text-foreground">
          <Terminal class="size-3.5 text-primary" />
          <span>MCP Server（Cursor / Claude / Windsurf）</span>
        </div>
        <Button variant="ghost" size="sm" class="h-7 px-2 text-xs gap-1 cursor-pointer" @click="copyText(mcpConfigSample)">
          <Copy class="size-3" />
          <span>复制 MCP 配置</span>
        </Button>
      </div>
      <pre class="text-[0.6875rem] font-mono bg-background border border-border/70 rounded-lg p-3 overflow-x-auto m-0 text-foreground/90 leading-relaxed">{{ mcpConfigSample }}</pre>
    </div>

    <!-- 创建 / 编辑 API Key 弹窗 -->
    <Dialog :open="showFormDialog" @update:open="showFormDialog = $event">
      <DialogContent class="sm:max-w-[33.75rem] max-h-[88vh] flex flex-col p-0 overflow-hidden">
        <DialogHeader class="px-5 pt-5 pb-3 border-b border-border shrink-0">
          <DialogTitle>{{ editingId ? '编辑 API Key 权限' : '生成新 API Key' }}</DialogTitle>
          <DialogDescription class="sr-only">勾选外部工具所需的模块读写权限</DialogDescription>
        </DialogHeader>

        <div class="px-5 py-4 space-y-4 overflow-y-auto text-xs">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="space-y-1.5">
              <label class="font-medium text-foreground">密钥名称 *</label>
              <Input v-model="formName" placeholder="例如：iOS 快捷指令 / Raycast" class="h-8 text-xs" maxlength="60" />
            </div>
            <div class="space-y-1.5">
              <label class="font-medium text-foreground">有效期</label>
              <Select v-model="formExpiryDays">
                <SelectTrigger class="h-8 text-xs">
                  <SelectValue placeholder="选择有效期" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem v-if="editingId" value="keep">保持当前到期设置</SelectItem>
                  <SelectItem value="0">永不过期</SelectItem>
                  <SelectItem value="7">7 天</SelectItem>
                  <SelectItem value="30">30 天</SelectItem>
                  <SelectItem value="90">90 天</SelectItem>
                  <SelectItem value="365">1 年 (365 天)</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between gap-2">
              <label class="font-medium text-foreground">允许的模块权限 *</label>
              <div class="flex items-center gap-1.5">
                <Button type="button" variant="ghost" size="sm" class="h-6 px-2 text-[0.6875rem] cursor-pointer" @click="selectAllRead">仅全部只读</Button>
                <Button type="button" variant="ghost" size="sm" class="h-6 px-2 text-[0.6875rem] cursor-pointer" @click="selectAllScopes">全选读写</Button>
                <Button type="button" variant="ghost" size="sm" class="h-6 px-2 text-[0.6875rem] cursor-pointer" @click="formScopes = []">清空</Button>
              </div>
            </div>

            <div class="rounded-lg border border-border divide-y divide-border/70">
              <div
                v-for="mod in SCOPE_MODULES"
                :key="mod.key"
                class="px-3 py-2.5 flex items-center justify-between gap-2"
              >
                <div class="min-w-0">
                  <div class="font-medium text-foreground">{{ mod.label }}</div>
                  <div class="text-[0.65625rem] text-muted-foreground truncate">{{ mod.desc }}</div>
                </div>
                <div class="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    class="h-6 px-2.5 rounded-md text-[0.6875rem] font-medium border transition-colors cursor-pointer"
                    :class="
                      formScopes.includes(mod.read)
                        ? 'bg-foreground text-background border-foreground'
                        : 'bg-background text-muted-foreground border-border hover:text-foreground'
                    "
                    @click="toggleScope(mod.read)"
                  >
                    读取
                  </button>
                  <button
                    type="button"
                    class="h-6 px-2.5 rounded-md text-[0.6875rem] font-medium border transition-colors cursor-pointer"
                    :class="
                      formScopes.includes(mod.write)
                        ? 'bg-foreground text-background border-foreground'
                        : 'bg-background text-muted-foreground border-border hover:text-foreground'
                    "
                    @click="toggleScope(mod.write)"
                  >
                    写入
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <DialogFooter class="px-5 py-3 border-t border-border shrink-0">
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showFormDialog = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer gap-1.5" :disabled="saving" @click="handleSaveForm">
            <Loader2 v-if="saving" class="size-3.5 animate-spin" />
            <span>{{ editingId ? '保存权限' : '生成密钥' }}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 一次性展示明文 API Key 弹窗 -->
    <Dialog :open="showCreatedDialog" @update:open="(v) => { if (!v) { showCreatedDialog = false; createdPlainKey = ''; createdKeyScopes = []; } }">
      <DialogContent class="sm:max-w-[33.75rem]">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <ShieldAlert class="size-4 text-amber-500" />
            <span>请立即保存你的 API Key</span>
          </DialogTitle>
          <DialogDescription class="text-xs text-muted-foreground">
            关闭后将无法再次查看完整明文，请妥善保存。
          </DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2">
          <div class="flex items-center gap-2">
            <Input :model-value="createdPlainKey" readonly class="h-9 text-xs font-mono flex-1 select-all" />
            <Button size="sm" class="h-9 px-3 text-xs gap-1.5 shrink-0 cursor-pointer" @click="copyText(createdPlainKey, true)">
              <Check v-if="copiedKey" class="size-3.5" />
              <Copy v-else class="size-3.5" />
              <span>{{ copiedKey ? '已复制' : '复制' }}</span>
            </Button>
          </div>
          <div class="rounded-lg border border-border/80 bg-muted/40 p-3 space-y-1.5">
            <div class="flex items-center justify-between gap-2">
              <span class="text-[0.6875rem] font-medium text-foreground/85 flex items-center gap-1.5">
                <Terminal class="size-3 text-muted-foreground" />
                按所选权限生成的验通命令
              </span>
              <Button
                variant="ghost"
                size="sm"
                class="h-6 px-2 text-[0.6875rem] gap-1 cursor-pointer"
                @click="copyText(createdQuickCurl); copiedCurl = true"
              >
                <Check v-if="copiedCurl" class="size-3" />
                <Copy v-else class="size-3" />
                <span>{{ copiedCurl ? '已复制' : '复制命令' }}</span>
              </Button>
            </div>
            <pre class="text-[0.65625rem] font-mono text-muted-foreground overflow-x-auto m-0 leading-relaxed whitespace-pre-wrap break-all">{{ createdQuickCurl }}</pre>
          </div>
        </div>
        <DialogFooter>
          <Button size="sm" class="h-8 text-xs cursor-pointer" @click="showCreatedDialog = false; createdPlainKey = ''; createdKeyScopes = []">我已妥善保存</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
