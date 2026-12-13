<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick, defineAsyncComponent } from 'vue';
import { noteApi, noteCategoryApi, imgbedApi } from '@/api';

const NotesTrashDialog = defineAsyncComponent(() => import('@/components/NotesTrashDialog.vue'));
const NotesRevisionsDialog = defineAsyncComponent(() => import('@/components/NotesRevisionsDialog.vue'));
const NotesTemplatesDialog = defineAsyncComponent(() => import('@/components/NotesTemplatesDialog.vue'));
const NotesGraphDialog = defineAsyncComponent(() => import('@/components/NotesGraphDialog.vue'));
import {
  isE2EECiphertext,
  getUnlockedVaultKey,
  setUnlockedVaultKey,
  deriveVaultKey,
  encryptTextE2EE,
  decryptTextE2EE,
} from '@/utils/e2ee';
import { useAuthStore } from '@/stores/auth';
import { useSiteStore } from '@/stores/site';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { renderMarkdown, handleCodeCopyClick } from '@/utils/markdown';
import { mapIcon } from '@/utils/icon-map';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Card } from '@/components/ui/card';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from '@/components/ui/context-menu';
import {
  Plus,
  Pencil,
  Eye,
  Tag,
  Folder,
  Loader2,
  FileText,
  Share2,
  Copy,
  Trash2,
  Sparkles,
  Sliders,
  Brush,
  Scissors,
  FilePlus,
  BookOpen,
  FileSpreadsheet,
  Languages,
  Quote,
  CheckSquare,
  List,
  Table,
  Link,
  Minus,
  X,
  Paperclip,
  CheckCircle2,
  MoreHorizontal,
  Download,
  ChevronLeft,
  History,
  Link2,
  ImageDown,
  ListTree,
  LayoutTemplate,
  Lock,
  Unlock,
} from 'lucide-vue-next';

const props = defineProps<{
  active?: boolean;
}>();

const emit = defineEmits<{
  stateChange: [state: {
    notes: Note[];
    tags: { name: string; count: number }[];
    categories: { id: number; name: string; count?: number; icon?: string }[];
    selectedTag: string | null;
    selectedCategoryId: number | null;
    selectedNoteId: number | null;
  }];
}>();

const authStore = useAuthStore();
const siteStore = useSiteStore();

const isMobile = ref(typeof window !== 'undefined' ? window.innerWidth < 768 : false);

function onResize() {
  const mobile = window.innerWidth < 768;
  isMobile.value = mobile;
  if (mobile) {
    if (viewMode.value === 'split') {
      viewMode.value = 'edit';
    }
  } else {
    if (viewMode.value === 'edit') {
      viewMode.value = 'split';
    }
  }
}
let resizeRafId = 0;
function onResizeThrottled() {
  if (resizeRafId) return;
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0;
    onResize();
  });
}
onMounted(() => {
  window.addEventListener('resize', onResizeThrottled, { passive: true });
});
onUnmounted(() => {
  if (resizeRafId) {
    cancelAnimationFrame(resizeRafId);
    resizeRafId = 0;
  }
  window.removeEventListener('resize', onResizeThrottled);
});

interface NoteTag {
  name: string;
  count: number;
}

interface Note {
  id: number;
  title: string;
  content: string;
  category_id?: number | null;
  tags?: string[];
  sort_order?: number;
  is_encrypted?: number | boolean;
  created_at: string;
  updated_at: string;
}

interface NoteShareItem {
  id: string;
  note_id: number;
  has_password?: boolean;
  password?: string | null;
  expires_at?: string | null;
  burn_after_reading: number;
  views_count: number;
  created_at: string;
}

interface NoteCategory {
  id: number;
  name: string;
  icon?: string;
  count?: number;
}

const notes = ref<Note[]>([]);
const availableTags = ref<NoteTag[]>([]);
const noteCategories = ref<NoteCategory[]>([]);
const selectedTag = ref<string | null>(null);
const selectedCategoryId = ref<number | null>(null);
const selectedNoteCategoryId = ref<number | null>(null);
const selectedNote = ref<Note | null>(null);
const searchQuery = ref('');
const loading = ref(false);
const showCategoryManageModal = ref(false);
const newCategoryName = ref('');
const isCategoryPopoverVisible = ref(false);

// 视图模式: 默认为沉浸式阅读预览态 'preview'，进入编辑时为 'edit' (移动端) 或 'split' (PC分栏)
const viewMode = ref<'edit' | 'split' | 'preview'>('preview');
const mobileEditTab = ref<'edit' | 'preview'>('edit');

function toggleMobilePreview() {
  mobileEditTab.value = mobileEditTab.value === 'edit' ? 'preview' : 'edit';
  if (mobileEditTab.value === 'edit') {
    nextTick(() => {
      textareaRef.value?.focus();
    });
  }
}

// 编辑器状态
const editTitle = ref('');
const editContent = ref('');
const editTags = ref<string[]>([]);
const newTagInput = ref('');
const isTagInputVisible = ref(false);
const isTagPopoverVisible = ref(false);

const editSource = ref<'list' | 'preview'>('preview');

function startEditing(source: 'list' | 'preview' = 'preview') {
  editSource.value = source;
  viewMode.value = isMobile.value ? 'edit' : 'split';
  mobileEditTab.value = 'edit';
  nextTick(() => {
    if (!isMobile.value || mobileEditTab.value === 'edit') {
      textareaRef.value?.focus();
    }
  });
}

async function finishEditing() {
  if (autoSaveTimer.value) {
    clearTimeout(autoSaveTimer.value);
    autoSaveTimer.value = null;
  }
  await saveNote();
  if (editSource.value === 'list') {
    selectedNote.value = null;
    loadTags();
    loadNotes();
  } else {
    viewMode.value = 'preview';
  }
  mobileEditTab.value = 'edit';
}

const activeScrollSource = ref<'editor' | 'preview'>('editor');
function setScrollSource(src: 'editor' | 'preview') {
  activeScrollSource.value = src;
}
const isAiWorking = ref(false);

const saveStatus = ref<'saved' | 'saving' | 'unsaved'>('saved');
const lastSavedTime = ref<string>('');
const autoSaveTimer = ref<ReturnType<typeof setTimeout> | null>(null);

const textareaRef = ref<HTMLTextAreaElement | null>(null);
const previewWrapperRef = ref<HTMLElement | null>(null);
const noteFileInputRef = ref<HTMLInputElement | null>(null);
const uploadingNoteFile = ref(false);
const showImgViewer = ref(false);


const previewImgUrlList = ref<string[]>([]);




// 分享模态框状态
const showShareModal = ref(false);
const targetNoteForShare = ref<Note | null>(null);
const activeShareTab = ref<'create' | 'history'>('create');
const shareForm = ref({
  password: '',
  expire_hours: 24,
  burn_after_reading: false,
});
const createdShare = ref<{
  id: string;
  url: string;
  password?: string;
  expires_at?: string | null;
  burn_after_reading?: boolean;
} | null>(null);
const creatingShare = ref(false);
const noteShareHistory = ref<NoteShareItem[]>([]);
const loadingHistory = ref(false);

// 全站笔记公开分享总览弹窗（与闪传右上角体验一致）
const showAllSharesDialog = ref(false);
const loadingAllShares = ref(false);
const allNoteShares = ref<
  Array<{
    id: string;
    note_id: number;
    note_title: string;
    has_password: boolean;
    expires_at: string | null;
    burn_after_reading: boolean;
    views_count: number;
    created_at: string;
  }>
>([]);

async function openAllNoteSharesDialog() {
  showGraphDialog.value = false;
  showNoteTrashDialog.value = false;
  showAllSharesDialog.value = true;
  loadingAllShares.value = true;
  try {
    const { data } = await noteApi.getAllShares();
    allNoteShares.value = data?.shares || [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载公开分享列表失败');
  } finally {
    loadingAllShares.value = false;
  }
}

async function copyNoteShareUrl(code: string) {
  const url = `${window.location.origin}/s/${code}`;
  try {
    await navigator.clipboard.writeText(url);
    toast.success('已复制分享链接');
  } catch {
    toast.error('复制失败');
  }
}

async function revokeFromAllShares(code: string, title: string) {
  try {
    await confirmBox(`确定撤销笔记「${title}」的公开分享链接吗？撤销后原链接及附件访问将立即失效。`, '撤销分享');
  } catch {
    return;
  }
  try {
    await noteApi.deleteShare(code);
    allNoteShares.value = allNoteShares.value.filter((s) => s.id !== code);
    toast.success('已撤销公开分享');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '撤销失败');
  }
}

// 拖拽排序状态 (笔记卡片)
const draggedNoteIndex = ref<number | null>(null);
const dragOverNoteIndex = ref<number | null>(null);

// 双栏同步滚动
let isProgrammaticScroll = false;

function onEditorScroll() {
  if (isProgrammaticScroll || viewMode.value !== 'split' || activeScrollSource.value !== 'editor') return;
  const textarea = textareaRef.value;
  const preview = previewWrapperRef.value;
  if (textarea && preview) {
    const maxTextarea = textarea.scrollHeight - textarea.clientHeight;
    const maxPreview = preview.scrollHeight - preview.clientHeight;
    if (maxTextarea > 0 && maxPreview > 0) {
      const ratio = textarea.scrollTop / maxTextarea;
      isProgrammaticScroll = true;
      preview.scrollTop = ratio * maxPreview;
      requestAnimationFrame(() => {
        isProgrammaticScroll = false;
      });
    }
  }
}

function onPreviewScroll() {
  if (isProgrammaticScroll || viewMode.value !== 'split' || activeScrollSource.value !== 'preview') return;
  const textarea = textareaRef.value;
  const preview = previewWrapperRef.value;
  if (textarea && preview) {
    const maxTextarea = textarea.scrollHeight - textarea.clientHeight;
    const maxPreview = preview.scrollHeight - preview.clientHeight;
    if (maxTextarea > 0 && maxPreview > 0) {
      const ratio = preview.scrollTop / maxPreview;
      isProgrammaticScroll = true;
      textarea.scrollTop = ratio * maxTextarea;
      requestAnimationFrame(() => {
        isProgrammaticScroll = false;
      });
    }
  }
}

const filteredNotes = computed(() => {
  let list = notes.value;
  if (selectedCategoryId.value !== null) {
    list = list.filter(n => n.category_id === selectedCategoryId.value);
  }
  if (selectedTag.value) {
    list = list.filter(n => Array.isArray(n.tags) && n.tags.includes(selectedTag.value!));
  }
  if (!searchQuery.value.trim()) return list;
  const q = searchQuery.value.trim().toLowerCase();
  return list.filter(
    n =>
      (n.title && n.title.toLowerCase().includes(q)) ||
      (n.content && n.content.toLowerCase().includes(q)) ||
      (Array.isArray(n.tags) && n.tags.some(t => t.toLowerCase().includes(q)))
  );
});

const noteCategoriesWithCount = computed(() => {
  return noteCategories.value.map(c => {
    const count = notes.value.filter(n => n.category_id === c.id).length;
    return { ...c, count };
  });
});

const currentNoteCategoryName = computed(() => {
  if (!selectedNoteCategoryId.value) return '未分类';
  const found = noteCategories.value.find(c => c.id === selectedNoteCategoryId.value);
  return found ? found.name : '未分类';
});

function getCategoryName(catId?: number | null) {
  if (!catId) return '';
  const found = noteCategories.value.find(c => c.id === catId);
  return found ? found.name : '';
}

function getCategoryIcon(catId?: number | null) {
  if (!catId) return '';
  const found = noteCategories.value.find(c => c.id === catId);
  return found?.icon || '';
}

async function loadCategories() {
  if (!authStore.isLoggedIn) return;
  try {
    const { data } = await noteCategoryApi.getAll();
    noteCategories.value = data.categories || [];
  } catch (e) {
    console.error('loadCategories error', e);
  }
}

async function handleCreateCategory() {
  const name = newCategoryName.value.trim();
  if (!name) return;
  try {
    const { data } = await noteCategoryApi.create({ name });
    noteCategories.value.push(data.category);
    newCategoryName.value = '';
    toast.success('分类创建成功');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '创建分类失败');
  }
}

async function handleDeleteCategory(id: number) {
  try {
    await noteCategoryApi.delete(id);
    noteCategories.value = noteCategories.value.filter(c => c.id !== id);
    if (selectedCategoryId.value === id) selectedCategoryId.value = null;
    if (selectedNoteCategoryId.value === id) {
      selectedNoteCategoryId.value = null;
      saveNote();
    }
    toast.success('分类已删除');
    loadNotes();
  } catch (err: any) {
    toast.error(err.response?.data?.error || '删除分类失败');
  }
}

function filterByCategory(catId: number | null) {
  showGraphDialog.value = false;
  showAllSharesDialog.value = false;
  showNoteTrashDialog.value = false;
  selectedCategoryId.value = catId;
  selectedNote.value = null;
  loadNotes();
}

function setNoteCategory(catId: number | null) {
  selectedNoteCategoryId.value = catId;
  if (selectedNote.value) {
    selectedNote.value.category_id = catId;
  }
  saveNote();
}

function openManageCategories() {
  showCategoryManageModal.value = true;
}

async function loadTags() {
  if (!authStore.isLoggedIn) return;
  try {
    const { data } = await noteApi.getTags();
    availableTags.value = data.tags || [];
  } catch (e) {
    console.error('loadTags error', e);
  }
}

async function loadNotes() {
  if (!authStore.isLoggedIn) return;
  loading.value = true;
  try {
    const params: any = {};
    if (selectedTag.value) params.tag = selectedTag.value;
    if (searchQuery.value.trim()) params.search = searchQuery.value.trim();
    const { data } = await noteApi.getAll(params);
    notes.value = data.notes || [];

    if (selectedNote.value) {
      const refreshed = notes.value.find(n => n.id === selectedNote.value!.id);
      if (refreshed) {
        selectedNote.value = refreshed;
      }
    }
  } catch (e) {
    console.error('loadNotes error', e);
  } finally {
    loading.value = false;
  }
}

function filterByTag(tag: string | null) {
  showGraphDialog.value = false;
  showAllSharesDialog.value = false;
  showNoteTrashDialog.value = false;
  selectedTag.value = tag;
  selectedNote.value = null; // 切换标签回到列表卡片视图
  loadNotes();
}

const noteLockedWaitingVault = ref(false);
const showNoteVaultUnlock = ref(false);
const notePassphraseInput = ref('');
const unlockingNoteKey = ref(false);
const showGraphDialog = ref(false);
let pendingEncryptAfterUnlock = false;
const NOTE_LOCAL_E2EE_SALT = 'WmVuTGlua05vdGVFMkVFU2FsdFYx';

