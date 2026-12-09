# ZenLink 全盘深度优化计划（OPTIMIZE_PLAN）

## Round 1

### P0: 性能卡顿、内存泄漏与潜在 Bug（9 项）

- [x] **P0-1** `server/src/routes/settings.ts` (`POST /api/settings/wallpaper/upload`, `GET /api/settings/wallpaper/:filename`): 将同步阻塞的 `writeFileSync`/`readFileSync` 改为 `fs/promises` 异步 `writeFile`/`readFile`，消除大壁纸文件读写阻塞 Fastify 主事件循环。（已改用 `fs/promises` 的 `mkdir`/`writeFile`/`readFile` 并妥善处理 `ENOENT` 404）
- [x] **P0-2** `client/src/stores/memos.ts` (`updateMemo`, `persist`): 为备忘录编辑持久化增加 300ms 防抖与 `beforeunload` 兜底刷盘，消除每次按键同步 `JSON.stringify` 写入 `localStorage` 引起的输入卡顿。（已实现 300ms 防抖落盘及 `beforeunload`/`pagehide` 兜底刷盘）
- [x] **P0-3** `client/src/composables/useClockTick.ts` + `DesktopClock.vue` + `desktop-clock/Widget.vue` + `clock-calendar/Widget.vue`: 抽离智能省电时钟 Hook（不显示秒数时对齐分钟边界而非每秒空转、标签页 `document.hidden` 时暂停刷新、跨午夜自动同步日历日期）。（已抽离 `useClockTick` 并接入三处时钟/日历组件）
- [x] **P0-4** `client/src/plugins/builtin/world-clock/Widget.vue` (`items`, `Intl.DateTimeFormat`): 按时区缓存 `Intl.DateTimeFormat` 实例并接入 `useClockTick` 分钟级同步，消除每轮刷新重复构造 8 个 ICU 格式化器的开销。（已缓存时区 `Intl.DateTimeFormat` 实例并改为分钟级同步）
- [x] **P0-5** `client/src/plugins/builtin/pomodoro/Widget.vue` (`toggleTimer`): 改用墙上时钟 `endAt = Date.now() + remaining * 1000` 计算剩余秒数并监听 `visibilitychange` 校准，修复后台标签页 `setInterval` 降频导致番茄钟漂移的 Bug。（已改为基于 `endAtMs` 墙上时钟校准并监听 `visibilitychange`）
- [x] **P0-6** `client/src/components/desktop/WidgetGrid.vue` (`startCornerResize`, `onUnmounted`, `pluginMap`): 拖拽缩放 `onMove` 使用 `requestAnimationFrame` 合帧、卸载时清理悬挂的 `window` 指针监听器防内存泄漏、预构建 `pluginMap` 缓存插件查找，并让 `1x1` 实时日历图标随 `useClockTick` 跨午夜自动刷新。（已完成 RAF 合帧、卸载监听器清理、`pluginMap` 缓存与日历跨午夜自动刷新）
- [x] **P0-7** `client/src/components/desktop/WallpaperCenterApp.vue` (`blur` / `overlayOpacity` 滑块事件): 滑块拖动使用 `requestAnimationFrame` 合并渲染预览，消除每像素拖动高频重写 `:root` CSS 变量与同步写入 `localStorage` 导致的掉帧。（已实现 RAF 预览节流与松手 `@change` 提交远端同步）
- [x] **P0-8** `client/src/components/desktop/DesktopHome.vue` (`onDesktopWheel`, `isInsideInnerScrollable`): 调整判断顺序，仅在已到达页面首尾且滚轮方向将触发翻页时才向上遍历调用 `getComputedStyle`，消除常规滚动的强制同步回流。（已提前短路方向与页边界判断并在 `isInsideInnerScrollable` 先做整数溢出快速筛选）
- [x] **P0-9** `client/src/components/AdminPanel.vue` + `NotesPanel.vue` + `AIChatPanel.vue` + `client/src/stores/auth.ts` + `client/src/utils/e2ee.ts`: 为三处全局 `window.resize` 监听接入 `requestAnimationFrame` 节流，并为 `auth.ts`/`e2ee.ts` 的 `zenlink:unauthorized` 监听加入幂等去重守卫防止重复注册。（已为三处 resize 监听接入 RAF 节流与卸载清理，并为全局未授权事件加幂等守卫）

### P1: 界面整洁、视觉统一与交互闭环（9 项）

