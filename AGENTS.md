# AGENTS.md — ZenLink 开发约定与工具链备忘

面向在本仓库工作的 Agent / 协作者。构建与测试的可复现步骤、以及几个已踩过的坑，都记在这里，改动相关配置前请先读。

## 环境

- Node.js ≥ 20（本机验证版本 v26.12.1），npm 11.x
- 仓库使用 npm workspaces：`client`（Vue 3 + Vite）、`server`（Fastify + sql.js）、`extension`（MV3 浏览器扩展，独立打包，不参与 npm build）

## 常用命令

```bash
npm install                 # 安装全部 workspace 依赖（见下方 install-scripts 说明）
npm run dev                 # 同时启动 server(3000) 与 client(5173)
npm run build               # client: vue-tsc + vite build；server: tsc
npm test                    # server: full-test + security-blackbox-test
npm run test:smoke          # server: 冒烟测试
node server/dist/index.js   # 以构建产物启动生产服务
```

## 坑 1：npm 11 会拦截 postinstall，导致构建工具不可用

npm 11 默认阻止未审批的 install script。清空 `node_modules` 重装后，`esbuild` 与 `vue-demi` 的 postinstall 不会执行，表现为 `vite build` 找不到 esbuild 二进制、pinia 类型异常。

处置方式（二选一）：

```bash
npm install-scripts approve esbuild vue-demi   # 审批后重新安装
# 或手动补跑
node node_modules/esbuild/install.js
node node_modules/vue-demi/scripts/postinstall.js
```

## 坑 2：TypeScript / vue-tsc 版本必须锁死

- `typescript` 锁在 `~5.9.3`（根工作区与 client 各自声明）。TypeScript 6.x 会让 `vue-tsc` 在模板里把 `reactive()` 对象和 pinia store 误判为 Ref，报出大量 `Property 'value' does not exist` 的假阳性。
- `client/package.json` 里 `vue-tsc` 锁死为精确版本 `3.3.1`。`3.3.14` 存在同类模板类型回归，升级前必须先在本地跑通 `npx vue-tsc --noEmit`。
- `client/tsconfig.json` 不使用 `baseUrl`（TS 6 已将其标记为废弃并会直接报错），`paths` 用相对路径写法即可。

## 坑 3：npm test 会改写数据库中的管理员密码

`server/src/test/full-test.ts` 与 `security-blackbox-test.ts` 会直接 `UPDATE users` 重置 admin 密码并开关 2FA，运行对象是 `server/data/zenlink.db` 这个真实数据文件。

上线/自查前请先备份：

```bash
cp server/data/zenlink.db server/data/zenlink.db.bak
npm test
cp server/data/zenlink.db.bak server/data/zenlink.db   # 还原
```

需要重置管理员密码（不依赖测试）时，用环境变量：

```bash
ADMIN_PASSWORD='new-strong-password' npm run dev:server        # 首次建库
RESET_ADMIN_PASSWORD='new-strong-password' npm run dev:server  # 重置既有实例
```

## 坑 4：依赖树通过 overrides 保持 0 漏洞

根 `package.json` 的 `overrides` 固定了 `esbuild` / `glob` / `minimatch`。这三者都是构建期传递依赖（vite、workbox-build），审计告警会在不覆盖时复现。改动 `overrides` 后必须执行 `npm audit --registry=https://registry.npmjs.org` 复验；注意默认镜像源 npmmirror 未实现 audit 接口，会返回 404。

## 安全基线（不要随意放宽）

- CSP 由 `server/src/index.ts` 统一注入：`script-src` 不含 `unsafe-eval`（打包产物无 eval 依赖），`connect-src` 收敛为 `'self' ws: wss:`（前端只调用同源 `/api`，外部 AI 接口由服务端发起）。放宽前需说明原因并补测试。
- 入口 `onRequest` 钩子拦截 `/../`、反斜杠、空字节、重复斜杠与点段路径，命中即 400。新增路由不需要重复做这些判断。
- 出站抓取（书签元信息、favicon、AI 接口）统一走 `services/meta-scraper.ts` 的 `safeFetch`：校验协议、禁止私有网段/环回/云元数据地址、锁定解析后的 IP 防 DNS Rebinding、限制响应体大小。
- 认证仅接受 `Authorization: Bearer` 或 HttpOnly Cookie，禁止 URL query 传 token；JWT 校验固定 `HS256` 并比对数据库 `token_version`。
- 安全回归测试位于 `server/src/test/security-blackbox-test.ts`（106 项），新增攻击面请在其中补用例。
