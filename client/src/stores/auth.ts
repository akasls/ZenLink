import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { authApi, bootstrapApi } from '@/api';
import { clearInFlightGets } from '@/api/client';
import { lockVault } from '@/utils/e2ee';

export interface User {
  id: number;
  username: string;
  display_name?: string;
  role?: 'admin' | 'member';
  totp_enabled?: boolean;
  webauthn_enabled?: boolean;
  must_change_password?: boolean;
  mustChangePassword?: boolean;
}

function safeStorageGet(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, val: string): void {
  try {
    localStorage.setItem(key, val);
  } catch {}
}

function safeStorageRemove(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {}
}

export const useAuthStore = defineStore('auth', () => {
  const initialToken = safeStorageGet('zenlink_token');
  let initialUser: User | null = null;
  let lastSerializedUser = safeStorageGet('zenlink_user') || '';
  try {
    if (lastSerializedUser) initialUser = JSON.parse(lastSerializedUser);
  } catch {}

  const user = ref<User | null>(initialUser);
  const token = ref<string | null>(initialToken);
  let clearedByBootstrap = false;

  const isLoggedIn = computed(() => !!token.value);
  const isAdmin = computed(() => isLoggedIn.value && user.value?.role !== 'member');

  function persistUserIfChanged(u: User) {
    const serialized = JSON.stringify(u);
    if (serialized !== lastSerializedUser) {
      lastSerializedUser = serialized;
      safeStorageSet('zenlink_user', serialized);
    }
  }

  if (typeof window !== 'undefined' && !(window as any).__zlAuthUnauthBound) {
    (window as any).__zlAuthUnauthBound = true;
    window.addEventListener('zenlink:unauthorized', () => {
      clearLocalAuth();
    });
  }

  async function login(username: string, password: string, totpCode?: string, temporary = false) {
    const { data } = await authApi.login({ username, password, totpCode, temporary });

    if (data.requireTotp) {
      return { requireTotp: true };
    }

    token.value = data.token;
    user.value = data.user;
    clearInFlightGets();
    safeStorageSet('zenlink_token', data.token);
    persistUserIfChanged(data.user);
    bootstrapApi.invalidateInitialShared();
    return { success: true };
  }

  function completeTokenLogin(newToken: string, newUser: User) {
    token.value = newToken;
    user.value = newUser;
    clearInFlightGets();
    safeStorageSet('zenlink_token', newToken);
    persistUserIfChanged(newUser);
    bootstrapApi.invalidateInitialShared();
  }

  function clearLocalAuth() {
    user.value = null;
    token.value = null;
    lastSerializedUser = '';
    lockVault();
    clearInFlightGets();
    safeStorageRemove('zenlink_token');
    safeStorageRemove('zenlink_user');
    bootstrapApi.invalidateInitialShared();
  }

  async function loginWithPasskey(credential: any) {
    const { data } = await authApi.verifyWebAuthnLogin(credential);
    token.value = data.token;
    user.value = data.user;
    clearInFlightGets();
    safeStorageSet('zenlink_token', data.token);
    persistUserIfChanged(data.user);
    bootstrapApi.invalidateInitialShared();
    return { success: true };
  }

  async function fetchUser() {
    if (!token.value) return;
    try {
      const { data } = await authApi.getMe();
      user.value = data.user;
      persistUserIfChanged(data.user);
    } catch (err: any) {
      if (err?.response?.status === 401) {
        clearLocalAuth();
      }
    }
  }

  function applyBootstrappedUser(bootUser: User | null) {
    if (bootUser) {
      user.value = bootUser;
      persistUserIfChanged(bootUser);
    } else if (token.value) {
      // 本地存有过期/已吊销 token，服务端未识别为有效会话，立即清理本地态并标记避免首页重复拉取公开数据
      clearedByBootstrap = true;
      clearLocalAuth();
    }
  }

  function consumeBootstrapAuthCleared(): boolean {
    if (!clearedByBootstrap) return false;
    clearedByBootstrap = false;
    return true;
  }

  async function logout() {
    try {
      await authApi.logout();
    } catch {}
    clearLocalAuth();
  }

  return {
    user,
    token,
    isLoggedIn,
    isAdmin,
    login,
    loginWithPasskey,
    completeTokenLogin,
    clearLocalAuth,
    fetchUser,
    applyBootstrappedUser,
    consumeBootstrapAuthCleared,
    logout,
  };
});
