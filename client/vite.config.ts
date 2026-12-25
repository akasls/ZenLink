import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      registerType: 'prompt',
      // globPatterns 已覆盖 public/ 下全部图标与 theme-init.js，关闭 manifest icons 自动注入避免重复 precache
      includeAssets: [],
      includeManifestIcons: false,
      manifest: {
        name: 'ZenLink 网址导航',
        short_name: 'ZenLink',
        description: '现代化自建网址导航、在线云笔记与 AI 智能工作台',
        lang: 'zh-CN',
        theme_color: '#18181b',
        background_color: '#09090b',
        display: 'standalone',
        orientation: 'any',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/pwa-192x192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/pwa-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          { src: '/favicon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' },
        ],
        shortcuts: [
          {
            name: '在线云笔记',
            short_name: '笔记',
            description: '快速记录与查阅 Markdown 笔记',
            url: '/notes',
            icons: [{ src: '/pwa-192x192.png', sizes: '192x192' }],
          },
          {
            name: 'AI 智能助手',
            short_name: 'AI 助手',
            description: '多模型智能对话与写作协同',
            url: '/ai',
            icons: [{ src: '/pwa-192x192.png', sizes: '192x192' }],
          },
          {
            name: '跨设备闪传',
            short_name: '闪传',
            description: '快速发送文本或文件到其他设备',
            url: '/clipboard',
            icons: [{ src: '/pwa-192x192.png', sizes: '192x192' }],
          },
        ],
        share_target: {
          action: '/share-target',
          method: 'GET',
          enctype: 'application/x-www-form-urlencoded',
          params: {
            title: 'title',
            text: 'text',
            url: 'url',
          },
        },
        categories: ['productivity', 'utilities', 'navigation'],
      },
      workbox: {
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
        globIgnores: [
          '**/mod-*.js',
          '**/lazy-*.js',
          '**/vendor-hls-*.js',
          '**/vendor-radix-*.js',
          '**/vendor-webauthn-*.js',
          '**/vendor-sortable-*.js',
          '**/vendor-markdown-*.js',
          '**/DialogTitle.vue_*.js',
          '**/Tabs.vue_*.js',
          '**/Admin*.js',
          '**/*Dialog-*.js',
          '**/*Dialog*.css',
          '**/*Panel-*.js',
          '**/*Panel-*.css',
          '**/*View-*.js',
          '**/*View-*.css',
          '**/*Tab-*.js',
          '**/*Tab-*.css',
          '**/*Picker*.js',
          '**/*Card-*.js',
          '**/*Card-*.css',
          '**/IosControlCenter-*.js',
          '**/IosControlCenter-*.css',
          '**/IosShortcutsOverlay-*.js',
          '**/IosShortcutsOverlay-*.css',
          '**/IosDynamicIslandLiveActivities-*.js',
          '**/IosDynamicIslandLiveActivities-*.css',
          '**/Plugin*.js',
          '**/Plugin*.css',
          '**/WallpaperCenterApp-*.js',
          '**/CommandPalette-*.js',
          '**/TelegramLoginForm*.js',
          '**/App-*.js',
          '**/Widget-*.js',
          '**/ytmusic-*.js',
          '**/ambience-*.js',
          '**/stopwatch-*.js',
          '**/eyecare-*.js',
          '**/pomodoro-*.js',
          '**/weather*.js',
          '**/lunar-*.js',
          '**/ledger-*.js',
          '**/habits-*.js',
          '**/countdown-*.js',
          '**/memos-*.js',
          '**/drive-*.js',
          '**/imgbed-*.js',
          '**/markdown-*.js',
          '**/useLazyMarkdown-*.js',
          '**/useCopyFeedback-*.js',
          '**/image-compress-*.js',
          '**/safe-url-*.js',
          '**/icon-map-*.js',
          '**/useWindowCloseRefresh-*.js',
          '**/Button.vue_*.js',
          '**/Badge.vue_*.js',
          '**/Card.vue_*.js',
          '**/CardContent.vue_*.js',
          '**/Checkbox.vue_*.js',
          '**/DialogFooter.vue_*.js',
          '**/DropdownMenuSeparator.vue_*.js',
          '**/DropdownMenuTrigger.vue_*.js',
          '**/Input.vue_*.js',
          '**/PluginSubViewHeader.vue_*.js',
          '**/PopoverTrigger.vue_*.js',
          '**/ScrollArea.vue_*.js',
          '**/SelectValue.vue_*.js',
          '**/Slider.vue_*.js',
          '**/Switch.vue_*.js',
          '**/TabsTrigger.vue_*.js',
          '**/Textarea.vue_*.js',
          '**/TooltipTrigger.vue_*.js',
          '**/pwa-*.svg',
        ],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/.*\.(?:js|css)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'zenlink-lazy-chunks',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: /^\/api\/favicon/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'zenlink-favicons',
              expiration: { maxEntries: 500, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: /^\/wallpapers\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'zenlink-wallpapers',
              expiration: { maxEntries: 16, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
          {
            urlPattern: /^\/api\/settings\/wallpaper\/local\//i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'zenlink-local-wallpapers',
              expiration: { maxEntries: 40, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 800,
    rollupOptions: {
      output: {
        chunkFileNames(chunkInfo) {
          const facade = chunkInfo.facadeModuleId || '';
          if (/[\\/]plugins[\\/]modules[\\/]/.test(facade)) {
            return 'assets/mod-[name]-[hash].js';
          }
          const builtinMatch = facade.match(/[\\/]plugins[\\/]builtin[\\/]([^\\/]+)[\\/]([^\\/]+)\.vue$/);
          if (builtinMatch && !(builtinMatch[1] === 'desktop-clock' && builtinMatch[2] === 'Widget')) {
            const [, pluginName, compName] = builtinMatch;
            const kind = compName === 'Widget' ? 'widget' : 'app';
            return `assets/lazy-${kind}-${pluginName}-${compName}-[hash].js`;
          }
          return 'assets/[name]-[hash].js';
        },
        manualChunks(id) {
          if (id.includes('node_modules')) {
            if (/node_modules[\\/](vue|@vue|pinia|vue-router)[\\/]/.test(id)) {
              return 'vendor-vue';
            }
            if (/node_modules[\\/](radix-vue|@floating-ui|reka-ui)[\\/]/.test(id)) {
              return 'vendor-radix';
            }
            if (/node_modules[\\/]lucide-vue-next[\\/]/.test(id)) {
              return 'vendor-icons';
            }
            if (/node_modules[\\/](marked|dompurify)[\\/]/.test(id)) {
              return 'vendor-markdown';
            }
            if (/node_modules[\\/]sortablejs[\\/]/.test(id)) {
              return 'vendor-sortable';
            }
            if (id.includes('@simplewebauthn')) {
              return 'vendor-webauthn';
            }
            if (/node_modules[\\/]hls\.js[\\/]/.test(id)) {
              return 'vendor-hls';
            }
            return 'vendor-misc';
          }
        },
      },
    },
  },
});