async function decryptSelectedNoteIfNeeded(note: Note) {
  const isEnc = Boolean(note.is_encrypted) || isE2EECiphertext(note.content);
  if (!isEnc) {
    noteLockedWaitingVault.value = false;
    editContent.value = note.content || '';
    return;
  }
  const key = getUnlockedVaultKey();
  if (!key) {
    noteLockedWaitingVault.value = true;
    editContent.value = '';
    return;
  }
  try {
    editContent.value = note.content ? await decryptTextE2EE(note.content, key) : '';
    noteLockedWaitingVault.value = false;
  } catch {
    noteLockedWaitingVault.value = true;
    editContent.value = '';
    toast.error('当前保险箱密钥无法解密此笔记');
  }
}

async function handleToggleNoteEncryption() {
  const cur = selectedNote.value;
  if (!cur) return;
  const currentlyEncrypted = Boolean(cur.is_encrypted) || isE2EECiphertext(cur.content);
  if (currentlyEncrypted) {
    if (noteLockedWaitingVault.value) {
      showNoteVaultUnlock.value = true;
      return;
    }
    try {
      await confirmBox(
        '取消端到端加密后，该笔记将以普通明文保存在数据库中（恢复全文检索、AI 知识库与分享功能）。确定取消加密吗？',
        '取消端到端加密',
        { confirmText: '取消加密' }
      );
    } catch {
      return;
    }
    try {
      await noteApi.update(cur.id, {
        title: editTitle.value || cur.title,
        content: editContent.value,
        isEncrypted: false,
      });
      cur.is_encrypted = 0;
      cur.content = editContent.value;
      const idx = notes.value.findIndex((n) => n.id === cur.id);
      if (idx >= 0) {
        notes.value[idx].is_encrypted = 0;
        notes.value[idx].content = editContent.value;
      }
      toast.success('已取消端到端加密');
    } catch (err: any) {
      toast.error(err?.response?.data?.error || '取消加密失败');
    }
    return;
  }

  const key = getUnlockedVaultKey();
  if (!key) {
    pendingEncryptAfterUnlock = true;
    showNoteVaultUnlock.value = true;
    toast.info('请输入本地加密口令以启用端到端加密');
    return;
  }
  try {
    await confirmBox(
      '开启端到端加密后，正文将在浏览器本地用 AES-256-GCM 加密再存库；历史明文快照与公开分享将被清除，且不会暴露给 MCP 与服务端检索。确定加密此笔记吗？',
      '启用笔记端到端加密',
      { confirmText: '立即加密' }
    );
  } catch {
    return;
  }
  try {
    const cipher = await encryptTextE2EE(editContent.value || '', key);
    await noteApi.update(cur.id, {
      title: editTitle.value || cur.title,
      content: cipher,
      isEncrypted: true,
    });
    cur.is_encrypted = 1;
    cur.content = cipher;
    const idx = notes.value.findIndex((n) => n.id === cur.id);
    if (idx >= 0) {
      notes.value[idx].is_encrypted = 1;
      notes.value[idx].content = cipher;
    }
    toast.success('笔记已端到端加密保护（服务端仅存密文）');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加密失败');
  }
}

async function handleUnlockNotePassphrase() {
  const pwd = notePassphraseInput.value;
  if (!pwd || pwd.length < 4) {
    toast.warning('请输入至少 4 位本地加密口令');
    return;
  }
  unlockingNoteKey.value = true;
  try {
    const key = await deriveVaultKey(pwd, NOTE_LOCAL_E2EE_SALT);
    setUnlockedVaultKey(key);
    notePassphraseInput.value = '';
    showNoteVaultUnlock.value = false;
    await handleVaultUnlockedForNote();
  } catch (err: any) {
    toast.error(err?.message || '口令派生失败');
  } finally {
    unlockingNoteKey.value = false;
  }
}

async function handleVaultUnlockedForNote() {
  if (selectedNote.value) {
    await decryptSelectedNoteIfNeeded(selectedNote.value);
    if (pendingEncryptAfterUnlock) {
      pendingEncryptAfterUnlock = false;
      await handleToggleNoteEncryption();
    }
  }
}

function handleGraphSelectNote(noteId: number) {
  const found = notes.value.find((n) => n.id === noteId) || allNotesIndex.value.find((n) => n.id === noteId);
  if (found) selectNote(found);
}

function selectNote(note: Note) {
  showGraphDialog.value = false;
  showAllSharesDialog.value = false;
  showNoteTrashDialog.value = false;
  if (selectedNote.value && autoSaveTimer.value) {
    clearTimeout(autoSaveTimer.value);
    saveNote();
  }
  selectedNote.value = note;
  editTitle.value = note.title || '';
  selectedNoteCategoryId.value = note.category_id || null;
  editTags.value = Array.isArray(note.tags) ? [...note.tags] : [];
  isTagInputVisible.value = false;
  newTagInput.value = '';
  saveStatus.value = 'saved';
  decryptSelectedNoteIfNeeded(note);

  if (note.updated_at) {
    const d = new Date(note.updated_at.endsWith('Z') ? note.updated_at : note.updated_at + 'Z');
    const h = d.getHours().toString().padStart(2, '0');
    const m = d.getMinutes().toString().padStart(2, '0');
    const s = d.getSeconds().toString().padStart(2, '0');
    lastSavedTime.value = `${h}:${m}:${s}`;
  } else {
    lastSavedTime.value = '';
  }

  // 点击打开笔记默认进入沉浸式阅读预览模式
  viewMode.value = 'preview';
}

// 标签管理
function addTag() {
  const val = newTagInput.value.trim();
  if (val && !editTags.value.includes(val)) {
    editTags.value.push(val);
    saveNote();
    loadTags();
  }
  newTagInput.value = '';
  isTagInputVisible.value = false;
}

function removeTag(tag: string) {
  editTags.value = editTags.value.filter(t => t !== tag);
  saveNote();
  loadTags();
}

// 点击新建：如果存在没有内容的笔记就直接定位，不重复创建空白笔记
async function createNote() {
  showGraphDialog.value = false;
  showAllSharesDialog.value = false;
  showNoteTrashDialog.value = false;
  const existingEmptyNote = notes.value.find(n => {
    const hasNoContent = !n.content || !n.content.trim();
    const isDefaultOrEmptyTitle = !n.title || n.title.trim() === '未命名笔记' || !n.title.trim();
    return hasNoContent && isDefaultOrEmptyTitle;
  });

  if (existingEmptyNote) {
    selectNote(existingEmptyNote);
    startEditing('list');
    toast.info('已定位到未编写的空白笔记');
    return;
  }

  try {
    const { data } = await noteApi.create({
      title: '未命名笔记',
      categoryId: selectedCategoryId.value || undefined,
      tags: selectedTag.value ? [selectedTag.value] : [],
    });
    await loadNotes();
    await loadTags();
    selectNote(data.note);
    startEditing('list');
  } catch {
    toast.error('创建笔记失败');
  }
}

let savePromise: Promise<void> | null = null;

async function saveNote() {
  if (savePromise) return savePromise;
  const currentNote = selectedNote.value;
  if (!currentNote) return;
  const targetId = currentNote.id;

  if (autoSaveTimer.value) {
    clearTimeout(autoSaveTimer.value);
    autoSaveTimer.value = null;
  }

  saveStatus.value = 'saving';

  savePromise = (async () => {
    try {
      if (noteLockedWaitingVault.value) return;
      const updatedTitle = editTitle.value || '未命名笔记';
      let payloadContent = editContent.value;
      const isEnc = Boolean(currentNote.is_encrypted);
      if (isEnc) {
        const key = getUnlockedVaultKey();
        if (!key) {
          noteLockedWaitingVault.value = true;
          toast.warning('保险箱已自动上锁，请解锁后继续保存加密笔记');
          return;
        }
        payloadContent = await encryptTextE2EE(editContent.value || '', key);
      }
      const updatedTags = [...editTags.value];
      const updatedCategoryId = selectedNoteCategoryId.value;

      await noteApi.update(targetId, {
        title: updatedTitle,
        content: payloadContent,
        categoryId: updatedCategoryId,
        tags: updatedTags,
        ...(isEnc ? { isEncrypted: true } : {}),
      });

      const nowIso = new Date().toISOString();
      const idx = notes.value.findIndex(n => n.id === targetId);
      if (idx >= 0) {
        notes.value[idx].title = updatedTitle;
        notes.value[idx].content = payloadContent;
        notes.value[idx].category_id = updatedCategoryId;
        notes.value[idx].tags = updatedTags;
        notes.value[idx].updated_at = nowIso;
      }

      // 如果当前选中的仍然是该笔记，安全同步内存对象及保存时间
      if (selectedNote.value && selectedNote.value.id === targetId) {
        selectedNote.value.title = updatedTitle;
        selectedNote.value.content = payloadContent;
        selectedNote.value.category_id = updatedCategoryId;
        selectedNote.value.tags = updatedTags;
        selectedNote.value.updated_at = nowIso;

        saveStatus.value = 'saved';
        const now = new Date();
        const h = now.getHours().toString().padStart(2, '0');
        const m = now.getMinutes().toString().padStart(2, '0');
        const s = now.getSeconds().toString().padStart(2, '0');
        lastSavedTime.value = `${h}:${m}:${s}`;
      }
    } catch (err) {
      saveStatus.value = 'unsaved';
      console.error('Save note error', err);
    } finally {
      savePromise = null;
    }
  })();

  return savePromise;
}

// 自动保存防抖 (500ms)
watch([editTitle, editContent], () => {
  if (!selectedNote.value) return;
  if (editTitle.value === selectedNote.value.title && editContent.value === selectedNote.value.content) {
    return;
  }
  saveStatus.value = 'unsaved';
  if (autoSaveTimer.value) clearTimeout(autoSaveTimer.value);
  autoSaveTimer.value = setTimeout(saveNote, 500);
});

async function deleteNote(note: Note, e?: Event) {
  e?.stopPropagation();
  try {
    await confirmBox(`确定删除笔记「${note.title}」？删除后不可恢复。`, '确认删除');
    await noteApi.delete(note.id);
    if (selectedNote.value?.id === note.id) {
      selectedNote.value = null;
    }
    await loadNotes();
    await loadTags();
    toast.success('已删除笔记');
  } catch {}
}

// ===== 分享相关逻辑 =====
async function loadNoteShareHistory(noteId: number) {
  loadingHistory.value = true;
  try {
    const { data } = await noteApi.getShares(noteId);
    noteShareHistory.value = data.shares || [];
  } catch {
    noteShareHistory.value = [];
  } finally {
    loadingHistory.value = false;
  }
}

function openShareModal(note?: Note | null, e?: Event) {
  e?.stopPropagation();
  targetNoteForShare.value = note || selectedNote.value;
  if (!targetNoteForShare.value) return;
  shareForm.value = {
    password: '',
    expire_hours: 24,
    burn_after_reading: false,
  };
  createdShare.value = null;
  activeShareTab.value = 'create';
  loadNoteShareHistory(targetNoteForShare.value.id);
  showShareModal.value = true;
}

