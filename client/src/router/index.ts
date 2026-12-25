import { createRouter, createWebHistory } from 'vue-router';

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      name: 'home',
      component: () => import('@/views/MainLayout.vue'),
    },
    {
      path: '/admin/:tab?',
      name: 'admin',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'admin' },
    },
    {
      path: '/notes',
      name: 'notes',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'notes' },
    },
    {
      path: '/snippets',
      name: 'snippets',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'snippets' },
    },
    {
      path: '/ai',
      name: 'ai',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'ai' },
    },
    {
      path: '/imgbed',
      name: 'imgbed',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'imgbed' },
    },
    {
      path: '/drive',
      name: 'openlist',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'openlist' },
    },
    {
      path: '/reminders',
      name: 'reminders',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'reminders' },
    },
    {
      path: '/clipboard',
      name: 'clipboard',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'clipboard' },
    },
    {
      path: '/memo',
      name: 'memo',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'memo' },
    },
    {
      path: '/countdown',
      name: 'countdown',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'countdown' },
    },
    {
      path: '/weather',
      name: 'weather',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'weather' },
    },
    {
      path: '/plugins',
      name: 'plugins',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'plugins' },
    },
    {
      path: '/wallpapers',
      name: 'wallpapers',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'wallpapers' },
    },
    {
      path: '/login',
      name: 'login',
      component: () => import('@/views/LoginView.vue'),
    },
    {
      path: '/share/:code',
      alias: ['/s/:code'],
      name: 'share',
      component: () => import('@/views/ShareView.vue'),
    },
    {
      path: '/c/:code',
      name: 'clipboard-share',
      component: () => import('@/views/ClipboardShareView.vue'),
    },
    {
      path: '/d/:code',
      name: 'drive-share',
      component: () => import('@/views/DriveShareView.vue'),
    },
    {
      path: '/u/:slug',
      name: 'public-profile',
      component: () => import('@/views/PublicProfileView.vue'),
    },
    {
      path: '/share-target',
      name: 'share-target',
      component: () => import('@/views/ShareTargetView.vue'),
    },
    {
      path: '/:pathMatch(.*)*',
      redirect: '/',
    },
  ],
});

export default router;