- [x] **P1-1** `client/src/components/desktop/DesktopHome.vue` + `client/src/components/desktop/WidgetGrid.vue`: 精调第 1 页顶部留白与默认网格行高（`auto-rows-[5.25rem]`），让常见 `1280×800+` 桌面视口一屏完整展示默认插件与「下滑查看网址导航」，实现首屏单次向下滚轮直达第 2 页。（已收紧顶部/底部留白并同步网格 `auto-rows-[5.25rem]` 与 `cellH=84`）
- [x] **P1-2** 全站失效 Tailwind v3 阴影类修复（`client/src/components/**`, `client/src/views/**`, `client/src/plugins/**`）: 将 Tailwind v3 中静默失效的 `shadow-xs` / `shadow-2xs` 统一替换为有效的 `shadow-sm` / `shadow`，恢复卡片与按钮层级质感。（已批量修复 22 个文件的 `shadow-xs`/`shadow-2xs` 为 `shadow-sm`）
- [x] **P1-3** 全站非标准 Tailwind v3 透明度修饰符修复（`client/src/components/**`, `client/src/views/**`）: 将 Tailwind v3 静默失效的 `/45`、`/65` 统一替换为标准 `/50`、`/60` 步进，修复空态图标、边框与占位文字对比度异常。（已批量修复 15 个文件的非标准 `/45` 与 `/65` 修饰符）
- [x] **P1-4** `client/src/plugins/builtin/quick-memo/MemoApp.vue` + `quick-memo/Widget.vue` + `notes/Widget.vue` + `ai/Widget.vue` + `pomodoro/Widget.vue` + `WidgetGrid.vue`: 将硬编码 `#3b82f6`/`#2563eb` 按钮、激活项与拖拽虚线框统一改为消费壁纸自适应 `primary` 语义令牌，消除暖色/绿系壁纸上的冷蓝割裂。（已全部统一改为消费 `bg-primary`/`border-primary` 壁纸自适应主色）
- [x] **P1-5** `client/src/components/RemindersPanel.vue` + `SnippetsPanel.vue` + `ImageHostPanel.vue`: 精简应用内部冗余的 `bg-background/75` 粘性二层头栏与重复 `<h1>` 应用名，统一为紧凑透明工具条以融入 `PluginAppWindow`。（已将三个面板顶栏统一为透明 `--zen-glass-border` 紧凑工具条并移除重复标题）
- [x] **P1-6** `client/src/components/OpenListPanel.vue` + `AIChatPanel.vue` + `PublicImgbedPanel.vue`: 统一内部顶栏底色与分隔线为透明自适应玻璃体系并移除重复 `<h1>` 标题，消除窗口内嵌套旧网页的视觉割裂。（已统一三个面板顶栏为透明 `--zen-glass-border` 并移除 `PublicImgbedPanel` 重复标题）
- [x] **P1-7** `client/src/components/desktop/PluginAppWindow.vue`: 为移动端展开的左侧导航抽屉增加半透明点击即关闭遮罩，并补全侧栏导航项的 `focus-visible` 键盘焦点可见态。（已增加移动端侧栏半透明点击关闭遮罩、AI 会话键盘激活与侧栏 `focus-visible` 焦点环）
- [x] **P1-8** `client/src/components/desktop/PluginCenterApp.vue` + `WallpaperCenterApp.vue`: 修复窄屏移动端固定左侧栏 `w-48` 挤占右侧内容区的错位问题，改为移动端自动切换顶部横向滑动胶囊导航 + 桌面端左侧栏。（已将两个中心窗口升级为 `flex-col md:flex-row`，移动端切换为顶部横向滑动胶囊条与紧凑操作按钮）
- [x] **P1-9** `client/src/components/desktop/DesktopBookmarks.vue` + `client/src/plugins/builtin/weather/WeatherApp.vue`: 将第 2 页书签 `icons` 图标瓷砖底板升级为消费 `.zen-os-glass` 壁纸自适应玻璃；为 `WeatherApp.vue` 城市查询与刷新按钮增加加载禁用态与反馈图标。（已将 `icons` 书签瓷砖切换为壁纸自适应 `.zen-os-glass`，并为天气刷新/搜索/快捷城市按钮补全加载禁用态与旋转反馈）

### P2: 代码整洁度、死代码清理与模块化重构（9 项）

