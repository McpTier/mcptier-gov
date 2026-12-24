# McpTier 工程治理

## 项目介绍

McpTier 组织治理规范、自动化服务与接入能力，统一使用 TypeScript、Node.js、npm Workspaces、Cloudflare Workers 和 GitHub Actions。新仓同步与日常 PR 审批均在 GitHub 端与 Cloudflare 端完成，无需本地安装额外的 `mcptier` CLI。

## 环境要求

- Node.js 24.x，使用内置 TypeScript 类型擦除运行 `.ts` 文件，无需构建步骤。
- npm。依赖版本固定在 `package.json`；正式安装与发布前必须提供并校验根目录 lockfile。
- TypeScript 源码须使用可擦除语法；枚举、命名空间、参数属性等需要转换的语法不能直接由 Node.js 执行。

## 使用说明

### 本地开发

当前工作副本未包含根目录 lockfile；所有者按发布门禁补齐前不要执行 `npm ci`。以下命令以 lockfile 与锁定依赖已安装为前提。

```sh
npm ci --ignore-scripts --no-audit
npm run typecheck
npm test
```

`npm test` 通过 `run-tests.mjs` 递归发现 `packages/` 和 `services/` 下的 `test.ts`、`*.test.ts`、`test.mjs` 和 `*.test.mjs`，跳过 node_modules。任一目录未发现测试时返回失败。使用 `npm run test:coverage` 查看覆盖率。

Cloudflare 部署命令会访问远端，必须先阅读 [服务部署手册](services/README.md) 与 [Cloudflare 手册](docs/CLOUDFLARE.md)，并由所有者在明确授权后执行。npm 发布与市场索引流程见 [发布与上架手册](docs/RELEASE.md)。

## 目录与类型

- `packages/`：共享规则核心与可信 PR 检查工作区。
- `services/`：Webhook 接收、事件队列与定时巡检 Cloudflare Workers 工作区。
- `docs/`：治理、工程、自动化、安全与运维文档。

根 `tsconfig.json` 启用严格检查和 `@cloudflare/workers-types`，提供 Worker 全局类型。共享规则核心不得依赖 Node.js 专属模块。纯 Worker 工作区应通过自己的 `tsconfig.json` 将 `types` 限定为 `@cloudflare/workers-types`，避免与 Node.js 全局类型混用。

`staging/` 仅存放临时材料，除 `staging/README.md` 外默认不提交；不得存放凭据、完整对话或内部推理记录。

## CI 与依赖更新

`.github/workflows/ci.yml` 在推送 `main`、PR 和手动触发时执行锁定依赖安装、类型检查与全部测试，仅授予 `contents: read` 权限。

所有 Action 均固定完整 40 位提交 SHA，不使用浮动标签。Action 所在上游仓库的提交 SHA 是其版本标识，与本仓库是否采用 Git SHA-256 对象格式相互独立。SHA-256 仓库检出兼容性须由所有者在远端 GitHub Actions 中实际确认，本文不预设该结果。

`.github/dependabot.yml` 每周检查 npm 依赖与 Action 更新。升级 Action 时应同时核对其完整提交 SHA；依赖、锁文件和工作流属于治理高风险范围，不由 Dependabot 自动合并。

## 开发约束

正式变更通过 Issue 和 PR 驱动，提交使用 Conventional Commits 和有效签名，合并统一采用 Squash Merge。涉及治理规则、权限、依赖、安全策略或工作流的变更必须人工审批，不得自动合并。

MCP 服务仓的 Manifest 统一为 `mcptier.json`；可发布 npm 包使用 `@mcptier/` scope，并须通过 Release、测试/冒烟、OIDC/provenance 与市场索引 PR 门禁。所有风险仍由所有者手动审批并手动合并。

仓库不保存 Token、私钥、密码或真实敏感数据。部署所需秘密由 Cloudflare Workers Secrets 或相应平台凭据机制提供。

更多规范参见组织治理仓库 `McpTier/mcptier-gov` 的 [docs/GOVERNANCE.md](docs/GOVERNANCE.md) 与 [docs/OPERATIONS.md](docs/OPERATIONS.md)；尚未实现的规划不得表述为已交付能力。

## 市场、发布与 Cloudflare 文档

- 市场索引仓：`McpTier/mcptier-market`；索引 PR 与版本一致性要求见 [发布与上架手册](docs/RELEASE.md)。
- Cloudflare 固定命名、资源清单、部署顺序与回滚见 [Cloudflare 手册](docs/CLOUDFLARE.md)。
- 当前接力状态与所有者验收清单见 [M0](docs/M0.md)。

## 开发进度

- Cloudflare Worker、D1、Queue、DLQ、DNS 占位与 Route 已按目标命名创建并部署。
- 双 GitHub App、Webhook、四仓 Ruleset 与安全基线已配置并完成治理同步。
- `@mcptier/browser-mcp@0.1.4` 已通过 OIDC/provenance 发布，并合并市场索引。