function generateRandomPassword() {
  const chars = '0123456789';
  let pwd = '';
  for (let i = 0; i < 4; i++) {
    pwd += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  shareForm.value.password = pwd;
}

async function submitCreateShare() {
  if (!targetNoteForShare.value) return;
  creatingShare.value = true;
  try {
    const { data } = await noteApi.createShare(targetNoteForShare.value.id, {
      password: shareForm.value.password ? shareForm.value.password.trim() : undefined,
      expire_hours: Number(shareForm.value.expire_hours),
      burn_after_reading: shareForm.value.burn_after_reading,
    });
    const shareUrl = `${window.location.origin}/share/${data.share.id}`;
    createdShare.value = {
      id: data.share.id,
      url: shareUrl,
      password: data.share.password,
      expires_at: data.share.expires_at,
      burn_after_reading: data.share.burn_after_reading,
    };
    await loadNoteShareHistory(targetNoteForShare.value.id);
    toast.success('笔记分享链接已生成');
  } catch (err: any) {
    toast.error(err.response?.data?.error || '生成分享链接失败');
  } finally {
    creatingShare.value = false;
  }
}

function copyShareLink(withPassword = true) {
  if (!createdShare.value) return;
  let text = `【ZenLink 笔记分享】${targetNoteForShare.value?.title || '未命名笔记'}\n链接：${createdShare.value.url}`;
  if (withPassword && createdShare.value.password) {
    text += `\n提取密码：${createdShare.value.password}`;
  }
  navigator.clipboard.writeText(text).then(() => {
    toast.success('分享链接与密码已复制到剪贴板');
  });
}

function copyHistoryShare(item: NoteShareItem) {
  const url = `${window.location.origin}/share/${item.id}`;
  let text = `【ZenLink 笔记分享】${targetNoteForShare.value?.title || '未命名笔记'}\n链接：${url}`;
  if (item.password) {
    text += `\n提取密码：${item.password}`;
  }
  navigator.clipboard.writeText(text).then(() => {
    toast.success('历史分享链接已复制到剪贴板');
  });
}

async function revokeShare(item: NoteShareItem) {
  try {
    await noteApi.deleteShare(item.id);
    toast.success('已撤销该分享链接');
    if (targetNoteForShare.value) {
      loadNoteShareHistory(targetNoteForShare.value.id);
    }
  } catch {
    toast.error('撤销失败');
  }
}

// ===== 拖拽排序 (笔记卡片) =====
function onNoteDragStart(index: number, e: DragEvent) {
  draggedNoteIndex.value = index;
  if (e.dataTransfer) {
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', String(index));
  }
}

function onNoteDragOver(index: number, e: DragEvent) {
  e.preventDefault();
  if (draggedNoteIndex.value === null || draggedNoteIndex.value === index) return;
  dragOverNoteIndex.value = index;
}

async function onNoteDrop(index: number) {
  if (draggedNoteIndex.value === null || draggedNoteIndex.value === index) {
    draggedNoteIndex.value = null;
    dragOverNoteIndex.value = null;
    return;
  }
  const item = notes.value.splice(draggedNoteIndex.value, 1)[0];
  notes.value.splice(index, 0, item);
  draggedNoteIndex.value = null;
  dragOverNoteIndex.value = null;
  const ids = notes.value.map(n => n.id);
  try {
    await noteApi.reorder(ids);
  } catch {
    toast.error('笔记排序保存失败');
  }
}

function onNoteDragEnd() {
  draggedNoteIndex.value = null;
  dragOverNoteIndex.value = null;
}

// ==================== 快捷插入与排版支持 ====================
function insertWrap(prefix: string, suffix: string, defaultText = '文本') {
  const textarea = textareaRef.value;
  if (!textarea) return;

  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const oldText = editContent.value;
  const selected = oldText.substring(start, end);

  const replacement = selected ? `${prefix}${selected}${suffix}` : `${prefix}${defaultText}${suffix}`;
  editContent.value = oldText.substring(0, start) + replacement + oldText.substring(end);

  nextTick(() => {
    textarea.focus();
    if (!selected) {
      textarea.setSelectionRange(start + prefix.length, start + prefix.length + defaultText.length);
    } else {
      textarea.setSelectionRange(start + prefix.length, end + prefix.length);
    }
  });
}

function insertHeading(level: string) {
  const textarea = textareaRef.value;
  if (!textarea) return;

  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const oldText = editContent.value;

  const lineStart = oldText.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = oldText.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? oldText.length : lineEndIdx;

  const block = oldText.substring(lineStart, lineEnd);
  const lines = block.split('\n');

  const lvl = parseInt(level, 10);
  const prefix = lvl > 0 ? '#'.repeat(lvl) + ' ' : '';

  let hasEmptyLine = false;
  const newLines = lines.map(l => {
    const clean = l.replace(/^#+\s*/, '');
    if (!clean && lvl > 0) {
      hasEmptyLine = true;
      return `${prefix}标题`;
    }
    return prefix + clean;
  });

  const replacement = newLines.join('\n');
  editContent.value = oldText.substring(0, lineStart) + replacement + oldText.substring(lineEnd);

  nextTick(() => {
    textarea.focus();
    if (hasEmptyLine && lines.length === 1) {
      const selectStart = lineStart + prefix.length;
      textarea.setSelectionRange(selectStart, selectStart + 2);
    } else if (start === end) {
      const delta = replacement.length - block.length;
      const targetPos = Math.max(lineStart, start + delta);
      textarea.setSelectionRange(targetPos, targetPos);
    } else {
      textarea.setSelectionRange(lineStart, lineStart + replacement.length);
    }
  });
}

function insertBlockPrefix(prefix: string) {
  const textarea = textareaRef.value;
  if (!textarea) return;

  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const oldText = editContent.value;

  const lineStart = oldText.lastIndexOf('\n', start - 1) + 1;
  const lineEndIdx = oldText.indexOf('\n', end);
  const lineEnd = lineEndIdx === -1 ? oldText.length : lineEndIdx;

  const block = oldText.substring(lineStart, lineEnd);
  const lines = block.split('\n');

  const allPrefixed = lines.every(l => l.startsWith(prefix));
  let newLines: string[];
  if (allPrefixed) {
    newLines = lines.map(l => l.slice(prefix.length));
  } else {
    newLines = lines.map((l, idx) => {
      if (prefix.startsWith('#')) {
        return `${prefix}${l.replace(/^#+\s*/, '')}`;
      }
      if (prefix === '1. ') {
        return `${idx + 1}. ${l.replace(/^(\d+\.|\-|\*)\s*/, '')}`;
      }
      return `${prefix}${l.replace(/^(\-|\*|\d+\.)\s*/, '')}`;
    });
  }

  const replacement = newLines.join('\n');
  editContent.value = oldText.substring(0, lineStart) + replacement + oldText.substring(lineEnd);

  nextTick(() => {
    textarea.focus();
    if (start === end) {
      const delta = replacement.length - block.length;
      const targetPos = Math.max(lineStart, start + delta);
      textarea.setSelectionRange(targetPos, targetPos);
    } else {
      textarea.setSelectionRange(lineStart, lineStart + replacement.length);
    }
  });
}

function insertTable() {
  const tableTpl = '\n| 标题 1 | 标题 2 | 标题 3 |\n| --- | --- | --- |\n| 内容 1 | 内容 2 | 内容 3 |\n';
  insertWrap(tableTpl, '', '');
}

function insertLink() {
  const textarea = textareaRef.value;
  if (!textarea) return;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const selected = editContent.value.substring(start, end);
  if (selected) {
    insertWrap('[', '](https://)', selected);
  } else {
    insertWrap('[链接文本](https://', ')', 'example.com');
  }
}

function clearFormatting() {
  const textarea = textareaRef.value;
  if (!textarea) return;
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const oldText = editContent.value;
  const selected = oldText.substring(start, end);
  if (!selected) {
    toast.info('请先选中需要清除格式的文本');
    return;
  }
  const clean = selected.replace(/[#*`~_>\-\[\]()|!]/g, '').trim();
  editContent.value = oldText.substring(0, start) + clean + oldText.substring(end);
  nextTick(() => {
    textarea.focus();
    textarea.setSelectionRange(start, start + clean.length);
  });
  toast.success('已清除选中文字格式');
}

function undoText() {
  document.execCommand('undo');
}

function redoText() {
  document.execCommand('redo');
}

// 键盘快捷键 (Ctrl+B/I/S, Tab, Enter智能列表)
function handleTextareaKeyDown(e: KeyboardEvent) {
  const textarea = textareaRef.value;
  if (!textarea) return;

  if (e.ctrlKey || e.metaKey) {
    if (e.key === 'b' || e.key === 'B') {
      e.preventDefault();
      insertWrap('**', '**', '加粗文本');
      return;
    }
    if (e.key === 'i' || e.key === 'I') {
      e.preventDefault();
      insertWrap('*', '*', '斜体文本');
      return;
    }
    if (e.key === 's' || e.key === 'S') {
      e.preventDefault();
      saveNote();
      toast.success('笔记已保存');
      return;
    }
  }

  if (e.key === 'Tab') {
    e.preventDefault();
    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const oldText = editContent.value;

    if (e.shiftKey) {
      const lineStart = oldText.lastIndexOf('\n', start - 1) + 1;
      if (oldText.substring(lineStart, lineStart + 2) === '  ') {
        editContent.value = oldText.substring(0, lineStart) + oldText.substring(lineStart + 2);
        nextTick(() => {
          textarea.setSelectionRange(Math.max(lineStart, start - 2), Math.max(lineStart, end - 2));
        });
      }
    } else {
      editContent.value = oldText.substring(0, start) + '  ' + oldText.substring(end);
      nextTick(() => {
        textarea.setSelectionRange(start + 2, start + 2);
      });
    }
    return;
  }

  if (e.key === 'Enter') {
    const start = textarea.selectionStart;
    const oldText = editContent.value;
    const lineStart = oldText.lastIndexOf('\n', start - 1) + 1;
    const currentLine = oldText.substring(lineStart, start);

    const taskMatch = currentLine.match(/^(\s*-\s*\[[\sxX]\]\s+)/);
    if (taskMatch) {
      e.preventDefault();
      if (currentLine.trim() === '- [ ]' || currentLine.trim() === '- [x]') {
        editContent.value = oldText.substring(0, lineStart) + oldText.substring(start);
        nextTick(() => {
          textarea.setSelectionRange(lineStart, lineStart);
        });
      } else {
        const nextTask = '\n- [ ] ';
        editContent.value = oldText.substring(0, start) + nextTask + oldText.substring(start);
        nextTick(() => {
          textarea.setSelectionRange(start + nextTask.length, start + nextTask.length);
        });
      }
      return;
    }

    const listMatch = currentLine.match(/^(\s*(\-|\*)\s+)/);
    if (listMatch) {
      e.preventDefault();
      if (currentLine.trim() === '-' || currentLine.trim() === '*') {
        editContent.value = oldText.substring(0, lineStart) + oldText.substring(start);
        nextTick(() => {
          textarea.setSelectionRange(lineStart, lineStart);
        });
      } else {
        const nextList = '\n' + listMatch[1];
        editContent.value = oldText.substring(0, start) + nextList + oldText.substring(start);
        nextTick(() => {
          textarea.setSelectionRange(start + nextList.length, start + nextList.length);
        });
      }
      return;
    }

    const numMatch = currentLine.match(/^(\s*(\d+)\.\s+)/);
    if (numMatch) {
      e.preventDefault();
      const num = parseInt(numMatch[2], 10);
      if (currentLine.trim() === `${num}.`) {
        editContent.value = oldText.substring(0, lineStart) + oldText.substring(start);
        nextTick(() => {
          textarea.setSelectionRange(lineStart, lineStart);
        });
      } else {
        const nextNum = `\n${num + 1}. `;
        editContent.value = oldText.substring(0, start) + nextNum + oldText.substring(start);
        nextTick(() => {
          textarea.setSelectionRange(start + nextNum.length, start + nextNum.length);
        });
      }
      return;
    }
  }
}

// 格式化文件大小
function formatFileSize(bytes?: number | null): string {
  if (!bytes) return "0 B";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return (bytes / Math.pow(k, i)).toFixed(1) + " " + sizes[i];
}

// 粘贴上传支持：图片或任意文件精准插入到当前光标所在位置
async function handleNotesPaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items;
  if (!items) return;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        await uploadFileToNotes(file);
        return;
      }
    }
  }
}

function triggerNoteFileUpload() {
  noteFileInputRef.value?.click();
}

async function onNoteFileChange(e: Event) {
  const target = e.target as HTMLInputElement;
  const files = target.files;
  if (files && files.length > 0) {
    for (let i = 0; i < files.length; i++) {
      await uploadFileToNotes(files[i]);
    }
    target.value = "";
  }
}

// 精准插入光标处
async function uploadFileToNotes(file: File) {
  uploadingNoteFile.value = true;
  const textarea = textareaRef.value;
  const insertStart = textarea ? textarea.selectionStart : editContent.value.length;
  const insertEnd = textarea ? textarea.selectionEnd : editContent.value.length;

  try {
    const { data } = await noteApi.uploadAttachment(file);
    const fileInfo = data.file;
    const isImage = file.type.startsWith("image/") || fileInfo?.isImage;
    const fileName = file.name || "附件";
    const previewUrl = fileInfo?.url || ("/api/notes/raw/" + fileInfo?.path);
    const downloadUrl = fileInfo?.downloadUrl || previewUrl;

    let markdownSnippet = "";
    if (isImage) {
      markdownSnippet = "\n\n![" + fileName + "](" + previewUrl + ")\n\n";
    } else {
      const sizeTag = formatFileSize(file.size);
      markdownSnippet = "\n\n[📎 下载附件: " + fileName + " (" + sizeTag + ")](" + downloadUrl + ")\n\n";
    }

    const oldText = editContent.value;
    editContent.value = oldText.substring(0, insertStart) + markdownSnippet + oldText.substring(insertEnd);

    nextTick(() => {
      if (textarea) {
        textarea.focus();
        const nextPos = insertStart + markdownSnippet.length;
        textarea.setSelectionRange(nextPos, nextPos);
      }
    });

    toast.success((isImage ? "图片" : "附件") + "「" + fileName + "」已插入当前光标处");
    saveNote();
  } catch (err: any) {
    toast.error(err.response?.data?.error || "上传失败，请检查存储配置");
  } finally {
    uploadingNoteFile.value = false;
  }
}

// 预览区交互：支持点击 [[双链]]、图片全屏大图预览、点击附件下载、点击复选框勾选、复制代码
function handlePreviewClick(e: MouseEvent) {
  if (handleCodeCopyClick(e)) return;
  const target = e.target as HTMLElement;

  // 0. 点击 [[笔记标题]] 站内双链 -> 跳转到对应笔记
  const wikiBtn = target?.closest?.('[data-wikilink]') as HTMLElement | null;
  if (wikiBtn) {
    e.preventDefault();
    e.stopPropagation();
    const targetTitle = (wikiBtn.getAttribute('data-wikilink') || '').trim();
    if (targetTitle) {
      openWikiLink(targetTitle);
    }
    return;
  }

  // 1. 点击图片 -> 全屏大图灯箱预览
  if (target && target.tagName === "IMG") {
    e.preventDefault();
    e.stopPropagation();
    const src = target.getAttribute("src");
    if (src) {
      previewImgUrlList.value = [src];
      showImgViewer.value = true;
      return;
    }
  }

  // 2. 点击附件链接 -> 下载附件文件
  const link = target.closest("a");
  if (link) {
    const href = link.getAttribute("href");
    if (href && (href.includes("/notes/download/") || href.includes("/notes/raw/") || href.startsWith("/api/") || href.startsWith("blob:"))) {
      e.preventDefault();
      e.stopPropagation();
      const a = document.createElement("a");
      a.href = href;
      a.download = link.textContent?.replace(/[📎\[\]]/g, "").trim() || "attachment";
      a.target = "_blank";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      toast.success("正在下载附件...");
      return;
    }
  }

  // 3. 点击交互式清单复选框
  if (target && target.tagName === "INPUT" && target.getAttribute("type") === "checkbox") {
    const isChecked = (target as HTMLInputElement).checked;
    const taskItem = target.closest("li");
    if (!taskItem) return;
    const textContent = taskItem.textContent?.trim() || "";
    if (!textContent) return;

    const oldText = editContent.value;
    const escapedText = textContent.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp("- \\[([ xX])\\]\\s*" + escapedText, "m");
    const match = oldText.match(regex);
    if (match) {
      const nextBox = isChecked ? "- [x] " : "- [ ] ";
      editContent.value = oldText.replace(regex, nextBox + textContent);
      saveNote();
    }
  }
}

// ==================== AI 智能写作协同引擎 ====================
const showAiPromptDialog = ref(false);
const customAiPrompt = ref('');
let aiAbortController: AbortController | null = null;

function handleAiCommand(cmd: string) {
  if (cmd === 'title_and_tags') {
    generateAiTitleAndTags();
  } else if (cmd === 'custom') {
    customAiPrompt.value = '';
    showAiPromptDialog.value = true;
  } else {
    runAiAction(cmd);
  }
}

