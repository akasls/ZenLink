import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'path';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    vue(),
    VitePWA({
      registerType: 'prompt',
      // globPatterns 已覆盖 public/ 下全部图标与 theme-init.js，避免 includeAssets 重复写入 precache 清单
      includeAssets: [],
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
          '**/vendor-webauthn-*.js',
          '**/vendor-sortable-*.js',
          '**/vendor-markdown-*.js',
          '**/Admin*.js',
          '**/NotesPanel-*.js',
          '**/NotesTrashDialog-*.js',
          '**/NotesRevisionsDialog-*.js',
          '**/NotesTemplatesDialog-*.js',
          '**/NotesGraphDialog-*.js',
          '**/NotesAllSharesView-*.js',
          '**/NotesCategoryManageDialog-*.js',
          '**/AIChatPanel-*.js',
          '**/ClipboardPanel-*.js',
          '**/ClipboardTrashDialog-*.js',
          '**/ClipboardShareView-*.js',
          '**/RemindersPanel-*.js',
          '**/SnippetsPanel-*.js',
          '**/OpenListPanel-*.js',
          '**/ImageHostPanel-*.js',
          '**/PublicImgbedPanel-*.js',
          '**/WallpaperCenterApp-*.js',
          '**/PluginCenterApp-*.js',
          '**/PluginAppWindow-*.js',
          '**/PluginPlaygroundView-*.js',
          '**/CommandPalette-*.js',
          '**/IosControlCenter-*.js',
          '**/IosShortcutsOverlay-*.js',
          '**/WidgetConfigDialog-*.js',
          '**/AddBookmarkDialog-*.js',
          '**/EditBookmarkDialog-*.js',
          '**/BookmarkIconPicker*.js',
          '**/IconPicker-*.js',
          '**/DateTimePicker*.js',
          '**/LoginDialog-*.js',
          '**/LoginView-*.js',
          '**/TelegramLoginForm*.js',
          '**/DriveShareView-*.js',
          '**/ShareView-*.js',
          '**/ShareTargetView-*.js',
          '**/App-*.js',
          '**/Widget-*.js',
          '**/drive-*.js',
          '**/imgbed-*.js',
          '**/markdown-*.js',
          '**/useLazyMarkdown-*.js',
          '**/image-compress-*.js',
          '**/ledger-*.js',
          '**/habits-*.js',
          '**/countdown-*.js',
          '**/memos-*.js',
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
          '**/safe-url-*.js',
          '**/icon-map-*.js',
          '**/useWindowCloseRefresh-*.js',
        ],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(?:mod-|lazy-|vendor-(?:hls|webauthn|sortable|markdown)-|Admin|Notes(?:Panel|TrashDialog|RevisionsDialog|TemplatesDialog|GraphDialog|AllSharesView|CategoryManageDialog)-|AIChatPanel-|Clipboard(?:Panel|TrashDialog|ShareView)-|RemindersPanel-|SnippetsPanel-|OpenListPanel-|ImageHostPanel-|PublicImgbedPanel-|WallpaperCenterApp-|Plugin(?:CenterApp|AppWindow|PlaygroundView)-|CommandPalette-|Ios(?:ControlCenter|ShortcutsOverlay)-|WidgetConfigDialog-|AddBookmarkDialog-|EditBookmarkDialog-|BookmarkIconPicker|IconPicker-|DateTimePicker|Login(?:Dialog|View)-|TelegramLoginForm|DriveShareView-|Share(?:View|TargetView)-|App-|Widget-|drive-|imgbed-|markdown-|useLazyMarkdown-|image-compress-|ledger-|habits-|countdown-|memos-|(?:Button|Badge|Card|CardContent|Checkbox|DialogFooter|DropdownMenuSeparator|DropdownMenuTrigger|Input|PluginSubViewHeader|PopoverTrigger|ScrollArea|SelectValue|Slider|Switch|TabsTrigger|Textarea|TooltipTrigger)\.vue_|safe-url-|icon-map-|useWindowCloseRefresh-).*\.js$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'zenlink-lazy-chunks',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 240, maxAgeSeconds: 60 * 60 * 24 * 30 },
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
            if (/node_modules[\\/]axios[\\/]/.test(id)) {
              return 'vendor-axios';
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
