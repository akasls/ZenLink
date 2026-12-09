import { defineStore } from 'pinia';
import { ref, computed } from 'vue';
import { authApi } from '@/api';

export interface User {
  id: number;
  username: string;
  totp_enabled?: boolean;
  webauthn_enabled?: boolean;
  must_change_password?: boolean;
  mustChangePassword?: boolean;
}

export const useAuthStore = defineStore('auth', () => {
  const initialToken = localStorage.getItem('zenlink_token');
  let initialUser: User | null = null;
  try {
    const cached = localStorage.getItem('zenlink_user');
    if (cached) initialUser = JSON.parse(cached);
  } catch {}

  const user = ref<User | null>(initialUser);
  const token = ref<string | null>(initialToken);

  const isLoggedIn = computed(() => !!token.value);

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
    localStorage.setItem('zenlink_token', data.token);
    localStorage.setItem('zenlink_user', JSON.stringify(data.user));
    return { success: true };
  }

  function completeTokenLogin(newToken: string, newUser: User) {
    token.value = newToken;
    user.value = newUser;
    localStorage.setItem('zenlink_token', newToken);
    localStorage.setItem('zenlink_user', JSON.stringify(newUser));
  }

  function clearLocalAuth() {
    user.value = null;
    token.value = null;
    localStorage.removeItem('zenlink_token');
    localStorage.removeItem('zenlink_user');
  }

  async function loginWithPasskey(credential: any) {
    const { data } = await authApi.verifyWebAuthnLogin(credential);
    token.value = data.token;
    user.value = data.user;
    localStorage.setItem('zenlink_token', data.token);
    localStorage.setItem('zenlink_user', JSON.stringify(data.user));
    return { success: true };
  }

  async function fetchUser() {
    if (!token.value) return;
    try {
      const { data } = await authApi.getMe();
      user.value = data.user;
      localStorage.setItem('zenlink_user', JSON.stringify(data.user));
    } catch (err: any) {
      if (err?.response?.status === 401) {
        clearLocalAuth();
      }
    }
  }

  function applyBootstrappedUser(bootUser: User | null) {
    if (bootUser) {
      user.value = bootUser;
      localStorage.setItem('zenlink_user', JSON.stringify(bootUser));
    } else if (token.value) {
      // 本地存有过期/已吊销 token，服务端未识别为有效会话，立即清理本地态
      clearLocalAuth();
    }
  }

  async function logout() {
    try {
      await authApi.logout();
    } catch {}
    clearLocalAuth();
  }

  return { user, token, isLoggedIn, login, loginWithPasskey, completeTokenLogin, clearLocalAuth, fetchUser, applyBootstrappedUser, logout };
});
