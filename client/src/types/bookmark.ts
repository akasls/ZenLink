export type BookmarkDensity = 'comfortable' | 'compact' | 'list';

export interface Bookmark {
  id: number;
  title: string;
  description: string;
  url: string;
  backup_url: string | null;
  favicon: string;
  is_private: number;
  status: string;
  category_id: number | null;
  sort_order: number;
}

export interface CategoryItem {
  id: number;
  name: string;
  icon?: string | null;
  parent_id?: number | null;
  sort_order?: number;
  is_private?: number;
  children?: CategoryItem[];
}

export interface PluginOpenPayload {
  noteId?: number;
  createNew?: boolean;
  memoId?: string;
  conversationId?: string;
  filter?: string;
  date?: string;
  city?: string;
  mountPath?: string;
  [key: string]: unknown;
}