async function runAiAction(action: string, customInstruction = '') {
  const textarea = textareaRef.value;
  if (!textarea) return;

  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  const selectedText = editContent.value.substring(start, end).trim();
  const contextText = selectedText || editContent.value.trim();

  if (!contextText && action !== 'continue') {
    toast.warning('请先输入或选择笔记内容');
    return;
  }

  isAiWorking.value = true;
  aiAbortController = new AbortController();

  try {
    let authToken = '';
    try {
      authToken = localStorage.getItem('zenlink_token') || '';
    } catch {}
    const reqHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) reqHeaders.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/ai/writing-assistant', {
      method: 'POST',
      signal: aiAbortController.signal,
      headers: reqHeaders,
      body: JSON.stringify({
        action,
        content: contextText,
        instruction: customInstruction,
      }),
    });

    if (!res.ok) {
      let errMsg = `AI 协同请求失败 (${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error) errMsg = errJson.error;
      } catch {}
      toast.error(errMsg);
      return;
    }

    const reader = res.body?.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let fullGenerated = '';

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') break;
          try {
            const parsed = JSON.parse(dataStr);
            if (parsed.error) {
              toast.error(parsed.error);
            }
            if (parsed.text) {
              fullGenerated += parsed.text;
            }
          } catch {}
        }
      }
    }

    if (fullGenerated) {
      if (selectedText) {
        editContent.value = editContent.value.substring(0, start) + fullGenerated + editContent.value.substring(end);
      } else {
        editContent.value = editContent.value + (editContent.value ? '\n\n' : '') + fullGenerated;
      }
      toast.success('AI 写作协同完成');
    }
  } catch (err: any) {
    if (err.name !== 'AbortError') {
      toast.error('AI 协同响应失败');
    }
  } finally {
    isAiWorking.value = false;
  }
}

// AI 智能同时提炼标题和标签
async function generateAiTitleAndTags() {
  if (!selectedNote.value || isAiWorking.value) return;
  const noteText = (editTitle.value + '\n\n' + editContent.value).trim();
  if (!noteText) {
    toast.warning('请先撰写笔记正文');
    return;
  }

  isAiWorking.value = true;
  aiAbortController = new AbortController();
  try {
    let authToken = '';
    try {
      authToken = localStorage.getItem('zenlink_token') || '';
    } catch {}
    const reqHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) reqHeaders.Authorization = `Bearer ${authToken}`;
    const res = await fetch('/api/ai/writing-assistant', {
      method: 'POST',
      signal: aiAbortController.signal,
      headers: reqHeaders,
      body: JSON.stringify({
        action: 'title_and_tags',
        content: noteText.slice(0, 1500),
      }),
    });
    if (!res.ok) {
      let errMsg = `AI 提炼失败 (${res.status})`;
      try {
        const errJson = await res.json();
        if (errJson?.error) errMsg = errJson.error;
      } catch {}
      toast.error(errMsg);
      return;
    }

    const reader = res.body?.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let resultText = '';

    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (dataStr === '[DONE]') break;
          try {
            const parsed = JSON.parse(dataStr);
            if (parsed.text) resultText += parsed.text;
          } catch {}
        }
      }
    }

    try {
      const cleaned = resultText.replace(/\`\`\`json|\`\`\`/g, '').trim();
      const data = JSON.parse(cleaned);
      if (data.title) {
        editTitle.value = data.title.replace(/^["'《]+|["'》]+$/g, '').trim();
      }
      if (Array.isArray(data.tags) && data.tags.length > 0) {
        const set = new Set([...editTags.value, ...data.tags]);
        editTags.value = Array.from(set);
      }
      saveNote();
      loadTags();
      toast.success(`AI 已生成标题「${data.title || editTitle.value}」与标签`);
    } catch {
      if (resultText) {
        editTitle.value = resultText.replace(/^["'《]+|["'》]+$/g, '').slice(0, 30).trim();
        saveNote();
        toast.success('AI 已生成标题');
      }
    }
  } catch (err) {
    console.error('generateAiTitleAndTags error', err);
    toast.error('AI 生成标题和标签失败');
  } finally {
    isAiWorking.value = false;
  }
}

// 统计
const noteStats = computed(() => {
  const c = editContent.value || '';
  const chars = c.length;
  const words = c.trim() ? (c.match(/[\w\d]+|[\u4e00-\u9fa5]/g) || []).length : 0;
  const readMinutes = Math.max(1, Math.ceil(words / 320));
  return { chars, words, readMinutes };
});

function formatDate(iso?: string) {
  if (!iso) return '';
  const d = new Date(iso.endsWith('Z') ? iso : iso + 'Z');
  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));
  if (diffMins < 1) return '刚刚';
  if (diffMins < 60) return `${diffMins} 分钟前`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours} 小时前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function getPreview(content?: string) {
  if (!content) return '无内容';
  if (isE2EECiphertext(content)) return '🔒 端到端加密笔记（点击解锁查看）';
  return content
    .replace(/[#*`~_>\-\[\]()|!]/g, '')
    .slice(0, 140)
    .trim() || '无内容';
}

function copyNoteContent(content?: string, e?: Event) {
  e?.stopPropagation();
  if (!content) {
    toast.info('暂无内容可复制');
    return;
  }
  navigator.clipboard.writeText(content).then(() => {
    toast.success('笔记 Markdown 内容已复制至剪贴板');
  });
}

const notesSidebarSignature = computed(() =>
  noteCategoriesWithCount.value.map((c: any) => `${c.id}:${c.name}:${c.count ?? 0}`).join('|') +
  '::' +
  availableTags.value.map((t: any) => `${t.name}:${t.count}`).join('|') +
  '::' +
  notes.value.length
);

watch(
  [notesSidebarSignature, selectedTag, selectedCategoryId, () => selectedNote.value?.id ?? null],
  () => {
    emit('stateChange', {
      notes: notes.value,
      tags: availableTags.value,
      categories: noteCategoriesWithCount.value,
      selectedTag: selectedTag.value,
      selectedCategoryId: selectedCategoryId.value,
      selectedNoteId: selectedNote.value?.id || null,
    });
  },
  { immediate: true }
);

function setSearchQuery(q: string) {
  searchQuery.value = q || '';
  if (q && q.trim()) {
    selectedNote.value = null;
  }
}

defineExpose({
  setSearchQuery,
  searchQuery,
  exportMarkdownFile,
  exportHtmlFile,
  createNote,
  selectNote,
  startEditing,
  finishEditing,
  selectNoteById(id: number) {
    const found = notes.value.find((n) => n.id === id);
    if (found) selectNote(found);
  },
  filterByTag,
  filterByCategory,
  openManageCategories,
  openGraphDialog: () => {
    showAllSharesDialog.value = false;
    showNoteTrashDialog.value = false;
    refreshAllNotesIndex();
    showGraphDialog.value = true;
  },
  openAllNoteSharesDialog,
  openNoteTrash,
  deleteNote,
  loadNotes,
  loadTags,
  loadCategories,
});

function exportMarkdownFile() {
  if (!selectedNote.value) return;
  const blob = new Blob([editContent.value], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${editTitle.value || '未命名笔记'}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast.success('Markdown 文件导出成功');
}

function escapeHtmlTitle(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function exportHtmlFile() {
  if (!selectedNote.value) return;
  const safeTitle = escapeHtmlTitle(editTitle.value || '未命名笔记');
  const htmlBody = renderMarkdown(editContent.value);
  const fullHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>${safeTitle}</title>
<style>
body { max-width: 800px; margin: 40px auto; padding: 0 20px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.7; color: #333; }
pre { background: #f6f8fa; padding: 12px; border-radius: 6px; overflow-x: auto; }
blockquote { border-left: 4px solid #18181b; margin: 0; padding-left: 12px; color: #666; }
table { border-collapse: collapse; width: 100%; }
th, td { border: 1px solid #ddd; padding: 8px 12px; }
</style>
</head>
<body>
<h1>${safeTitle}</h1>
${htmlBody}
</body>
</html>`;
  const blob = new Blob([fullHtml], { type: 'text/html;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${editTitle.value || '未命名笔记'}.html`;
  a.click();
  URL.revokeObjectURL(a.href);
  toast.success('HTML 网页文件导出成功');
}

// ==========================================
// 站内双链 [[笔记标题]] + 反向链接
// ==========================================
const allNotesIndex = ref<Note[]>([]);
const showWikiLinkPopover = ref(false);
const wikiLinkQuery = ref('');

async function refreshAllNotesIndex() {
  if (!authStore.isLoggedIn) return;
  try {
    const res = await noteApi.getAll({});
    allNotesIndex.value = res.data.notes || [];
  } catch {
    // 忽略索引拉取失败，回退至当前列表
  }
}

const filteredWikiLinkNotes = computed(() => {
  const source = allNotesIndex.value.length > 0 ? allNotesIndex.value : notes.value;
  const q = wikiLinkQuery.value.trim().toLowerCase();
  const currentId = selectedNote.value?.id;
  return source
    .filter((n) => n.id !== currentId && (n.title || '').trim().length > 0)
    .filter((n) => !q || (n.title || '').toLowerCase().includes(q))
    .slice(0, 30);
});

const backlinks = computed(() => {
  const cur = selectedNote.value;
  const title = (editTitle.value || cur?.title || '').trim().toLowerCase();
  if (!cur || !title) return [];
  const needle = `[[${title}]]`;
  const source = allNotesIndex.value.length > 0 ? allNotesIndex.value : notes.value;
  return source.filter(
    (n) => n.id !== cur.id && (n.content || '').toLowerCase().includes(needle)
  );
});

function renderNoteHtml(raw: string): string {
  const html = renderMarkdown(raw || '');
  // 仅替换非 <pre>/<code>/HTML 标签外的纯文本片段中的 [[笔记标题]]，防止破坏代码或属性
  const parts = html.split(/(<pre\b[\s\S]*?<\/pre>|<code\b[\s\S]*?<\/code>|<[^>]+>)/gi);
  for (let i = 0; i < parts.length; i += 2) {
    parts[i] = parts[i].replace(/\[\[([^\]\n<>]{1,120})\]\]/g, (_match, rawTitle: string) => {
      const cleanTitle = rawTitle.trim();
      if (!cleanTitle) return _match;
      const safeAttr = cleanTitle.replace(/"/g, '&quot;').replace(/'/g, '&#39;');
      return `<button type="button" class="zenlink-wikilink inline-flex items-center gap-0.5 px-1.5 py-0.5 mx-0.5 rounded bg-primary/10 text-primary hover:bg-primary/20 text-[0.9em] font-medium cursor-pointer border-0 align-baseline transition-colors" data-wikilink="${safeAttr}">[[${cleanTitle}]]</button>`;
    });
  }
  return parts.join('');
}

async function openWikiLink(targetTitle: string) {
  const lower = targetTitle.trim().toLowerCase();
  if (!lower) return;
  const findIn = (list: Note[]) =>
    list.find((n) => (n.title || '').trim().toLowerCase() === lower);

  let matched = findIn(notes.value) || findIn(allNotesIndex.value);
  if (!matched) {
    await refreshAllNotesIndex();
    matched = findIn(allNotesIndex.value);
  }
  if (matched) {
    selectNote(matched);
    toast.success(`已跳转至「${matched.title}」`);
  } else {
    toast.error(`未找到标题为「${targetTitle}」的笔记`);
  }
}

function insertWikiLink(title: string) {
  const snippet = `[[${title}]]`;
  const textarea = textareaRef.value;
  if (textarea) {
    const start = textarea.selectionStart ?? editContent.value.length;
    const end = textarea.selectionEnd ?? editContent.value.length;
    editContent.value =
      editContent.value.slice(0, start) + snippet + editContent.value.slice(end);
    nextTick(() => {
      textarea.focus();
      const nextPos = start + snippet.length;
      textarea.setSelectionRange(nextPos, nextPos);
    });
  } else {
    editContent.value = editContent.value ? `${editContent.value} ${snippet}` : snippet;
  }
  showWikiLinkPopover.value = false;
  wikiLinkQuery.value = '';
  saveNote();
}

// ==========================================
// 长文大纲目录（TOC）与外链图片一键转存自有图床
// ==========================================
interface NoteTocItem {
  index: number;
  level: 1 | 2 | 3;
  text: string;
}

const previewBodyRef = ref<HTMLElement | null>(null);
const tocOpen = ref(true);
const mobileTocPopoverOpen = ref(false);
const activeTocIndex = ref<number>(0);
const transferringImages = ref(false);

// 长笔记编辑分栏预览 120ms 轻防抖：切换笔记时立即刷新，连续输入时不卡主线程
const debouncedPreviewContent = ref('');
let previewDebounceTimer: ReturnType<typeof setTimeout> | null = null;
watch(
  () => selectedNote.value?.id,
  () => {
    if (previewDebounceTimer) {
      clearTimeout(previewDebounceTimer);
      previewDebounceTimer = null;
    }
    debouncedPreviewContent.value = editContent.value || '';
  },
  { immediate: true }
);
watch(editContent, (val) => {
  if (previewDebounceTimer) clearTimeout(previewDebounceTimer);
  if ((val || '').length < 1500) {
    debouncedPreviewContent.value = val || '';
    return;
  }
  previewDebounceTimer = setTimeout(() => {
    previewDebounceTimer = null;
    debouncedPreviewContent.value = editContent.value || '';
  }, 120);
});
const renderedPreviewHtml = computed(() => renderNoteHtml(debouncedPreviewContent.value));

const tocItems = computed<NoteTocItem[]>(() => {
  const md = debouncedPreviewContent.value || '';
  if (!md.trim()) return [];
  const lines = md.split(/\r?\n/);
  const list: NoteTocItem[] = [];
  let inFence = false;
  let fenceChar = '';
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      continue;
    }
    if (inFence) continue;
    const hMatch = rawLine.match(/^(#{1,3})\s+(.+?)\s*#*\s*$/);
    if (hMatch) {
      const level = hMatch[1].length as 1 | 2 | 3;
      const cleanText = hMatch[2]
        .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*_~]/g, '')
        .trim();
      if (cleanText) {
        list.push({ index: list.length, level, text: cleanText });
      }
    }
  }
  return list;
});

function scrollToHeading(index: number) {
  activeTocIndex.value = index;
  mobileTocPopoverOpen.value = false;
  const container = previewBodyRef.value;
  if (!container) return;
  const headings = container.querySelectorAll('h1, h2, h3');
  const target = headings[index] as HTMLElement | undefined;
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function extractExternalMarkdownImages(md: string): string[] {
  if (!md) return [];
  const origin = typeof window !== 'undefined' ? window.location.origin.toLowerCase() : '';
  const re = /!\[[^\]]*\]\((https?:\/\/[^)\s]+)(?:\s+"[^"]*")?\)/gi;
  const seen = new Set<string>();
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(md)) !== null) {
    const rawUrl = m[1];
    if (!rawUrl || seen.has(rawUrl)) continue;
    try {
      const parsed = new URL(rawUrl);
      if (
        origin &&
        parsed.origin.toLowerCase() === origin &&
        (parsed.pathname.startsWith('/api/imgbed/') || parsed.pathname.startsWith('/api/notes/raw/'))
      ) {
        continue;
      }
      seen.add(rawUrl);
      out.push(rawUrl);
    } catch {}
  }
  return out.slice(0, 20);
}

async function handleTransferNoteImages() {
  if (transferringImages.value) return;
  const urls = extractExternalMarkdownImages(editContent.value || '');
  if (urls.length === 0) {
    toast.info('当前笔记中没有需要转存的外链图片');
    return;
  }
  transferringImages.value = true;
  try {
    const { data } = await imgbedApi.transferUrls({ urls });
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    let nextContent = editContent.value;
    let replaced = 0;
    for (const item of data.results || []) {
      if (item.success && item.failoverUrl) {
        const fullUrl = /^https?:\/\//i.test(item.failoverUrl)
          ? item.failoverUrl
          : `${origin}${item.failoverUrl}`;
        nextContent = nextContent.split(item.originalUrl).join(fullUrl);
        replaced++;
      }
    }
    if (replaced > 0) {
      editContent.value = nextContent;
      await saveNote();
      toast.success(`已将 ${replaced}/${urls.length} 张外链图转存至自有图床`);
    } else {
      const firstErr = (data.results || []).find((r) => r.error)?.error;
      toast.error(`外链图转存失败：${firstErr || '目标站点拒绝访问'}`);
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '外链图转存失败');
  } finally {
    transferringImages.value = false;
  }
}

// ==========================================
// 笔记 30 天回收站 & 历史版本快照（按需异步子组件）
// ==========================================
const showNoteTrashDialog = ref(false);
const showRevisionsDialog = ref(false);
const showTemplatesDialog = ref(false);

function handleTemplateNoteCreated(newNote: any) {
  loadTags();
  loadNotes();
  refreshAllNotesIndex();
  if (newNote) {
    selectNote(newNote);
    startEditing('preview');
  }
}

async function handleApplyTemplateToEditor(payload: { title: string; content: string; tags: string[] }) {
  if (!selectedNote.value) return;
  const curTitle = editTitle.value.trim();
  if (!curTitle || curTitle === '未命名笔记' || curTitle === '无标题笔记') {
    editTitle.value = payload.title;
  }
  const curContent = editContent.value.trim();
  editContent.value = curContent ? `${editContent.value.trimEnd()}\n\n${payload.content}` : payload.content;
  if (Array.isArray(payload.tags) && payload.tags.length > 0) {
    editTags.value = Array.from(new Set([...editTags.value, ...payload.tags]));
  }
  await saveNote();
}

function handleExternalNotesUpdated() {
  if (!authStore.isLoggedIn) return;
  loadTags();
  loadNotes();
  refreshAllNotesIndex();
}

function openNoteTrash() {
  showGraphDialog.value = false;
  showAllSharesDialog.value = false;
  showNoteTrashDialog.value = true;
}

function handleNoteTrashRestored() {
  loadTags();
  loadNotes();
  refreshAllNotesIndex();
}

function openRevisionsDialog() {
  if (!selectedNote.value) return;
  showRevisionsDialog.value = true;
}

function handleRevisionRestored(updated: any) {
  if (updated && selectedNote.value) {
    selectedNote.value = { ...selectedNote.value, ...updated };
    editTitle.value = updated.title || '';
    editContent.value = updated.content || '';
    saveStatus.value = 'saved';
  }
  loadNotes();
  refreshAllNotesIndex();
}

watch(
  () => selectedNote.value?.id,
  (id) => {
    if (id && allNotesIndex.value.length === 0) {
      refreshAllNotesIndex();
    }
  }
);

function handleNoteShortcuts(e: KeyboardEvent) {
  if (!props.active || !selectedNote.value) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && viewMode.value === 'edit') {
    e.preventDefault();
    saveNote().then(() => toast.success('笔记已保存'));
  } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'e' && viewMode.value === 'preview' && !noteLockedWaitingVault.value) {
    e.preventDefault();
    startEditing('preview');
  }
}

