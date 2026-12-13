/**
 * ZenLink Guest Local Storage Engine
 * 未登录访客模式下，为支持纯浏览器存储的功能（在线笔记、待办日历、代码片段）
 * 提供与服务端 API 响应结构完全一致的 localStorage 本地持久化实现。
 */

const KEYS = {
  notes: 'zl_guest_notes_v1',
  noteCategories: 'zl_guest_note_cats_v1',
  reminders: 'zl_guest_reminders_v1',
  snippets: 'zl_guest_snippets_v1',
} as const;

export function isGuestMode(): boolean {
  try {
    return !localStorage.getItem('zenlink_token');
  } catch {
    return true;
  }
}

function ok<T>(data: T): Promise<{ data: T }> {
  return Promise.resolve({ data });
}

function guestBlocked(feature = '该功能'): Promise<never> {
  return Promise.reject({
    response: {
      status: 401,
      data: { error: `${feature}需要登录后连接服务端使用，当前为本地访客模式` },
    },
  });
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {}
}

function nowIso(): string {
  return new Date().toISOString();
}

// ==================== 1. Guest Notes & Categories ====================

interface GuestNoteRecord {
  id: number;
  title: string;
  content: string;
  category_id: number | null;
  tags: string[];
  is_pinned: number;
  is_encrypted: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  deleted_at?: string | null;
}

interface GuestNoteCategoryRecord {
  id: number;
  name: string;
  icon: string;
  sort_order: number;
}

function loadGuestNotes(): GuestNoteRecord[] {
  const existing = readJson<GuestNoteRecord[] | null>(KEYS.notes, null);
  if (Array.isArray(existing)) return existing;
  const now = nowIso();
  const seeded: GuestNoteRecord[] = [
    {
      id: 1,
      title: '欢迎使用本地笔记',
      content:
        '# 欢迎使用 ZenLink 本地笔记\n\n当前处于**访客本地模式**，你的笔记、分类与标签会自动保存在当前浏览器中，无需注册即可使用。\n\n- 支持 Markdown 实时分栏预览\n- 支持分类、标签与知识图谱\n- 支持导出 `.md` / `.html` 文件备份\n',
      category_id: null,
      tags: ['入门'],
      is_pinned: 0,
      is_encrypted: 0,
      sort_order: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    },
  ];
  writeJson(KEYS.notes, seeded);
  return seeded;
}

function saveGuestNotes(list: GuestNoteRecord[]): void {
  writeJson(KEYS.notes, list);
}

function loadGuestNoteCategories(): GuestNoteCategoryRecord[] {
  return readJson<GuestNoteCategoryRecord[]>(KEYS.noteCategories, []);
}

function saveGuestNoteCategories(list: GuestNoteCategoryRecord[]): void {
  writeJson(KEYS.noteCategories, list);
}

export const guestNoteCategoryApi = {
  getAll() {
    const cats = loadGuestNoteCategories().sort((a, b) => a.sort_order - b.sort_order);
    const activeNotes = loadGuestNotes().filter((n) => !n.deleted_at);
    const categories = cats.map((c) => ({
      ...c,
      note_count: activeNotes.filter((n) => n.category_id === c.id).length,
      count: activeNotes.filter((n) => n.category_id === c.id).length,
    }));
    return ok({ categories });
  },
  create(data: { name: string; icon?: string }) {
    const cats = loadGuestNoteCategories();
    const nextId = cats.reduce((m, c) => Math.max(m, c.id), 0) + 1;
    const rec: GuestNoteCategoryRecord = {
      id: nextId,
      name: (data.name || '未命名分类').trim().slice(0, 40),
      icon: data.icon || 'folder',
      sort_order: cats.length,
    };
    cats.push(rec);
    saveGuestNoteCategories(cats);
    return ok({ category: rec });
  },
  update(id: number, data: { name?: string; icon?: string; sortOrder?: number }) {
    const cats = loadGuestNoteCategories();
    const target = cats.find((c) => c.id === id);
    if (!target) return guestBlocked('未找到分类');
    if (data.name !== undefined) target.name = data.name.trim().slice(0, 40);
    if (data.icon !== undefined) target.icon = data.icon;
    if (data.sortOrder !== undefined) target.sort_order = data.sortOrder;
    saveGuestNoteCategories(cats);
    return ok({ category: target });
  },
  delete(id: number) {
    const cats = loadGuestNoteCategories().filter((c) => c.id !== id);
    saveGuestNoteCategories(cats);
    const notes = loadGuestNotes().map((n) => (n.category_id === id ? { ...n, category_id: null } : n));
    saveGuestNotes(notes);
    return ok({ success: true });
  },
  reorder(ids: number[]) {
    const cats = loadGuestNoteCategories();
    const orderMap = new Map(ids.map((id, idx) => [id, idx]));
    cats.forEach((c) => {
      if (orderMap.has(c.id)) c.sort_order = orderMap.get(c.id)!;
    });
    saveGuestNoteCategories(cats);
    return ok({ success: true });
  },
};

