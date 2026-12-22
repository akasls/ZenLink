<script setup lang="ts">
import { ref, onMounted, onUnmounted, computed, watch, nextTick } from 'vue';
import { aiApi, noteApi } from '@/api';
import { useAuthStore } from '@/stores/auth';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { renderMarkdown, handleCodeCopyClick } from '@/utils/markdown';
import { toSafeExternalUrl } from '@/utils/safe-url';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import {
  Plus,
  Pencil,
  Copy,
  Trash2,
  RotateCw,
  ChevronDown,
  Check,
  Square,
  ArrowUp,
  X,
  VenetianMask,
  FileText,
  BookmarkPlus,
  Download,
  BookOpen,
  ExternalLink,
  Settings,
} from 'lucide-vue-next';

const props = defineProps<{
  active?: boolean;
}>();

const emit = defineEmits<{
  stateChange: [state: {
    conversations: Conversation[];
    activeConversationId: string | null;
    projects: any[];
    selectedProjectId: string | null;
    isPrivateMode: boolean;
  }];
  openSettings: [];
}>();

const authStore = useAuthStore();

const isMobile = ref(typeof window !== 'undefined' ? window.innerWidth < 768 : false);
let resizeRafId = 0;
function handleResize() {
  if (resizeRafId) return;
  resizeRafId = requestAnimationFrame(() => {
    resizeRafId = 0;
    isMobile.value = window.innerWidth < 768;
  });
}

// ==================== @ 引用我的笔记上下文 ====================
const notePickerOpen = ref(false);
const notePickerQuery = ref('');
const availableRefNotes = ref<Array<{ id: number; title: string; content: string }>>([]);
const loadingRefNotes = ref(false);
const selectedRefNotes = ref<Array<{ id: number; title: string }>>([]);

const filteredRefNotes = computed(() => {
  const q = notePickerQuery.value.trim().toLowerCase();
  if (!q) return availableRefNotes.value.slice(0, 30);
  return availableRefNotes.value
    .filter((n) => (n.title || '').toLowerCase().includes(q) || (n.content || '').toLowerCase().includes(q))
    .slice(0, 30);
});

async function loadAvailableRefNotes() {
  if (loadingRefNotes.value) return;
  loadingRefNotes.value = true;
  try {
    const { data } = await noteApi.getAll({ summary: 1 });
    availableRefNotes.value = (data?.notes || []).map((n: any) => ({
      id: Number(n.id),
      title: String(n.title || '未命名笔记'),
      content: String(n.content || '').slice(0, 120),
    }));
  } catch {
  } finally {
    loadingRefNotes.value = false;
  }
}

function toggleRefNote(note: { id: number; title: string }) {
  const idx = selectedRefNotes.value.findIndex((n) => n.id === note.id);
  if (idx !== -1) {
    selectedRefNotes.value.splice(idx, 1);
    return;
  }
  if (selectedRefNotes.value.length >= 5) {
    toast.warning('单次对话最多同时引用 5 篇笔记');
    return;
  }
  selectedRefNotes.value.push({ id: note.id, title: note.title });
}

function removeRefNote(id: number) {
  selectedRefNotes.value = selectedRefNotes.value.filter((n) => n.id !== id);
}

watch(notePickerOpen, (open) => {
  if (open) {
    notePickerQuery.value = '';
    loadAvailableRefNotes();
  }
});

interface KnowledgeSource {
  type: 'note' | 'bookmark';
  id: number;
  title: string;
  url?: string;
}

interface Message {
  id?: number;
  role: 'user' | 'assistant' | 'system';
  content: string;
  created_at?: string;
  knowledgeSources?: KnowledgeSource[];
}

interface Conversation {
  id: string;
  title: string;
  model: string;
  role_id?: string;
  icon?: string;
  project_id?: string | null;
  is_pinned?: number;
  is_archived?: number;
  created_at: string;
  updated_at: string;
}

interface Attachment {
  name: string;
  url: string;
  size: number;
  isImage: boolean;
}

interface RolePreset {
  id: string;
  name: string;
  icon: string;
  prompt: string;
  isCustom?: boolean;
}

// 私密模式、知识库自动检索与项目管理状态
const isPrivateMode = ref(false);
const autoKnowledgeSearch = ref((() => {
  try {
    return typeof window !== 'undefined' && localStorage.getItem('zenlink_ai_auto_kb') === 'true';
  } catch {
    return false;
  }
})());
const savingNoteIndex = ref<number | null>(null);
const projects = ref<any[]>([]);
const selectedProjectId = ref<string | null>(null);

function toggleAutoKnowledgeSearch() {
  autoKnowledgeSearch.value = !autoKnowledgeSearch.value;
  try {
    localStorage.setItem('zenlink_ai_auto_kb', String(autoKnowledgeSearch.value));
  } catch {}
  toast.info(
    autoKnowledgeSearch.value
      ? '已开启「自动检索知识库」：提问将自动召回相关笔记与书签'
      : '已关闭「自动检索知识库」'
  );
}

