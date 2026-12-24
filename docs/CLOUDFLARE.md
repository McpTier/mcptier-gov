# Cloudflare 配置、部署与回滚

> **状态（2026-12-24）**：Cloudflare 资源已创建并部署；Worker、D1、Queue、DLQ、DNS 占位与 Route 均已落地。未命中路径的 WAF/404 兜底仍待所有者做最终策略确认。

## 固定命名

| 项目 | 目标值 | 说明 |
|---|---|---|
| 物理 Worker | `mcptier--mcptier-gov--governance` | `services/wrangler.toml` 的 `name` |
| Workers Route | `cfworker-mcptier.ipzz.net/mcptier-gov/governance/*` | Dashboard 管理，不写入 `[[routes]]` |
| Webhook | `https://cfworker-mcptier.ipzz.net/mcptier-gov/governance/github` | Governance App 原生 JSON 投递入口 |
| `ROUTE_PREFIX` | `/mcptier-gov/governance` | Worker 校验路径的前缀 |
| D1 | `mcptier-events` | 绑定名 `DB`，UUID 由所有者创建后填入 |
| 主 Queue | `mcptier-events` | Producer 绑定 `EVENTS`，同时作为 Consumer |
| 死信 Queue | `mcptier-failed` | Consumer 失败重试后的死信目标 |
| DNS 占位 | `cfworker-mcptier.ipzz.net` → `AAAA 100::` | 橙云代理，RFC 6666 丢弃地址，无真实源站 |
| `workers_dev` | `false` | 禁止使用 `workers.dev` 子域 |
| 兼容标志 | `["fetch_redirect_error"]` | 保留原生 fetch 重定向错误语义 |
| Cron | `2,17,32,47 * * * *` | 每 15 分钟巡检；每六小时 UTC 第 17 分钟配置核对 |

命名规范参考 `cfworker-{org}.ipzz.net/{repo}/{service}/*`，但本仓只使用上表固定值，不得替换为旧线或其他服务命名。

## 变量与 Secrets

`services/wrangler.toml` 已填入 McpTier Account 中核实的值。后续重建环境时按下表重新获取，不得从其他仓库复制：

| 变量 | 来源 |
|---|---|
| `ORG_ID` | `McpTier` 组织数字 ID |
| `GOV_ID` | Governance GitHub App ID |
| `GOV_INSTALL` | Governance App 在 `McpTier` 的安装 ID |
| `AUTO_ID` | Automation GitHub App ID |
| `AUTO_INSTALL` | Automation App 在 `McpTier` 的安装 ID |
| `BOT_IDS` | `<GOVERNANCE_BOT_USER_ID>,<AUTOMATION_BOT_USER_ID>`，无空格 |
| `database_id` | `wrangler d1 create mcptier-events` 返回的 UUID |

Worker 仅需要 4 个 Secrets：

- `GOV_KEY`：Governance App PEM。
- `AUTO_KEY`：Automation App PEM。
- `WEBHOOK_SECRET`：与 Governance Webhook 一致的随机秘密。
- `QUEUE_SECRET`：至少 32 随机字节的独立高熵值，与 Webhook Secret 分离。

私钥、Secret 和真实 ID 不得写入仓库、日志、Issue 或本文。

## 资源清单

- [x] 目标 Cloudflare Account 与 `ipzz.net` Zone 归属已核实。
- [x] D1 `mcptier-events` 已创建，`database_id` 已替换。
- [x] D1 已执行 `services/schema.sql`，包含 `deliveries`、`repository_leases`、`revocations`。
- [x] Queue `mcptier-events` 已创建，Consumer 为批大小 1、并发 1、重试 5。
- [x] 死信 Queue `mcptier-failed` 已创建并绑定。
- [x] Worker `mcptier--mcptier-gov--governance` 已发布，`workers_dev=false`。
- [x] 4 个 Secrets 已配置，且没有遗留的 `VERIFIER_PUBLIC_KEY` 依赖。
- [x] DNS `AAAA 100::` 占位记录已橙云代理，并附管理备注。
- [x] Dashboard Workers Route 已绑定到固定物理 Worker。
- [ ] 未命中路由的请求有兜底 404/WAF。
- [x] Governance Webhook 已切到固定 HTTPS 地址，SSL 验证开启。
- CI Token 为条件项：仅后续新增部署工作流时使用，且必须限定到单 Worker 的 `Account -> Workers Scripts -> Edit`。

