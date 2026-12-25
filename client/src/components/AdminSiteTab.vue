<script setup lang="ts">
import { ref, defineAsyncComponent, onMounted, onUnmounted, watch } from 'vue';
import { useSiteStore, type SidebarModuleKey } from '@/stores/site';
import { bookmarkApi, noteApi, backupApi } from '@/api';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { parseNetscapeBookmarksHtml } from '@/utils/admin-helpers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Trash2,
  Loader2,
  Upload,
  Download,
  Lock,
  Eye,
  EyeOff,
} from 'lucide-vue-next';

const AdminStorageCard = defineAsyncComponent(() => import('@/components/AdminStorageCard.vue'));
const AdminAutoBackupCard = defineAsyncComponent(() => import('@/components/AdminAutoBackupCard.vue'));

const emit = defineEmits<{
  refresh: [];
  bookmarksRestored: [];
}>();

const siteStore = useSiteStore();
const storageCardRef = ref<{ reload?: () => Promise<void> } | null>(null);

function loadStorageSettings() {
  return storageCardRef.value?.reload?.();
}

const logoUploadInputRef = ref<HTMLInputElement | null>(null);
const importInputRef = ref<HTMLInputElement | null>(null);
const uploadingLogo = ref(false);

const siteForm = ref({
  siteName: siteStore.siteName,
  siteDesc: siteStore.siteDesc,
  siteLogo: siteStore.siteLogo || '',
  searchBgMode: siteStore.searchBgMode || 'dynamic',
  searchBgImage: siteStore.searchBgImage || '',
  enableAi: siteStore.enableAi,
  enableNotes: siteStore.enableNotes,
  enableSnippets: siteStore.enableSnippets,
  enableImgbed: siteStore.enableImgbed,
  enableOpenlist: siteStore.enableOpenlist,
  enableReminders: siteStore.enableReminders,
  enableClipboard: siteStore.enableClipboard,
  sidebarModuleOrder: [...siteStore.sidebarModuleOrder] as SidebarModuleKey[],
  trashRetentionDays: siteStore.trashRetentionDays,
});

watch(
  () => [
    siteStore.siteName,
    siteStore.siteDesc,
    siteStore.siteLogo,
    siteStore.searchBgMode,
    siteStore.searchBgImage,
    siteStore.enableAi,
    siteStore.enableNotes,
    siteStore.enableSnippets,
    siteStore.enableImgbed,
    siteStore.enableOpenlist,
    siteStore.enableReminders,
    siteStore.enableClipboard,
    siteStore.sidebarModuleOrder.join(','),
    siteStore.trashRetentionDays,
  ],
  () => {
    siteForm.value.siteName = siteStore.siteName;
    siteForm.value.siteDesc = siteStore.siteDesc;
    siteForm.value.siteLogo = siteStore.siteLogo || '';
    siteForm.value.searchBgMode = siteStore.searchBgMode || 'dynamic';
    siteForm.value.searchBgImage = siteStore.searchBgImage || '';
    siteForm.value.enableAi = siteStore.enableAi;
    siteForm.value.enableNotes = siteStore.enableNotes;
    siteForm.value.enableSnippets = siteStore.enableSnippets;
    siteForm.value.enableImgbed = siteStore.enableImgbed;
    siteForm.value.enableOpenlist = siteStore.enableOpenlist;
    siteForm.value.enableReminders = siteStore.enableReminders;
    siteForm.value.enableClipboard = siteStore.enableClipboard;
    siteForm.value.sidebarModuleOrder = [...siteStore.sidebarModuleOrder];
    siteForm.value.trashRetentionDays = siteStore.trashRetentionDays;
  },
  { immediate: true }
);

async function handleLogoUpload(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file) return;

  uploadingLogo.value = true;
  try {
    const { data } = await noteApi.uploadAttachment(file);
    const url = data.file?.url || ('/api/notes/raw/' + data.file?.path);
    siteForm.value.siteLogo = url;
    siteStore.setSiteLogo(url);
    toast.success('网站图标上传成功并已即时生效');
  } catch {
    toast.error('网站图标上传失败');
  } finally {
    uploadingLogo.value = false;
    target.value = '';
  }
}

