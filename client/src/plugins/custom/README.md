# ZenLink 自定义插件目录

在此目录下创建 `<your-plugin-id>/index.ts` 并使用 `export default definePlugin(...)` 导出清单，ZenLink 会在启动与构建时自动发现并注册你的插件，无需修改核心代码。

详细开发文档与完整示例请参考：[docs/PLUGIN_DEVELOPMENT.md](../../../../docs/PLUGIN_DEVELOPMENT.md)。
