<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import {
  Users,
  Plus,
  Pencil,
  Trash2,
  Loader2,
  Copy,
  ExternalLink,
  Shield,
  UserRound,
  Save,
  X,
  Ban,
  CheckCircle2,
} from 'lucide-vue-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { toast } from '@/components/ui/sonner';
import { confirmBox } from '@/utils/confirm';
import { useAuthStore } from '@/stores/auth';
import {
  usersApi,
  profileApi,
  type UserAccountItem,
  type PublicProfileData,
  type PublicProfileTheme,
} from '@/api';

const props = defineProps<{
  categories: any[];
}>();

const authStore = useAuthStore();

// ==================== Public Linktree Profile ====================
const loadingProfile = ref(false);
const savingProfile = ref(false);
const profile = ref<PublicProfileData>({
  slug: '',
  enabled: false,
  display_name: '',
  bio: '',
  avatar_url: '',
  theme: 'glass',
  social_links: [],
  featured_category_ids: [],
  show_public_bookmarks: true,
});

const THEME_OPTIONS: Array<{ id: PublicProfileTheme; label: string; swatch: string }> = [
  { id: 'glass', label: '毛玻璃', swatch: 'linear-gradient(135deg,#27272a,#3f3f46)' },
  { id: 'minimal', label: '极简白', swatch: 'linear-gradient(135deg,#ffffff,#e4e4e7)' },
  { id: 'gradient', label: '星夜渐变', swatch: 'linear-gradient(135deg,#1e1b4b,#0369a1)' },
  { id: 'aurora', label: '极光青绿', swatch: 'linear-gradient(135deg,#064e3b,#0f172a)' },
];

const publicProfileUrl = computed(() => {
  const s = profile.value.slug.trim().toLowerCase();
  if (!s) return '';
  return `${window.location.origin}/u/${s}`;
});

const topCategories = computed(() =>
  (props.categories || []).filter((c: any) => !c.parent_id && Number(c.is_private) !== 1)
);

async function loadProfile() {
  loadingProfile.value = true;
  try {
    const { data } = await profileApi.getMe();
    if (data?.profile) {
      profile.value = {
        ...data.profile,
        social_links: Array.isArray(data.profile.social_links) ? data.profile.social_links : [],
        featured_category_ids: Array.isArray(data.profile.featured_category_ids)
          ? data.profile.featured_category_ids
          : [],
      };
    }
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载公开主页配置失败');
  } finally {
    loadingProfile.value = false;
  }
}

function toggleFeaturedCategory(id: number) {
  const list = profile.value.featured_category_ids;
  const idx = list.indexOf(id);
  if (idx >= 0) list.splice(idx, 1);
  else if (list.length < 12) list.push(id);
}

function addSocialLink() {
  if (profile.value.social_links.length >= 12) {
    toast.warning('最多添加 12 个社交链接');
    return;
  }
  profile.value.social_links.push({ label: '', url: '', icon: 'globe' });
}

function removeSocialLink(idx: number) {
  profile.value.social_links.splice(idx, 1);
}

async function saveProfile() {
  savingProfile.value = true;
  try {
    const cleanLinks = profile.value.social_links
      .map((l) => ({
        label: String(l.label || '').trim(),
        url: String(l.url || '').trim(),
        icon: String(l.icon || 'globe').trim() || 'globe',
      }))
      .filter((l) => l.label && l.url);

    const { data } = await profileApi.updateMe({
      ...profile.value,
      slug: profile.value.slug.trim().toLowerCase(),
      social_links: cleanLinks,
    });
    if (data?.profile) {
      profile.value = data.profile;
    }
    toast.success('公开主页配置已保存');
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '保存公开主页失败');
  } finally {
    savingProfile.value = false;
  }
}

async function copyProfileUrl() {
  if (!publicProfileUrl.value) return;
  try {
    await navigator.clipboard.writeText(publicProfileUrl.value);
    toast.success('已复制公开主页地址');
  } catch {
    toast.error('复制失败，请手动复制');
  }
}

function openProfilePreview() {
  if (!publicProfileUrl.value) return;
  window.open(publicProfileUrl.value, '_blank', 'noopener,noreferrer');
}

// ==================== Multi-User Management (Admin only) ====================
const loadingUsers = ref(false);
const users = ref<UserAccountItem[]>([]);
const showCreateDialog = ref(false);
const creatingUser = ref(false);
const createForm = ref({
  username: '',
  password: '',
  displayName: '',
  role: 'member' as 'member' | 'admin',
});

const showEditDialog = ref(false);
const savingUser = ref(false);
const editTarget = ref<UserAccountItem | null>(null);
const editForm = ref({
  displayName: '',
  role: 'member' as 'member' | 'admin',
  newPassword: '',
});