function extractNoteTitleFromReply(replyText: string, index: number): string {
  const headingMatch = replyText.match(/^#{1,3}\s+(.{2,60})/m);
  if (headingMatch && headingMatch[1]) {
    return headingMatch[1].replace(/[*`[\]]/g, '').trim().slice(0, 60);
  }
  for (let i = index - 1; i >= 0; i--) {
    if (messages.value[i]?.role === 'user' && messages.value[i].content.trim()) {
      return messages.value[i].content.trim().replace(/\s+/g, ' ').slice(0, 50);
    }
  }
  return `AI 归档笔记 ${new Date().toLocaleDateString('zh-CN')}`;
}

async function saveReplyToNote(index: number) {
  const msg = messages.value[index];
  if (!msg || !msg.content.trim() || savingNoteIndex.value !== null) return;
  savingNoteIndex.value = index;
  try {
    const title = extractNoteTitleFromReply(msg.content, index);
    await noteApi.create({
      title,
      content: msg.content,
      tags: ['AI归档'],
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('zenlink:notes-updated'));
    }
    toast.success(`已存为笔记「${title}」`);
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存为笔记失败');
  } finally {
    savingNoteIndex.value = null;
  }
}

function exportConversationMarkdown() {
  if (!messages.value.length) {
    toast.info('当前对话暂无可导出内容');
    return;
  }
  const activeConv = conversations.value.find((c) => c.id === activeConversationId.value);
  const convTitle = (activeConv?.title || 'AI 对话记录').trim();
  const lines: string[] = [
    `# ${convTitle}`,
    '',
    `> 导出时间：${new Date().toLocaleString('zh-CN')} · 模型：${selectedModel.value || activeConv?.model || '默认'}`,
    '',
  ];
  for (const m of messages.value) {
    if (!m.content?.trim()) continue;
    const roleLabel = m.role === 'user' ? '## 提问' : '## AI 回复';
    lines.push(roleLabel, '', m.content.trim(), '');
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const safeFile = convTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'ai-chat';
  a.href = url;
  a.download = `${safeFile}.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  toast.success('对话已导出为 Markdown 文件');
}

function togglePrivateMode() {
  isPrivateMode.value = !isPrivateMode.value;
  if (isPrivateMode.value) {
    toast.info('已开启私密模式：本次对话不会保存到历史记录');
    activeConversationId.value = '';
    messages.value = [];
  } else {
    toast.info('已退出私密模式');
    activeConversationId.value = '';
    messages.value = [];
    loadConversations(false);
  }
}

async function loadProjects() {
  try {
    const { data } = await aiApi.getProjects();
    projects.value = data.projects || [];
  } catch (e) {
    console.error('加载项目失败', e);
  }
}

function selectProject(projId: string | null) {
  selectedProjectId.value = projId;
  createNewConversation();
  loadConversations(false);
}

// 预设角色列表
const defaultRoles: RolePreset[] = [
  { id: 'default', name: '默认助手', icon: '🤖', prompt: '你是一个知识渊博、高效简洁的智能全能助理。逻辑清晰、答复专业。' },
  { id: 'coder', name: '代码专家', icon: '💻', prompt: '你是一个资深全栈工程师与架构师。擅长编写优雅健壮的代码、解答技术难题、重构代码并给出清晰的实现与解释。' },
  { id: 'writer', name: '文案大师', icon: '✍️', prompt: '你是一位精通文字排版与修辞的资深文案作家。擅长润色文章、创作引人入胜的标题、撰写结构清晰的文案。' },
  { id: 'translator', name: '专业翻译', icon: '🌐', prompt: '你是一个精通多语言的专业翻译官。翻译地道自然，符合目标语言文化习惯，精准保留专业术语。' },
  { id: 'analyst', name: '深度推理', icon: '🧠', prompt: '你是一个严谨的逻辑分析专家。请分步推理、条理分明地拆解问题，深入剖析核心逻辑并给出结构化结论。' },
];

const roles = ref<RolePreset[]>([...defaultRoles]);
const selectedRoleId = ref<string>('default');
const roleSearchQuery = ref('');
const filteredRoles = computed(() => {
  if (!roleSearchQuery.value.trim()) return roles.value;
  const q = roleSearchQuery.value.trim().toLowerCase();
  return roles.value.filter(r => r.name.toLowerCase().includes(q) || r.prompt.toLowerCase().includes(q));
});

function selectRole(r: RolePreset) {
  selectedRoleId.value = r.id;
  rolePopoverVisible.value = false;
  if (activeConversationId.value) {
    aiApi.updateConversation(activeConversationId.value, { role_id: r.id }).catch(() => {});
    const cur = conversations.value.find(c => c.id === activeConversationId.value);
    if (cur) cur.role_id = r.id;
  }
  toast.success('已应用角色「' + r.name + '」');
}

function deduplicateRoles(list: RolePreset[]): RolePreset[] {
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();
  const res: RolePreset[] = [];
  for (const r of list) {
    if (!r || !r.id || !r.name) continue;
    const nameKey = r.name.trim().toLowerCase();
    if (seenIds.has(r.id) || seenNames.has(nameKey)) continue;
    seenIds.add(r.id);
    seenNames.add(nameKey);
    res.push(r);
  }
  return res;
}

function loadCustomRoles() {
  try {
    const v2Saved = localStorage.getItem('zenlink_ai_roles_v2');
    if (v2Saved) {
      const parsed: RolePreset[] = JSON.parse(v2Saved);
      if (Array.isArray(parsed) && parsed.length > 0) {
        roles.value = deduplicateRoles(parsed);
        return;
      }
    }

    // 兼容迁移旧版本 zenlink_ai_roles 并做深度去重，解决历史重复克隆问题
    const legacySaved = localStorage.getItem('zenlink_ai_roles');
    if (legacySaved) {
      const oldList: RolePreset[] = JSON.parse(legacySaved);
      const merged = deduplicateRoles([...defaultRoles, ...(Array.isArray(oldList) ? oldList : [])]);
      roles.value = merged.length > 0 ? merged : [...defaultRoles];
      localStorage.setItem('zenlink_ai_roles_v2', JSON.stringify(roles.value));
      localStorage.removeItem('zenlink_ai_roles');
    } else {
      roles.value = [...defaultRoles];
      localStorage.setItem('zenlink_ai_roles_v2', JSON.stringify(roles.value));
    }
  } catch {
    roles.value = [...defaultRoles];
  }
}

// 立即在模块顶层加载角色并去重
loadCustomRoles();

const currentRole = computed<RolePreset>(() => {
  return roles.value.find(r => r.id === selectedRoleId.value) || roles.value[0] || defaultRoles[0];
});

// 自定义角色弹窗状态
const showRoleModal = ref(false);
const isEditingExistingRole = ref(false);
const editingRole = ref<{ id: string; name: string; icon: string; prompt: string; isCustom?: boolean }>({
  id: '',
  name: '',
  icon: '⚡',
  prompt: '',
  isCustom: true,
});

function openAddRoleModal() {
  isEditingExistingRole.value = false;
  editingRole.value = {
    id: 'custom_' + Date.now(),
    name: '',
    icon: '⚡',
    prompt: '',
    isCustom: true,
  };
  showRoleModal.value = true;
}

function openEditRoleModal(role: RolePreset, e?: Event) {
  e?.stopPropagation();
  isEditingExistingRole.value = true;
  editingRole.value = { ...role };
  showRoleModal.value = true;
}

function saveCustomRole() {
  const name = editingRole.value.name.trim();
  const prompt = editingRole.value.prompt.trim();
  if (!name) {
    toast.warning('请输入角色名称');
    return;
  }
  if (!prompt) {
    toast.warning('请输入角色的提示词');
    return;
  }

  const existingIdx = roles.value.findIndex(r => r.id === editingRole.value.id);
  if (existingIdx !== -1) {
    // 就地修改已有角色（无论是否原默认角色），不产生重复克隆
    roles.value[existingIdx] = {
      ...roles.value[existingIdx],
      ...editingRole.value,
      name,
      prompt,
    };
  } else {
    // 新增角色
    const newRole: RolePreset = {
      id: editingRole.value.id || ('custom_' + Date.now()),
      name,
      icon: editingRole.value.icon?.trim() || '⚡',
      prompt,
      isCustom: true,
    };
    roles.value.push(newRole);
    editingRole.value.id = newRole.id;
  }

  try {
    localStorage.setItem('zenlink_ai_roles_v2', JSON.stringify(roles.value));
  } catch {}
  selectedRoleId.value = editingRole.value.id;
  showRoleModal.value = false;
  toast.success(`已保存角色「${name}」`);
}

function deleteRole(roleId: string, e?: Event) {
  e?.stopPropagation();
  if (roles.value.length <= 1) {
    toast.warning('至少需要保留一个助手');
    return;
  }
  roles.value = roles.value.filter(r => r.id !== roleId);
  try {
    localStorage.setItem('zenlink_ai_roles_v2', JSON.stringify(roles.value));
  } catch {}
  if (selectedRoleId.value === roleId) {
    selectedRoleId.value = roles.value[0]?.id || 'default';
  }
  toast.success('已删除角色');
}

// 会话与消息状态
const conversations = ref<Conversation[]>([]);
const activeConversationId = ref<string>('');


const messages = ref<Message[]>([]);
const inputPrompt = ref('');
const isStreaming = ref(false);
const loadingHistory = ref(false);

const rolePopoverVisible = ref(false);

// 编辑历史消息状态 (点击编辑后将内容放入底部编辑框)
const editingMsgIndex = ref<number | null>(null);

// 长消息折叠/展开映射表
const expandedMsgMap = ref<Record<number, boolean>>({});

function isLongMessage(text: string): boolean {
  if (!text) return false;
  return text.length > 200 || text.split('\n').length > 5;
}

function toggleMsgExpand(idx: number) {
  expandedMsgMap.value[idx] = !expandedMsgMap.value[idx];
}



// DOM 引用
const chatContainerRef = ref<HTMLElement | null>(null);
const textareaRef = ref<HTMLTextAreaElement | null>(null);
const fileInputRef = ref<HTMLInputElement | null>(null);

let shouldAutoScroll = true;
let currentAbortController: AbortController | null = null;

// ==================== 2. 下滑到底部按钮状态 ====================
const showScrollBottomBtn = ref(false);

function onChatScroll() {
  if (!chatContainerRef.value) return;
  const { scrollTop, scrollHeight, clientHeight } = chatContainerRef.value;
  const distanceToBottom = scrollHeight - scrollTop - clientHeight;
  shouldAutoScroll = distanceToBottom < 120;
  showScrollBottomBtn.value = distanceToBottom > 200;
  updateActiveChapterOnScroll();
}

let scrollRafId: number | null = null;

function scrollToBottom(force = false) {
  if (force) {
    nextTick(() => {
      if (chatContainerRef.value) {
        chatContainerRef.value.scrollTop = chatContainerRef.value.scrollHeight;
      }
    });
    return;
  }
  if (!shouldAutoScroll) return;
  if (scrollRafId !== null) return;
  scrollRafId = requestAnimationFrame(() => {
    scrollRafId = null;
    if (chatContainerRef.value && shouldAutoScroll) {
      chatContainerRef.value.scrollTop = chatContainerRef.value.scrollHeight;
    }
  });
}

function scrollToBottomSmooth() {
  if (!chatContainerRef.value) return;
  chatContainerRef.value.scrollTo({
    top: chatContainerRef.value.scrollHeight,
    behavior: 'smooth',
  });
  showScrollBottomBtn.value = false;
}

function stopGenerating() {
  if (currentAbortController) {
    currentAbortController.abort();
    currentAbortController = null;
  }
  isStreaming.value = false;
}

// 附件管理
const attachments = ref<Attachment[]>([]);
const uploadingAttachment = ref(false);

// 模型选择 Popover 与状态
const modelPopoverVisible = ref(false);
const modelSearchQuery = ref('');
const selectedModel = ref('');
const modelOptions = ref<string[]>([]);
const aiSettingsLoaded = ref(false);

function goToAiSettings() {
  modelPopoverVisible.value = false;
  emit('openSettings');
}

const filteredModelOptions = computed(() => {
  if (!modelSearchQuery.value.trim()) return modelOptions.value;
  const q = modelSearchQuery.value.trim().toLowerCase();
  return modelOptions.value.filter(m => m.toLowerCase().includes(q));
});

// ==================== 3. 专属模型与推理参数设置弹窗 ====================

const aiSettings = ref({
  model: '',
  system_prompt: '你是一个知识渊博、高效简洁的智能全能助理。',
  temperature: 0.7,
  top_p: 0.95,
  max_tokens: 4096,
  reasoning_mode: false,
});
// ==================== 4. 左侧仅显示用户发送消息的小横条指示器 ====================
const userQuestions = computed(() => {
  return messages.value
    .map((msg, index) => ({ msg, index }))
    .filter(item => item.msg.role === 'user');
});

const activeChapterMsgIndex = ref<number | null>(null);

function jumpToMessage(msgIndex: number) {
  activeChapterMsgIndex.value = msgIndex;
  const targetId = `msg-row-${msgIndex}`;
  const el = document.getElementById(targetId);
  if (el && chatContainerRef.value) {
    el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function updateActiveChapterOnScroll() {
  if (!chatContainerRef.value || userQuestions.value.length === 0) return;
  const containerTop = chatContainerRef.value.getBoundingClientRect().top;
  
  let closestIndex = 0;
  let minDiff = Infinity;

  userQuestions.value.forEach((item) => {
    const el = document.getElementById(`msg-row-${item.index}`);
    if (el) {
      const rect = el.getBoundingClientRect();
      const diff = Math.abs(rect.top - containerTop - 40);
      if (diff < minDiff) {
        minDiff = diff;
        closestIndex = item.index;
      }
    }
  });

  activeChapterMsgIndex.value = closestIndex;
}

async function loadAiSettings() {
  try {
    const { data } = await aiApi.getSettings();
    if (data && data.settings) {
      let models: string[] = [];
      if (data.settings.available_models) {
        if (Array.isArray(data.settings.available_models)) {
          models = data.settings.available_models;
        } else {
          try {
            const parsed = JSON.parse(data.settings.available_models);
            if (Array.isArray(parsed)) models = parsed;
          } catch {}
        }
      }
      modelOptions.value = models || [];
      if (!selectedModel.value || !models.includes(selectedModel.value)) {
        selectedModel.value = data.settings.model || (models.length > 0 ? models[0] : '');
      }
      aiSettings.value.model = data.settings.model || '';
      aiSettings.value.system_prompt = data.settings.system_prompt || '你是一个知识渊博、高效简洁的智能全能助理。';
      if (data.settings.temperature !== undefined) aiSettings.value.temperature = Number(data.settings.temperature);
      if (data.settings.top_p !== undefined) aiSettings.value.top_p = Number(data.settings.top_p);
      if (data.settings.max_tokens !== undefined) aiSettings.value.max_tokens = Number(data.settings.max_tokens);
      if (data.settings.reasoning_mode !== undefined) aiSettings.value.reasoning_mode = data.settings.reasoning_mode === true || data.settings.reasoning_mode === 'true';
    } else {
      modelOptions.value = [];
      selectedModel.value = '';
    }
  } catch (e) {
    console.error('加载 AI 设置失败', e);
    modelOptions.value = [];
    selectedModel.value = '';
  } finally {
    aiSettingsLoaded.value = true;
  }
}

let conversationsReqSeq = 0;
let messagesReqSeq = 0;

async function loadConversations(autoSelect = false) {
  const seq = ++conversationsReqSeq;
  try {
    const { data } = await aiApi.getConversations(selectedProjectId.value || undefined);
    if (seq !== conversationsReqSeq) return;
    conversations.value = data.conversations || [];
    if (autoSelect && conversations.value.length > 0 && !activeConversationId.value && !isStreaming.value) {
      selectConversation(conversations.value[0].id);
    }
  } catch (e) {
    if (seq === conversationsReqSeq) console.error('加载会话失败', e);
  }
}

async function selectConversation(id: string) {
  if (isStreaming.value) {
    stopGenerating();
  }
  cancelEditingMsg();
  const seq = ++messagesReqSeq;
  activeConversationId.value = id;

  // 记忆并恢复该会话绑定的专属角色
  const conv = conversations.value.find(c => c.id === id);
  if (conv && conv.role_id) {
    selectedRoleId.value = conv.role_id;
  } else {
    selectedRoleId.value = 'default';
  }

  loadingHistory.value = true;
  try {
    const { data } = await aiApi.getMessages(id);
    if (seq !== messagesReqSeq || activeConversationId.value !== id) return;
    messages.value = data.messages || [];
    scrollToBottom(true);
  } catch (e) {
    if (seq === messagesReqSeq) console.error('加载消息历史失败', e);
  } finally {
    if (seq === messagesReqSeq) loadingHistory.value = false;
  }
}

async function createNewConversation() {
  if (isStreaming.value) {
    stopGenerating();
  }
  cancelEditingMsg();
  activeConversationId.value = '';
  messages.value = [];
  attachments.value = [];
  selectedRoleId.value = 'default';
  expandedMsgMap.value = {};
  nextTick(() => textareaRef.value?.focus());
}

async function deleteConversation(id: string, e?: Event) {
  e?.stopPropagation();
  const conv = conversations.value.find(c => c.id === id);
  const convTitle = conv ? `「${conv.title}」` : '此会话';
  try {
    await confirmBox(`确定要删除 ${convTitle} 吗？删除后不可恢复。`, '删除会话');
    await aiApi.deleteConversation(id);
    conversations.value = conversations.value.filter(c => c.id !== id);
    if (activeConversationId.value === id) {
      if (conversations.value.length > 0) {
        selectConversation(conversations.value[0].id);
      } else {
        activeConversationId.value = '';
        messages.value = [];
      }
    }
    toast.success('已删除会话');
  } catch {}
}

function selectModelOption(m: string) {
  selectedModel.value = m;
  modelPopoverVisible.value = false;
  toast.success(`已切换模型为「${m}」`);
}

function setDefaultModel() {
  if (selectedModel.value) {
    toast.success(`已将「${selectedModel.value}」设为默认模型`);
  } else {
    toast.warning('当前无可用模型');
  }
  modelPopoverVisible.value = false;
}

// 附件上传
async function uploadAttachment(file: File) {
  uploadingAttachment.value = true;
  try {
    const { data } = await noteApi.uploadAttachment(file);
    const f = data.file;
    attachments.value.push({
      name: f?.fileName || file.name,
      url: f?.url || '',
      size: f?.size || file.size,
      isImage: file.type.startsWith('image/'),
    });
    toast.success(`已附加「${file.name}」`);
  } catch {
    toast.error('附件上传失败');
  } finally {
    uploadingAttachment.value = false;
  }
}

function onFileSelect(e: Event) {
  const target = e.target as HTMLInputElement;
  const file = target.files?.[0];
  if (file) {
    uploadAttachment(file);
    target.value = '';
  }
}

function handlePaste(e: ClipboardEvent) {
  const items = e.clipboardData?.items;
  if (!items) return;

  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.kind === 'file') {
      const file = item.getAsFile();
      if (file) {
        e.preventDefault();
        uploadAttachment(file);
        return;
      }
    }
  }
}

function removeAttachment(index: number) {
  attachments.value.splice(index, 1);
}

// ==================== 5. 消息编辑 (将历史提问调入底部输入框进行编辑与重发) ====================
function startEditMsg(index: number, msg: Message) {
  editingMsgIndex.value = index;
  inputPrompt.value = msg.content;
  nextTick(() => {
    textareaRef.value?.focus();
    scrollToBottomSmooth();
  });
  toast.info(`已将提问 #${index + 1} 载入下方编辑框`);
}

function cancelEditingMsg() {
  editingMsgIndex.value = null;
  inputPrompt.value = '';
}

// 删除指定消息
async function deleteMessage(index: number) {
  const msg = messages.value[index];
  try {
    await confirmBox('确定要删除这条消息吗？', '删除消息');

    if (msg && msg.id) {
      await aiApi.deleteMessage(msg.id).catch(() => {});
    }

    if (msg.role === 'user' && messages.value[index + 1]?.role === 'assistant') {
      const nextMsg = messages.value[index + 1];
      if (nextMsg?.id) {
        await aiApi.deleteMessage(nextMsg.id).catch(() => {});
      }
      messages.value.splice(index, 2);
    } else {
      messages.value.splice(index, 1);
    }

    toast.success('已删除消息');
  } catch {}
}

// ==================== 6. 发送消息与流式响应 ====================
async function sendMessage(customText?: string) {
  let userDisplayText = (customText || inputPrompt.value).trim();
  if ((!userDisplayText && attachments.value.length === 0) || isStreaming.value) return;

  const looksLikeReminderCommand =
    /^(?:\/(?:todo|remind|reminder|sub)\s+|(?:请|帮我|给我|麻烦)?(?:设置|添加|新建|创建|记一下|记个|定个|定一个|加个|加一个)(?:[^？?\n]{0,80}?(?:待办|提醒|日程|任务|订阅|续费提醒|续费))|(?:请|帮我)?提醒我|(?:待办|提醒|续费提醒|订阅提醒)[:：\s])/i.test(
      userDisplayText
    );
  if (!selectedModel.value && modelOptions.value.length === 0 && !looksLikeReminderCommand) {
    toast.warning('暂无可用模型，请前往系统设置添加并启用模型');
    return;
  }

  // 如果是在编辑历史提问，从此处截断后续回复并同步清理数据库历史
  if (editingMsgIndex.value !== null && customText === undefined) {
    const editIdx = editingMsgIndex.value;
    editingMsgIndex.value = null;

    const toDelete = messages.value.slice(editIdx);
    const deleteCount = messages.value.length - editIdx;
    messages.value.splice(editIdx, deleteCount);

    if (activeConversationId.value && !isPrivateMode.value) {
      const firstMsgWithId = toDelete.find(m => m.id != null);
      if (firstMsgWithId?.id) {
        try {
          await aiApi.truncateMessagesFrom(activeConversationId.value, firstMsgWithId.id);
        } catch {}
      }
      const idsToDelete = toDelete.filter(m => m.id != null).map(m => m.id!);
      if (idsToDelete.length > 0) {
        await Promise.all(idsToDelete.map(id => aiApi.deleteMessage(id).catch(() => {})));
      }
    }
  }

  if (attachments.value.length > 0) {
    const attachTexts = attachments.value.map(att => {
      if (att.isImage) return `![${att.name}](${att.url})`;
      return `[📎 附件: ${att.name}](${att.url})`;
    }).join('\n');

    userDisplayText = userDisplayText ? `${attachTexts}\n\n${userDisplayText}` : attachTexts;
    attachments.value = [];
  }

  inputPrompt.value = '';

  const promptSummary = userDisplayText.slice(0, 16).replace(/[\r\n]/g, ' ') || '新对话';

  messages.value.push({
    role: 'user',
    content: userDisplayText,
    created_at: new Date().toISOString(),
  });
  scrollToBottom(true);

  const assistantMsgIndex = messages.value.length;
  messages.value.push({
    role: 'assistant',
    content: '',
    created_at: new Date().toISOString(),
  });
  isStreaming.value = true;
  shouldAutoScroll = true;
  scrollToBottom(true);

  const isNewConversation = !activeConversationId.value && !isPrivateMode.value;
  currentAbortController = new AbortController();

  try {
    let authToken = '';
    try {
      authToken = localStorage.getItem('zenlink_token') || '';
    } catch {}
    const reqHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (authToken) reqHeaders.Authorization = `Bearer ${authToken}`;
    const response = await fetch('/api/ai/chat', {
      method: 'POST',
      signal: currentAbortController.signal,
      headers: reqHeaders,
      body: JSON.stringify({
        conversation_id: isPrivateMode.value ? undefined : (activeConversationId.value || undefined),
        message: userDisplayText,
        model: selectedModel.value || undefined,
        role_id: selectedRoleId.value || 'default',
        custom_prompt: currentRole.value.prompt || undefined,
        temperature: aiSettings.value.temperature,
        top_p: aiSettings.value.top_p,
        max_tokens: aiSettings.value.max_tokens,
        is_private: isPrivateMode.value,
        note_ids: selectedRefNotes.value.map(n => n.id),
        auto_knowledge_search: autoKnowledgeSearch.value,
        history: isPrivateMode.value
          ? messages.value.slice(0, -2).map(m => ({ role: m.role, content: m.content }))
          : undefined,
      }),
    });

    if (!response.ok) {
      const errText = await response.text();
      messages.value[assistantMsgIndex].content = `请求失败: ${errText} (请在系统设置中配置 API Key)`;
      isStreaming.value = false;
      return;
    }

    const reader = response.body?.getReader();
    const decoder = new TextDecoder('utf-8');

    // 按动画帧合批追加 SSE 文本切片，避免高速模型逐 token 触发整段 Markdown 重解析
    let pendingStreamChunk = '';
    let streamFlushRaf: number | null = null;
    const flushPendingChunk = () => {
      if (streamFlushRaf !== null) {
        cancelAnimationFrame(streamFlushRaf);
        streamFlushRaf = null;
      }
      if (!pendingStreamChunk) return;
      const msg = messages.value[assistantMsgIndex];
      if (msg) {
        msg.content += pendingStreamChunk;
      }
      pendingStreamChunk = '';
      scrollToBottom();
    };
    const queueStreamChunk = (text: string) => {
      pendingStreamChunk += text;
      if (streamFlushRaf === null) {
        streamFlushRaf = requestAnimationFrame(flushPendingChunk);
      }
    };

    try {
      if (reader) {
        let buffer = '';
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
            if (dataStr === '[DONE]') continue;
            try {
              const parsed = JSON.parse(dataStr);
              if (parsed.conversation_id && !activeConversationId.value && !isPrivateMode.value) {
                activeConversationId.value = parsed.conversation_id;
                aiApi.updateConversation(parsed.conversation_id, {
                  title: promptSummary,
                  role_id: selectedRoleId.value,
                  icon: currentRole.value?.icon || '💬',
                  project_id: selectedProjectId.value || null,
                }).catch(() => {});
                loadConversations(false);
              }
              if (parsed.error) {
                flushPendingChunk();
                messages.value[assistantMsgIndex].content += String(parsed.error);
                scrollToBottom();
              }
              if (parsed.text) {
                queueStreamChunk(parsed.text);
              }
              if (Array.isArray(parsed.knowledge_sources) && parsed.knowledge_sources.length > 0) {
                messages.value[assistantMsgIndex].knowledgeSources = parsed.knowledge_sources;
              }
              if (parsed.created_reminder) {
                const r = parsed.created_reminder;
                toast.success(`已创建${r.type === 'subscription' ? '订阅续费' : '待办'}提醒：${r.title}`);
              }
            } catch {}
          }
        }
      }
    } finally {
      flushPendingChunk();
    }
  } catch (e: any) {
    if (e.name !== 'AbortError') {
      messages.value[assistantMsgIndex].content = `连接异常: ${e.message || '请检查网络或配置'}`;
    }
  } finally {
    isStreaming.value = false;
    currentAbortController = null;
    scrollToBottom();
    if (!isPrivateMode.value) {
      loadConversations(false);
      if (activeConversationId.value) {
        if (isNewConversation) {
          aiApi.generateConversationTitle(activeConversationId.value)
            .then(() => loadConversations(false))
            .catch(() => {});
        }
        try {
          const { data } = await aiApi.getMessages(activeConversationId.value);
          if (data?.messages) {
            messages.value = data.messages;
          }
        } catch {}
      }
    }
  }
}

// 重新生成指定消息
function regenerateMessage(assistantIndex: number) {
  if (isStreaming.value) return;
  const prevUserMsg = messages.value[assistantIndex - 1];
  const curAssistantMsg = messages.value[assistantIndex];
  if (prevUserMsg && prevUserMsg.role === 'user') {
    const userText = prevUserMsg.content;
    if (curAssistantMsg?.id) {
      aiApi.deleteMessage(curAssistantMsg.id).catch(() => {});
    }
    if (prevUserMsg?.id) {
      aiApi.deleteMessage(prevUserMsg.id).catch(() => {});
    }
    messages.value.splice(assistantIndex - 1, 2);
    sendMessage(userText);
  }
}

function handleKeyDown(e: KeyboardEvent) {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    sendMessage();
  }
}

const copiedMsgIndex = ref<number | null>(null);
let copiedMsgTimer: ReturnType<typeof setTimeout> | null = null;

const STARTER_PROMPTS = [
  '帮我总结今天的核心工作要点与明日优先级',
  '用通俗易懂的语言解释什么是反向代理',
  '帮我写一段高效清理日志文件的 Shell 脚本',
  '帮我制定一份 7 天轻量高效学习计划',
];

function copyMessage(content: string, idx?: number) {
  navigator.clipboard.writeText(content).then(() => {
    if (typeof idx === 'number') {
      copiedMsgIndex.value = idx;
      if (copiedMsgTimer) clearTimeout(copiedMsgTimer);
      copiedMsgTimer = setTimeout(() => { copiedMsgIndex.value = null; }, 1500);
    }
    toast.success('已复制内容');
  }).catch(() => {
    toast.error('复制失败');
  });
}

// ==================== 7. 代码框复制按钮事件代理 ====================
function handleChatContainerClick(e: MouseEvent) {
  handleCodeCopyClick(e);
}

function emitState() {
  emit('stateChange', {
    conversations: conversations.value,
    activeConversationId: activeConversationId.value,
    projects: projects.value,
    selectedProjectId: selectedProjectId.value,
    isPrivateMode: isPrivateMode.value,
  });
}

const aiSidebarSignature = computed(() =>
  conversations.value
    .map((c) => `${c.id}:${c.title}:${c.is_pinned ? 1 : 0}:${c.is_archived ? 1 : 0}:${c.project_id ?? ''}`)
    .join('|') +
  '::' +
  projects.value.map((p) => `${p.id}:${p.name}`).join('|')
);

watch(
  [aiSidebarSignature, activeConversationId, selectedProjectId, isPrivateMode],
  () => {
    emitState();
  },
  { immediate: true }
);

let initInFlight = false;
function initData() {
  if (!authStore.isLoggedIn || initInFlight) return;
  initInFlight = true;
  Promise.allSettled([
    loadAiSettings(),
    loadProjects(),
    loadConversations(false),
    loadCustomRoles(),
  ]).finally(() => {
    initInFlight = false;
  });
}

watch(
  [() => props.active, () => authStore.isLoggedIn],
  ([isActive, isLoggedIn]) => {
    if (isActive && isLoggedIn) {
      initData();
    }
  },
  { immediate: true }
);

onMounted(() => {
  window.addEventListener('resize', handleResize, { passive: true });
});

onUnmounted(() => {
  if (scrollRafId !== null) {
    cancelAnimationFrame(scrollRafId);
    scrollRafId = null;
  }
  if (resizeRafId) {
    cancelAnimationFrame(resizeRafId);
    resizeRafId = 0;
  }
  if (copiedMsgTimer) {
    clearTimeout(copiedMsgTimer);
    copiedMsgTimer = null;
  }
  window.removeEventListener('resize', handleResize);
  stopGenerating();
});

defineExpose({
  createNewConversation,
  selectConversation,
  deleteConversation,
  loadConversations,
  loadProjects,
  selectProject,
  togglePrivateMode,
});
</script>

<template>
  <div class="flex-1 flex flex-col h-full max-h-full min-h-0 w-full min-w-0 max-w-full overflow-hidden bg-transparent text-foreground selection:bg-primary/10 relative">
      <!-- 1. 顶部控制栏 -->
      <div
        class="px-4 sm:px-6 h-10 flex items-center justify-between gap-2 shrink-0 sticky top-0 z-10 w-full min-w-0 max-w-full bg-transparent border-b border-[var(--zen-glass-border)]"
      >
        <!-- 左上角：精美聊天助手展示与切换 -->
        <div class="flex items-center min-w-0">
          <Popover v-model:open="rolePopoverVisible">
            <PopoverTrigger as-child>
              <button
                type="button"
                class="group h-8 px-1.5 -ml-1.5 rounded-lg hover:bg-accent/70 text-foreground inline-flex items-center gap-1.5 transition-colors cursor-pointer bg-transparent border-none outline-none select-none"
              >
                <!-- 助手图标 -->
                <div class="size-6 rounded-md flex items-center justify-center text-sm shrink-0">
                  {{ currentRole?.icon || '🤖' }}
                </div>
                <!-- 助手名称与下拉小箭头 -->
                <div class="flex items-center gap-1 min-w-0">
                  <span class="font-semibold text-sm tracking-tight text-foreground truncate max-w-[8rem] sm:max-w-[12rem]">
                    {{ currentRole?.name || '智能助手' }}
                  </span>
                  <ChevronDown class="size-3.5 text-muted-foreground/70 group-hover:text-foreground transition-transform duration-200 group-data-[state=open]:rotate-180 shrink-0" />
                </div>
              </button>
            </PopoverTrigger>

            <PopoverContent side="bottom" align="start" class="w-72 sm:w-80 p-2.5 shadow-xl border-border/80">
              <div class="space-y-2">
                <div class="flex items-center gap-1.5">
                  <Input
                    v-model="roleSearchQuery"
                    placeholder="搜索助手预设..."
                    class="h-8 text-xs flex-1"
                  />
                  <Tooltip>
                    <TooltipTrigger as-child>
                      <Button
                        size="icon-xs"
                        class="h-8 w-8 shrink-0 cursor-pointer"
                        @click="openAddRoleModal"
                      >
                        <Plus class="h-4 w-4" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top">自定义新助手</TooltipContent>
                  </Tooltip>
                </div>

                <div class="text-[0.6875rem] font-medium text-muted-foreground px-1 flex items-center justify-between">
                  <span>选择助手预设</span>
                  <span class="text-[0.625rem] text-muted-foreground/60">{{ filteredRoles.length }} 个预设</span>
                </div>

                <ScrollArea class="h-56">
                  <div class="space-y-1 pr-2">
                    <div
                      v-for="r in filteredRoles"
                      :key="r.id"
                      class="group/item flex items-center justify-between p-2 rounded-lg text-xs cursor-pointer transition-colors"
                      :class="[
                        r.id === selectedRoleId
                          ? 'bg-primary/10 text-primary font-semibold'
                          : 'text-foreground/80 hover:bg-muted/70 hover:text-foreground',
                      ]"
                      @click="selectRole(r)"
                    >
                      <div class="size-7 rounded-md bg-muted flex items-center justify-center mr-2 text-sm shrink-0">
                        {{ r.icon }}
                      </div>
                      <div class="flex-1 min-w-0 pr-1">
                        <div class="font-medium text-xs truncate">
                          {{ r.name }}
                        </div>
                        <div class="text-[0.6875rem] text-muted-foreground truncate">{{ r.prompt }}</div>
                      </div>

                      <div class="flex items-center gap-0.5 opacity-0 group-hover/item:opacity-100 transition-opacity" @click.stop>
                        <Button variant="ghost" size="icon-xs" class="h-6 w-6 text-muted-foreground hover:text-foreground" title="编辑" @click="openEditRoleModal(r, $event)">
                          <Pencil class="h-3 w-3" />
                        </Button>
                        <Button variant="ghost" size="icon-xs" class="h-6 w-6 text-muted-foreground hover:text-destructive hover:bg-destructive/10" title="删除" @click="deleteRole(r.id, $event)">
                          <Trash2 class="h-3 w-3" />
                        </Button>
                      </div>
                    </div>
                  </div>
                </ScrollArea>
              </div>
            </PopoverContent>
          </Popover>
        </div>

        <!-- 右上角：导出 Markdown + 无痕模式切换（统一 size-8 rounded-lg + size-4 图标规范） -->
        <div class="flex items-center gap-1 shrink-0">
          <Tooltip v-if="messages.length > 0">
            <TooltipTrigger as-child>
              <button
                type="button"
                class="size-8 rounded-lg transition-colors cursor-pointer select-none bg-transparent hover:bg-accent/80 active:scale-95 flex items-center justify-center text-muted-foreground hover:text-foreground"
                @click="exportConversationMarkdown"
              >
                <Download class="size-4 shrink-0" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">导出对话为 Markdown</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger as-child>
              <button
                type="button"
                class="size-8 rounded-lg transition-colors cursor-pointer select-none active:scale-95 flex items-center justify-center"
                :class="
                  isPrivateMode
                    ? 'bg-primary/10 text-primary hover:bg-primary/15'
                    : 'bg-transparent text-muted-foreground hover:text-foreground hover:bg-accent/80'
                "
                @click="togglePrivateMode"
              >
                <VenetianMask class="size-4 shrink-0" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="bottom">{{ isPrivateMode ? '退出无痕模式' : '无痕模式' }}</TooltipContent>
          </Tooltip>
        </div>
      </div>

      <!-- 2. 主体对话容器 (自适应撑满一屏，内部历史滚动) -->
      <div class="flex-1 flex flex-col min-h-0 relative overflow-hidden">
        <!-- 消息滚动区 -->
        <div
          ref="chatContainerRef"
          class="flex-1 overflow-y-auto px-4 py-6 flex flex-col items-center"
          @scroll="onChatScroll"
          @click="handleChatContainerClick"
        >
          <!-- 空状态 (支持常规探索与私密模式呈现) -->
          <div v-if="messages.length === 0" class="my-auto py-16 text-center max-w-lg select-none">
            <template v-if="isPrivateMode">
              <div class="w-14 h-14 rounded-2xl bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto mb-5 shadow-sm text-primary">
                <VenetianMask class="size-7" />
              </div>
              <h1 class="text-2xl sm:text-3xl font-semibold text-foreground m-0 mb-2.5 tracking-tight">私密对话模式</h1>
              <p class="text-xs sm:text-sm text-muted-foreground m-0 leading-relaxed max-w-sm mx-auto">
                本次会话产生的所有内容均不会写入历史记录或云端服务器，安全无痕。
              </p>
            </template>
            <template v-else>
              <div class="w-14 h-14 rounded-2xl bg-card border border-border flex items-center justify-center text-3xl mx-auto mb-5 shadow-sm">
                {{ currentRole?.icon || '✨' }}
              </div>
              <h1 class="text-2xl sm:text-3xl font-semibold text-foreground m-0 mb-2.5 tracking-tight">我们应该探索什么？</h1>
              <p class="text-xs sm:text-sm text-muted-foreground m-0 leading-relaxed max-w-sm mx-auto">
                当前预设：<strong class="text-foreground font-medium">{{ currentRole?.name || '默认助手' }}</strong> · 智能推理与多轮深度对话
              </p>
              <div
                v-if="aiSettingsLoaded && modelOptions.length === 0 && !selectedModel"
                class="mt-5 inline-flex items-center gap-2.5 px-3.5 py-2 rounded-xl bg-amber-500/10 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-300"
              >
                <span>尚未配置可用 AI 模型</span>
                <Button
                  size="xs"
                  class="h-6 px-2.5 text-[0.6875rem] gap-1 cursor-pointer"
                  @click="goToAiSettings"
                >
                  <Settings class="size-3" />
                  <span>前往设置配置模型</span>
                </Button>
              </div>
              <div
                v-else-if="selectedModel || modelOptions.length > 0"
                class="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-2 text-left"
              >
                <button
                  v-for="prompt in STARTER_PROMPTS"
                  :key="prompt"
                  type="button"
                  class="px-3.5 py-2.5 rounded-xl border border-border/70 bg-card/80 hover:bg-card hover:border-primary/40 active:scale-[0.985] text-xs text-foreground/85 hover:text-foreground transition-all cursor-pointer text-left leading-relaxed shadow-xs"
                  @click="sendMessage(prompt)"
                >
                  {{ prompt }}
                </button>
              </div>
            </template>
          </div>

          <!-- 正常对话消息流 -->
          <div v-else class="w-full max-w-4xl 2xl:max-w-5xl space-y-6 pb-6">
            <div
              v-for="(msg, index) in messages"
              :id="'msg-row-' + index"
              :key="index"
              class="flex flex-col w-full"
              :class="msg.role === 'user' ? 'items-end' : 'items-start'"
            >
              <!-- 用户消息 -->
              <template v-if="msg.role === 'user'">
                <div class="group flex flex-col items-end max-w-[85%]">
                  <div class="px-4 py-2.5 bg-muted text-foreground text-xs leading-relaxed rounded-2xl rounded-tr-xs border border-border/80 break-words shadow-sm">
                    <div :class="{ 'line-clamp-6': isLongMessage(msg.content) && !expandedMsgMap[index] }">
                      {{ msg.content }}
                    </div>
                    <Button
                      v-if="isLongMessage(msg.content)"
                      variant="link"
                      size="xs"
                      class="p-0 h-auto text-[0.6875rem] text-primary mt-1 cursor-pointer"
                      @click="toggleMsgExpand(index)"
                    >
                      {{ expandedMsgMap[index] ? '收起 ▴' : '展开全文 ▾' }}
                    </Button>
                  </div>

                  <!-- 用户操作栏（移动端触控可见，桌面端 hover/focus 显示） -->
                  <div v-if="!isStreaming" class="flex items-center gap-0.5 mt-1 opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="编辑提问"
                          class="text-muted-foreground hover:text-foreground active:scale-95 transition-all"
                          @click="startEditMsg(index, msg)"
                        >
                          <Pencil class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">编辑</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="复制消息"
                          class="text-muted-foreground hover:text-foreground active:scale-95 transition-all"
                          @click="copyMessage(msg.content, index)"
                        >
                          <Check v-if="copiedMsgIndex === index" class="h-3.5 w-3.5 text-emerald-500" />
                          <Copy v-else class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{{ copiedMsgIndex === index ? '已复制' : '复制' }}</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="删除消息"
                          class="text-muted-foreground hover:text-destructive hover:bg-destructive/10 active:scale-95 transition-all"
                          @click="deleteMessage(index)"
                        >
                          <Trash2 class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">删除</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </template>

              <!-- AI 回复 -->
              <template v-else>
                <!-- 思考阶段 (无正文内容时)：动态思考波纹 + 轻量状态文案 -->
                <div
                  v-if="!msg.content && isStreaming && index === messages.length - 1"
                  class="flex items-center gap-2 py-3.5 px-1 select-none"
                >
                  <div class="flex items-center gap-1.5">
                    <span class="inline-block size-2 rounded-full bg-primary animate-bounce" style="animation-duration: 0.85s; animation-delay: 0ms;" />
                    <span class="inline-block size-2 rounded-full bg-primary/80 animate-bounce" style="animation-duration: 0.85s; animation-delay: 170ms;" />
                    <span class="inline-block size-2 rounded-full bg-primary/55 animate-bounce" style="animation-duration: 0.85s; animation-delay: 340ms;" />
                  </div>
                  <span class="text-xs text-muted-foreground/80">正在思考中...</span>
                </div>

                <div v-else class="group flex flex-col items-start w-full">
                  <!-- 自动知识库检索引用来源标签 -->
                  <div
                    v-if="msg.knowledgeSources && msg.knowledgeSources.length > 0"
                    class="flex items-center flex-wrap gap-1.5 mb-2"
                  >
                    <span class="inline-flex items-center gap-1 text-[0.6875rem] text-muted-foreground">
                      <BookOpen class="h-3 w-3 text-primary" />
                      已参考知识库：
                    </span>
                    <template v-for="src in msg.knowledgeSources" :key="`${src.type}-${src.id}`">
                      <a
                        v-if="src.type === 'bookmark' && toSafeExternalUrl(src.url)"
                        :href="toSafeExternalUrl(src.url)"
                        target="_blank"
                        rel="noopener noreferrer"
                        class="inline-flex items-center gap-1 h-5 px-2 rounded-full bg-muted/80 hover:bg-accent text-[0.6875rem] text-foreground/85 border border-border/60 max-w-[11.25rem] transition-colors"
                        :title="src.url"
                      >
                        <ExternalLink class="h-2.5 w-2.5 shrink-0 text-muted-foreground" />
                        <span class="truncate">{{ src.title }}</span>
                      </a>
                      <span
                        v-else
                        class="inline-flex items-center gap-1 h-5 px-2 rounded-full bg-primary/8 text-[0.6875rem] text-primary border border-primary/20 max-w-[11.25rem]"
                        :title="`个人笔记 #${src.id}: ${src.title}`"
                      >
                        <FileText class="h-2.5 w-2.5 shrink-0" />
                        <span class="truncate">{{ src.title }}</span>
                      </span>
                    </template>
                  </div>

                  <!-- AI 回复正文 (已彻底移除头像，全宽流畅呈现) -->
                  <div
                    v-if="msg.content"
                    class="ai-markdown-body w-full"
                    v-html="renderMarkdown(msg.content)"
                  />

                  <!-- AI 操作栏 (重新生成 / 复制 / 存为笔记 / 删除) -->
                  <div v-if="msg.content && !isStreaming" class="flex items-center gap-1 mt-2.5 select-none">
                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          class="h-7 w-7 text-muted-foreground/70 hover:text-foreground hover:bg-muted/80 rounded-md cursor-pointer transition-colors"
                          @click="regenerateMessage(index)"
                        >
                          <RotateCw class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">重新生成</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          aria-label="复制回复"
                          class="h-7 w-7 text-muted-foreground/70 hover:text-foreground hover:bg-muted/80 active:scale-95 rounded-md cursor-pointer transition-all"
                          @click="copyMessage(msg.content, index)"
                        >
                          <Check v-if="copiedMsgIndex === index" class="h-3.5 w-3.5 text-emerald-500" />
                          <Copy v-else class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">{{ copiedMsgIndex === index ? '已复制' : '复制' }}</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          class="h-7 w-7 text-muted-foreground/70 hover:text-primary hover:bg-primary/10 rounded-md cursor-pointer transition-colors"
                          :disabled="savingNoteIndex === index"
                          @click="saveReplyToNote(index)"
                        >
                          <BookmarkPlus class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">一键存为笔记</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger as-child>
                        <Button
                          variant="ghost"
                          size="icon-xs"
                          class="h-7 w-7 text-muted-foreground/70 hover:text-destructive hover:bg-destructive/10 rounded-md cursor-pointer transition-colors"
                          @click="deleteMessage(index)"
                        >
                          <Trash2 class="h-3.5 w-3.5" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent side="bottom">删除</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
              </template>
            </div>
          </div>
        </div>

        <!-- 页面右边中间：章节快速导航工具 (统一小横条规格，与主侧边栏一致的 Tooltip 浮动提示) -->
        <div
          v-if="userQuestions.length >= 1"
          class="absolute right-2 sm:right-3.5 top-1/2 -translate-y-1/2 z-30 flex flex-col items-end gap-1 py-1.5 select-none max-h-[70vh] overflow-y-auto scrollbar-none"
        >
          <Tooltip
            v-for="(item, qIdx) in userQuestions"
            :key="'nav-chapter-' + item.index"
            :delay-duration="100"
          >
            <TooltipTrigger as-child>
              <button
                type="button"
                class="group/bar relative flex items-center justify-end py-0.5 px-1 cursor-pointer outline-none bg-transparent border-none shrink-0"
                @click="jumpToMessage(item.index)"
              >
                <!-- 章节横条：统一高4px，紧凑间距，默认宽度统一为16px，选中不变宽，仅鼠标悬停时动态变宽至24px -->
                <div
                  class="h-1 min-h-[4px] max-h-[4px] w-4 rounded-full transition-all duration-200 shrink-0 group-hover/bar:w-6 group-hover/bar:bg-neutral-950 dark:group-hover/bar:bg-white"
                  :class="activeChapterMsgIndex === item.index ? 'bg-neutral-950 dark:bg-white' : 'bg-neutral-400 dark:bg-neutral-600'"
                />
              </button>
            </TooltipTrigger>
            <TooltipContent
              side="left"
              :side-offset="8"
              class="max-w-[16.25rem] truncate"
            >
              <span class="font-semibold mr-1.5 opacity-80">#{{ qIdx + 1 }}</span>
              <span>{{ item.msg.content || '对话提问' }}</span>
            </TooltipContent>
          </Tooltip>
        </div>

        <!-- 悬浮回到底部按钮（向上翻阅长对话时浮现） -->
        <button
          v-if="showScrollBottomBtn && messages.length > 0"
          type="button"
          aria-label="滚动到最新消息"
          class="absolute bottom-36 left-1/2 -translate-x-1/2 z-30 h-8 px-3 rounded-full bg-card/95 border border-border/80 shadow-lg backdrop-blur-md text-xs text-foreground/85 hover:text-foreground hover:border-primary/40 active:scale-95 inline-flex items-center gap-1.5 transition-all cursor-pointer"
          @click="scrollToBottomSmooth"
        >
          <ChevronDown class="size-3.5 text-primary" />
          <span>回到底部</span>
        </button>

        <!-- 3. 底部输入卡片 (默认多层柔和深阴影，底色与主页完全统一) -->
        <div
          class="sticky bottom-0 w-full max-w-4xl 2xl:max-w-5xl mx-auto px-4 pt-1 bg-gradient-to-t from-background via-background/90 to-transparent shrink-0"
          style="padding-bottom: max(1rem, calc(1rem + env(safe-area-inset-bottom, 0px)));"
        >
          <div class="relative rounded-[26px] border border-border/80 dark:border-border/60 bg-card/95 dark:bg-card/80 backdrop-blur-md shadow-xl shadow-black/8 dark:shadow-[0_12px_36px_rgba(0,0,0,0.4)] focus-within:border-foreground/30 focus-within:ring-2 focus-within:ring-primary/10 transition-all p-3 sm:p-3.5 flex flex-col gap-2">
            <!-- 附件预览 -->
            <div v-if="attachments.length > 0" class="flex flex-wrap gap-1.5 px-1 py-0.5">
              <div v-for="(att, idx) in attachments" :key="'att-' + idx" class="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-muted border border-border text-xs">
                <span>{{ att.isImage ? '🖼️' : '📎' }}</span>
                <span class="max-w-[8.75rem] truncate text-[0.6875rem]">{{ att.name }}</span>
                <X class="h-3 w-3 text-muted-foreground hover:text-destructive cursor-pointer shrink-0 transition-colors ml-0.5" @click="removeAttachment(idx)" />
              </div>
            </div>

            <!-- 编辑状态提示条 -->
            <div v-if="editingMsgIndex !== null" class="px-3 py-1 bg-amber-500/10 rounded-lg flex items-center justify-between text-xs text-amber-600 dark:text-amber-400">
              <div class="flex items-center gap-1.5">
                <Pencil class="h-3.5 w-3.5" />
                <span>正在编辑提问 #{{ editingMsgIndex + 1 }}</span>
              </div>
              <Button variant="link" size="xs" class="p-0 h-auto text-xs text-amber-600 dark:text-amber-400 cursor-pointer" @click="cancelEditingMsg">
                取消编辑
              </Button>
            </div>

            <!-- 已挂载的引用笔记胶囊 -->
            <div v-if="selectedRefNotes.length > 0" class="flex items-center gap-1.5 flex-wrap px-1 pt-0.5">
              <span
                v-for="rn in selectedRefNotes"
                :key="rn.id"
                class="inline-flex items-center gap-1 h-6 px-2 rounded-full bg-primary/10 text-primary border border-primary/20 text-[0.6875rem] max-w-[12.5rem]"
              >
                <FileText class="h-3 w-3 shrink-0" />
                <span class="truncate">{{ rn.title }}</span>
                <button
                  type="button"
                  class="hover:text-destructive cursor-pointer ml-0.5"
                  @click="removeRefNote(rn.id)"
                >
                  <X class="h-3 w-3" />
                </button>
              </span>
            </div>

            <!-- 输入文本框 (Grok 占位符 "畅所欲言") -->
            <div class="relative">
              <textarea
                ref="textareaRef"
                v-model="inputPrompt"
                class="w-full px-1.5 py-1 pr-7 text-xs sm:text-[0.8125rem] bg-transparent text-foreground outline-none resize-none min-h-[44px] max-h-48 leading-relaxed placeholder:text-muted-foreground/60 scrollbar-none"
                placeholder="畅所欲言，或点击左下角 @ 引用我的笔记上下文"
                rows="2"
                :disabled="isStreaming"
                @keydown="handleKeyDown"
                @paste="handlePaste"
              />
              <button
                v-if="inputPrompt.length > 40 && !isStreaming"
                type="button"
                aria-label="清空输入"
                title="清空输入"
                class="absolute right-1 top-1 size-5 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.16] text-muted-foreground hover:text-foreground flex items-center justify-center transition-colors cursor-pointer"
                @click="inputPrompt = ''; textareaRef?.focus()"
              >
                <X class="size-3" />
              </button>
            </div>

            <!-- 底部操作行 (左侧：+ 附件、@ 引用笔记；右侧：模型切换与 Grok 圆形发送钮) -->
            <div class="flex items-center justify-between pt-0.5">
              <!-- 左侧操作区 -->
              <div class="flex items-center gap-1.5">
                <!-- + 附件上传按钮 -->
                <Tooltip>
                  <TooltipTrigger as-child>
                    <button
                      type="button"
                      class="size-7 sm:size-8 rounded-full flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-accent/80 transition-colors cursor-pointer"
                      @click="fileInputRef?.click()"
                    >
                      <Plus class="size-4" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">上传附件 / 图片</TooltipContent>
                </Tooltip>
                <input ref="fileInputRef" type="file" hidden @change="onFileSelect" />

                <!-- 自动检索个人知识库开关 (轻量免依赖 RAG) -->
                <Tooltip>
                  <TooltipTrigger as-child>
                    <button
                      type="button"
                      class="h-7 sm:h-8 px-2 rounded-full flex items-center gap-1 text-xs transition-colors cursor-pointer"
                      :class="
                        autoKnowledgeSearch
                          ? 'bg-primary/10 text-primary hover:bg-primary/15'
                          : 'text-muted-foreground hover:text-foreground hover:bg-accent/80'
                      "
                      @click="toggleAutoKnowledgeSearch"
                    >
                      <BookOpen class="size-3.5" />
                      <span class="text-[0.6875rem] font-medium hidden sm:inline">知识库</span>
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {{ autoKnowledgeSearch ? '已开启：自动检索我的笔记与书签' : '开启后提问时自动检索个人笔记与书签' }}
                  </TooltipContent>
                </Tooltip>

                <!-- @ 引用我的笔记上下文 -->
                <Popover v-model:open="notePickerOpen">
                  <PopoverTrigger as-child>
                    <button
                      type="button"
                      class="h-7 sm:h-8 px-2 rounded-full flex items-center gap-1 text-xs transition-colors cursor-pointer"
                      :class="
                        selectedRefNotes.length > 0
                          ? 'bg-primary/10 text-primary hover:bg-primary/15'
                          : 'text-muted-foreground hover:text-foreground hover:bg-accent/80'
                      "
                      title="引用我的笔记作为 AI 对话上下文"
                    >
                      <FileText class="size-3.5" />
                      <span class="text-[0.6875rem] font-medium">
                        {{ selectedRefNotes.length > 0 ? `已引用 ${selectedRefNotes.length} 篇笔记` : '引用笔记' }}
                      </span>
                    </button>
                  </PopoverTrigger>
                  <PopoverContent side="top" align="start" class="w-72 p-2 shadow-lg">
                    <div class="space-y-1.5">
                      <div class="relative">
                        <Input
                          v-model="notePickerQuery"
                          placeholder="搜索我的笔记标题或正文..."
                          class="h-7 pr-6 text-xs w-full"
                        />
                        <button
                          v-if="notePickerQuery"
                          type="button"
                          aria-label="清空搜索"
                          class="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                          @click="notePickerQuery = ''"
                        >
                          <X class="size-2.5" />
                        </button>
                      </div>
                      <ScrollArea class="h-44">
                        <div v-if="loadingRefNotes" class="py-10 text-center text-xs text-muted-foreground">
                          正在加载笔记...
                        </div>
                        <div v-else-if="filteredRefNotes.length === 0" class="py-10 text-center text-xs text-muted-foreground">
                          未找到匹配笔记
                        </div>
                        <div v-else class="space-y-0.5 pr-2">
                          <button
                            v-for="note in filteredRefNotes"
                            :key="note.id"
                            type="button"
                            class="w-full text-left flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs cursor-pointer transition-colors"
                            :class="
                              selectedRefNotes.some((x) => x.id === note.id)
                                ? 'bg-primary/10 text-primary font-medium'
                                : 'text-foreground/80 hover:bg-accent/60'
                            "
                            @click="toggleRefNote(note)"
                          >
                            <span class="truncate">{{ note.title }}</span>
                            <Check v-if="selectedRefNotes.some((x) => x.id === note.id)" class="h-3.5 w-3.5 shrink-0" />
                          </button>
                        </div>
                      </ScrollArea>
                      <div class="pt-1 border-t border-border flex items-center justify-between text-[0.6875rem] text-muted-foreground">
                        <span>最多同时引用 5 篇</span>
                        <button
                          v-if="selectedRefNotes.length > 0"
                          type="button"
                          class="text-destructive hover:underline cursor-pointer"
                          @click="selectedRefNotes = []"
                        >
                          清空引用
                        </button>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>

              <!-- 右侧操作区：字数/快捷键提示 + 模型选择 + 圆形发送钮 -->
              <div class="flex items-center gap-2">
                <span
                  v-if="inputPrompt.length > 100"
                  class="text-[10px] font-mono tabular-nums text-muted-foreground/70 select-none"
                >
                  {{ inputPrompt.length }} 字
                </span>
                <span v-else class="hidden lg:inline text-[10px] text-muted-foreground/55 select-none">
                  Enter 发送 · Shift+Enter 换行
                </span>
                <!-- 模型选择 Popover (与左上角助手一致的通透样式，无底色包裹) -->
                <Popover v-model:open="modelPopoverVisible">
                  <PopoverTrigger as-child>
                    <button
                      type="button"
                      class="group h-7 sm:h-8 px-2.5 sm:px-3 rounded-full hover:bg-muted/80 active:bg-muted data-[state=open]:bg-muted text-xs font-medium text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 transition-all cursor-pointer border border-transparent hover:border-border/40 data-[state=open]:border-border/40 select-none"
                    >
                      <span class="max-w-[8.125rem] truncate text-[0.6875rem] sm:text-xs font-medium text-foreground/80 group-hover:text-foreground">{{ selectedModel || '暂无模型' }}</span>
                      <ChevronDown class="size-3 text-muted-foreground/70 group-hover:text-foreground transition-transform duration-200 group-data-[state=open]:rotate-180 shrink-0" />
                    </button>
                  </PopoverTrigger>

                  <PopoverContent side="top" align="end" class="w-64 p-2 shadow-lg">
                    <div class="space-y-1.5">
                      <div class="relative">
                        <Input
                          v-model="modelSearchQuery"
                          placeholder="搜索模型..."
                          class="h-7 pr-6 text-xs w-full"
                        />
                        <button
                          v-if="modelSearchQuery"
                          type="button"
                          aria-label="清空搜索"
                          class="absolute right-1.5 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground cursor-pointer"
                          @click="modelSearchQuery = ''"
                        >
                          <X class="size-2.5" />
                        </button>
                      </div>
                        class="h-7 text-xs w-full"
                      />
                      <ScrollArea class="h-40">
                        <div v-if="filteredModelOptions.length === 0" class="flex flex-col items-center justify-center h-32 text-center text-xs text-muted-foreground px-2">
                          <p class="m-0 font-medium text-foreground/80">
                            {{ modelOptions.length === 0 ? '尚未配置 AI 模型' : '未找到匹配模型' }}
                          </p>
                          <p class="m-0 text-[0.6875rem] text-muted-foreground/70 mt-1">
                            {{ modelOptions.length === 0 ? '配置接口地址与 API Key 后即可开始对话' : '请尝试其他搜索关键词' }}
                          </p>
                          <Button
                            v-if="modelOptions.length === 0"
                            size="xs"
                            class="mt-2.5 h-7 px-2.5 text-[0.6875rem] gap-1 cursor-pointer"
                            @click="goToAiSettings"
                          >
                            <Settings class="size-3" />
                            <span>前往设置配置模型</span>
                          </Button>
                        </div>
                        <div v-else class="space-y-0.5 pr-2">
                          <div
                            v-for="m in filteredModelOptions"
                            :key="m"
                            class="flex items-center justify-between px-2 py-1 rounded-md text-xs cursor-pointer transition-colors"
                            :class="[
                              m === selectedModel
                                ? 'bg-accent text-accent-foreground font-semibold'
                                : 'text-muted-foreground hover:bg-accent/50 hover:text-foreground',
                            ]"
                            @click="selectModelOption(m)"
                          >
                            <span class="truncate">{{ m }}</span>
                            <Check v-if="m === selectedModel" class="h-3.5 w-3.5 text-primary" />
                          </div>
                        </div>
                      </ScrollArea>
                      <div class="pt-1 border-t border-border flex items-center justify-between gap-2">
                        <Button
                          variant="link"
                          size="xs"
                          class="p-0 h-auto text-[0.6875rem] text-muted-foreground hover:text-foreground cursor-pointer inline-flex items-center gap-1"
                          @click="goToAiSettings"
                        >
                          <Settings class="size-3" />
                          <span>配置模型</span>
                        </Button>
                        <Button
                          v-if="modelOptions.length > 0"
                          variant="link"
                          size="xs"
                          class="p-0 h-auto text-[0.6875rem] text-primary cursor-pointer"
                          @click="setDefaultModel"
                        >
                          设为默认模型
                        </Button>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>

                <!-- 发送 / 停止圆形按钮 (原生纯圆高亮箭头钮) -->
                <Tooltip>
                  <TooltipTrigger as-child>
                    <button
                      type="button"
                      class="size-8 rounded-full flex items-center justify-center transition-all cursor-pointer select-none"
                      :class="[
                        isStreaming
                          ? 'bg-destructive text-destructive-foreground hover:opacity-90 active:scale-95'
                          : (inputPrompt.trim() || attachments.length > 0)
                            ? 'bg-neutral-900 hover:bg-neutral-800 text-white dark:bg-white dark:text-neutral-900 dark:hover:bg-neutral-100 shadow-sm active:scale-95'
                            : 'bg-muted text-muted-foreground/40 cursor-not-allowed'
                      ]"
                      :disabled="!isStreaming && !inputPrompt.trim() && attachments.length === 0"
                      @click="isStreaming ? stopGenerating() : sendMessage()"
                    >
                      <Square v-if="isStreaming" class="size-3.5 fill-current" />
                      <ArrowUp v-else class="size-4 stroke-[2.5]" />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent side="top">
                    {{ isStreaming ? '停止生成' : '发送 (Enter)' }}
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- 角色配置/编辑弹窗 -->
      <Dialog :open="showRoleModal" @update:open="showRoleModal = $event">
        <DialogContent class="sm:max-w-[27.5rem]">
          <DialogHeader>
            <DialogTitle>{{ isEditingExistingRole ? '编辑角色与提示词' : '自定义角色与提示词' }}</DialogTitle>
            <DialogDescription class="sr-only">配置自定义 AI 角色名称、图标与系统提示词</DialogDescription>
          </DialogHeader>

          <div class="space-y-3 py-2">
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">角色名称</label>
              <Input v-model="editingRole.name" placeholder="例如：安全审计专家、代码架构师..." />
            </div>
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">图标 (Emoji)</label>
              <Input v-model="editingRole.icon" placeholder="⚡" maxlength="4" class="w-20 text-center" />
            </div>
            <div class="space-y-1.5">
              <label class="block text-xs font-medium text-foreground/80">角色系统提示词 (System Prompt)</label>
              <Textarea
                v-model="editingRole.prompt"
                :rows="5"
                placeholder="详细描述该角色的专业背景、回答风格与输出格式规范..."
                class="resize-none"
              />
            </div>
          </div>

          <DialogFooter class="gap-2">
            <Button variant="outline" @click="showRoleModal = false">取消</Button>
            <Button @click="saveCustomRole">保存并启用</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
</template>