function clearCustomLogo() {
  siteForm.value.siteLogo = '';
  siteStore.setSiteLogo('');
  toast.success('已恢复为默认图标');
}

async function saveSiteSettings() {
  const days = Math.min(365, Math.max(1, Math.round(Number(siteForm.value.trashRetentionDays) || 30)));
  siteForm.value.trashRetentionDays = days;

  try {
    await siteStore.saveSettings({
      site_name: siteForm.value.siteName,
      site_desc: siteForm.value.siteDesc,
      site_logo: siteForm.value.siteLogo,
      default_engine: siteStore.defaultEngine,
      search_engines: siteStore.searchEngines,
      search_bg_mode: siteForm.value.searchBgMode,
      search_bg_image: siteForm.value.searchBgImage,
      enable_ai: siteForm.value.enableAi,
      enable_notes: siteForm.value.enableNotes,
      enable_snippets: siteForm.value.enableSnippets,
      enable_imgbed: siteForm.value.enableImgbed,
      enable_openlist: siteForm.value.enableOpenlist,
      enable_reminders: siteForm.value.enableReminders,
      enable_clipboard: siteForm.value.enableClipboard,
      sidebar_module_order: siteForm.value.sidebarModuleOrder,
      trash_retention_days: days,
      bookmark_view_mode: siteStore.bookmarkViewMode,
    });
    toast.success('站点设置已保存并即时生效');
  } catch {
    toast.error('保存失败');
  }
}

const exportingFullBackup = ref(false);
const importingBackup = ref(false);

