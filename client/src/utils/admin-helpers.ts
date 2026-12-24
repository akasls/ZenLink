export interface AdminCategoryLike {
  id: number;
  name: string;
  parent_id?: number | null;
  sort_order?: number;
  [key: string]: any;
}

export interface AdminCategoryNode<T extends AdminCategoryLike = AdminCategoryLike> extends AdminCategoryLike {
  children: T[];
}

export function normalizeBookmarkUrl(
  raw: string
): { ok: true; url: string } | { ok: false; reason: 'invalid_scheme' | 'invalid_url' } {
  let cleanUrl = (raw || '').trim();
  if (!cleanUrl) return { ok: false, reason: 'invalid_url' };
  if (!/^https?:\/\//i.test(cleanUrl)) {
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(cleanUrl)) {
      return { ok: false, reason: 'invalid_scheme' };
    }
    cleanUrl = 'https://' + cleanUrl;
  }
  try {
    const parsed = new URL(cleanUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { ok: false, reason: 'invalid_scheme' };
    }
    return { ok: true, url: cleanUrl };
  } catch {
    return { ok: false, reason: 'invalid_url' };
  }
}

export function buildPaginationItems(currentPage: number, totalPages: number): Array<number | '...'> {
  const total = Math.max(1, Math.floor(totalPages || 1));
  const cur = Math.min(total, Math.max(1, Math.floor(currentPage || 1)));
  if (total <= 7) {
    return Array.from({ length: total }, (_, i) => i + 1);
  }
  const pages: Array<number | '...'> = [1];
  if (cur > 3) pages.push('...');
  const start = Math.max(2, cur - 1);
  const end = Math.min(total - 1, cur + 1);
  for (let i = start; i <= end; i++) {
    pages.push(i);
  }
  if (cur < total - 2) pages.push('...');
  pages.push(total);
  return pages;
}

export function buildCategoryTree<T extends AdminCategoryLike>(categories: T[]): Array<T & { children: T[] }> {
  const tops: T[] = [];
  const childrenMap = new Map<number, T[]>();
  for (const c of categories) {
    if (!c.parent_id) {
      tops.push(c);
    } else {
      let arr = childrenMap.get(c.parent_id);
      if (!arr) {
        arr = [];
        childrenMap.set(c.parent_id, arr);
      }
      arr.push(c);
    }
  }
  tops.sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0));
  return tops.map((t) => ({
    ...t,
    children: (childrenMap.get(t.id) || []).sort((a, b) => (a.sort_order || 0) - (b.sort_order || 0)),
  }));
}

export function flattenCategoryOptions<T extends AdminCategoryLike>(
  categories: T[],
  options?: { includeAll?: boolean; allLabel?: string; includeOrphans?: boolean }
): Array<{ id: number; name: string }> {
  const tree = buildCategoryTree(categories);
  const out: Array<{ id: number; name: string }> = [];
  if (options?.includeAll) {
    out.push({ id: 0, name: options.allLabel || '全部分类' });
  }
  const seen = new Set<number>();
  for (const top of tree) {
    out.push({ id: top.id, name: top.name });
    seen.add(top.id);
    for (const sub of top.children) {
      out.push({ id: sub.id, name: `└ ${sub.name}` });
      seen.add(sub.id);
    }
  }
  if (options?.includeOrphans) {
    for (const c of categories) {
      if (!seen.has(c.id)) {
        out.push({ id: c.id, name: c.name });
      }
    }
  }
  return out;
}

export function parseNetscapeBookmarksHtml(htmlText: string): { categories: any[]; bookmarks: any[] } {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, 'text/html');
  const categories: any[] = [];
  const bookmarks: any[] = [];
  const catMap = new Map<string, number>();
  let nextCatId = 1;

  const ensureCat = (name: string, parentId: number | null): number => {
    const clean = name.trim().slice(0, 50);
    const key = `${parentId ?? 'root'}::${clean}`;
    const existing = catMap.get(key);
    if (existing) return existing;
    const id = nextCatId++;
    catMap.set(key, id);
    categories.push({ id, name: clean, icon: 'pi pi-folder', parentId, isPrivate: false, sortOrder: id });
    return id;
  };

  const ignoredRoots = new Set([
    '书签栏',
    '书签菜单',
    '其他书签',
    'Bookmarks',
    'Bookmarks Bar',
    'Bookmarks Menu',
    'Other Bookmarks',
    'Favorites Bar',
  ]);

  const walkDl = (dl: Element, topCatId: number | null, subCatId: number | null) => {
    for (const child of Array.from(dl.children)) {
      if (child.tagName === 'DT') {
        const h3 = child.querySelector(':scope > h3');
        const subDl =
          child.querySelector(':scope > dl') ||
          (child.nextElementSibling?.tagName === 'DL' ? child.nextElementSibling : null);
        if (h3) {
          const folderName = (h3.textContent || '').trim();
          let nextTop = topCatId;
          let nextSub = subCatId;
          if (folderName && !ignoredRoots.has(folderName)) {
            if (topCatId === null) {
              nextTop = ensureCat(folderName, null);
              nextSub = null;
            } else if (subCatId === null) {
              nextSub = ensureCat(folderName, topCatId);
            }
          }
          if (subDl) walkDl(subDl, nextTop, nextSub);
          continue;
        }
        const a = child.querySelector(':scope > a');
        if (a) {
          const href = a.getAttribute('href')?.trim() || '';
          const title = (a.textContent || '').trim();
          const icon = a.getAttribute('icon') || '';
          if (href && /^https?:\/\//i.test(href)) {
            bookmarks.push({
              title: (title || href).slice(0, 200),
              url: href,
              description: '',
              favicon: icon,
              categoryId: subCatId ?? topCatId ?? null,
              isPrivate: false,
            });
          }
        }
      } else if (child.tagName === 'DL') {
        walkDl(child, topCatId, subCatId);
      }
    }
  };

  const rootDl = doc.querySelector('dl');
  if (rootDl) {
    walkDl(rootDl, null, null);
  } else {
    for (const a of Array.from(doc.querySelectorAll('a'))) {
      const href = a.getAttribute('href')?.trim() || '';
      const title = (a.textContent || '').trim();
      const icon = a.getAttribute('icon') || '';
      if (href && /^https?:\/\//i.test(href)) {
        bookmarks.push({
          title: (title || href).slice(0, 200),
          url: href,
          description: '',
          favicon: icon,
          categoryId: null,
          isPrivate: false,
        });
      }
    }
  }
  return { categories, bookmarks };
}