export const guestNoteApi = {
  uploadAttachment() {
    return guestBlocked('上传附件');
  },
  getAll(params?: { categoryId?: number; tag?: string; search?: string }) {
    let list = loadGuestNotes().filter((n) => !n.deleted_at);
    if (params?.categoryId !== undefined && params.categoryId !== null) {
      list = list.filter((n) => n.category_id === Number(params.categoryId));
    }
    if (params?.tag) {
      const t = params.tag.trim();
      list = list.filter((n) => Array.isArray(n.tags) && n.tags.includes(t));
    }
    if (params?.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      list = list.filter(
        (n) =>
          (n.title || '').toLowerCase().includes(q) ||
          (n.content || '').toLowerCase().includes(q) ||
          (n.tags || []).some((tg) => tg.toLowerCase().includes(q))
      );
    }
    list.sort((a, b) => (b.is_pinned - a.is_pinned) || (a.sort_order - b.sort_order) || b.updated_at.localeCompare(a.updated_at));
    return ok({ notes: list });
  },
  getTags() {
    const active = loadGuestNotes().filter((n) => !n.deleted_at);
    const map = new Map<string, number>();
    for (const n of active) {
      for (const tg of n.tags || []) {
        map.set(tg, (map.get(tg) || 0) + 1);
      }
    }
    const tags = Array.from(map.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
    return ok({ tags });
  },
  getOne(id: number) {
    const note = loadGuestNotes().find((n) => n.id === id && !n.deleted_at);
    return ok({ note: note || null });
  },
  create(data: { title?: string; content?: string; categoryId?: number; tags?: string[]; isEncrypted?: boolean }) {
    const list = loadGuestNotes();
    const nextId = list.reduce((m, n) => Math.max(m, n.id), 0) + 1;
    const now = nowIso();
    const note: GuestNoteRecord = {
      id: nextId,
      title: data.title ?? '未命名笔记',
      content: data.content ?? '',
      category_id: data.categoryId ?? null,
      tags: Array.isArray(data.tags) ? data.tags : [],
      is_pinned: 0,
      is_encrypted: 0,
      sort_order: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };
    list.unshift(note);
    saveGuestNotes(list);
    return ok({ note });
  },
  importMarkdown(data: { categoryId?: number | null; files: Array<{ filename: string; content: string }> }) {
    const list = loadGuestNotes();
    let nextId = list.reduce((m, n) => Math.max(m, n.id), 0) + 1;
    const now = nowIso();
    const created: GuestNoteRecord[] = [];
    for (const f of data.files || []) {
      const title = (f.filename || '导入笔记').replace(/\.(md|markdown|txt)$/i, '').trim() || '导入笔记';
      const note: GuestNoteRecord = {
        id: nextId++,
        title,
        content: f.content || '',
        category_id: data.categoryId ?? null,
        tags: [],
        is_pinned: 0,
        is_encrypted: 0,
        sort_order: 0,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      list.unshift(note);
      created.push(note);
    }
    saveGuestNotes(list);
    return ok({ imported: created.length, skipped: 0, notes: created });
  },
  update(id: number, data: { title?: string; content?: string; categoryId?: number | null; isPinned?: number; tags?: string[] }) {
    const list = loadGuestNotes();
    const target = list.find((n) => n.id === id);
    if (!target) return ok({ note: null });
    if (data.title !== undefined) target.title = data.title;
    if (data.content !== undefined) target.content = data.content;
    if (data.categoryId !== undefined) target.category_id = data.categoryId;
    if (data.isPinned !== undefined) target.is_pinned = data.isPinned;
    if (data.tags !== undefined) target.tags = data.tags;
    target.updated_at = nowIso();
    saveGuestNotes(list);
    return ok({ note: target });
  },
  delete(id: number) {
    const list = loadGuestNotes();
    const target = list.find((n) => n.id === id);
    if (target) {
      target.deleted_at = nowIso();
      saveGuestNotes(list);
    }
    return ok({ success: true });
  },
  getTrash() {
    const trashed = loadGuestNotes()
      .filter((n) => Boolean(n.deleted_at))
      .sort((a, b) => (b.deleted_at || '').localeCompare(a.deleted_at || ''));
    return ok({ notes: trashed });
  },
  restore(id: number) {
    const list = loadGuestNotes();
    const target = list.find((n) => n.id === id);
    if (target) {
      target.deleted_at = null;
      saveGuestNotes(list);
    }
    return ok({ success: true });
  },
  permanentDelete(id: number) {
    saveGuestNotes(loadGuestNotes().filter((n) => n.id !== id));
    return ok({ success: true });
  },
  emptyTrash() {
    saveGuestNotes(loadGuestNotes().filter((n) => !n.deleted_at));
    return ok({ success: true });
  },
  getRevisions() {
    return ok({ revisions: [] });
  },
  restoreRevision() {
    return guestBlocked('历史版本恢复');
  },
  reorder(ids: number[]) {
    const list = loadGuestNotes();
    const orderMap = new Map(ids.map((id, idx) => [id, idx]));
    list.forEach((n) => {
      if (orderMap.has(n.id)) n.sort_order = orderMap.get(n.id)!;
    });
    saveGuestNotes(list);
    return ok({ success: true });
  },
  createShare() {
    return guestBlocked('公开分享外链');
  },
  getShares() {
    return ok({ shares: [] });
  },
  getAllShares() {
    return ok({ shares: [] });
  },
  deleteShare() {
    return guestBlocked('管理分享');
  },
};

// ==================== 2. Guest Reminders ====================

function loadGuestReminders(): any[] {
  return readJson<any[]>(KEYS.reminders, []);
}

function saveGuestReminders(list: any[]): void {
  writeJson(KEYS.reminders, list);
}

function computeReminderStats(list: any[]) {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const sevenDaysLater = new Date(now.getTime() + 7 * 86400_000);
  let total = 0;
  let pending = 0;
  let completed = 0;
  let overdue = 0;
  let today = 0;
  let upcoming = 0;
  let subscriptions = 0;
  let monthlyCost = 0;
  let yearlyCost = 0;
  let hasForeignCurrency = false;
  const fx: Record<string, number> = { CNY: 1, USD: 7.2, EUR: 7.8, HKD: 0.92, JPY: 0.048, GBP: 9.1 };

  for (const r of list) {
    total++;
    if (r.status === 'completed') {
      completed++;
      continue;
    }
    pending++;
    if (r.type === 'subscription') {
      subscriptions++;
      const price = Number(r.price || 0);
      if (price > 0) {
        const cur = String(r.currency || 'CNY').toUpperCase();
        if (cur !== 'CNY') hasForeignCurrency = true;
        const cny = price * (fx[cur] || 1);
        if (r.billing_cycle === 'weekly') {
          monthlyCost += cny * 4.33;
          yearlyCost += cny * 52;
        } else if (r.billing_cycle === 'monthly') {
          monthlyCost += cny;
          yearlyCost += cny * 12;
        } else if (r.billing_cycle === 'quarterly') {
          monthlyCost += cny / 3;
          yearlyCost += cny * 4;
        } else if (r.billing_cycle === 'yearly') {
          monthlyCost += cny / 12;
          yearlyCost += cny;
        }
      }
    }
    if (r.due_at) {
      const dueStr = String(r.due_at).slice(0, 10);
      const dueDate = new Date(r.due_at);
      if (dueStr === todayStr) today++;
      if (!Number.isNaN(dueDate.getTime())) {
        if (dueDate.getTime() < now.getTime() && dueStr < todayStr) overdue++;
        else if (dueDate.getTime() <= sevenDaysLater.getTime()) upcoming++;
      }
    }
  }

  return {
    total,
    pending,
    completed,
    overdue,
    today,
    upcoming,
    subscriptions,
    monthlyCost: Number(monthlyCost.toFixed(2)),
    yearlyCost: Number(yearlyCost.toFixed(2)),
    monthlyCostCny: Number(monthlyCost.toFixed(2)),
    yearlyCostCny: Number(yearlyCost.toFixed(2)),
    hasForeignCurrency,
    currencyBreakdown: [],
  };
}

export const guestRemindersApi = {
  getAll(params?: { filter?: string; type?: string; status?: string; search?: string }) {
    const all = loadGuestReminders();
    const stats = computeReminderStats(all);
    let list = [...all];
    if (params?.status) {
      list = list.filter((r) => r.status === params.status);
    } else if (params?.filter === 'completed') {
      list = list.filter((r) => r.status === 'completed');
    } else if (params?.filter === 'subscription') {
      list = list.filter((r) => r.type === 'subscription' && r.status !== 'completed');
    } else if (params?.filter === 'today') {
      const now = new Date();
      const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      list = list.filter((r) => r.status !== 'completed' && String(r.due_at || '').slice(0, 10) === todayStr);
    } else if (params?.filter && params.filter !== 'all' && params.filter !== 'calendar') {
      list = list.filter((r) => r.status !== 'completed');
    }
    if (params?.type) {
      list = list.filter((r) => r.type === params.type);
    }
    if (params?.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      list = list.filter(
        (r) =>
          String(r.title || '').toLowerCase().includes(q) ||
          String(r.notes || '').toLowerCase().includes(q)
      );
    }
    return ok({ reminders: list, stats });
  },
  create(data: Record<string, any>) {
    const list = loadGuestReminders();
    const now = nowIso();
    const item = {
      id: `guest-rem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      type: data.type || 'todo',
      title: String(data.title || '').trim(),
      notes: data.notes || '',
      status: 'pending',
      priority: data.priority || 'normal',
      due_at: data.due_at ?? null,
      remind_at: data.remind_at ?? null,
      advance_days: Number(data.advance_days ?? 0),
      billing_cycle: data.billing_cycle || 'monthly',
      price: data.price ?? null,
      currency: data.currency || 'CNY',
      auto_renew: Boolean(data.auto_renew),
      notify_channels: data.notify_channels || [],
      notified_at: null,
      completed_at: null,
      created_at: now,
      updated_at: now,
    };
    list.unshift(item);
    saveGuestReminders(list);
    return ok({ reminder: item });
  },
  quickCreate(data: { text: string; type?: string }) {
    return guestRemindersApi.create({
      title: data.text,
      type: data.type || 'todo',
    });
  },
  getFxRates() {
    const defaults = { CNY: 1, USD: 7.2, EUR: 7.8, HKD: 0.92, JPY: 0.048, GBP: 9.1 };
    return ok({ rates: defaults, defaults, overrides: {}, updatedAt: null });
  },
  updateFxRates() {
    return guestBlocked('自定义汇率');
  },
  update(id: string, data: Record<string, any>) {
    const list = loadGuestReminders();
    const target = list.find((r) => r.id === id);
    if (!target) return ok({ reminder: null });
    Object.assign(target, data, {
      updated_at: nowIso(),
      completed_at: data.status === 'completed' ? nowIso() : data.status === 'pending' ? null : target.completed_at,
    });
    saveGuestReminders(list);
    return ok({ reminder: target });
  },
  renew(id: string) {
    const list = loadGuestReminders();
    const target = list.find((r) => r.id === id);
    if (!target) return ok({ reminder: null });
    const base = target.due_at ? new Date(target.due_at) : new Date();
    if (target.billing_cycle === 'weekly') base.setDate(base.getDate() + 7);
    else if (target.billing_cycle === 'quarterly') base.setMonth(base.getMonth() + 3);
    else if (target.billing_cycle === 'yearly') base.setFullYear(base.getFullYear() + 1);
    else base.setMonth(base.getMonth() + 1);
    target.due_at = base.toISOString().slice(0, 16);
    target.updated_at = nowIso();
    saveGuestReminders(list);
    return ok({ reminder: target });
  },
  notifyNow() {
    return guestBlocked('服务端推送通知');
  },
  delete(id: string) {
    saveGuestReminders(loadGuestReminders().filter((r) => r.id !== id));
    return ok({ success: true });
  },
  getNotifySettings() {
    return ok({
      settings: {
        barkEnabled: false,
        barkUrl: '',
        webhookEnabled: false,
        webhookUrl: '',
        telegramEnabled: false,
        telegramBotToken: '',
        telegramChatId: '',
        dailyDigestEnabled: false,
        dailyDigestHour: 9,
        weeklyDigestEnabled: false,
      },
    });
  },
  saveNotifySettings() {
    return guestBlocked('通知渠道设置');
  },
  testNotify() {
    return guestBlocked('测试推送');
  },
  testDigest() {
    return guestBlocked('摘要推送');
  },
  getIcsToken() {
    return guestBlocked('日历订阅');
  },
  resetIcsToken() {
    return guestBlocked('重置日历订阅');
  },
};

// ==================== 3. Guest Snippets ====================

function loadGuestSnippets(): any[] {
  return readJson<any[]>(KEYS.snippets, []);
}

function saveGuestSnippets(list: any[]): void {
  writeJson(KEYS.snippets, list);
}

export const guestSnippetsApi = {
  getAll(params?: { category?: string; search?: string }) {
    const all = loadGuestSnippets();
    const trashCount = all.filter((s) => Boolean(s.deleted_at)).length;
    let list = all.filter((s) => !s.deleted_at);
    if (params?.category && params.category !== 'all') {
      list = list.filter((s) => s.category === params.category);
    }
    if (params?.search?.trim()) {
      const q = params.search.trim().toLowerCase();
      list = list.filter(
        (s) =>
          String(s.title || '').toLowerCase().includes(q) ||
          String(s.content || '').toLowerCase().includes(q) ||
          String(s.description || '').toLowerCase().includes(q) ||
          (Array.isArray(s.tags) && s.tags.some((t: string) => t.toLowerCase().includes(q)))
      );
    }
    list.sort((a, b) => Number(Boolean(b.is_pinned)) - Number(Boolean(a.is_pinned)) || String(b.updated_at || '').localeCompare(String(a.updated_at || '')));
    return ok({ snippets: list, trashCount });
  },
  create(data: Record<string, any>) {
    const list = loadGuestSnippets();
    const now = nowIso();
    const item = {
      id: `guest-snip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title: String(data.title || '').trim(),
      category: data.category || 'shell',
      language: data.language || 'bash',
      description: data.description || '',
      content: data.content || '',
      tags: Array.isArray(data.tags) ? data.tags : [],
      is_pinned: Boolean(data.is_pinned),
      nexterm_type: data.nexterm_type || 'none',
      os_filter: data.os_filter || '',
      usage_count: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };
    list.unshift(item);
    saveGuestSnippets(list);
    return ok({ snippet: item });
  },
  update(id: string, data: Record<string, any>) {
    const list = loadGuestSnippets();
    const target = list.find((s) => s.id === id);
    if (!target) return ok({ snippet: null });
    Object.assign(target, data, { updated_at: nowIso() });
    saveGuestSnippets(list);
    return ok({ snippet: target });
  },
  remove(id: string) {
    const list = loadGuestSnippets();
    const target = list.find((s) => s.id === id);
    if (target) {
      target.deleted_at = nowIso();
      saveGuestSnippets(list);
    }
    return ok({ success: true });
  },
  getTrash() {
    const snippets = loadGuestSnippets()
      .filter((s) => Boolean(s.deleted_at))
      .sort((a, b) => String(b.deleted_at || '').localeCompare(String(a.deleted_at || '')));
    return ok({ snippets, retentionDays: 30 });
  },
  restore(id: string) {
    const list = loadGuestSnippets();
    const target = list.find((s) => s.id === id);
    if (target) {
      target.deleted_at = null;
      saveGuestSnippets(list);
    }
    return ok({ snippet: target || null });
  },
  permanentDelete(id: string) {
    saveGuestSnippets(loadGuestSnippets().filter((s) => s.id !== id));
    return ok({ success: true });
  },
  emptyTrash() {
    const all = loadGuestSnippets();
    const kept = all.filter((s) => !s.deleted_at);
    saveGuestSnippets(kept);
    return ok({ success: true, deleted: all.length - kept.length });
  },
  aiAssist() {
    return guestBlocked('AI 生成与优化');
  },
  getNextermSettings() {
    return ok({ enabled: false, token: '', sourcePath: '' });
  },
  saveNextermSettings() {
    return guestBlocked('Nexterm 源同步');
  },
};