function triggerJsonDownload(payload: any, filename: string) {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

async function exportFullBackup() {
  if (exportingFullBackup.value) return;
  exportingFullBackup.value = true;
  try {
    const { data } = await backupApi.exportFull();
    triggerJsonDownload(data, `zenlink-full-backup-${new Date().toISOString().slice(0, 10)}.json`);
    const d = data?.data || {};
    const fCount = (data?.files?.uploads?.length || 0) + (data?.files?.imgbed?.length || 0);
    toast.success(
      `完整备份导出成功（书签 ${d.bookmarks?.length || 0}、笔记 ${d.notes?.length || 0}、会话 ${d.ai_conversations?.length || 0}、图床 ${d.image_host_items?.length || 0}、待办 ${d.reminders?.length || 0}、文件 ${fCount}）`
    );
    if (Array.isArray(data?.warnings) && data.warnings.length > 0) {
      toast.warning(data.warnings[0]);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导出完整备份失败');
  } finally {
    exportingFullBackup.value = false;
  }
}

const backupPwdDialogOpen = ref(false);
const backupPwdTitle = ref('');
const backupPwdDesc = ref('');
const backupPwdPlaceholder = ref('');
const backupPwdConfirmText = ref('确认');
const backupPwdMinLen = ref(1);
const backupPwdInput = ref('');
const backupPwdVisible = ref(false);
let backupPwdResolver: ((val: string | null) => void) | null = null;

function promptBackupPassword(opts: {
  title: string;
  desc: string;
  placeholder: string;
  confirmText: string;
  minLen?: number;
}): Promise<string | null> {
  if (backupPwdResolver) {
    backupPwdResolver(null);
    backupPwdResolver = null;
  }
  backupPwdTitle.value = opts.title;
  backupPwdDesc.value = opts.desc;
  backupPwdPlaceholder.value = opts.placeholder;
  backupPwdConfirmText.value = opts.confirmText;
  backupPwdMinLen.value = opts.minLen ?? 1;
  backupPwdInput.value = '';
  backupPwdVisible.value = false;
  backupPwdDialogOpen.value = true;
  return new Promise((resolve) => {
    backupPwdResolver = resolve;
  });
}

function submitBackupPasswordDialog() {
  const val = backupPwdInput.value;
  if (!val) {
    toast.warning('请输入口令');
    return;
  }
  if (val.length < backupPwdMinLen.value) {
    toast.warning(`口令长度至少 ${backupPwdMinLen.value} 位`);
    return;
  }
  const resolver = backupPwdResolver;
  backupPwdResolver = null;
  backupPwdDialogOpen.value = false;
  backupPwdInput.value = '';
  resolver?.(val);
}

function cancelBackupPasswordDialog() {
  const resolver = backupPwdResolver;
  backupPwdResolver = null;
  backupPwdDialogOpen.value = false;
  backupPwdInput.value = '';
  resolver?.(null);
}

watch(backupPwdDialogOpen, (isOpen) => {
  if (!isOpen && backupPwdResolver) {
    const resolver = backupPwdResolver;
    backupPwdResolver = null;
    backupPwdInput.value = '';
    resolver(null);
  }
});

onUnmounted(() => {
  if (backupPwdResolver) {
    const resolver = backupPwdResolver;
    backupPwdResolver = null;
    resolver(null);
  }
});

async function exportEncryptedFullBackup() {
  if (exportingFullBackup.value) return;
  const pwd = await promptBackupPassword({
    title: '端到端加密导出备份',
    desc: '备份文件将采用 AES-256-GCM 加密，还原时需输入同一口令，请妥善保管。',
    placeholder: '请输入至少 6 位加密口令',
    confirmText: '加密导出',
    minLen: 6,
  });
  if (!pwd) return;
  exportingFullBackup.value = true;
  try {
    const { data } = await backupApi.exportEncrypted(pwd);
    triggerJsonDownload(data, `zenlink-encrypted-backup-${new Date().toISOString().slice(0, 10)}.json`);
    toast.success('端到端加密完整备份导出成功（AES-256-GCM），请妥善保管口令');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导出加密备份失败');
  } finally {
    exportingFullBackup.value = false;
  }
}

async function exportBookmarks() {
  try {
    const { data } = await bookmarkApi.exportData();
    triggerJsonDownload(data, `zenlink-bookmarks-${new Date().toISOString().slice(0, 10)}.json`);
    toast.success(`书签导出成功（${data.categories?.length || 0} 个分类、${data.bookmarks?.length || 0} 个书签）`);
  } catch {
    toast.error('导出失败');
  }
}

async function handleImportBookmarks(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (!file || importingBackup.value) return;
  importingBackup.value = true;
  try {
    const text = await file.text();
    let payload: { categories: any[]; bookmarks: any[]; dedupe: boolean };

    if (file.name.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(text);
      if (parsed && (parsed.format === 'zenlink-full-backup' || parsed.format === 'zenlink-encrypted-backup')) {
        let decryptPassword = '';
        if (parsed.format === 'zenlink-encrypted-backup') {
          const inputPwd = await promptBackupPassword({
            title: '解密 ZenLink 备份文件',
            desc: '检测到端到端加密备份文件，请输入导出时设置的解密口令。',
            placeholder: '请输入备份解密口令',
            confirmText: '下一步',
            minLen: 1,
          });
          if (!inputPwd) {
            toast.info('已取消还原加密备份');
            return;
          }
          decryptPassword = inputPwd;
        }
        try {
          await confirmBox(
            '检测到 ZenLink 完整项目备份文件，导入将恢复书签、笔记、AI 会话与配置、图床、待办提醒、代码片段库、系统常规设置及本地附件，并替换当前对应数据（当前管理员账号与密码保持不变）。确定继续还原吗？',
            '确认还原完整项目备份',
            { confirmText: '确认还原' }
          );
        } catch {
          return;
        }
        const { data: restoreRes } = await backupApi.importFull(parsed, decryptPassword || undefined);
        const s = restoreRes.summary;
        toast.success(
          `项目完整还原成功：书签 ${s.bookmarks}、笔记 ${s.notes}、会话 ${s.aiConversations}、图床 ${s.imgbedItems}、待办 ${s.reminders}、文件 ${s.filesRestored}`
        );
        if (Array.isArray(restoreRes.warnings) && restoreRes.warnings.length > 0) {
          toast.warning(restoreRes.warnings[0]);
        }
        await Promise.all([
          siteStore.fetchSettings().catch(() => {}),
          loadStorageSettings(),
        ]);
        emit('bookmarksRestored');
        emit('refresh');
        return;
      }

      if (Array.isArray(parsed)) {
        payload = { categories: [], bookmarks: parsed, dedupe: true };
      } else if (parsed && Array.isArray(parsed.bookmarks)) {
        payload = {
          categories: Array.isArray(parsed.categories) ? parsed.categories : [],
          bookmarks: parsed.bookmarks,
          dedupe: true,
        };
      } else {
        toast.error('JSON 格式不支持：需要为完整项目备份 JSON 或包含 bookmarks 数组');
        return;
      }
    } else {
      const parsedHtml = parseNetscapeBookmarksHtml(text);
      payload = { categories: parsedHtml.categories, bookmarks: parsedHtml.bookmarks, dedupe: true };
    }

    if (!payload.bookmarks.length) {
      toast.warning('文件中未识别到可导入的有效书签');
      return;
    }

    const { data } = await bookmarkApi.importData(payload);
    const parts: string[] = [];
    if (data.categoriesCreated) parts.push(`新建 ${data.categoriesCreated} 个分类`);
    parts.push(`导入 ${data.bookmarksImported || 0} 个书签`);
    if (data.bookmarksDeduplicated) parts.push(`跳过重复 ${data.bookmarksDeduplicated} 个`);
    if (data.bookmarksSkipped) parts.push(`忽略无效 ${data.bookmarksSkipped} 个`);
    toast.success(`导入完成：${parts.join('，')}`);
    emit('bookmarksRestored');
    emit('refresh');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '导入解析失败，请检查文件格式');
  } finally {
    importingBackup.value = false;
    target.value = '';
  }
}

onMounted(() => {
  siteStore.fetchSettings();
});
</script>

<template>
  <div class="space-y-6">
    <!-- 1. 站点信息与外观 -->
    <div class="space-y-4">
      <h3 class="text-xs font-semibold text-foreground m-0">站点信息与外观</h3>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">站点名称</label>
          <Input v-model="siteForm.siteName" placeholder="ZenLink" class="text-xs h-8 bg-background" />
        </div>

        <div class="space-y-1.5">
          <label class="block text-xs font-medium text-foreground">站点描述</label>
          <Input v-model="siteForm.siteDesc" placeholder="简洁高效的个人导航与工作台" class="text-xs h-8 bg-background" />
        </div>
      </div>

      <!-- 网站 Logo -->
      <div class="space-y-1.5">
        <label class="block text-xs font-medium text-foreground">网站 Logo / Favicon</label>
        <div class="flex items-center gap-3 w-full">
          <div class="w-8 h-8 rounded-md bg-muted border border-border flex items-center justify-center flex-shrink-0 overflow-hidden relative group">
            <img v-if="siteForm.siteLogo" :src="siteForm.siteLogo" alt="Logo" class="w-full h-full object-cover" />
            <img v-else src="/favicon.svg" alt="ZenLink Logo" class="w-full h-full object-contain" />
            <Button
              v-if="siteForm.siteLogo"
              variant="ghost"
              size="icon"
              class="absolute inset-0 w-full h-full bg-black/60 text-white rounded-none hover:bg-black/80 hover:text-white opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
              title="清除"
              @click="clearCustomLogo"
            >
              <Trash2 class="h-3.5 w-3.5" />
            </Button>
          </div>

          <div class="flex-1 flex items-center gap-2 min-w-0">
            <Input
              v-model="siteForm.siteLogo"
              placeholder="输入图片 URL 或上传 (PNG/SVG/ICO/JPG)"
              class="flex-1 text-xs h-8 bg-background"
              @input="siteStore.setSiteLogo(siteForm.siteLogo)"
            />
            <Button
              variant="outline"
              size="sm"
              class="h-8 px-2.5 text-xs gap-1 shrink-0 cursor-pointer"
              :disabled="uploadingLogo"
              @click="logoUploadInputRef?.click()"
            >
              <Loader2 v-if="uploadingLogo" class="h-3 w-3 animate-spin text-primary" />
              <Upload v-else class="h-3 w-3 text-muted-foreground" />
              <span>{{ uploadingLogo ? '上传中...' : '上传' }}</span>
            </Button>
            <input ref="logoUploadInputRef" type="file" accept="image/*" hidden @change="handleLogoUpload" />
          </div>
        </div>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 2. 系统数据策略 -->
    <div class="space-y-4">
      <h3 class="text-xs font-semibold text-foreground m-0">系统数据策略</h3>

      <!-- 回收站保留天数 -->
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <label class="text-xs font-medium text-foreground">回收站保留天数</label>
        <div class="flex flex-wrap items-center gap-2">
          <div class="flex items-center gap-1.5">
            <Input
              v-model.number="siteForm.trashRetentionDays"
              type="number"
              min="1"
              max="365"
              class="w-20 h-8 text-xs bg-background"
            />
            <span class="text-xs text-muted-foreground">天</span>
          </div>
          <div class="flex items-center gap-1">
            <Button
              v-for="preset in [7, 30, 90, 365]"
              :key="preset"
              type="button"
              size="sm"
              :variant="Number(siteForm.trashRetentionDays) === preset ? 'secondary' : 'outline'"
              class="h-7 px-2 text-[0.6875rem] cursor-pointer"
              @click="siteForm.trashRetentionDays = preset"
            >
              {{ preset }}天
            </Button>
          </div>
        </div>
      </div>

      <div class="flex justify-end">
        <Button size="sm" class="cursor-pointer" @click="saveSiteSettings">
          <span>保存站点设置</span>
        </Button>
      </div>
    </div>

    <div class="border-t border-border/60" />

    <!-- 4. 附件存储驱动与数据库健康 -->
    <AdminStorageCard ref="storageCardRef" />

    <div class="border-t border-border/60" />

    <!-- 5. 备份与恢复 -->
    <div class="space-y-4">
      <div class="space-y-0.5">
        <h3 class="text-xs font-semibold text-foreground flex items-center gap-1.5 m-0">
          <Download class="size-3.5 text-primary" />
          <span>数据备份与导入</span>
        </h3>
        <p class="text-[0.6875rem] text-muted-foreground m-0">
          支持全站数据打包导出、密码加密导出，以及完整备份 / 书签 JSON / 浏览器 HTML 导入。
        </p>
      </div>

      <div class="flex gap-2 flex-wrap">
        <Button
          size="sm"
          class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
          :disabled="exportingFullBackup"
          @click="exportFullBackup"
        >
          <Download class="h-3.5 w-3.5" />
          <span>{{ exportingFullBackup ? '正在打包...' : '导出完整备份' }}</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
          :disabled="exportingFullBackup"
          @click="exportEncryptedFullBackup"
        >
          <Lock class="h-3.5 w-3.5 text-primary" />
          <span>加密导出</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
          @click="exportBookmarks"
        >
          <Download class="h-3.5 w-3.5" />
          <span>仅导出书签</span>
        </Button>
        <Button
          variant="outline"
          size="sm"
          class="h-8 gap-1.5 text-xs font-medium cursor-pointer"
          :disabled="importingBackup"
          @click="importInputRef?.click()"
        >
          <Upload class="h-3.5 w-3.5" />
          <span>{{ importingBackup ? '正在导入...' : '导入数据' }}</span>
        </Button>
        <input ref="importInputRef" type="file" accept=".json,.html,.htm" hidden @change="handleImportBookmarks" />
      </div>

      <AdminAutoBackupCard />
    </div>

    <!-- 备份加解密口令弹窗（替代原生 window.prompt，避免明文暴露口令） -->
    <Dialog v-model:open="backupPwdDialogOpen">
      <DialogContent class="sm:max-w-sm rounded-2xl">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2 text-sm">
            <Lock class="size-4 text-primary" />
            <span>{{ backupPwdTitle }}</span>
          </DialogTitle>
          <DialogDescription class="text-xs">{{ backupPwdDesc }}</DialogDescription>
        </DialogHeader>
        <form class="space-y-3 pt-1" @submit.prevent="submitBackupPasswordDialog">
          <div class="relative">
            <Input
              v-model="backupPwdInput"
              :type="backupPwdVisible ? 'text' : 'password'"
              :placeholder="backupPwdPlaceholder"
              autocomplete="new-password"
              class="h-9 pr-9 text-xs"
            />
            <button
              type="button"
              class="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
              :title="backupPwdVisible ? '隐藏口令' : '显示口令'"
              @click="backupPwdVisible = !backupPwdVisible"
            >
              <EyeOff v-if="backupPwdVisible" class="size-3.5" />
              <Eye v-else class="size-3.5" />
            </button>
          </div>
          <DialogFooter class="gap-2 sm:gap-0">
            <Button type="button" variant="outline" size="sm" @click="cancelBackupPasswordDialog">取消</Button>
            <Button type="submit" size="sm">{{ backupPwdConfirmText }}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  </div>
</template>