async function loadUsers() {
  if (!authStore.isAdmin) return;
  loadingUsers.value = true;
  try {
    const { data } = await usersApi.list();
    users.value = Array.isArray(data?.users) ? data.users : [];
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '加载成员列表失败');
  } finally {
    loadingUsers.value = false;
  }
}

function openCreateDialog() {
  createForm.value = { username: '', password: '', displayName: '', role: 'member' };
  showCreateDialog.value = true;
}

async function handleCreateUser() {
  if (!createForm.value.username.trim() || !createForm.value.password) {
    toast.warning('请填写用户名和密码');
    return;
  }
  creatingUser.value = true;
  try {
    await usersApi.create({
      username: createForm.value.username.trim(),
      password: createForm.value.password,
      displayName: createForm.value.displayName.trim(),
      role: createForm.value.role,
    });
    toast.success('成员账号已创建');
    showCreateDialog.value = false;
    await loadUsers();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '创建成员失败');
  } finally {
    creatingUser.value = false;
  }
}

function openEditDialog(u: UserAccountItem) {
  editTarget.value = u;
  editForm.value = {
    displayName: u.display_name || '',
    role: u.role,
    newPassword: '',
  };
  showEditDialog.value = true;
}

async function handleSaveUser() {
  if (!editTarget.value) return;
  savingUser.value = true;
  try {
    const payload: { displayName?: string; role?: 'member' | 'admin'; newPassword?: string } = {
      displayName: editForm.value.displayName.trim(),
      role: editForm.value.role,
    };
    if (editForm.value.newPassword) payload.newPassword = editForm.value.newPassword;
    await usersApi.update(editTarget.value.id, payload);
    toast.success('成员信息已更新');
    showEditDialog.value = false;
    await loadUsers();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '更新成员失败');
  } finally {
    savingUser.value = false;
  }
}

async function handleToggleDisabled(u: UserAccountItem) {
  const next = !u.disabled;
  try {
    await usersApi.update(u.id, { disabled: next });
    toast.success(next ? `已禁用「${u.username}」` : `已启用「${u.username}」`);
    await loadUsers();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '操作失败');
  }
}

async function handleDeleteUser(u: UserAccountItem) {
  try {
    await confirmBox(`确定删除账号「${u.username}」及其独立书签/笔记数据吗？此操作不可撤销。`, '删除成员', {
      confirmText: '确认删除',
      destructive: true,
    });
  } catch {
    return;
  }
  try {
    await usersApi.remove(u.id);
    toast.success(`已删除账号「${u.username}」`);
    await loadUsers();
  } catch (err: any) {
    toast.error(err?.response?.data?.error || '删除失败');
  }
}

onMounted(() => {
  loadProfile();
  if (authStore.isAdmin) loadUsers();
});
</script>