- [x] **P2-1** 清理历史侧边栏与旧主页死代码: 删除确认 0 引用的 `client/src/components/TheSidebar.vue`、`SearchBar.vue`、`CategorySection.vue`、`BookmarkGrid.vue` 及 `client/src/components/ui/sidebar/` 整个目录。（已删除上述全部 0 引用遗留文件与 `ui/sidebar` 目录并通过类型检查）
- [x] **P2-2** 抽离共享书签类型并清理废弃抽屉/卡片死文件: 新建 `client/src/types/bookmark.ts` 导出 `Bookmark` / `CategoryItem` / `PluginOpenPayload`，迁移引用并删除已 0 运行时引用的 `BookmarkCard.vue`、`PluginStoreDrawer.vue`、`WallpaperStudio.vue`。（已新建共享类型文件、完成迁移并删除三个废弃组件，通过类型检查）
- [x] **P2-3** `client/src/plugins/builtin/weather/weather-ui.ts` + `weather/Widget.vue` + `weather/WeatherApp.vue`: 抽离共享天气图标映射与天空渐变计算工具模块，消除两处重复代码。（已抽离 `weather-ui.ts` 并在两个天气组件中复用，净删 95 行重复代码）
- [x] **P2-4** `client/src/composables/useLongPress.ts` + `DesktopHome.vue` + `WidgetGrid.vue` + `DesktopBookmarks.vue`: 抽离移动端长按手势 Composable，消除三处重复的计时器与手势取消样板代码。（已抽离 `useLongPress` 并在三个组件复用，净删 106 行重复长按手势代码）
- [x] **P2-5** `client/src/composables/useContextMenu.ts` + `DesktopHome.vue` + `WidgetGrid.vue` + `DesktopBookmarks.vue`: 抽离上下文菜单视口防溢出定位、全局互斥关闭与窗口事件管理 Composable，消除三处重复样板代码。（已抽离 `useContextMenu` 并在三个组件复用，净删 123 行重复菜单定位与事件绑定代码）
- [x] **P2-6** `server/src/services/weather-service.ts` + `server/src/routes/settings.ts`: 将天气 WMO 代码表、风向风力/AQI 格式化、Open-Meteo 抓取与带定期过期淘汰的 TTL 缓存抽离为独立后端服务模块。（已抽离 `weather-service.ts` 并加入过期淘汰与类型化异常，`settings.ts` 净减 188 行）
- [x] **P2-7** `server/src/services/bing-wallpaper-service.ts` + `server/src/routes/settings.ts`: 将 Bing 每日壁纸元数据与图片缓冲代理及带过期淘汰的缓存抽离为独立后端服务模块，为 `settings.ts` 瘦身。（已抽离 `bing-wallpaper-service.ts` 并加入图片缓存过期淘汰，`settings.ts` 再减 112 行）
- [x] **P2-8** `client/src/types/plugin-events.ts` + `MainLayout.vue` + `DesktopHome.vue` + `WidgetGrid.vue` + `PluginAppWindow.vue`: 用明确 TypeScript 接口替换核心桌面壳层与插件事件总线中的宽泛 `any` 类型。（已新建 `plugin-events.ts` 定义面板句柄与侧栏状态接口，替换四个核心桌面壳层文件中的宽泛 `any` 类型并通过 `vue-tsc`）
- [x] **P2-9** `client/src/plugins/builtin/desktop-clock/Widget.vue` + `DesktopClock.vue` + `countdown/Widget.vue`: 合并复用时钟渲染逻辑消除 `DesktopClock.vue` 与 `desktop-clock/Widget.vue` 重复代码，并为 `countdown/Widget.vue` 接入 `useClockTick` 支持跨午夜自动更新。（已合并纯净模式时钟至 `desktop-clock/Widget.vue` 并删除冗余 `DesktopClock.vue`，同时为倒数日组件接入 `useClockTick` 并通过全量构建）

## Round 2

### P0: 二轮性能瓶颈、并发竞态与阻塞修复（4 项）

- [x] **R2-1** `client/src/stores/wallpaper.ts` + `client/src/stores/theme.ts`: 消除壁纸/主题切换时 `syncAdaptiveCss()` 与 `applyTheme()` 的 3~4 次重入级联写入 `:root` CSS 变量；切换 Bing 壁纸下标或自定义图链接时立即清空过期 `extractedPalette`；后台标签页 `document.hidden` 时跳过定时壁纸轮换。（已消除重入级联刷新、`activeImageUrl` 变化即清空过期取色，并跳过隐藏标签页定时轮换）
- [x] **R2-2** `client/src/stores/weather.ts`: 修复 `data.city === queryCity` 因“北京”与“北京市”不相等导致的重复请求 Bug，新增同城市并发请求去重（`inFlight`）与请求序号竞态守卫（`reqSeq`），防止快速切换城市时旧响应覆盖新结果。（已持久化 `queriedCity` 缓存键、增加同城并发去重与 `reqSeq` 竞态守卫）
- [x] **R2-3** `server/src/routes/backup.ts` + `server/src/routes/imgbed.ts`: 将路由处理器中 4 处同步阻塞的 `unlinkSync`（`backup.ts:708,987,1940` 与 `imgbed.ts:437`）全部改为非阻塞 `fsPromises.unlink` 并妥善处理 `ENOENT`。（已将 4 处 `unlinkSync` 全部替换为异步 `fsPromises.unlink`，消除事件循环阻塞）
- [x] **R2-4** `client/src/components/desktop/WallpaperLayer.vue`: 修复浏览器强缓存命中时 `imgRef.complete && naturalWidth > 0` 偶发漏触发 `@load` 导致壁纸隐身或未取色的问题，并在 `@error` 失败回退时重置 store 过期取色状态与补充 `decoding="async"`。（已补全强缓存就绪检测、`@error` 清理过期取色及 `decoding="async"`）

