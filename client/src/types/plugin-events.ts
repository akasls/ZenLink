import type { Component } from 'vue';
import type { ReminderStats } from '@/api';

export interface NoteSummary {
  id: number;
  title?: string;
  content?: string;
  category_id?: number | null;
  tags?: string[] | string;
  updated_at?: string;
}

export interface NoteTagSummary {
  name: string;
  count: number;
}

export interface NoteCategorySummary {
  id: number;
  name: string;
  count?: number;
  note_count?: number;
  icon?: string;
}

export interface NotesSidebarState {
  notes: NoteSummary[];
  tags: NoteTagSummary[];
  categories: NoteCategorySummary[];
  selectedTag: string | null;
  selectedCategoryId: number | null;
  selectedNoteId: number | null;
}

export interface AiConversationSummary {
  id: string;
  title?: string;
  updatedAt?: string | number;
}

export interface AiProjectSummary {
  id: string;
  name?: string;
}

export interface AiSidebarState {
  conversations: AiConversationSummary[];
  activeConversationId: string | null;
  projects?: AiProjectSummary[];
  selectedProjectId?: string | null;
  isPrivateMode?: boolean;
}

export interface ImgbedSidebarState {
  categories: Array<{ id: number; name: string; count: number }>;
  total: number;
  uncategorized: number;
  selectedCategoryId: string | number;
}

export interface ReminderSidebarState {
  stats: Partial<ReminderStats>;
  activeFilter: string;
}

export type ClipboardFilterType = 'all' | 'text' | 'image' | 'file';

export interface ClipboardSidebarState {
  total: number;
  textCount: number;
  imageCount: number;
  fileCount: number;
  activeType: ClipboardFilterType;
}

export interface DriveSidebarState {
  drives: Array<{ id: string; mount_path: string; name: string }>;
  activeMountPath: string;
  canUpload?: boolean;
}

export type SnippetCategoryFilter = 'all' | 'command' | 'code' | 'prompt' | 'sql' | 'config' | 'other';

export interface SnippetSidebarState {
  categoryFilter: string;
  categoryCounts: Record<string, number>;
}

export interface PluginOpenPayload {
  noteId?: number;
  note?: NoteSummary;
  createNew?: boolean;
  memoId?: string;
  conversationId?: string;
  query?: string;
  path?: string;
  filter?: string;
  date?: string;
  city?: string;
  [key: string]: unknown;
}

export interface NotesPanelHandle {
  createNote: () => void;
  selectNote: (note: NoteSummary) => void;
  selectNoteById: (id: number) => void;
  filterByCategory: (catId: number | null) => void;
  filterByTag: (tag: string | null) => void;
  setSearchQuery: (q: string) => void;
  openGraphDialog: () => void;
  openAllNoteSharesDialog: () => void;
  openNoteTrash: () => void;
  openSettings: () => void;
  openSketchpad: () => void;
  openOutliner: () => void;
  loadCategories: () => void;
  loadNotes: () => void;
}

export interface SnippetsPanelHandle {
  setCategoryFilter: (cat: SnippetCategoryFilter) => void;
  openCreate: () => void;
  openTrashModal: () => void;
  setSearchQuery: (q: string) => void;
}

export interface AiChatPanelHandle {
  createNewConversation: () => void;
  selectConversation: (id: string) => void;
  deleteConversation: (id: string) => void;
}

export interface ImageHostPanelHandle {
  selectCategory: (cid: string | number) => void;
  triggerUpload: () => void;
  openCreateCategory: () => void;
  openTrashDialog: () => void;
  openSettings: () => void;
  enterSelectionMode: () => void;
  setSearchQuery: (q: string) => void;
  reload: () => void;
}

export interface OpenListPanelHandle {
  navigateTo: (path: string) => void;
  triggerUpload: () => void;
  openShareManager: () => void;
  openSettings: () => void;
  openTrash: () => void;
  setSearchQuery: (q: string) => void;
  reload: () => void;
}

export interface RemindersPanelHandle {
  selectFilter: (filter: string) => void;
  openCreate: () => void;
  openIcsDialog: () => void;
  setSearchQuery: (q: string) => void;
  reload: () => void;
}

export interface ClipboardPanelHandle {
  selectType: (type: ClipboardFilterType) => void;
  openCreateEditor: () => void;
  openShareManagerDialog: () => void;
  openTrashDialog: () => void;
  triggerUpload: () => void;
  setSearchQuery: (q: string) => void;
  loadItems: () => void;
}

export interface MemoAppHandle {
  createNew: () => void;
  selectMemo: (id: string) => void;
}

export interface CountdownAppHandle {
  openCreate: () => void;
  selectCountdown: (id: string) => void;
}

export interface SidebarNavOption<T extends string = string> {
  id: T;
  label: string;
  icon: Component;
}
