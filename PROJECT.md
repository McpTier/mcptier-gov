# 项目指南（McpTier/mcptier-gov）

本文件由本仓自由维护，不受 `McpTier/mcptier-gov` 自动覆盖。请在此补充项目架构、目录说明、构建与测试命令、领域约定及对组织治理规则的加严扩展。

组织级治理基线与只读边界见 [AGENTS.md](AGENTS.md)（禁止直接修改受管文件）。

## 技术栈与运行约束

- 运行时：Node.js 24.x（内置 TypeScript 类型擦除直接运行 `.ts`，无构建步骤）。
- 语法限制：仅使用可擦除 TypeScript 语法；禁止 `enum`、`namespace`、参数属性等需要转译的语法。
- 工作区边界：
  - `packages/core/`：共享规则核心、规则集评估与受管文件同步，**禁止导入任何 `node:*` 模块**（须可在 Cloudflare Workers 原生运行）。
  - `packages/checks/`：可信 PR 检查逻辑（协议 `mcptier-v1`）。
  - `services/`：Webhook 接收、队列消费与定时巡检 Cloudflare Workers。
  - `tests/integration/`：离线端到端集成与反向测试矩阵。

## 常用验证命令

```sh
npm run typecheck
npm test
npm run test:coverage
```

- `npm test` 会依次执行 `node run-tests.mjs`、`node --test tests/integration/*.test.mjs` 与 `node services/test.mjs --real`。
- 改动 `packages/core/files.ts` 的受管模板或合并策略时，必须确保本仓根目录 `AGENTS.md`、`CLAUDE.md`、`GEMINI.md` 与 `files('mcptier-gov')` 逐字节一致。

## 本仓加严规则

- 新增或修改强制治理规则时，必须同时补充正向与反向测试用例，并同步更新 [docs/REVERSE-TESTS.md](docs/REVERSE-TESTS.md) 中的测试文件与用例名。
- 涉及治理规则、权限、依赖、安全策略或工作流的变更属于高风险范围，必须经所有者审批后手动 Squash 合并。
- 文档与规范参考：[docs/GOVERNANCE.md](docs/GOVERNANCE.md)、[docs/AI.md](docs/AI.md)、[docs/OPERATIONS.md](docs/OPERATIONS.md)、[docs/DECISIONS.md](docs/DECISIONS.md)。

## 市场、发布与 Cloudflare

- 市场索引仓为 `McpTier/mcptier-market`。MCP 服务仓 Manifest 统一为 `mcptier.json`；可发布 npm 包使用 `@mcptier/` scope。README 必须具备介绍、使用说明和开发进度章节。
- 发布顺序固定为 Release → 测试/冒烟 → npm OIDC/provenance → 市场索引 PR → 所有者手动合并，详见 [docs/RELEASE.md](docs/RELEASE.md)。
- Cloudflare 固定使用 Worker `mcptier--mcptier-gov--governance`、Route `cfworker-mcptier.ipzz.net/mcptier-gov/governance/*`、D1/Queue `mcptier-events` 与死信 Queue `mcptier-failed`；部署与回滚详见 [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md)。
- 所有远端资源与发布结果均由所有者实际验收；未执行前只能标记为待配置或待验证，不得声称已部署、已发布或已上架。