### P1: 二轮视觉一致性、交互防误触与无障碍完善（4 项）

- [x] **R2-5** `client/src/plugins/builtin/quick-memo/MemoApp.vue`: 为移动端左侧备忘录抽屉补充半透明点击即关闭遮罩、为删除操作增加确认防误删保护，并修复选中态下删除按钮 `text-muted-foreground` 与 `bg-primary` 对比度不足问题。（已增加移动端抽屉关闭遮罩、非空备忘录删除确认保护并修复选中态删除按钮对比度）
- [x] **R2-6** `client/src/plugins/builtin/clock-calendar/Widget.vue`: 消除 `2x2` 与 `4x2` 互切时重复拉取待办接口的冗余请求，并将“今日”角标与快捷添加按钮统一消费壁纸自适应 `bg-primary` / `text-primary-foreground` 语义色。（已用 `hasLoaded` 消除尺寸切换时的重复请求，并将日历今日角标与待办按钮统一为壁纸自适应 `primary` 语义色）
- [x] **R2-7** `client/src/style.css`: 清理已删除旧侧边栏遗留的 16 行 `--sidebar-*` 死变量及重复滚动条隐藏规则，并补充 `@media (prefers-reduced-motion: reduce)` 无障碍减动效规则。（已清理 36 行废弃样式与重复规则，补充 `prefers-reduced-motion` 规则并通过全量前端构建）
- [x] **R2-8** `client/src/components/desktop/DesktopSearch.vue`: 移除无用 `containerInlineStyle` 死计算属性，并为搜索引擎下拉菜单补全 `aria-expanded`、`aria-haspopup="listbox"` 与 `Escape` 键关闭交互。（已移除 `containerInlineStyle` 死代码，补全搜索引擎下拉无障碍属性与 `Escape` 关闭交互）

### P2: 二轮组件瘦身、死状态清理与后端校验模块化（4 项）

- [x] **R2-9** `client/src/stores/plugins.ts` + `DesktopHome.vue` + `WidgetGrid.vue`: 清理已下线的死状态 `pluginStore.editMode` 及依赖它的不可达横幅与编辑态条件分支。（已同步清理 `plugins.ts`、`DesktopHome.vue`、`WidgetGrid.vue` 及 `CommandPalette.vue` 中所有废弃 `editMode` 死代码）
- [x] **R2-10** `client/src/plugins/builtin/notes/Widget.vue` + `ai/Widget.vue` + `clipboard/Widget.vue` + `openlist/Widget.vue` + `snippets/Widget.vue` + `reminders/Widget.vue`: 避免在非 `1x1` 尺寸互切时重复请求远端接口，并清理各插件中由 `WidgetGrid` 统一接管而不再可达的冗余 `1x1` 模板分支。（已同步优化上述 6 个与 `imgbed` 共 7 个内置插件，消除尺寸互切冗余请求并删除 130+ 行不可达 `1x1` 分支）
- [x] **R2-11** `client/src/components/desktop/WidgetConfigDialog.vue` + `client/src/components/desktop/WidgetGrid.vue`: 将约 200 行的桌面插件自定义配置弹窗抽离为独立子组件 `WidgetConfigDialog.vue`，大幅降低 `WidgetGrid.vue` 复杂度。（已抽离懒加载子组件 `WidgetConfigDialog.vue` 并统一其选中项消费壁纸自适应 `bg-primary`，`WidgetGrid.vue` 净瘦身 94 行）
- [x] **R2-12** `server/src/services/settings-sanitizers.ts` + `server/src/routes/settings.ts`: 将壁纸、桌面布局、插件开关与搜索引擎等纯校验清洗函数抽离为独立模块 `settings-sanitizers.ts`，使 `settings.ts` 聚焦于路由编排。（已抽离全部纯校验清洗函数至 `settings-sanitizers.ts`，`settings.ts` 净减 266 行并通过全量构建）
- [x] **R2-13** `calculator/Widget.vue` + `clipboard/Widget.vue` + `ai/Widget.vue` + `imgbed/Widget.vue`: 修复实机截图发现的 3 处视觉裁剪与破图细节（压缩 2×2 计算器显示区与按键间距完整展示 5 行键位、优化 2×1 剪贴板/AI 卡片紧凑行距防裁切、为图床卡片缩略图补充 `@error` 破图优雅占位）。（已修复三处卡片排版与破图占位，经 `npm run build` 及 `1280×800` 实机截图复验零裁剪、零控制台报错）
