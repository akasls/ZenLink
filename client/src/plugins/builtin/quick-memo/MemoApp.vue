<script setup lang="ts">
import { ref, computed, watch, nextTick, inject, onMounted, onDeactivated, onUnmounted } from 'vue';
import { Search, Plus, Trash2, Recycle, RotateCcw, X, Copy, Check, Download, ListChecks, Mic, Square, Play, Pause } from 'lucide-vue-next';
import { useMemoStore, type MemoVoiceClip } from '@/stores/memos';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { Button } from '@/components/ui/button';
import { PluginSubViewHeader } from '@/plugins/sdk';

const props = withDefaults(defineProps<{ active?: boolean }>(), { active: true });

const memoStore = useMemoStore();
const searchQuery = ref('');
const mobileListOpen = ref(false);
const activeSubView = ref<'memo' | 'trash'>('memo');
const titleInputRef = ref<HTMLInputElement | null>(null);
const contentTextareaRef = ref<HTMLTextAreaElement | null>(null);
const copiedMemo = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | null = null;

// ==================== 内嵌语音备忘（语音转文字 + 语音片段录制） ====================
const isRecordingVoice = ref(false);
const voiceSeconds = ref(0);
const interimTranscript = ref('');
const playingClipId = ref<string | null>(null);
let voiceTimer: ReturnType<typeof setInterval> | null = null;
let speechRec: any = null;
let mediaRecorder: MediaRecorder | null = null;
let mediaStream: MediaStream | null = null;
let audioChunks: Blob[] = [];
let clipAudioEl: HTMLAudioElement | null = null;

function formatVoiceDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function appendDictatedText(text: string) {
  const cleaned = text.trim();
  if (!cleaned) return;
  if (!currentMemo.value) {
    memoStore.createMemo({ title: '语音备忘', content: cleaned });
    return;
  }
  const prev = currentMemo.value.content || '';
  const sep = prev && !prev.endsWith('\n') && !prev.endsWith(' ') ? ' ' : '';
  memoStore.updateMemo(currentMemo.value.id, { content: prev + sep + cleaned });
}

let isComponentUnmounted = false;
let startingVoice = false;

function stopVoiceRecording(force = false) {
  if (!force && !isRecordingVoice.value && !startingVoice) return;
  isRecordingVoice.value = false;
  startingVoice = false;
  interimTranscript.value = '';
  if (voiceTimer) {
    clearInterval(voiceTimer);
    voiceTimer = null;
  }
  if (speechRec) {
    try { speechRec.stop(); } catch {}
    speechRec = null;
  }
  if (mediaRecorder && mediaRecorder.state !== 'inactive') {
    try { mediaRecorder.stop(); } catch {}
  } else if (mediaStream) {
    mediaStream.getTracks().forEach((t) => t.stop());
    mediaStream = null;
  }
}

