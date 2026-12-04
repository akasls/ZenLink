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
      path: '/admin',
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
      path: '/software',
      name: 'software',
      component: () => import('@/views/MainLayout.vue'),
      meta: { view: 'software' },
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
  ],
});

export default router;
