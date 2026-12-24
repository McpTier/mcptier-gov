# 发布与市场上架

> **状态（2026-12-24）**：发布门禁与执行顺序已落地；`@mcptier/browser-mcp@0.1.4` 已发布并合并市场索引，完整 Run `51558314978` 成功。

## 适用范围与硬门禁

- 可发布包名必须位于 `@mcptier/` npm scope。非作用域 `browser-mcp` 已被第三方占用，禁止发布或引用该名称；对应服务必须使用 `@mcptier/browser-mcp`。仓库根包或私有 workspace 不会因为存在于 monorepo 就自动获得发布资格；当前 `mcptier-gov` 根包与 `services` 包均为 `private`。
- MCP 服务仓根目录的 Manifest 统一为 `mcptier.json`，采用严格 JSON。`metadata.name` 必须与仓库短名一致，`metadata.version` 必须为 semver，且相对市场索引严格递增。
- README 必须具备 **介绍**、**使用说明**、**开发进度** 三个章节，且这三块必须进入 npm tarball；README 所述版本与发布状态必须和 `package.json`、`mcptier.json`、CHANGELOG 一致。开发进度必须区分已发布、已部署和待验证状态，不得把目标配置写成已完成事实。
- 所有风险仍由所有者手动审批并手动 Squash 合并，自动合并保持关闭。发布者不得绕过测试、冒烟、provenance、市场索引评审或手动审批。

## 版本一致性

发布候选必须同时核对以下位置，版本号完全一致：

| 位置 | 要求 |
|---|---|
| `package.json` | `name` 使用 `@mcptier/` scope，`version` 为候选 semver |
| lockfile | 根包版本与 `package.json` 一致，依赖已锁定 |
| `mcptier.json` | `metadata.version` 与包版本一致 |
| Git 标签 / GitHub Release | 标签指向候选提交，Release 记录同一版本与提交 SHA |
| npm | 发布的 dist-tag 与版本一致，不覆盖已发布版本 |
| `McpTier/mcptier-market` | `registry/<name>.json` 与聚合索引使用同一版本，并记录不可变 Manifest URL 与完整性元数据 |

Manifest 是上架产物唯一事实来源；README、package 元数据和市场索引都不得与其冲突。版本回退或不可比较一律拒绝；同版本 npm 包不可重发，只有市场索引自动化允许幂等重跑。

## 不可变 Manifest 与索引元数据

- `registry.manifestUrl` 必须指向 Release tag 或完整 commit SHA 的不可变 raw URL，例如 `https://raw.githubusercontent.com/McpTier/<repo>/v<version>/mcptier.json` 或 `https://raw.githubusercontent.com/McpTier/<repo>/<full-commit-sha>/mcptier.json`。禁止指向 `main`、其他分支、浮动标签或可变 URL。
- 注册条目必须记录 `npmPackage`、`npmIntegrity`、`gitTag`、`gitCommit`、`manifestSha256`。其中 `npmIntegrity` 是 npm 返回的精确包版本 SRI 完整性摘要，`gitCommit` 是完整提交 SHA，`manifestSha256` 是 `manifestUrl` 所指原始字节的 SHA-256。
- 创建索引 PR 前必须实际读取不可变 `manifestUrl`，核对 `metadata.name`、`metadata.version` 与注册条目一致，并确认字节摘要等于 `manifestSha256`。索引验证器必须拒绝缺失元数据、指向 `main` 的 URL 或摘要不匹配。

## 固定执行顺序

顺序固定为：**Release → 测试/冒烟 → npm OIDC/provenance → 市场索引 PR → 所有者手动合并**。npm 发布必须先于市场上架；任一步失败都不得进入下一步。

### 1. Release

1. 发布 PR 经所有者审批并手动合并到 `main`。
2. 所有者确认候选提交、版本号、README 三门禁和 Manifest，创建或核对 Git 标签与 GitHub Release 记录，固定提交 SHA。
3. 若后续任一门禁失败，Release 保持失败或草稿状态，不进入 npm 与市场索引。

### 2. 测试与冒烟

- 运行锁定依赖安装、类型检查、单元测试和集成测试；安装过程禁止 `postinstall` 等安装期脚本。
- 扫描仓库疑似凭据，确认 lockfile 存在且 Manifest 合法。
- 真实启动服务并完成 MCP `initialize` 与 `tools/list` 握手。只跑单元测试或模拟器不能替代冒烟测试。
- 记录命令、退出码、版本、提交 SHA 和脱敏结果；失败立即停止。