## 部署顺序

1. **本地门禁**：在仓库根目录运行类型检查和测试；确认 `services/wrangler.toml` 可解析且所有 `<...>` 均已替换。
2. **创建资源**：所有者登录 Wrangler 4 后创建两个 Queue 和 D1，并执行 schema。已存在的资源先核对 Account 与归属，再复用。
3. **写入配置**：填入组织、App、安装、Bot 与 D1 ID；保持 `ROUTE_PREFIX`、Worker、Queue、DLQ、Cron 和兼容标志不变。
4. **写入 Secrets**：按 [服务部署手册](../services/README.md) 配置 4 个 Secrets。PEM 保存在工作区外并限制文件权限。
5. **发布版本**：由所有者执行 `npx wrangler versions upload` 和 `npx wrangler versions deploy`，记录版本 ID 与对应提交 SHA。
6. **配置入口**：在 Dashboard 添加 DNS 占位、Workers Route 和兜底规则。路由不交给 CI。
7. **切流**：若存在旧 Consumer，先停旧 Consumer 并排空旧队列，避免双消费；随后切换 Governance Webhook。
8. **验收**：按下节验证并留存脱敏证据；完成后移除临时 `LEGACY_HOST` 与旧路由。

### 最小权限 CI Token

如后续新增部署工作流，Token 必须限定到 `Specific worker: mcptier--mcptier-gov--governance`，只授予 `Account -> Workers Scripts -> Edit`。不得授予 `Workers Routes: Edit`、`D1: Edit`、`Queues: Edit` 或 Secrets 读取权限。Token 存放在受保护 GitHub Environment，工作流仅允许受保护的 `main` 或手动触发，严禁在 `pull_request` 事件读取。所有 Action 固定完整 40 位提交 SHA。

## 验收

- GitHub `ping` 返回 `204`。
- 无签名 `POST /github` 返回 `403`。
- 隔离公开仓真实事件返回 `202`。
- 同一 delivery ID 重投后，D1 `deliveries` 与 GitHub 实际结果幂等。
- Queue 无异常积压，死信无新增，Cron 按预期执行。
- Webhook、Route、Worker 名称和 `ROUTE_PREFIX` 与固定命名一致。
- 所有风险仍手动审批，自动合并保持关闭。

## 回滚

触发回滚的条件包括：新版本无法处理 Webhook、队列消费异常、Cron 失败、权限或 Secret 配置错误，以及验收结果与预期不符。

1. **止损**：暂停 Governance Webhook 或切回已验证入口；停止新 Worker 的 Queue Consumer，避免新旧版本双消费。必要时暂时禁用新 Route。
2. **代码回滚**：在 Cloudflare Dashboard 将 Worker 回退到上一个已验证版本，并记录版本 ID。若没有可回退版本，禁用 Route 与 Consumer，恢复到变更前入口状态。
3. **配置回滚**：恢复变更前的变量和 Dashboard 路由。Secret 轮换后不能直接恢复旧值；先排空队列，确认旧消息兼容后再决定是否回退。
4. **数据保护**：D1 迁移只允许增量。需要恢复备份时先暂停合并和消费，由所有者批准后执行，并保留撤销账本与投递历史。
5. **恢复验证**：重新执行 Webhook、幂等、Queue、死信和 Cron 验收。确认无误后再恢复切流。
6. **记录**：在 Issue 记录时间、提交、版本、影响范围、预期、实测、脱敏证据和后续修复；未验证项保持待验。