async function startVoiceRecording() {
  if (isRecordingVoice.value) {
    stopVoiceRecording();
    return;
  }
  if (startingVoice) return;
  startingVoice = true;
  activeSubView.value = 'memo';
  if (!currentMemo.value) {
    memoStore.createMemo({ title: '语音备忘', content: '' });
  }

  const targetMemoId = currentMemo.value?.id || memoStore.activeMemo?.id || '';
  const SpeechCtor = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  let startedAny = false;

  // 1. 尝试启动浏览器原生中文语音转文字
  if (SpeechCtor) {
    try {
      const rec = new SpeechCtor();
      rec.lang = 'zh-CN';
      rec.continuous = true;
      rec.interimResults = true;
      rec.onresult = (event: any) => {
        if (isComponentUnmounted) return;
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i++) {
          const res = event.results[i];
          if (res.isFinal) finalText += res[0]?.transcript || '';
          else interim += res[0]?.transcript || '';
        }
        interimTranscript.value = interim;
        if (finalText.trim()) {
          appendDictatedText(finalText);
        }
      };
      rec.onerror = () => {
        interimTranscript.value = '';
      };
      rec.onend = () => {
        interimTranscript.value = '';
      };
      rec.start();
      speechRec = rec;
      startedAny = true;
    } catch {
      speechRec = null;
    }
  }

  // 2. 同时尝试录制本地音频片段附加到当前备忘录
  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (isComponentUnmounted || !startingVoice) {
        stream.getTracks().forEach((t) => t.stop());
        if (speechRec) {
          try { speechRec.stop(); } catch {}
          speechRec = null;
        }
        return;
      }
      mediaStream = stream;
      audioChunks = [];
      const mr = new MediaRecorder(mediaStream);
      const startedAt = Date.now();
      mr.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunks.push(e.data);
      };
      mr.onstop = () => {
        const elapsed = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
        const blob = new Blob(audioChunks, { type: mr.mimeType || 'audio/webm' });
        mediaStream?.getTracks().forEach((t) => t.stop());
        mediaStream = null;
        mediaRecorder = null;
        if (blob.size > 1.8 * 1024 * 1024) {
          if (!isComponentUnmounted) {
            toast.warning('语音片段超过 1.8MB 上限，未能附加保存（已保留转写文字）');
          }
          return;
        }
        if (blob.size > 0 && targetMemoId) {
          const reader = new FileReader();
          reader.onload = () => {
            const dataUrl = typeof reader.result === 'string' ? reader.result : '';
            if (!dataUrl) return;
            const memo = memoStore.memos.find((m) => m.id === targetMemoId);
            if (!memo) return;
            const clip: MemoVoiceClip = {
              id: `vc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              dataUrl,
              duration: elapsed,
              createdAt: new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }),
            };
            const nextClips = [...(memo.voiceClips || []), clip].slice(-8);
            const saved = memoStore.updateMemo(targetMemoId, { voiceClips: nextClips }, true);
            if (!saved) {
              // Storage quota exceeded: roll back the newly attached voice clip so UI stays consistent
              memoStore.updateMemo(targetMemoId, { voiceClips: memo.voiceClips?.filter((c) => c.id !== clip.id) || [] }, true);
              if (!isComponentUnmounted) toast.error('本地存储空间不足，语音片段未能保存（已保留文字）');
              return;
            }
            if (!isComponentUnmounted) toast.success('语音备忘已保存至当前备忘录');
          };
          reader.onerror = () => {
            if (!isComponentUnmounted) toast.error('读取语音片段失败');
          };
          reader.readAsDataURL(blob);
        }
      };
      mr.start();
      mediaRecorder = mr;
      startedAny = true;
    } catch {
      if (!startedAny) {
        startingVoice = false;
        if (!isComponentUnmounted) toast.error('无法访问麦克风，请检查浏览器麦克风权限');
        return;
      }
    }
  }

  if (isComponentUnmounted || !startingVoice) {
    stopVoiceRecording(true);
    return;
  }

  if (!startedAny) {
    startingVoice = false;
    toast.warning('当前浏览器暂不支持语音录入');
    return;
  }

  startingVoice = false;
  isRecordingVoice.value = true;
  voiceSeconds.value = 0;
  if (voiceTimer) clearInterval(voiceTimer);
  voiceTimer = setInterval(() => {
    voiceSeconds.value += 1;
    if (voiceSeconds.value >= 120) {
      stopVoiceRecording();
    }
  }, 1000);
}

function togglePlayVoiceClip(clip: MemoVoiceClip) {
  if (playingClipId.value === clip.id && clipAudioEl) {
    clipAudioEl.pause();
    playingClipId.value = null;
    return;
  }
  if (clipAudioEl) {
    clipAudioEl.pause();
    clipAudioEl = null;
  }
  const audio = new Audio(clip.dataUrl);
  clipAudioEl = audio;
  playingClipId.value = clip.id;
  audio.onended = () => {
    if (playingClipId.value === clip.id) playingClipId.value = null;
  };
  audio.play().catch(() => {
    playingClipId.value = null;
    toast.error('播放语音片段失败');
  });
}

function removeVoiceClip(clipId: string) {
  if (!currentMemo.value) return;
  if (playingClipId.value === clipId && clipAudioEl) {
    clipAudioEl.pause();
    playingClipId.value = null;
  }
  const next = (currentMemo.value.voiceClips || []).filter((c) => c.id !== clipId);
  memoStore.updateMemo(currentMemo.value.id, { voiceClips: next });
}

const currentMemoLineCount = computed(() => {
  const c = currentMemo.value?.content || '';
  if (!c) return 0;
  return c.split(/\r?\n/).length;
});

function getMemoSnippet(content: string): string {
  const firstLine = (content || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '';
  return firstLine.slice(0, 48);
}

function handleExportMemo() {
  if (!currentMemo.value) return;
  const title = (currentMemo.value.title || '备忘录').trim();
  const body = `# ${title}\n\n${currentMemo.value.content || ''}`;
  const blob = new Blob([body], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|]/g, '_')}.md`;
  a.click();
  URL.revokeObjectURL(url);
  toast.success('已导出备忘录 (.md)');
}

function insertChecklistItem() {
  if (!currentMemo.value) return;
  const cur = currentMemo.value.content || '';
  const prefix = cur && !cur.endsWith('\n') ? '\n- [ ] ' : '- [ ] ';
  memoStore.updateMemo(currentMemo.value.id, { content: cur + prefix });
  nextTick(() => {
    const el = contentTextareaRef.value;
    if (el) {
      el.focus();
      el.setSelectionRange(el.value.length, el.value.length);
    }
  });
}

function handleSearchNavigate(delta: number) {
  const list = filteredMemos.value;
  if (list.length === 0) return;
  const idx = list.findIndex((m) => m.id === currentMemo.value?.id);
  const nextIdx = idx < 0 ? 0 : (idx + delta + list.length) % list.length;
  activeSubView.value = 'memo';
  memoStore.selectMemo(list[nextIdx].id);
}

async function handleCopyMemo() {
  if (!currentMemo.value) return;
  const text = [currentMemo.value.title.trim(), currentMemo.value.content.trim()].filter(Boolean).join('\n\n');
  if (!text) {
    toast.warning('当前备忘录为空');
    return;
  }
  try {
    await navigator.clipboard.writeText(text);
    copiedMemo.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copiedMemo.value = false; }, 1600);
    toast.success('已复制备忘录内容');
  } catch {
    toast.error('复制失败，请手动选中复制');
  }
}

function handleMemoKeydown(e: KeyboardEvent) {
  if (!props.active) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'n') {
    e.preventDefault();
    handleCreate();
  }
}

const windowMobileSidebar = inject<{ register: (fn: (() => void) | null) => void } | null>(
  'zenWindowMobileSidebar',
  null
);
const toggleMobileMemoSidebar = () => {
  mobileListOpen.value = !mobileListOpen.value;
};

watch(
  () => props.active,
  (isActive) => {
    if (isActive) {
      windowMobileSidebar?.register(toggleMobileMemoSidebar);
    } else {
      mobileListOpen.value = false;
      stopVoiceRecording(true);
      if (clipAudioEl) {
        clipAudioEl.pause();
        playingClipId.value = null;
      }
      windowMobileSidebar?.register(null);
    }
  },
  { immediate: true }
);

onDeactivated(() => {
  mobileListOpen.value = false;
  stopVoiceRecording(true);
  if (clipAudioEl) {
    clipAudioEl.pause();
    playingClipId.value = null;
  }
});

onMounted(() => {
  window.addEventListener('keydown', handleMemoKeydown);
});
onUnmounted(() => {
  isComponentUnmounted = true;
  stopVoiceRecording(true);
  if (clipAudioEl) {
    clipAudioEl.pause();
    clipAudioEl = null;
  }
  windowMobileSidebar?.register(null);
  window.removeEventListener('keydown', handleMemoKeydown);
  if (copiedTimer) clearTimeout(copiedTimer);
});

const filteredMemos = computed(() => {
  const q = searchQuery.value.trim().toLowerCase();
  if (!q) return memoStore.memos;
  return memoStore.memos.filter(
    (m) =>
      (m.title || '').toLowerCase().includes(q) ||
      (m.content || '').toLowerCase().includes(q)
  );
});

const currentMemo = computed(() => memoStore.activeMemo);

function formatListDate(ts: string): string {
  return String(ts || '').replace(/-/g, '/').slice(0, 16);
}

function handleCreate() {
  activeSubView.value = 'memo';
  memoStore.createMemo({ title: '', content: '' });
  mobileListOpen.value = false;
  nextTick(() => titleInputRef.value?.focus());
}

async function handleDelete(id: string) {
  const target = memoStore.memos.find((m) => m.id === id);
  if (target && (target.title.trim() || target.content.trim())) {
    try {
      await confirmBox(`确定将备忘录「${target.title.trim() || '无标题备忘录'}」移入回收站吗？`, '移入回收站', {
        confirmText: '移入回收站',
        destructive: true,
      });
    } catch {
      return;
    }
  }
  memoStore.deleteMemo(id);
  toast.success('已移入回收站');
}

function handleRestore(id: string) {
  memoStore.restoreMemo(id);
  toast.success('已从回收站恢复');
}

function handlePermanentDelete(id: string) {
  memoStore.permanentlyDeleteMemo(id);
  toast.success('已彻底删除');
}

async function handleEmptyTrash() {
  if (memoStore.trashedMemos.length === 0) return;
  try {
    await confirmBox('确定清空回收站中的所有备忘录吗？此操作不可撤销。', '清空回收站', {
      confirmText: '清空',
      destructive: true,
    });
  } catch {
    return;
  }
  memoStore.emptyTrash();
  toast.success('回收站已清空');
}

function onTitleInput(e: Event) {
  if (!currentMemo.value) return;
  memoStore.updateMemo(currentMemo.value.id, { title: (e.target as HTMLInputElement).value });
}

function onContentInput(e: Event) {
  if (!currentMemo.value) return;
  memoStore.updateMemo(currentMemo.value.id, { content: (e.target as HTMLTextAreaElement).value });
}

defineExpose({
  selectMemo: (id: string) => {
    activeSubView.value = 'memo';
    memoStore.selectMemo(id);
    mobileListOpen.value = false;
  },
  createNew: handleCreate,
});
</script>

<template>
  <div class="flex-1 min-h-0 h-full flex overflow-hidden relative">
    <!-- Mobile Drawer Backdrop -->
    <div
      v-if="mobileListOpen"
      class="md:hidden absolute inset-0 z-10 bg-black/35 backdrop-blur-[2px] transition-opacity"
      aria-hidden="true"
      @click="mobileListOpen = false"
    />

    <!-- Left Column: Unified Search + '+' Create Button + Memo List + Bottom Trash -->
    <aside
      class="w-60 sm:w-64 border-r flex-col shrink-0 overflow-hidden z-20"
      :class="mobileListOpen ? 'flex absolute inset-y-0 left-0 shadow-2xl md:static md:shadow-none' : 'hidden md:flex'"
      :style="{
        backgroundColor: 'var(--zen-window-header)',
        borderColor: 'var(--zen-glass-border)',
      }"
    >
      <div class="p-3 flex items-center gap-2 shrink-0">
        <div class="relative flex-1 min-w-0">
          <Search class="size-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            v-model="searchQuery"
            type="text"
            placeholder="搜索备忘录..."
            aria-label="搜索备忘录"
            class="w-full h-8 pl-8 pr-7 rounded-full bg-foreground/[0.06] text-xs text-foreground placeholder:text-muted-foreground/70 outline-none focus:bg-foreground/[0.1] transition-all"
            @keydown.esc.stop="searchQuery ? (searchQuery = '') : ($event.target as HTMLInputElement).blur()"
            @keydown.down.prevent="handleSearchNavigate(1)"
            @keydown.up.prevent="handleSearchNavigate(-1)"
          />
          <button
            v-if="searchQuery"
            type="button"
            aria-label="清空搜索"
            class="absolute right-2 top-1/2 -translate-y-1/2 size-4 rounded-full bg-foreground/10 hover:bg-foreground/20 flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors cursor-pointer"
            @click="searchQuery = ''"
          >
            <X class="size-2.5" />
          </button>
        </div>
        <button
          type="button"
          class="size-8 rounded-full bg-primary text-primary-foreground hover:opacity-90 active:scale-95 flex items-center justify-center shrink-0 cursor-pointer shadow-xs transition-all"
          title="新建备忘录 (Ctrl+N)"
          aria-label="新建备忘录"
          @click="handleCreate"
        >
          <Plus class="size-4 stroke-[2.4]" />
        </button>
      </div>

      <div class="flex-1 overflow-y-auto px-2 pb-3 space-y-1">
        <div
          v-for="m in filteredMemos"
          :key="m.id"
          class="group relative rounded-xl px-3 py-2.5 cursor-pointer transition-colors"
          :class="
            activeSubView === 'memo' && currentMemo?.id === m.id
              ? 'bg-primary text-primary-foreground shadow-sm'
              : 'text-foreground/85 hover:bg-foreground/[0.05]'
          "
          @click="activeSubView = 'memo'; memoStore.selectMemo(m.id); mobileListOpen = false"
        >
          <div class="flex items-center justify-between gap-1.5">
            <span class="text-xs font-semibold truncate">
              {{ m.title.trim() || '无标题备忘录' }}
            </span>
            <button
              type="button"
              class="opacity-70 sm:opacity-0 sm:group-hover:opacity-100 size-5 rounded-full flex items-center justify-center shrink-0 transition-all cursor-pointer"
              :class="
                activeSubView === 'memo' && currentMemo?.id === m.id
                  ? 'text-primary-foreground/85 hover:text-primary-foreground hover:bg-black/15'
                  : 'text-muted-foreground hover:text-destructive hover:bg-destructive/15'
              "
              title="移入回收站"
              @click.stop="handleDelete(m.id)"
            >
              <Trash2 class="size-3" />
            </button>
          </div>
          <div
            v-if="getMemoSnippet(m.content)"
            class="text-[11px] mt-0.5 truncate"
            :class="activeSubView === 'memo' && currentMemo?.id === m.id ? 'opacity-85' : 'text-muted-foreground'"
          >
            {{ getMemoSnippet(m.content) }}
          </div>
          <div
            class="text-[10px] tabular-nums mt-0.5 truncate"
            :class="activeSubView === 'memo' && currentMemo?.id === m.id ? 'opacity-70' : 'text-muted-foreground/70'"
          >
            {{ formatListDate(m.updatedAt) }}
          </div>
        </div>

        <div v-if="filteredMemos.length === 0" class="py-12 px-3 text-center text-xs text-muted-foreground space-y-2">
          <div>{{ searchQuery.trim() ? '暂无匹配的备忘录' : '还没有备忘录' }}</div>
          <button
            v-if="searchQuery.trim()"
            type="button"
            class="px-2.5 py-1 rounded-full bg-foreground/[0.08] hover:bg-foreground/[0.14] text-[11px] text-foreground transition-colors cursor-pointer"
            @click="searchQuery = ''"
          >
            清空搜索
          </button>
        </div>
      </div>

      <!-- Bottom-Left Sub-View: Trash -->
      <div class="p-2 border-t shrink-0 space-y-0.5" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <button
          type="button"
          class="w-full flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-xs transition-colors cursor-pointer"
          :class="
            activeSubView === 'trash'
              ? 'bg-primary text-primary-foreground font-semibold shadow-sm'
              : 'text-foreground/80 hover:text-foreground hover:bg-foreground/[0.06]'
          "
          @click="activeSubView = 'trash'; mobileListOpen = false"
        >
          <span class="flex items-center gap-2">
            <Recycle class="size-3.5 opacity-80" />
            <span>回收站</span>
          </span>
          <span v-if="memoStore.trashedMemos.length > 0" class="text-[10px] font-mono tabular-nums opacity-75">
            {{ memoStore.trashedMemos.length }}
          </span>
        </button>
      </div>
    </aside>

    <!-- Right Column: Inline Trash / Pure Clean Writing Canvas with Embedded Voice Memo -->
    <section class="flex-1 min-w-0 flex flex-col overflow-hidden">
      <!-- Inline Trash View (no nested modal dialog, no back button, no title icon) -->
      <div v-if="activeSubView === 'trash'" class="flex-1 min-h-0 flex flex-col px-4 sm:px-6 pt-4 sm:pt-5 pb-4 gap-3">
        <PluginSubViewHeader title="备忘录回收站" :count="memoStore.trashedMemos.length">
          <template #actions>
            <Button
              v-if="memoStore.trashedMemos.length > 0"
              variant="ghost"
              size="sm"
              class="h-7 px-2.5 text-xs text-destructive hover:text-destructive cursor-pointer shrink-0"
              @click="handleEmptyTrash"
            >
              清空回收站
            </Button>
          </template>
        </PluginSubViewHeader>

        <div v-if="memoStore.trashedMemos.length === 0" class="flex-1 flex flex-col items-center justify-center text-xs text-muted-foreground gap-2">
          <Recycle class="size-8 opacity-35" />
          <span>回收站空空如也</span>
        </div>
        <div v-else class="flex-1 overflow-y-auto space-y-2 pr-1">
          <div
            v-for="item in memoStore.trashedMemos"
            :key="item.id"
            class="flex items-center justify-between gap-2 p-3 rounded-xl bg-card border border-border/60 hover:border-border transition-colors"
          >
            <div class="min-w-0 flex-1">
              <div class="text-xs font-semibold text-foreground truncate">
                {{ item.title.trim() || '无标题备忘录' }}
              </div>
              <div class="text-[11px] text-muted-foreground truncate mt-0.5">
                {{ item.content.trim().slice(0, 80) || '无正文内容' }}
              </div>
            </div>
            <div class="flex items-center gap-1 shrink-0">
              <Button variant="ghost" size="icon-xs" title="恢复" class="cursor-pointer" @click="handleRestore(item.id)">
                <RotateCcw class="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                title="永久删除"
                class="text-destructive hover:text-destructive cursor-pointer"
                @click="handlePermanentDelete(item.id)"
              >
                <Trash2 class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>
      </div>

      <div v-else-if="currentMemo" class="flex-1 min-h-0 flex flex-col px-5 sm:px-8 pt-5 pb-4">
        <div class="flex items-center gap-2 mb-3 shrink-0">
          <input
            ref="titleInputRef"
            :value="currentMemo.title"
            type="text"
            placeholder="输入备忘录标题..."
            class="flex-1 min-w-0 bg-transparent text-xl sm:text-2xl font-bold text-foreground placeholder:text-muted-foreground/45 outline-none"
            @input="onTitleInput"
            @keydown.enter.prevent="contentTextareaRef?.focus()"
          />
          <button
            type="button"
            class="h-8 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 shrink-0 transition-all active:scale-95 cursor-pointer"
            :class="
              isRecordingVoice
                ? 'bg-rose-500 text-white shadow-sm'
                : 'bg-foreground/[0.07] hover:bg-foreground/[0.12] text-foreground'
            "
            :title="isRecordingVoice ? '停止语音备忘' : '直接说话记录语音备忘'"
            @click="startVoiceRecording"
          >
            <Square v-if="isRecordingVoice" class="size-3 fill-current" />
            <Mic v-else class="size-3.5 text-primary" />
            <span class="tabular-nums">{{ isRecordingVoice ? formatVoiceDuration(voiceSeconds) : '语音备忘' }}</span>
          </button>
        </div>

        <!-- 实时语音转写提示条 -->
        <div
          v-if="isRecordingVoice"
          class="mb-2.5 px-3 py-2 rounded-xl bg-rose-500/10 border border-rose-500/25 flex items-center gap-2 text-xs text-rose-600 dark:text-rose-300 shrink-0"
        >
          <span class="size-2 rounded-full bg-rose-500 animate-pulse shrink-0" />
          <span class="truncate flex-1">
            {{ interimTranscript ? `正在识别：${interimTranscript}` : '正在聆听，可直接说话转文字并同步录制语音片段...' }}
          </span>
        </div>

        <!-- 已录制的语音片段列表 -->
        <div
          v-if="currentMemo.voiceClips && currentMemo.voiceClips.length > 0"
          class="mb-3 flex items-center gap-2 flex-wrap shrink-0"
        >
          <div
            v-for="clip in currentMemo.voiceClips"
            :key="clip.id"
            class="inline-flex items-center gap-1.5 pl-1.5 pr-2 py-1 rounded-full border text-xs bg-foreground/[0.04]"
            :style="{ borderColor: 'var(--zen-glass-border)' }"
          >
            <button
              type="button"
              class="size-6 rounded-full bg-primary text-primary-foreground flex items-center justify-center shrink-0 cursor-pointer hover:opacity-90"
              :title="playingClipId === clip.id ? '暂停' : '播放语音'"
              @click="togglePlayVoiceClip(clip)"
            >
              <Pause v-if="playingClipId === clip.id" class="size-3 fill-current" />
              <Play v-else class="size-3 fill-current ml-0.5" />
            </button>
            <span class="font-mono tabular-nums text-[11px] text-foreground/90">{{ formatVoiceDuration(clip.duration) }}</span>
            <span class="text-[10px] text-muted-foreground">{{ clip.createdAt }}</span>
            <button
              type="button"
              class="size-4 rounded-full hover:bg-destructive/15 hover:text-destructive text-muted-foreground flex items-center justify-center cursor-pointer"
              title="删除语音片段"
              @click="removeVoiceClip(clip.id)"
            >
              <X class="size-2.5" />
            </button>
          </div>
        </div>

        <textarea
          ref="contentTextareaRef"
          :value="currentMemo.content"
          placeholder="开始记录想法、待办清单、灵感或工作笔记..."
          class="flex-1 w-full resize-none bg-transparent text-sm leading-7 text-foreground/90 placeholder:text-muted-foreground/55 outline-none"
          @input="onContentInput"
        />

        <!-- Bottom Timestamps & Quick Copy Footer -->
        <div
          class="pt-3 mt-2 border-t text-[11px] text-muted-foreground/75 tabular-nums flex items-center justify-between gap-2 flex-nowrap overflow-x-auto scrollbar-none shrink-0"
          :style="{ borderColor: 'var(--zen-glass-border)' }"
        >
          <div class="flex items-center gap-2 shrink-0 whitespace-nowrap">
            <span class="inline-flex items-center gap-1 text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 shrink-0">
              <span class="size-1.5 rounded-full bg-emerald-500" />
              已自动保存
            </span>
            <span class="hidden sm:inline shrink-0 tabular-nums">更新于 {{ currentMemo.updatedAt.slice(5, 16) }}</span>
          </div>
          <div class="flex items-center gap-1.5 shrink-0 whitespace-nowrap">
            <span class="hidden xs:inline sm:inline">{{ currentMemoLineCount }} 行 · {{ currentMemo.content.length }} 字</span>
            <span class="sm:hidden">{{ currentMemo.content.length }} 字</span>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-foreground/[0.08] text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
              title="插入待办清单项"
              aria-label="插入待办清单项"
              @click="insertChecklistItem"
            >
              <ListChecks class="size-3" />
              <span class="hidden sm:inline">清单</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-foreground/[0.08] text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
              title="导出为 Markdown 文件"
              aria-label="导出备忘录"
              @click="handleExportMemo"
            >
              <Download class="size-3" />
              <span class="hidden sm:inline">导出</span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-foreground/[0.08] text-muted-foreground hover:text-foreground active:scale-95 transition-all cursor-pointer"
              title="复制当前备忘录"
              aria-label="复制当前备忘录"
              @click="handleCopyMemo"
            >
              <Check v-if="copiedMemo" class="size-3 text-emerald-500" />
              <Copy v-else class="size-3" />
              <span>{{ copiedMemo ? '已复制' : '复制' }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Empty State -->
      <div v-else class="flex-1 flex flex-col items-center justify-center gap-3 p-6 text-center">
        <p class="text-sm text-muted-foreground m-0">还没有备忘录，点击下方按钮立即新建</p>
        <button
          type="button"
          class="h-8 px-4 rounded-full bg-primary hover:opacity-90 text-primary-foreground text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-opacity"
          @click="handleCreate"
        >
          <Plus class="size-3.5" />
          <span>新建备忘录</span>
        </button>
      </div>
    </section>
  </div>
</template>