onMounted(() => {
  if (authStore.isLoggedIn) {
    loadCategories();
    loadTags();
    loadNotes();
    refreshAllNotesIndex();
  }
  if (typeof window !== 'undefined') {
    window.addEventListener('zenlink:notes-updated', handleExternalNotesUpdated);
    window.addEventListener('keydown', handleNoteShortcuts);
  }
});

onUnmounted(() => {
  if (previewDebounceTimer) {
    clearTimeout(previewDebounceTimer);
    previewDebounceTimer = null;
  }
  if (typeof window !== 'undefined') {
    window.removeEventListener('zenlink:notes-updated', handleExternalNotesUpdated);
    window.removeEventListener('keydown', handleNoteShortcuts);
  }
});

watch(
  () => props.active,
  (isActive) => {
    if (isActive && authStore.isLoggedIn) {
      loadCategories();
      loadTags();
      loadNotes();
    }
  }
);

watch(
  () => authStore.isLoggedIn,
  (isLogged) => {
    if (isLogged) {
      loadCategories();
      loadTags();
      loadNotes();
    } else {
      notes.value = [];
      noteCategories.value = [];
      selectedNote.value = null;
    }
  }
);
</script>

<template>
  <div
    class="relative flex-1 flex flex-col w-full min-w-0 max-w-full bg-transparent text-foreground"
    :class="selectedNote || showGraphDialog || showAllSharesDialog || showNoteTrashDialog ? 'h-full max-h-full overflow-hidden' : 'min-h-full overflow-x-hidden'"
  >
      <!-- 1. 顶部控制栏（仅在阅读/编辑具体笔记时显示，列表态零顶栏） -->
      <div
        v-if="selectedNote"
        class="px-4 sm:px-6 h-11 flex items-center justify-between gap-2 shrink-0 sticky top-0 z-10 w-full min-w-0 max-w-full bg-background/75 backdrop-blur-xl border-b border-border/50"
      >
        <!-- 场景 B1：阅读预览视图顶部导航 (极简纯图标、无文字) -->
        <template v-if="viewMode === 'preview'">
          <div class="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2 mr-2">
            <!-- 左上角返回图标 (靠近左侧) -->
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="返回笔记列表"
                  class="size-8 rounded-lg text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer shrink-0"
                  @click="selectedNote = null; loadTags(); loadNotes()"
                >
                  <ChevronLeft class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">返回列表</TooltipContent>
            </Tooltip>

            <!-- 笔记标题 (放置在顶栏) -->
            <h2 class="text-sm sm:text-base font-semibold text-foreground truncate select-text cursor-default m-0 px-1">
              {{ editTitle || '未命名笔记' }}
            </h2>
          </div>

          <!-- 右上角操作 (纯图标、无文字) -->
          <div class="flex items-center gap-1 shrink-0">
              <!-- 大纲目录按钮（长文含 >=2 个标题时显示；桌面端折叠侧栏，移动端弹层） -->
              <template v-if="tocItems.length >= 2">
                <Tooltip>
                  <TooltipTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="hidden xl:inline-flex size-8 rounded-lg cursor-pointer"
                      :class="tocOpen ? 'text-primary bg-primary/10 hover:bg-primary/15' : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'"
                      @click="tocOpen = !tocOpen"
                    >
                      <ListTree class="size-4" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="bottom">{{ tocOpen ? '隐藏大纲目录' : '展开大纲目录' }}</TooltipContent>
                </Tooltip>

                <Popover v-model:open="mobileTocPopoverOpen">
                  <PopoverTrigger as-child>
                    <Button
                      variant="ghost"
                      size="icon"
                      class="xl:hidden size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 cursor-pointer"
                      title="文章大纲目录"
                    >
                      <ListTree class="size-4" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="end" class="w-64 p-2.5">
                    <div class="text-[0.6875rem] font-semibold text-muted-foreground px-2 pb-1.5 mb-1 border-b border-border/60">
                      文章大纲 ({{ tocItems.length }})
                    </div>
                    <div class="max-h-72 overflow-y-auto space-y-0.5 scrollbar-none">
                      <button
                        v-for="h in tocItems"
                        :key="h.index"
                        type="button"
                        class="w-full text-left text-xs py-1 px-2 rounded-md truncate transition-colors cursor-pointer"
                        :class="activeTocIndex === h.index ? 'bg-primary/10 text-primary font-medium' : 'text-foreground/80 hover:bg-muted'"
                        :style="{ paddingLeft: `${(h.level - 1) * 12 + 8}px` }"
                        @click="scrollToHeading(h.index)"
                      >
                        {{ h.text }}
                      </button>
                    </div>
                  </PopoverContent>
                </Popover>
              </template>

              <!-- 编辑按钮 -->
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 cursor-pointer"
                    @click="startEditing('preview')"
                  >
                    <Pencil class="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">编辑笔记</TooltipContent>
              </Tooltip>

              <!-- 历史版本按钮（移动端收纳至「更多」菜单，为标题留足阅读空间） -->
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="hidden sm:inline-flex size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/80 cursor-pointer"
                    @click="openRevisionsDialog"
                  >
                    <History class="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">历史版本快照</TooltipContent>
              </Tooltip>

              <!-- 端到端加密切换按钮（移动端收纳至「更多」菜单） -->
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="hidden sm:inline-flex size-8 rounded-lg cursor-pointer"
                    :class="selectedNote?.is_encrypted ? 'text-amber-500 hover:bg-amber-500/10' : 'text-muted-foreground hover:text-foreground hover:bg-accent/80'"
                    @click="handleToggleNoteEncryption"
                  >
                    <Lock v-if="selectedNote?.is_encrypted" class="size-4" />
                    <Unlock v-else class="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  {{ selectedNote?.is_encrypted ? '已启用端到端加密（点击管理）' : '启用端到端加密保护' }}
                </TooltipContent>
              </Tooltip>

              <!-- 分享按钮（移动端收纳至「更多」菜单） -->
              <Tooltip>
                <TooltipTrigger as-child>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="hidden sm:inline-flex size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/80 cursor-pointer"
                    @click="openShareModal(selectedNote, $event)"
                  >
                    <Share2 class="size-4" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">分享笔记</TooltipContent>
              </Tooltip>

              <!-- 更多操作下拉 -->
              <DropdownMenu>
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="icon" class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-accent/80 cursor-pointer">
                    <MoreHorizontal class="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-44">
                  <DropdownMenuItem class="sm:hidden cursor-pointer text-xs" @click="openShareModal(selectedNote, $event)">
                    <Share2 class="mr-2 h-3.5 w-3.5" />
                    <span>分享笔记</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="sm:hidden cursor-pointer text-xs" @click="openRevisionsDialog">
                    <History class="mr-2 h-3.5 w-3.5" />
                    <span>历史版本快照</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="sm:hidden cursor-pointer text-xs" @click="handleToggleNoteEncryption">
                    <Lock v-if="selectedNote?.is_encrypted" class="mr-2 h-3.5 w-3.5 text-amber-500" />
                    <Unlock v-else class="mr-2 h-3.5 w-3.5" />
                    <span>{{ selectedNote?.is_encrypted ? '管理端到端加密' : '启用端到端加密' }}</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator class="sm:hidden" />
                  <DropdownMenuItem
                    v-if="siteStore.enableImgbed"
                    class="cursor-pointer text-xs"
                    :disabled="transferringImages"
                    @click="handleTransferNoteImages"
                  >
                    <Loader2 v-if="transferringImages" class="mr-2 h-3.5 w-3.5 animate-spin" />
                    <ImageDown v-else class="mr-2 h-3.5 w-3.5" />
                    <span>外链图转存至图床</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="cursor-pointer text-xs" @click="copyNoteContent(editContent)">
                    <Copy class="mr-2 h-3.5 w-3.5" />
                    <span>复制 Markdown</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="cursor-pointer text-xs" @click="exportMarkdownFile">
                    <Download class="mr-2 h-3.5 w-3.5" />
                    <span>导出 .md 文件</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem class="cursor-pointer text-xs" @click="exportHtmlFile">
                    <BookOpen class="mr-2 h-3.5 w-3.5" />
                    <span>导出 HTML 文件</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem class="cursor-pointer text-xs text-destructive focus:text-destructive" @click="deleteNote(selectedNote)">
                    <Trash2 class="mr-2 h-3.5 w-3.5" />
                    <span>删除笔记</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
        </template>

        <!-- 场景 B2：编辑视图顶部导航 (极简纯图标、无文字) -->
        <template v-else>
          <div class="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2">
            <!-- 左上角返回图标 (靠近左边缘) -->
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-8 rounded-lg text-muted-foreground hover:text-foreground cursor-pointer shrink-0"
                  @click="finishEditing"
                >
                  <ChevronLeft class="size-5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">完成并返回预览</TooltipContent>
            </Tooltip>

            <!-- 笔记标题编辑框 (默认显示编辑框外观) -->
            <Input
              v-model="editTitle"
              type="text"
              class="flex-1 h-8 text-sm sm:text-base font-semibold px-2.5 rounded-md border border-input bg-muted/20 hover:bg-muted/40 focus:bg-background focus:border-primary/80 focus-visible:ring-1 focus-visible:ring-primary/40 transition-all placeholder:text-muted-foreground/60 shadow-sm"
              placeholder="输入笔记标题..."
              @blur="saveNote"
            />
          </div>

          <div class="shrink-0 flex items-center gap-1 pl-1.5">
            <!-- 1. 移动端实时编辑/预览切换 (仅移动端显示，排序：预览图标 标签 分类) -->
            <Button
              variant="ghost"
              size="icon"
              class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 md:hidden cursor-pointer shrink-0"
              :class="{ 'text-primary bg-primary/10': mobileEditTab === 'preview' }"
              :title="mobileEditTab === 'preview' ? '返回继续编辑' : '实时预览排版'"
              @click="toggleMobilePreview"
            >
              <Pencil v-if="mobileEditTab === 'preview'" class="size-4" />
              <Eye v-else class="size-4" />
            </Button>

            <!-- 1.2 套用笔记模板（从顶部栏迁移至编辑器内，编辑时一键插入） -->
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 cursor-pointer shrink-0"
                  @click="showTemplatesDialog = true"
                >
                  <LayoutTemplate class="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">套用笔记模板</TooltipContent>
            </Tooltip>

            <!-- 1.5 历史版本快照 -->
            <Tooltip>
              <TooltipTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="查看历史版本"
                  class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 active:scale-95 transition-all cursor-pointer shrink-0"
                  @click="openRevisionsDialog"
                >
                  <History class="size-4" />
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">历史版本快照</TooltipContent>
            </Tooltip>

            <!-- 2. 标签管理 (纯图标，无徽章) -->
            <Popover v-model:open="isTagPopoverVisible">
              <PopoverTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="管理文章标签"
                  class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 active:scale-95 transition-all cursor-pointer shrink-0"
                  :class="{ 'bg-accent text-accent-foreground font-semibold': isTagPopoverVisible }"
                  :title="`文章标签 (${editTags.length})`"
                >
                  <Tag class="size-4" />
                </Button>
              </PopoverTrigger>

              <PopoverContent align="end" class="w-64 p-3 shadow-lg">
                <div class="space-y-2.5">
                  <div class="text-xs font-semibold text-foreground flex items-center justify-between tabular-nums">
                    <span>文章标签 ({{ editTags.length }})</span>
                  </div>
                  <ScrollArea class="h-36">
                    <div class="flex flex-wrap gap-1.5 pr-2">
                      <Badge
                        v-for="tag in editTags"
                        :key="tag"
                        variant="secondary"
                        class="gap-1 text-[0.6875rem] font-normal"
                      >
                        #{{ tag }}
                        <X class="h-2.5 w-2.5 text-muted-foreground hover:text-destructive cursor-pointer shrink-0 transition-colors" title="删除" @click.stop="removeTag(tag)" />
                      </Badge>
                      <span v-if="!editTags.length" class="text-xs text-muted-foreground">暂无标签，在下方输入添加</span>
                    </div>
                  </ScrollArea>
                  <div class="pt-2 border-t border-border flex items-center gap-1.5">
                    <Input
                      v-model="newTagInput"
                      placeholder="新标签名..."
                      aria-label="输入新标签名"
                      class="h-7 text-xs flex-1"
                      @keydown.enter="addTag"
                      @keydown.esc.stop="newTagInput ? (newTagInput = '') : (isTagPopoverVisible = false)"
                    />
                    <Button size="sm" class="h-7 px-2.5 text-xs active:scale-95 transition-all cursor-pointer" @click="addTag">添加</Button>
                  </div>
                </div>
              </PopoverContent>
            </Popover>

            <!-- 3. 分类选择 (纯图标) -->
            <Popover v-model:open="isCategoryPopoverVisible">
              <PopoverTrigger as-child>
                <Button
                  variant="ghost"
                  size="icon"
                  class="size-8 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted/70 cursor-pointer shrink-0"
                  :class="{ 'bg-accent text-accent-foreground font-semibold': isCategoryPopoverVisible }"
                  :title="currentNoteCategoryName ? `分类: ${currentNoteCategoryName}` : '设置分类'"
                >
                  <Folder class="size-4" />
                </Button>
              </PopoverTrigger>

              <PopoverContent align="end" class="w-56 p-2 shadow-lg">
                <div class="space-y-1">
                  <div class="text-[0.6875rem] font-medium text-muted-foreground px-2 py-1">
                    <span>选择笔记分类</span>
                  </div>
                  <ScrollArea class="h-48">
                    <div class="space-y-0.5 pr-2">
                      <div
                        class="flex items-center px-2 py-1.5 rounded-md text-xs cursor-pointer hover:bg-accent hover:text-accent-foreground"
                        :class="{ 'bg-accent font-medium text-foreground': selectedNoteCategoryId === null }"
                        @click="setNoteCategory(null); isCategoryPopoverVisible = false;"
                      >
                        <Folder class="h-3.5 w-3.5 text-muted-foreground mr-2 shrink-0" />
                        <span>未分类</span>
                      </div>
                      <div
                        v-for="cat in noteCategories"
                        :key="cat.id"
                        class="flex items-center px-2 py-1.5 rounded-md text-xs cursor-pointer hover:bg-accent hover:text-accent-foreground"
                        :class="{ 'bg-accent font-medium text-foreground': selectedNoteCategoryId === cat.id }"
                        @click="setNoteCategory(cat.id); isCategoryPopoverVisible = false;"
                      >
                        <component :is="mapIcon(cat.icon || '')" class="h-3.5 w-3.5 text-muted-foreground mr-2 shrink-0" />
                        <span class="truncate">{{ cat.name }}</span>
                      </div>
                    </div>
                  </ScrollArea>
                </div>
              </PopoverContent>
            </Popover>
          </div>
        </template>
      </div>

      <!-- ==================== 2. 主体工作区 ==================== -->
    <div class="flex-1 flex flex-col min-h-0">
      <!-- 场景 1：无选中笔记时的卡片网格列表 -->
      <div v-if="!selectedNote" class="flex-1 px-3.5 sm:px-6 pt-2 pb-10 w-full min-w-0 box-border">
        <div v-if="loading && notes.length === 0" class="py-20 text-center text-muted-foreground">
          <Loader2 class="h-7 w-7 animate-spin mx-auto mb-2 text-primary" />
          <p class="text-xs m-0">正在加载笔记列表...</p>
        </div>

        <div v-else-if="filteredNotes.length === 0" class="py-16 text-center bg-card border border-border rounded-xl p-8">
          <FileText class="h-10 w-10 mx-auto text-muted-foreground/60 mb-2" />
          <h3 class="text-sm font-semibold text-foreground m-0 mb-1">暂无匹配笔记</h3>
          <p v-if="searchQuery" class="text-xs text-muted-foreground m-0 mb-4">没有搜索到包含「{{ searchQuery }}」的笔记</p>
          <p v-else-if="selectedTag" class="text-xs text-muted-foreground m-0 mb-4">当前标签 #{{ selectedTag }} 下暂无笔记</p>
          <p v-else class="text-xs text-muted-foreground m-0 mb-4">点击左侧「+」开启您的第一篇知识笔记</p>
          <div class="flex items-center justify-center gap-2">
            <Button
              v-if="searchQuery.trim() || selectedTag || selectedCategoryId !== null"
              size="sm"
              variant="outline"
              class="cursor-pointer"
              @click="searchQuery = ''; filterByCategory(null); filterByTag(null)"
            >
              清空筛选
            </Button>
            <Button size="sm" class="gap-1.5 cursor-pointer" @click="createNote">
              <Plus class="h-3.5 w-3.5" />
              <span>立即新建</span>
            </Button>
          </div>
        </div>

        <!-- 笔记卡片网格 -->
        <div v-else class="space-y-3">
          <!-- 当前筛选条件摘要条（仅在搜索/分类/标签筛选激活时显示） -->
          <div
            v-if="searchQuery.trim() || selectedTag || selectedCategoryId !== null"
            class="flex items-center justify-between gap-2 mb-1 px-1"
          >
            <div class="flex items-center gap-1.5 flex-wrap text-xs">
              <span class="font-semibold text-foreground/85">
                {{ searchQuery.trim() ? `搜索「${searchQuery.trim()}」` : selectedTag ? `标签 #${selectedTag}` : `分类：${getCategoryName(selectedCategoryId)}` }}
              </span>
              <span class="text-[0.6875rem] font-mono tabular-nums text-muted-foreground">({{ filteredNotes.length }})</span>
            </div>
            <button
              type="button"
              class="text-[11px] text-primary hover:underline cursor-pointer shrink-0"
              @click="searchQuery = ''; filterByCategory(null); filterByTag(null)"
            >
              清除筛选
            </button>
          </div>

          <div class="grid grid-cols-1 min-[480px]:grid-cols-[repeat(auto-fill,minmax(15.625rem,1fr))] gap-3">
          <ContextMenu v-for="(n, idx) in filteredNotes" :key="n.id">
            <ContextMenuTrigger as-child>
              <Card
                class="group relative flex flex-col justify-between p-3.5 shadow-sm hover:border-primary/40 hover:shadow-md hover:-translate-y-0.5 active:scale-[0.99] transition-all duration-200 cursor-pointer h-40 select-none overflow-hidden"
                :class="{
                  'opacity-50 scale-95': draggedNoteIndex === idx,
                  'ring-2 ring-primary': dragOverNoteIndex === idx
                }"
                draggable="true"
                @dragstart="onNoteDragStart(idx, $event)"
                @dragover="onNoteDragOver(idx, $event)"
                @drop="onNoteDrop(idx)"
                @dragend="onNoteDragEnd"
                @click="selectNote(n)"
              >
                <!-- 卡片头部 -->
                <div class="flex items-start justify-between gap-2">
                  <span class="text-xs font-semibold text-foreground/90 truncate flex-1 group-hover:text-primary transition-colors">
                    {{ n.title || '未命名笔记' }}
                  </span>

                  <!-- 悬浮操作按钮（触控/移动端可见，桌面端 hover/focus 显示） -->
                  <div class="flex items-center gap-0.5 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0" @click.stop>
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="编辑笔记"
                          class="text-muted-foreground hover:text-foreground active:scale-95 transition-all"
                          @click="selectNote(n); startEditing('list')"
                        >
                          <Pencil class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">编辑笔记</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="分享笔记"
                          class="text-muted-foreground hover:text-foreground active:scale-95 transition-all"
                          @click="openShareModal(n, $event)"
                        >
                          <Share2 class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">分享笔记</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="删除笔记"
                          class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 active:scale-95 transition-all"
                          @click="deleteNote(n, $event)"
                        >
                          <Trash2 class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="top">删除笔记</TooltipContent>
                    </Tooltip>
                  </div>
                </div>

                <!-- 预览正文 -->
                <div class="text-xs text-muted-foreground line-clamp-3 leading-relaxed my-1.5 flex-1">
                  {{ getPreview(n.content) }}
                </div>

                <!-- 卡片底部 -->
                <div class="flex items-center justify-between pt-2 border-t border-border/60 text-[0.6875rem] text-muted-foreground">
                  <div class="flex items-center gap-1 overflow-hidden pr-2" @click.stop>
                    <Badge
                      v-if="getCategoryName(n.category_id)"
                      variant="outline"
                      class="px-1.5 py-0 text-[0.625rem] truncate hover:text-foreground cursor-pointer font-normal gap-0.5 border-border/70 shrink-0"
                      @click="filterByCategory(n.category_id!)"
                    >
                      <component :is="mapIcon(getCategoryIcon(n.category_id))" class="size-2.5 text-muted-foreground" />
                      <span>{{ getCategoryName(n.category_id) }}</span>
                    </Badge>
                    <template v-if="n.tags && n.tags.length">
                      <Badge
                        v-for="t in n.tags"
                        :key="t"
                        variant="secondary"
                        class="px-1.5 py-0 text-[0.625rem] truncate hover:text-foreground cursor-pointer font-normal"
                        @click="filterByTag(t)"
                      >#{{ t }}</Badge>
                    </template>
                  </div>
                  <span class="font-mono tabular-nums shrink-0">{{ formatDate(n.updated_at) }}</span>
                </div>
              </Card>
            </ContextMenuTrigger>

            <ContextMenuContent class="w-44">
              <ContextMenuItem @click="selectNote(n)">
                <Eye class="mr-2 h-3.5 w-3.5" />
                <span>查看笔记</span>
              </ContextMenuItem>
              <ContextMenuItem @click="selectNote(n); startEditing('list')">
                <Pencil class="mr-2 h-3.5 w-3.5" />
                <span>编辑笔记</span>
              </ContextMenuItem>
              <ContextMenuItem @click="openShareModal(n)">
                <Share2 class="mr-2 h-3.5 w-3.5" />
                <span>分享笔记</span>
              </ContextMenuItem>
              <ContextMenuItem @click="copyNoteContent(n.content)">
                <Copy class="mr-2 h-3.5 w-3.5" />
                <span>复制 Markdown</span>
              </ContextMenuItem>
              <ContextMenuSeparator />
              <ContextMenuItem class="text-destructive focus:text-destructive" @click="deleteNote(n)">
                <Trash2 class="mr-2 h-3.5 w-3.5" />
                <span>删除笔记</span>
              </ContextMenuItem>
            </ContextMenuContent>
          </ContextMenu>
          </div>
        </div>
      </div>

      <!-- 场景 2：沉浸式阅读预览视图 (默认态) -->
      <div v-else-if="viewMode === 'preview'" class="flex-1 overflow-y-auto px-4 sm:px-8 py-4 sm:py-6 bg-transparent">
        <div
          class="mx-auto w-full flex items-start gap-6"
          :class="tocOpen && tocItems.length >= 2 ? 'max-w-6xl' : 'max-w-4xl 2xl:max-w-5xl'"
        >
        <div class="min-w-0 flex-1">
          <!-- 笔记元信息栏 (标题已移入顶栏；左侧分类标签自适应，右侧更新时间单行不换行，且不再显示字符数) -->
          <div class="flex items-center justify-between gap-3 pb-3 border-b border-border/60 mb-5 text-xs text-muted-foreground">
            <!-- 分类与标签列表 (横向自适应，不换行挤压右侧) -->
            <div class="flex items-center gap-1.5 overflow-x-auto scrollbar-none min-w-0 py-0.5">
              <!-- 分类（可点击直达该分类列表） -->
              <Badge
                v-if="currentNoteCategoryName && selectedNote?.category_id"
                variant="outline"
                class="gap-1 text-xs py-0.5 px-2 font-normal border-border/80 text-foreground/80 bg-muted/30 hover:bg-muted/70 cursor-pointer shrink-0 transition-colors"
                title="查看该分类下的全部笔记"
                @click="selectedNote = null; filterByCategory(selectedNoteCategoryId!)"
              >
                <Folder class="size-3 text-muted-foreground" />
                <span>{{ currentNoteCategoryName }}</span>
              </Badge>

              <!-- 标签列表（可点击直达该标签筛选） -->
              <template v-if="editTags.length">
                <Badge
                  v-for="t in editTags"
                  :key="t"
                  variant="secondary"
                  class="text-xs py-0.5 px-2 font-normal hover:bg-primary/15 hover:text-primary cursor-pointer shrink-0 transition-colors"
                  title="筛选同标签笔记"
                  @click="selectedNote = null; filterByTag(t)"
                >
                  #{{ t }}
                </Badge>
              </template>
            </div>

            <!-- 右侧阅读时长、复制与更新时间 (固定不换行) -->
            <div class="flex items-center gap-2 shrink-0">
              <button
                v-if="editContent.trim() && !noteLockedWaitingVault"
                type="button"
                class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-foreground/[0.08] text-[0.6875rem] text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
                title="复制 Markdown 正文"
                @click="copyNoteContent(editContent)"
              >
                <Copy class="size-3" />
                <span class="hidden sm:inline">复制</span>
              </button>
              <span
                v-if="selectedNote?.updated_at"
                class="font-mono tabular-nums text-[0.6875rem] text-muted-foreground/70 whitespace-nowrap"
              >
                <template v-if="editContent.trim()">约 {{ noteStats.readMinutes }} 分钟 · </template>更新于 {{ formatDate(selectedNote.updated_at) }}
              </span>
            </div>
          </div>

          <!-- 端到端加密待解锁占位 -->
          <div
            v-if="noteLockedWaitingVault"
            class="py-16 px-4 text-center rounded-xl border border-dashed border-amber-500/40 bg-amber-500/5 flex flex-col items-center justify-center gap-3"
          >
            <Lock class="size-8 text-amber-500" />
            <div class="space-y-1">
              <p class="text-sm font-semibold text-foreground m-0">该笔记已启用零知识端到端加密</p>
              <p class="text-xs text-muted-foreground m-0">正文以 AES-256-GCM 密文存储，服务端不可见，请输入本地加密口令解密查阅</p>
            </div>
            <Button size="sm" class="h-8 text-xs gap-1.5 cursor-pointer" @click="showNoteVaultUnlock = true">
              <Unlock class="size-3.5" />
              <span>解锁并解密笔记</span>
            </Button>
          </div>

          <!-- Markdown 正文渲染 (支持 [[笔记标题]] 站内双链) -->
          <div
            v-else-if="editContent.trim()"
            ref="previewBodyRef"
            class="ai-markdown-body leading-relaxed"
            v-html="renderedPreviewHtml"
            @click="handlePreviewClick"
          />
          <div v-else class="py-16 text-center text-muted-foreground text-xs flex flex-col items-center justify-center">
            <FileText class="size-8 text-muted-foreground/40 mb-2" />
            <p class="mb-3">笔记暂无内容</p>
            <Button size="sm" variant="outline" class="gap-1.5 text-xs cursor-pointer" @click="startEditing('preview')">
              <Pencil class="size-3.5" />
              <span>开始书写</span>
            </Button>
          </div>

          <!-- 反向链接 (引用了当前笔记的其他笔记) -->
          <div v-if="backlinks.length > 0" class="mt-8 pt-4 border-t border-border">
            <div class="flex items-center gap-1.5 text-xs font-semibold text-muted-foreground mb-2.5 tabular-nums">
              <Link2 class="size-3.5 text-primary" />
              <span>反向链接 ({{ backlinks.length }})</span>
            </div>
            <div class="flex flex-wrap gap-2">
              <button
                v-for="bl in backlinks"
                :key="bl.id"
                type="button"
                class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-border bg-muted/40 hover:bg-muted text-xs text-foreground cursor-pointer transition-colors"
                @click="selectNote(bl)"
              >
                <FileText class="size-3 text-muted-foreground shrink-0" />
                <span class="truncate max-w-[12.5rem]">{{ bl.title || '未命名笔记' }}</span>
              </button>
            </div>
          </div>
        </div>

        <!-- 桌面端可折叠长文大纲目录（H1~H3） -->
        <aside
          v-if="tocOpen && tocItems.length >= 2"
          class="hidden xl:block w-56 shrink-0 sticky top-4 rounded-xl border border-border/70 bg-card/80 p-3 max-h-[calc(100vh-7rem)] overflow-y-auto scrollbar-none"
        >
          <div class="flex items-center gap-1.5 text-[0.6875rem] font-semibold text-muted-foreground pb-2 mb-1.5 border-b border-border/60">
            <ListTree class="size-3.5 text-primary" />
            <span>文章大纲 ({{ tocItems.length }})</span>
          </div>
          <nav class="space-y-0.5">
            <button
              v-for="h in tocItems"
              :key="h.index"
              type="button"
              class="w-full text-left text-xs py-1 px-2 rounded-md truncate transition-colors cursor-pointer"
              :class="activeTocIndex === h.index ? 'bg-primary/10 text-primary font-medium' : 'text-muted-foreground hover:text-foreground hover:bg-muted/70'"
              :style="{ paddingLeft: `${(h.level - 1) * 11 + 8}px` }"
              :title="h.text"
              @click="scrollToHeading(h.index)"
            >
              {{ h.text }}
            </button>
          </nav>
        </aside>
        </div>
      </div>

      <!-- 场景 3：专注编辑与排版工作台 -->
      <div v-else class="flex-1 flex flex-col min-h-0 h-full w-full min-w-0 max-w-full overflow-hidden bg-transparent">
        <!-- 工具栏 (移动端预览时隐藏，预留完整阅读空间) -->
        <div
          v-show="!isMobile || mobileEditTab === 'edit'"
          class="flex items-center gap-1.5 sm:gap-1 px-2.5 sm:px-3 py-1.5 border-b border-border bg-muted/30 overflow-x-auto scrollbar-none max-w-full min-w-0 shrink-0"
        >
          <!-- 1. AI 写作下拉 (与其他工具统一为纯图标展示) -->
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button
                variant="ghost"
                class="size-7 sm:size-6 p-0 text-primary hover:text-primary hover:bg-primary/10 cursor-pointer shrink-0"
                title="AI 智能写作协同"
              >
                <Loader2 v-if="isAiWorking" class="size-3.5 animate-spin" />
                <Sparkles v-else class="size-3.5 text-primary" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" class="w-44">
              <DropdownMenuItem @click="handleAiCommand('title_and_tags')">
                <Sparkles class="mr-2 h-3.5 w-3.5 text-primary" />
                <span>生成标题标签</span>
              </DropdownMenuItem>
              <DropdownMenuItem @click="handleAiCommand('custom')">
                <Sliders class="mr-2 h-3.5 w-3.5" />
                <span>自定义指令</span>
              </DropdownMenuItem>
              <DropdownMenuItem @click="handleAiCommand('polish')">
                <Brush class="mr-2 h-3.5 w-3.5" />
                <span>文字润色</span>
              </DropdownMenuItem>
              <DropdownMenuItem @click="handleAiCommand('shorten')">
                <Scissors class="mr-2 h-3.5 w-3.5" />
                <span>提炼精简</span>
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem @click="handleAiCommand('continue')">
                <FilePlus class="mr-2 h-3.5 w-3.5" />
                <span>续写下文</span>
              </DropdownMenuItem>
              <DropdownMenuItem @click="handleAiCommand('expand')">
                <BookOpen class="mr-2 h-3.5 w-3.5" />
                <span>扩写丰富</span>
              </DropdownMenuItem>
              <DropdownMenuItem @click="handleAiCommand('summarize')">
                <FileSpreadsheet class="mr-2 h-3.5 w-3.5" />
                <span>提取摘要</span>
              </DropdownMenuItem>
              <DropdownMenuItem @click="handleAiCommand('translate')">
                <Languages class="mr-2 h-3.5 w-3.5" />
                <span>中英翻译</span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <Separator orientation="vertical" class="h-3.5 mx-0.5 sm:mx-1 shrink-0" />

          <!-- 2. 标题下拉 -->
          <DropdownMenu>
            <DropdownMenuTrigger as-child>
              <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="标题分级">
                <span class="font-bold text-xs">H</span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" class="w-36">
              <DropdownMenuItem @click="insertHeading('1')"><span class="font-bold mr-2">H1</span> 一级标题</DropdownMenuItem>
              <DropdownMenuItem @click="insertHeading('2')"><span class="font-bold mr-2">H2</span> 二级标题</DropdownMenuItem>
              <DropdownMenuItem @click="insertHeading('3')"><span class="font-bold mr-2">H3</span> 三级标题</DropdownMenuItem>
              <DropdownMenuItem @click="insertHeading('4')"><span class="font-bold mr-2">H4</span> 四级标题</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem @click="insertHeading('0')">常规段落</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>

          <!-- 3. 加粗/斜体/删除线 -->
          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="加粗 (Ctrl+B)" @click="insertWrap('**', '**', '加粗文本')">
            <span class="font-bold text-xs">B</span>
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="斜体 (Ctrl+I)" @click="insertWrap('*', '*', '斜体文本')">
            <span class="italic font-serif text-xs">I</span>
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="删除线" @click="insertWrap('~~', '~~', '删除文本')">
            <span class="line-through text-xs">S</span>
          </Button>

          <Separator orientation="vertical" class="h-3.5 mx-0.5 sm:mx-1 shrink-0" />

          <!-- 4. 块级工具 -->
          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="引用块" @click="insertBlockPrefix('> ')">
            <Quote class="h-3.5 w-3.5" />
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="待办清单" @click="insertBlockPrefix('- [ ] ')">
            <CheckSquare class="h-3.5 w-3.5" />
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="无序列表" @click="insertBlockPrefix('- ')">
            <List class="h-3.5 w-3.5" />
          </Button>

          <Separator orientation="vertical" class="h-3.5 mx-0.5 sm:mx-1 shrink-0" />

          <!-- 5. 代码/表格/链接/分割线 -->
          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="代码块" @click="insertWrap('\n```\n', '\n```\n', '代码内容')">
            <span class="text-[0.6875rem] font-mono">&lt;/&gt;</span>
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="插入表格" @click="insertTable">
            <Table class="h-3.5 w-3.5" />
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="插入超链接" @click="insertLink">
            <Link class="h-3.5 w-3.5" />
          </Button>

          <Button
            v-if="siteStore.enableImgbed"
            variant="ghost"
            class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer"
            :disabled="transferringImages"
            title="一键将正文中外链图片转存至自有图床"
            @click="handleTransferNoteImages"
          >
            <Loader2 v-if="transferringImages" class="h-3.5 w-3.5 animate-spin text-primary" />
            <ImageDown v-else class="h-3.5 w-3.5" />
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="分割线" @click="insertWrap('\n---\n', '', '')">
            <Minus class="h-3.5 w-3.5" />
          </Button>

          <Separator orientation="vertical" class="h-3.5 mx-0.5 sm:mx-1 shrink-0" />

          <!-- 6. 撤销/重做/清除格式 -->
          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="撤销 (Ctrl+Z)" @click="undoText">
            <svg class="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24"><path d="M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C20.91 11.23 17.11 8 12.5 8z"/></svg>
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="重做 (Ctrl+Y)" @click="redoText">
            <svg class="w-3.5 h-3.5 fill-current" viewBox="0 0 24 24"><path d="M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.61 0-8.41 3.23-9.57 7.22l2.37.78c1.05-3.19 4.06-5.5 7.6-5.5 1.96 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z"/></svg>
          </Button>

          <Button variant="ghost" class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer" title="清除格式" @click="clearFormatting">
            <X class="h-3.5 w-3.5" />
          </Button>

          <!-- 7. 上传图片附件 + 插入站内双链 -->
          <Separator orientation="vertical" class="h-3.5 mx-0.5 sm:mx-1 shrink-0" />
          <Button
            variant="ghost"
            class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer"
            :disabled="uploadingNoteFile"
            title="上传图片或附件"
            @click="triggerNoteFileUpload"
          >
            <Loader2 v-if="uploadingNoteFile" class="h-3.5 w-3.5 animate-spin" />
            <Paperclip v-else class="h-3.5 w-3.5" />
          </Button>
          <input ref="noteFileInputRef" type="file" hidden @change="onNoteFileChange" />

          <Popover v-model:open="showWikiLinkPopover">
            <PopoverTrigger as-child>
              <Button
                variant="ghost"
                class="size-7 sm:size-6 p-0 shrink-0 cursor-pointer"
                title="插入站内笔记双链 [[笔记标题]]"
                @click="refreshAllNotesIndex"
              >
                <Link2 class="h-3.5 w-3.5" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" class="w-64 p-2.5 shadow-lg">
              <div class="space-y-2">
                <div class="text-xs font-semibold text-foreground">插入站内双链 [[笔记]]</div>
                <Input
                  v-model="wikiLinkQuery"
                  placeholder="搜索笔记标题..."
                  class="h-7 text-xs"
                />
                <ScrollArea class="h-44">
                  <div v-if="filteredWikiLinkNotes.length === 0" class="py-6 text-center text-xs text-muted-foreground">
                    无匹配的其他笔记
                  </div>
                  <div v-else class="space-y-0.5 pr-2">
                    <button
                      v-for="item in filteredWikiLinkNotes"
                      :key="item.id"
                      type="button"
                      class="w-full text-left flex items-center gap-1.5 px-2 py-1.5 rounded-md text-xs hover:bg-accent hover:text-accent-foreground cursor-pointer transition-colors"
                      @click="insertWikiLink(item.title)"
                    >
                      <FileText class="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      <span class="truncate">{{ item.title }}</span>
                    </button>
                  </div>
                </ScrollArea>
              </div>
            </PopoverContent>
          </Popover>

          <!-- PC 端在工具条靠右显示字数与保存状态 (移动端空间有限保持底部) -->
          <div class="hidden md:flex ml-auto items-center gap-3 text-[0.6875rem] text-muted-foreground font-mono shrink-0 pl-3">
            <span>{{ noteStats.chars }} 字符</span>
            <div class="flex items-center gap-1.5">
              <template v-if="saveStatus === 'saving'">
                <Loader2 class="h-3.5 w-3.5 animate-spin text-primary" />
                <span>正在保存...</span>
              </template>
              <template v-else-if="saveStatus === 'unsaved'">
                <span class="text-amber-500 font-bold">●</span>
                <span>未保存</span>
              </template>
              <template v-else>
                <CheckCircle2 class="h-3.5 w-3.5 text-emerald-500" />
                <span>已保存 {{ lastSavedTime ? '于 ' + lastSavedTime : '' }}</span>
              </template>
            </div>
          </div>
        </div>

        <!-- 内容分栏展示区域 -->
        <div class="flex-1 flex min-h-0 h-full overflow-hidden">
          <!-- 1. 编辑框 (PC端始终显示，移动端在 mobileEditTab === 'edit' 时显示) -->
          <div
            v-show="!isMobile || mobileEditTab === 'edit'"
            class="flex-1 flex flex-col min-w-0 h-full min-h-0 relative bg-card overflow-hidden"
            :class="{ 'border-r border-border': !isMobile }"
            @mouseenter="setScrollSource('editor')"
            @touchstart="setScrollSource('editor')"
          >
            <textarea
              ref="textareaRef"
              v-model="editContent"
              class="flex-1 w-full h-full min-h-0 p-4 sm:p-5 text-xs sm:text-[0.8125rem] font-mono bg-transparent text-foreground outline-none resize-none leading-relaxed placeholder:text-muted-foreground overflow-y-auto"
              placeholder="在此撰写 Markdown 笔记内容，支持快捷键 (Ctrl+B/I/S, Tab缩进, 回车智能列表)..."
              @keydown="handleTextareaKeyDown($event); setScrollSource('editor')"
              @paste="handleNotesPaste"
              @focus="setScrollSource('editor')"
              @scroll="onEditorScroll"
              @blur="saveNote"
              @mouseenter="setScrollSource('editor')"
            ></textarea>

            <!-- 底部状态栏 (移动端保留，PC端已移至上方工具条右侧显示) -->
            <div class="md:hidden h-7 px-3 border-t border-border bg-muted/20 flex items-center justify-between text-[0.6875rem] text-muted-foreground font-mono shrink-0">
              <span>{{ noteStats.chars }} 字符</span>
              <div class="flex items-center gap-1.5">
                <template v-if="saveStatus === 'saving'">
                  <Loader2 class="h-3.5 w-3.5 animate-spin text-primary" />
                  <span>正在保存...</span>
                </template>
                <template v-else-if="saveStatus === 'unsaved'">
                  <span class="text-amber-500 font-bold">●</span>
                  <span>未保存</span>
                </template>
                <template v-else>
                  <CheckCircle2 class="h-3.5 w-3.5 text-emerald-500" />
                  <span>已保存 {{ lastSavedTime ? '于 ' + lastSavedTime : '' }}</span>
                </template>
              </div>
            </div>
          </div>

          <!-- 2. 实时分栏预览区 (PC端始终显示双栏对照，移动端在 mobileEditTab === 'preview' 时单屏预览) -->
          <div
            v-show="!isMobile || mobileEditTab === 'preview'"
            ref="previewWrapperRef"
            class="flex-1 h-full min-h-0 p-4 sm:p-6 overflow-y-auto bg-muted/10"
            @scroll="onPreviewScroll"
            @click="handlePreviewClick($event); setScrollSource('preview')"
            @mouseenter="setScrollSource('preview')"
            @touchstart="setScrollSource('preview')"
          >
            <div
              v-if="editContent.trim()"
              class="ai-markdown-body max-w-4xl 2xl:max-w-5xl"
              v-html="renderedPreviewHtml"
            />
            <div v-else class="h-full flex flex-col items-center justify-center text-muted-foreground py-12">
              <Eye class="h-8 w-8 mb-2 text-muted-foreground/50" />
              <p class="text-xs m-0">在左侧输入 Markdown 内容即可在此实时呈现</p>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- 分享弹窗 -->
    <Dialog :open="showShareModal" @update:open="showShareModal = $event">
      <DialogContent class="sm:max-w-[27.5rem]">
        <DialogHeader>
          <DialogTitle>分享笔记「{{ targetNoteForShare?.title || '未命名' }}」</DialogTitle>
          <DialogDescription class="sr-only">创建或查看当前笔记的分享链接与访问凭证</DialogDescription>
        </DialogHeader>

        <Tabs :model-value="activeShareTab" @update:model-value="(val) => activeShareTab = val as 'create' | 'history'" class="mb-3">
          <TabsList class="h-8">
            <TabsTrigger value="create" class="text-xs px-3">创建新分享</TabsTrigger>
            <TabsTrigger value="history" class="text-xs px-3">历史分享 ({{ noteShareHistory.length }})</TabsTrigger>
          </TabsList>
        </Tabs>

        <!-- 创建分享 -->
        <div v-if="activeShareTab === 'create'">
          <div v-if="!createdShare" class="space-y-3 py-1">
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">提取密码 (可选，留空为公开)</label>
              <div class="flex gap-2">
                <Input
                  v-model="shareForm.password"
                  placeholder="自定义密码或点击随机"
                  maxlength="16"
                  class="flex-1"
                />
                <Button variant="outline" size="sm" @click="generateRandomPassword">随机生成</Button>
              </div>
            </div>

            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">有效时长</label>
              <Select :model-value="String(shareForm.expire_hours)" @update:model-value="shareForm.expire_hours = Number($event)">
                <SelectTrigger class="w-full h-9 text-xs">
                  <SelectValue placeholder="请选择有效时长" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="1">1 小时内有效</SelectItem>
                  <SelectItem value="24">24 小时 (1天) 内有效</SelectItem>
                  <SelectItem value="168">7 天内有效</SelectItem>
                  <SelectItem value="0">永久有效</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div class="flex items-center justify-between p-3 rounded-lg border border-border bg-muted/30">
              <div>
                <div class="text-xs font-semibold text-foreground">阅后即焚</div>
                <div class="text-[0.6875rem] text-muted-foreground">访问一次后立即自动销毁链接</div>
              </div>
              <Switch :checked="shareForm.burn_after_reading" @update:checked="shareForm.burn_after_reading = $event" />
            </div>
          </div>

          <div v-else class="space-y-3 py-1">
            <div class="p-3 bg-muted/40 border border-border rounded-lg space-y-2">
              <div class="text-xs text-muted-foreground">分享链接：</div>
              <div class="text-xs font-mono break-all p-2 bg-card rounded border border-border select-all">
                {{ createdShare.url }}
              </div>

              <div v-if="createdShare.password" class="text-xs flex items-center justify-between pt-1">
                <span class="text-muted-foreground">提取密码：</span>
                <span class="font-mono font-bold text-primary">{{ createdShare.password }}</span>
              </div>

              <div class="text-[0.6875rem] text-muted-foreground flex items-center justify-between pt-1 border-t border-border">
                <span>有效期：{{ createdShare.expires_at ? formatDate(createdShare.expires_at) : '永久有效' }}</span>
                <span v-if="createdShare.burn_after_reading" class="text-amber-500 font-medium">阅后即焚</span>
              </div>
            </div>
          </div>
        </div>

        <!-- 历史记录 -->
        <div v-else class="py-1">
          <div v-if="loadingHistory" class="text-center py-6 text-xs text-muted-foreground">
            <Loader2 class="h-4 w-4 animate-spin mx-auto mb-1 text-primary" /> 加载分享历史...
          </div>
          <div v-else-if="!noteShareHistory.length" class="text-center py-6 text-xs text-muted-foreground">
            此笔记暂无历史分享记录
          </div>
          <ScrollArea v-else class="h-64">
            <div class="space-y-2 pr-2">
              <div
                v-for="item in noteShareHistory"
                :key="item.id"
                class="p-2.5 bg-muted/30 border border-border rounded-lg flex items-center justify-between gap-3 text-xs"
              >
                <div class="min-w-0 flex-1 space-y-0.5">
                  <div class="font-mono font-semibold text-foreground truncate">
                    /share/{{ item.id }}
                  </div>
                  <div class="flex items-center gap-2 text-[0.6875rem] text-muted-foreground flex-wrap">
                    <span>密码: <strong class="text-foreground font-semibold">{{ (item.has_password || item.password) ? '已加密' : '免密' }}</strong></span>
                    <span>访问: {{ item.views_count }} 次</span>
                    <span v-if="item.burn_after_reading" class="text-amber-500 font-medium">阅后即焚</span>
                  </div>
                </div>

                <div class="flex items-center gap-1.5 shrink-0">
                  <Button
                    variant="outline"
                    size="sm"
                    class="h-6 px-2 text-[0.6875rem]"
                    title="复制分享链接"
                    @click="copyHistoryShare(item)"
                  >
                    复制
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    class="h-6 px-2 text-[0.6875rem]"
                    title="撤销此分享"
                    @click="revokeShare(item)"
                  >
                    撤销
                  </Button>
                </div>
              </div>
            </div>
          </ScrollArea>
        </div>

        <DialogFooter class="gap-2">
          <template v-if="activeShareTab === 'create'">
            <template v-if="!createdShare">
              <Button variant="outline" @click="showShareModal = false">关闭</Button>
              <Button
                :disabled="creatingShare"
                @click="submitCreateShare"
              >
                <Loader2 v-if="creatingShare" class="h-3.5 w-3.5 animate-spin mr-1" />
                <span>生成分享链接</span>
              </Button>
            </template>
            <template v-else>
              <Button variant="outline" @click="createdShare = null">重新创建</Button>
              <Button @click="copyShareLink(true)">
                复制链接与密码
              </Button>
            </template>
          </template>
          <template v-else>
            <Button variant="outline" @click="showShareModal = false">关闭</Button>
          </template>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 自定义 AI 写作指令弹窗 -->
    <Dialog :open="showAiPromptDialog" @update:open="showAiPromptDialog = $event">
      <DialogContent class="sm:max-w-[26.25rem]">
        <DialogHeader>
          <DialogTitle>AI 自定义写作指令</DialogTitle>
          <DialogDescription class="sr-only">输入针对当前笔记正文的 AI 写作指令</DialogDescription>
        </DialogHeader>

        <div class="space-y-2.5 py-2">
          <Textarea
            v-model="customAiPrompt"
            :rows="3"
            placeholder="例如：将要点改写为生动易读的排版风格..."
            class="resize-none"
            autofocus
            @keydown.enter.ctrl="runAiAction('custom', customAiPrompt); showAiPromptDialog = false"
          />
        </div>

        <DialogFooter class="gap-2">
          <Button variant="outline" @click="showAiPromptDialog = false">取消</Button>
          <Button
            :disabled="!customAiPrompt.trim()"
            @click="runAiAction('custom', customAiPrompt); showAiPromptDialog = false"
          >
            开始执行
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 笔记分类管理弹窗 -->
    <Dialog :open="showCategoryManageModal" @update:open="showCategoryManageModal = $event">
      <DialogContent class="sm:max-w-[28.75rem]">
        <DialogHeader>
          <DialogTitle class="flex items-center gap-2">
            <Folder class="h-5 w-5 text-primary" />
            笔记分类管理
          </DialogTitle>
          <DialogDescription class="sr-only">管理与新建笔记分类</DialogDescription>
        </DialogHeader>

        <div class="space-y-4 py-2">
          <!-- 新建分类输入 -->
          <div class="flex items-center gap-2">
            <Input
              v-model="newCategoryName"
              placeholder="输入新分类名称..."
              class="flex-1"
              @keydown.enter.prevent="handleCreateCategory"
            />
            <Button size="sm" class="gap-1" @click="handleCreateCategory">
              <Plus class="h-4 w-4" />
              添加
            </Button>
          </div>

          <!-- 分类列表 -->
          <div class="border rounded-md overflow-hidden">
            <div
              v-if="noteCategories.length === 0"
              class="text-xs text-muted-foreground text-center py-6"
            >
              暂无分类，输入上方名称后点击添加
            </div>
            <ScrollArea v-else class="h-60">
              <div class="divide-y pr-2">
                <div
                  v-for="cat in noteCategories"
                  :key="cat.id"
                  class="flex items-center justify-between px-3 py-2.5 hover:bg-accent/50 transition-colors"
                >
                  <div class="flex items-center gap-2 text-sm font-medium">
                    <component :is="mapIcon(cat.icon || '')" class="h-4 w-4 text-muted-foreground" />
                    <span>{{ cat.name }}</span>
                  </div>
                  <Tooltip>
                    <TooltipTrigger as-child>
                      <Button
                        variant="ghost"
                        size="icon"
                        class="h-8 w-8 text-muted-foreground hover:text-destructive"
                        @click="handleDeleteCategory(cat.id)"
                      >
                        <Trash2 class="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="left">删除分类</TooltipContent>
                  </Tooltip>
                </div>
              </div>
            </ScrollArea>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" @click="showCategoryManageModal = false">完成</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 30 天笔记回收站（内嵌内容区展示，避免在插件弹窗内二次弹窗） -->
    <NotesTrashDialog
      v-if="showNoteTrashDialog"
      v-model:open="showNoteTrashDialog"
      inline
      @restored="handleNoteTrashRestored"
    />

    <NotesRevisionsDialog
      v-if="showRevisionsDialog"
      v-model:open="showRevisionsDialog"
      :note-id="selectedNote?.id ?? null"
      @restored="handleRevisionRestored"
    />

    <!-- 全部笔记公开分享管理（内嵌右侧内容区，避免二次弹窗） -->
    <div
      v-if="showAllSharesDialog"
      class="absolute inset-0 z-20 bg-background overflow-y-auto px-4 sm:px-6 py-4 space-y-3"
    >
      <div class="flex items-center justify-between gap-2 pb-3 border-b" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div class="flex items-center gap-2 min-w-0">
          <Share2 class="size-4 text-primary shrink-0" />
          <span class="text-sm font-semibold text-foreground truncate">笔记公开分享管理</span>
          <span class="text-[11px] font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-muted text-muted-foreground shrink-0">
            {{ allNoteShares.length }}
          </span>
        </div>
      </div>

      <div class="space-y-2.5 text-xs">
        <div v-if="loadingAllShares" class="py-16 flex flex-col items-center justify-center text-muted-foreground">
          <Loader2 class="size-5 animate-spin mb-2" />
          <span>正在加载生效中的分享...</span>
        </div>

        <div v-else-if="allNoteShares.length === 0" class="py-16 text-center text-muted-foreground">
          <Share2 class="size-8 mx-auto mb-2 opacity-35" />
          <p class="font-medium text-foreground/80 m-0">暂无生效中的笔记公开分享</p>
          <p class="text-[0.6875rem] m-0 mt-1">打开任意笔记点击右上角分享按钮即可生成外链</p>
        </div>

        <div
          v-for="sh in allNoteShares"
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
              @click="copyNoteShareUrl(sh.id)"
            >
              复制链接
            </Button>
            <Button
              variant="ghost"
              size="icon"
              class="size-7 text-muted-foreground hover:text-destructive cursor-pointer"
              title="撤销分享"
              @click="revokeFromAllShares(sh.id, sh.note_title)"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </div>

    <!-- 笔记模板弹窗（按需异步加载，编辑时直接套用填充当前笔记） -->
    <NotesTemplatesDialog
      v-if="showTemplatesDialog"
      v-model:open="showTemplatesDialog"
      :category-id="selectedCategoryId"
      :mode="viewMode === 'edit' && selectedNote ? 'apply' : 'create'"
      @created="handleTemplateNoteCreated"
      @apply="handleApplyTemplateToEditor"
    />

    <!-- 笔记双链知识图谱（内嵌右侧内容区，避免二次弹窗） -->
    <NotesGraphDialog
      v-if="showGraphDialog"
      v-model:open="showGraphDialog"
      inline
      :notes="allNotesIndex.length ? allNotesIndex : notes"
      @select-note="handleGraphSelectNote"
    />

    <!-- 单篇端到端加密笔记本地口令弹窗 -->
    <Dialog :open="showNoteVaultUnlock" @update:open="showNoteVaultUnlock = $event">
      <DialogContent class="sm:max-w-[23.75rem]">
        <DialogHeader>
          <DialogTitle class="text-sm">笔记端到端加密口令</DialogTitle>
          <DialogDescription class="sr-only">
            本地派生加密密钥，不上传至服务器
          </DialogDescription>
        </DialogHeader>
        <div class="py-2">
          <Input
            v-model="notePassphraseInput"
            type="password"
            placeholder="输入本地加密口令（至少 4 位）"
            class="h-8 text-xs"
            autofocus
            @keyup.enter="handleUnlockNotePassphrase"
          />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" class="h-8 text-xs cursor-pointer" @click="showNoteVaultUnlock = false">取消</Button>
          <Button size="sm" class="h-8 text-xs cursor-pointer" :disabled="unlockingNoteKey" @click="handleUnlockNotePassphrase">
            <Loader2 v-if="unlockingNoteKey" class="size-3.5 animate-spin mr-1" />
            <span>确认解锁</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- 图片全屏灯箱 -->
    <div
      v-if="showImgViewer"
      class="fixed inset-0 z-50 bg-background/90 backdrop-blur flex items-center justify-center p-4 cursor-pointer animate-in fade-in-0"
      @click="showImgViewer = false"
    >
      <img
        :src="previewImgUrlList[0]"
        class="max-w-full max-h-[90vh] object-contain rounded-lg shadow-2xl"
        alt="Preview"
      />
      <Button
        variant="ghost"
        size="icon"
        class="absolute top-4 right-4 text-muted-foreground hover:text-foreground rounded-full hover:bg-accent"
        @click="showImgViewer = false"
      >
        <X class="h-6 w-6" />
      </Button>
    </div>
  </div>
</template>