### 3. npm OIDC 与 provenance

- npm Trusted Publisher 必须绑定**精确的 workflow 文件名（含路径）和 environment 名称**，不得仅绑定仓库或使用通配符。发布作业运行在 GitHub-hosted runner，仅授予 `contents: read` 与 `id-token: write`，使用 OIDC，不使用长期 `NODE_AUTH_TOKEN`。
- 所有 Action 固定完整 40 位提交 SHA；发布工作流不得从 `pull_request` 事件读取发布凭据。
- 仅发布精确的 `@mcptier/<package>` 候选版本；`browser-mcp` 只能发布为 `@mcptier/browser-mcp`。`npm publish` 必须显式携带 `--provenance`。
- 发布前运行 `npm pack` 并检查 tarball：README 存在且包含介绍、使用说明、开发进度三块，内容与候选版本一致；CHANGELOG 存在且包含候选版本条目；生成并保存与 tarball 对应的 SBOM，作为 Release/CI 证据。任一产物门禁缺失或不一致时禁止发布。
- 发布后必须回读 npm 上的精确版本、dist-tag、`dist.integrity` 与 provenance，并和市场索引将记录的元数据一致。回读失败时不得进入市场索引。
- 发布失败或 provenance 缺失时，不得进入市场索引。只有 npm 上已存在精确版本且完整性摘要已记录后，才允许运行市场索引自动化。

### 4. 市场索引 PR

1. 在 `McpTier/mcptier-market` 新增或更新 `registry/<name>.json`，字段来自已发布的 `mcptier.json` 与 Release/npm 证据。`manifestUrl` 使用 tag 或完整 commit 的不可变 raw URL，并记录上述完整性元数据。
2. 使用市场仓脚本重新生成 `registry/index.json`，不手工维护聚合索引。
3. 索引 PR 说明版本、不可变 `manifestUrl`、Manifest 摘要、npm 包完整性与 provenance、Git tag/commit、冒烟结果和回滚方式，并使用 `Closes` 语义关联交付 Issue。
4. 所有者审核实际 diff 与证据后手动 Squash 合并；合并前确认所有必需检查通过。

### 5. 合并后验证

- 核对市场聚合索引指向新版本和正确的 `mcptier.json` URL。
- 从干净环境按市场安装命令验证 `initialize` 与 `tools/list`。
- 在 Issue 中记录已发布事实、证据链接和未验证项；未实际查询前不得声称市场已上架。

## 官方 MCP Registry（可选）

官方 MCP Registry 当前仍为 preview，可作为后续可选分发渠道，但不是 McpTier 自有市场上线的前置条件。不得因官方 Registry 不可用、仍为 preview 或尚未接入而阻断 npm 发布与 `McpTier/mcptier-market` 索引流程；如后续启用，应单独记录其接入状态与验证证据。

## 失败与回滚

- **测试或冒烟失败**：停止后续步骤，修复后使用新的候选版本重新走完整门禁；不得跳过失败项。
- **npm 发布失败**：先核对远端是否已产生部分产物，严禁直接重试同版本发布。已发布错误版本时优先 `npm deprecate`；确需 `unpublish` 必须由所有者按 npm 政策执行，且不得复用同一版本号。需要修正产物时必须递增版本并重新走完整门禁。
- **provenance 缺失**：视为发布门禁失败，停止市场索引 PR，重新评估发布工作流。
- **市场索引失败**：npm 发布已经完成时，保持已发布版本不变，只重试索引生成、校验或 PR 自动化；不得重复执行 `npm publish`、覆盖同版本或重新发布同一产物。
- **索引 PR 未合并**：关闭或修正 PR，不影响已发布 npm 包，也不得重复发布 npm 包，但不得声称已上架。
- **索引 PR 已合并但验证失败**：立即暂停市场推广，提交回滚 PR 恢复上一个已验证索引条目，或发布更高版本纠正；不得改写已合并历史。
- **Cloudflare 回滚**：按 [Cloudflare 手册](CLOUDFLARE.md) 执行，代码回滚、Secret 轮换和 D1 恢复必须分别记录，不能以回滚 Worker 代替数据恢复。
