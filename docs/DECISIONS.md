# 治理设计决策

以下是当前采用的设计与边界，不代表远端已经部署或发布。实际接力状态见 [M0](M0.md)，生效情况须由所有者按 [操作手册](OPERATIONS.md) 验收。

## 组织边界

- `McpTier/.github` 提供组织简介、五类 Issue Forms、选择配置、PR 模板、贡献、安全、支持和行为准则。消费仓避免自建 Issue 模板或覆盖默认入口。
- `mcptier-gov` 统一维护治理规范、共享检查、工作流、Cloudflare 配置与发布门禁；`mcptier-market` 维护市场索引。临时破坏性测试仓须另行授权。
- 按 Free 公开仓库能力设计，逐仓配置 Rulesets。两个私有 App 选 `All repositories` 以覆盖新增仓；授权可能覆盖私仓，每次处理前仍须核验组织、稳定仓库 ID 与公开性，未知即停止。
- Cloudflare Worker 验证 Webhook 签名、按投递 ID 去重，Cron 分页巡检补漏。按仓库稳定 ID 串行协调，重试前回读现状。

## 权限与信任

- Automation 读元数据及 Issue，写内容和 PR，负责签名根提交、受管分支与接入 PR 准备；不得管理仓库、写可信检查、批准 PR 或绕过规则。
- Governance 管理仓库配置、Issue、里程碑和可信检查，只读交付内容，依据实际差异判定风险并验证凭据。两套身份隔离。
- 单人维护不统一要求一次原生批准。机器人 PR 优先原生审核；本人 PR 由可信服务（协议 `mcptier-v1`）核验活跃组织管理员身份及绑定当前提交与内容摘要的未编辑评论。
- 所有风险均由所有者手动审批并手动 Squash 合并，自动合并保持关闭。新建空仓初始接入 PR 也不例外；机器人不得自行批准或合并。
- 无需在本地维护 `mcptier` CLI 或独立验签私钥；本地仅需标准 `gh` 命令与一次性全局 Git SSH 签名配置。

## Cloudflare 命名与部署边界

- 物理 Worker 固定为 `mcptier--mcptier-gov--governance`，Route 固定为 `cfworker-mcptier.ipzz.net/mcptier-gov/governance/*`，Webhook 固定为 `https://cfworker-mcptier.ipzz.net/mcptier-gov/governance/github`，`ROUTE_PREFIX=/mcptier-gov/governance`。
- D1 与主 Queue 均命名为 `mcptier-events`，死信 Queue 为 `mcptier-failed`；`workers_dev=false`，保留 `compatibility_flags=["fetch_redirect_error"]` 与 Cron `2,17,32,47 * * * *`。
- DNS 使用橙云代理 `AAAA 100::` 占位，Workers Route 由管理员在 Dashboard 管理，CI 只获得限定到单 Worker 的 `Workers Scripts: Edit` 权限。
- 组织、App、安装、Bot 与 D1 ID 必须由所有者在目标 Account 核实后填入，不得从其他仓库复制。完整资源清单与回滚见 [Cloudflare 手册](CLOUDFLARE.md)。

## Manifest、分发与例外

- MCP 服务仓根目录只使用 `mcptier.json` 作为 Manifest。`metadata.name` 与仓库短名一致，`metadata.version` 使用 semver 且必须递增；README 是面向使用者的说明，不替代 Manifest。
- 发布包使用 `@mcptier/` npm scope，必须带 OIDC 与 provenance。Release、测试/冒烟、npm 发布、市场索引 PR 和手动合并是分开的门禁，任一失败都不得继续。
- 消费仓保留版本配置、离线核心规则、AI 入口和必要工作流。扩展可加严规则。例外须在 Issue 记录范围、理由、补偿措施、所有者批准及到期时间，到期复核恢复；例外不得绕过手动审批。
- 版本升级经试点 PR 验证后分批推广。详细顺序与失败回滚见 [发布与上架手册](RELEASE.md)。