<template>
  <div class="space-y-6">
    <!-- Section 1: Public Linktree Profile Editor -->
    <section
      class="rounded-2xl border p-4 sm:p-5 space-y-4"
      :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="text-sm font-semibold text-foreground">公开个人主页</h3>
          <p class="text-xs text-muted-foreground mt-0.5">
            生成可对外分享的 Linktree 风格导航页（仅展示公开书签与自定义链接）。
          </p>
        </div>
        <div class="flex items-center gap-2">
          <span class="text-xs text-muted-foreground">{{ profile.enabled ? '已开启' : '未开启' }}</span>
          <Switch :checked="profile.enabled" @update:checked="profile.enabled = $event" />
        </div>
      </div>

      <div v-if="loadingProfile" class="py-8 flex items-center justify-center text-muted-foreground gap-2 text-xs">
        <Loader2 class="size-4 animate-spin" />
        <span>加载配置中...</span>
      </div>

      <div v-else class="space-y-4 text-xs">
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">主页标识 (slug)</label>
            <div class="flex items-center gap-1.5">
              <span class="text-muted-foreground font-mono shrink-0">/u/</span>
              <Input v-model="profile.slug" placeholder="my-name" class="h-8 text-xs font-mono" />
              <Button variant="outline" size="icon-sm" title="复制主页链接" :disabled="!profile.slug" @click="copyProfileUrl">
                <Copy class="size-3.5" />
              </Button>
              <Button variant="outline" size="icon-sm" title="打开预览" :disabled="!profile.slug || !profile.enabled" @click="openProfilePreview">
                <ExternalLink class="size-3.5" />
              </Button>
            </div>
          </div>

          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">展示昵称</label>
            <Input v-model="profile.display_name" placeholder="你的名字" class="h-8 text-xs" />
          </div>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">头像 URL</label>
            <Input v-model="profile.avatar_url" placeholder="https://..." class="h-8 text-xs" />
          </div>

          <div class="space-y-1.5">
            <label class="font-medium text-foreground/90">页面主题</label>
            <div class="grid grid-cols-4 gap-1.5">
              <button
                v-for="opt in THEME_OPTIONS"
                :key="opt.id"
                type="button"
                class="h-8 rounded-lg border flex items-center justify-center gap-1 text-[11px] font-medium transition-colors cursor-pointer"
                :class="
                  profile.theme === opt.id
                    ? 'border-primary bg-primary/10 text-primary'
                    : 'border-border/80 hover:bg-foreground/[0.05] text-foreground'
                "
                @click="profile.theme = opt.id"
              >
                <span class="size-2.5 rounded-full border border-black/15" :style="{ background: opt.swatch }" />
                <span>{{ opt.label }}</span>
              </button>
            </div>
          </div>
        </div>

        <div class="space-y-1.5">
          <label class="font-medium text-foreground/90">个人简介</label>
          <Textarea v-model="profile.bio" placeholder="一句话介绍你自己..." class="text-xs h-16 resize-none" />
        </div>

        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <label class="font-medium text-foreground/90">社交与常用链接 ({{ profile.social_links.length }}/12)</label>
            <Button variant="outline" size="xs" @click="addSocialLink">
              <Plus class="size-3 mr-1" />
              <span>添加链接</span>
            </Button>
          </div>
          <div v-if="profile.social_links.length > 0" class="space-y-2">
            <div
              v-for="(link, idx) in profile.social_links"
              :key="idx"
              class="flex items-center gap-2"
            >
              <Input v-model="link.label" placeholder="名称（如 GitHub）" class="w-32 sm:w-40 h-8 text-xs shrink-0" />
              <Input v-model="link.url" placeholder="https://... 或 mailto:..." class="flex-1 h-8 text-xs" />
              <Button variant="ghost" size="icon-xs" class="text-muted-foreground hover:text-destructive shrink-0" @click="removeSocialLink(idx)">
                <X class="size-3.5" />
              </Button>
            </div>
          </div>
        </div>

        <div class="space-y-2 pt-2 border-t" :style="{ borderColor: 'var(--zen-glass-border)' }">
          <label class="flex items-center justify-between cursor-pointer select-none">
            <span class="font-medium text-foreground/90">在主页展示我的公开书签</span>
            <Switch :checked="profile.show_public_bookmarks" @update:checked="profile.show_public_bookmarks = $event" />
          </label>
          <div v-if="profile.show_public_bookmarks && topCategories.length > 0" class="flex flex-wrap gap-1.5 pt-1">
            <button
              v-for="cat in topCategories"
              :key="cat.id"
              type="button"
              class="h-7 px-2.5 rounded-full text-[11px] border transition-colors cursor-pointer"
              :class="
                profile.featured_category_ids.includes(Number(cat.id))
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'border-border/80 hover:bg-foreground/[0.05] text-foreground/80'
              "
              @click="toggleFeaturedCategory(Number(cat.id))"
            >
              {{ cat.name }}
            </button>
            <span class="text-[11px] text-muted-foreground self-center ml-1">
              {{ profile.featured_category_ids.length === 0 ? '未勾选则展示全部公开分类' : `已选 ${profile.featured_category_ids.length} 个分类` }}
            </span>
          </div>
        </div>

        <div class="flex justify-end pt-2">
          <Button size="sm" :disabled="savingProfile" @click="saveProfile">
            <Loader2 v-if="savingProfile" class="size-3.5 animate-spin mr-1.5" />
            <Save v-else class="size-3.5 mr-1.5" />
            <span>保存主页配置</span>
          </Button>
        </div>
      </div>
    </section>

    <!-- Section 2: Multi-User Management (Admin only) -->
    <section
      v-if="authStore.isAdmin"
      class="rounded-2xl border p-4 sm:p-5 space-y-4"
      :style="{ backgroundColor: 'var(--zen-window-card)', borderColor: 'var(--zen-glass-border)' }"
    >
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <Users class="size-4 text-primary" />
          <div>
            <h3 class="text-sm font-semibold text-foreground">成员子账号</h3>
            <p class="text-xs text-muted-foreground mt-0.5">
              成员拥有独立的私有书签、笔记与界面偏好，无法修改全站系统设置。
            </p>
          </div>
        </div>
        <Button size="sm" @click="openCreateDialog">
          <Plus class="size-3.5 mr-1" />
          <span>新建成员</span>
        </Button>
      </div>

      <div v-if="loadingUsers" class="py-8 flex items-center justify-center text-muted-foreground gap-2 text-xs">
        <Loader2 class="size-4 animate-spin" />
        <span>加载成员列表中...</span>
      </div>

      <div v-else class="divide-y" :style="{ borderColor: 'var(--zen-glass-border)' }">
        <div
          v-for="u in users"
          :key="u.id"
          class="py-3 flex flex-wrap items-center justify-between gap-3"
        >
          <div class="flex items-center gap-3 min-w-0">
            <div class="size-9 rounded-xl bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <Shield v-if="u.role === 'admin'" class="size-4" />
              <UserRound v-else class="size-4" />
            </div>
            <div class="min-w-0">
              <div class="flex items-center gap-2 flex-wrap">
                <span class="text-xs font-semibold text-foreground">{{ u.display_name || u.username }}</span>
                <span class="text-[11px] font-mono text-muted-foreground">@{{ u.username }}</span>
                <Badge variant="outline" class="text-[10px] px-1.5 py-0">
                  {{ u.role === 'admin' ? '管理员' : '成员' }}
                </Badge>
                <Badge
                  variant="outline"
                  class="text-[10px] px-1.5 py-0"
                  :class="u.disabled ? 'text-destructive border-destructive/30' : 'text-emerald-600 dark:text-emerald-400 border-emerald-500/30'"
                >
                  {{ u.disabled ? '已禁用' : '正常' }}
                </Badge>
                <Badge v-if="u.totp_enabled || u.webauthn_enabled" variant="secondary" class="text-[10px] px-1.5 py-0">
                  2FA
                </Badge>
              </div>
              <div class="text-[11px] text-muted-foreground mt-0.5">
                创建于 {{ u.created_at || '-' }}
              </div>
            </div>
          </div>

          <div class="flex items-center gap-1 shrink-0">
            <Button variant="ghost" size="icon-xs" title="编辑 / 重置密码" @click="openEditDialog(u)">
              <Pencil class="size-3.5" />
            </Button>
            <Button
              v-if="u.id !== authStore.user?.id"
              variant="ghost"
              size="icon-xs"
              :title="u.disabled ? '启用账号' : '禁用账号'"
              @click="handleToggleDisabled(u)"
            >
              <CheckCircle2 v-if="u.disabled" class="size-3.5 text-emerald-600" />
              <Ban v-else class="size-3.5 text-amber-600" />
            </Button>
            <Button
              v-if="u.id !== authStore.user?.id"
              variant="ghost"
              size="icon-xs"
              class="text-muted-foreground hover:text-destructive"
              title="删除账号"
              @click="handleDeleteUser(u)"
            >
              <Trash2 class="size-3.5" />
            </Button>
          </div>
        </div>
      </div>
    </section>

    <!-- Create User Dialog -->
    <Dialog :open="showCreateDialog" @update:open="showCreateDialog = $event">
      <DialogContent class="sm:max-w-[24rem]">
        <DialogHeader>
          <DialogTitle>新建成员账号</DialogTitle>
          <DialogDescription class="sr-only">创建独立子账号并分配角色权限</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium">用户名</label>
            <Input v-model="createForm.username" placeholder="3~32 位字母/数字/_/-" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium">展示昵称</label>
            <Input v-model="createForm.displayName" placeholder="可选" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium">初始密码</label>
            <Input v-model="createForm.password" type="password" placeholder="至少 8 位强密码" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium">角色</label>
            <Select v-model="createForm.role">
              <SelectTrigger class="w-full h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">成员（独立数据，无管理权）</SelectItem>
                <SelectItem value="admin">管理员（完整权限）</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showCreateDialog = false">取消</Button>
          <Button size="sm" :disabled="creatingUser" @click="handleCreateUser">
            <Loader2 v-if="creatingUser" class="size-3.5 animate-spin mr-1" />
            <span>创建</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>

    <!-- Edit User Dialog -->
    <Dialog :open="showEditDialog" @update:open="showEditDialog = $event">
      <DialogContent class="sm:max-w-[24rem]">
        <DialogHeader>
          <DialogTitle>编辑成员 · {{ editTarget?.username }}</DialogTitle>
          <DialogDescription class="sr-only">修改成员昵称、角色或重置登录密码</DialogDescription>
        </DialogHeader>
        <div class="space-y-3 py-2 text-xs">
          <div class="space-y-1.5">
            <label class="font-medium">展示昵称</label>
            <Input v-model="editForm.displayName" class="h-8 text-xs" />
          </div>
          <div class="space-y-1.5">
            <label class="font-medium">角色</label>
            <Select v-model="editForm.role" :disabled="editTarget?.id === authStore.user?.id">
              <SelectTrigger class="w-full h-8 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="member">成员</SelectItem>
                <SelectItem value="admin">管理员</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div class="space-y-1.5">
            <label class="font-medium">重置密码（留空则不修改）</label>
            <Input v-model="editForm.newPassword" type="password" placeholder="至少 8 位新密码" class="h-8 text-xs" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" @click="showEditDialog = false">取消</Button>
          <Button size="sm" :disabled="savingUser" @click="handleSaveUser">
            <Loader2 v-if="savingUser" class="size-3.5 animate-spin mr-1" />
            <span>保存</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </div>
</template>
