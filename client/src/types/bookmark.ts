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
  icon: string;
  parent_id: number | null;
  sort_order: number;
  is_private?: number;
  children?: CategoryItem[];
}

export type { PluginOpenPayload } from './plugin-events';
