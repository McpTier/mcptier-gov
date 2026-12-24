# 接入、巡检与恢复手册

> **状态（2026-12-24）**：本文描述目标架构与待所有者执行的流程。Cloudflare、GitHub App、Webhook 和 CI Environment 的远端状态均未在本次执行中核验，不得据此声称已经部署或上线。

## 当前架构

治理采用纯 GitHub 端 + Cloudflare Worker 端架构（PR 审批协议 `mcptier-v1`），**无需在本地安装或运行任何 `mcptier` CLI、签发脚本或验收私钥**。以下是待所有者验收的目标配置：

- 双 GitHub App 均以 `All repositories` 安装至 `McpTier`：`mcptier-governance` 负责配置管理、Issue/里程碑、规则集与 `mcptier/governance` 检查；`mcptier-automation` 仅负责空仓签名根提交、受管分支与接入 PR。App、安装和 Bot 用户 ID 由所有者核实后填入 `services/wrangler.toml`，本文不记录真实 ID。
- Cloudflare Worker `mcptier--mcptier-gov--governance`（`https://cfworker-mcptier.ipzz.net/mcptier-gov/governance/github`，`ROUTE_PREFIX=/mcptier-gov/governance`）接收 Webhook、执行幂等 `reconcile`、维护 D1 撤销账本与 15 分钟 PR 巡检 / 6 小时配置巡检。`ipzz.net` 的 `AAAA 100::` 占位记录、WAF 未命中路径拦截与 Dashboard Workers Route 均待所有者配置，详见 [Cloudflare 手册](CLOUDFLARE.md)。
- Worker 部署后的目标行为包括：`pull_request` 合并触发 `:sync:`、Issue 评论 `/mcptier sync`、`delete_branch_on_merge` / `private-vulnerability-reporting` 修复，以及受管文件齐备后激活 `McpTier governance required checks`。这些不是本次远端验收结论。
- MCP 服务仓根目录的 Manifest 统一为 `mcptier.json`，作为上架产物唯一事实来源；发布与市场索引流程见 [发布与上架手册](RELEASE.md)。
- **所有风险仍由所有者手动审批并手动 Squash 合并，自动合并保持关闭。** 新建空仓的初始接入 PR 也不例外。

仓库如需在 `main` 上额外增加 CI 必需检查（不得重复或替代 `mcptier/governance`），可新建独立加严型 Ruleset `McpTier repository required checks`（`target: branch`、`enforcement: active`、`bypass_actors: []`、`strict_required_status_checks_policy: true`，每项检查须显式绑定正整数 `integration_id`）。仓内 Actions 工作流产生的必需检查，对持有 `contents` 或 `workflows` 写权限的主体可以在 PR 分支修改工作流后自证通过；这类扩展的加严价值限于没有写权限的外部贡献者。需要对这类主体也生效时，应使用组织级必需工作流或外部 App 产出的检查。`mcptier/governance` 绑定外部 App，不受此限制。

## 流程一：GitHub 网页端 / API 建仓（自动准备、手动合并）

1. 在 `McpTier` 组织下创建 **Public、非 fork、SHA-256 对象格式、默认分支 `main` 的空仓**（不要勾选自动生成 README / `.gitignore` / License，也不要自建 `.github/ISSUE_TEMPLATE/`，以继承 `McpTier/.github` 的五类原生表单）。
2. Worker 收到 `repository.created` 后准备接入流程：
   - 创建或复用里程碑 `M0 组织治理搭建与新仓自动接入` 与接入 Task 单 `治理接入：<repo>`（含脱敏 JSON 报告）。
   - 由 `mcptier-automation` 创建经过 GitHub 验证的签名根提交（`README.md`）。
   - 自动对齐全部仓库设置、安全开关与 Actions 权限（含 `delete_branch_on_merge` 与 `private-vulnerability-reporting`；写后 `GET` 回读支持短暂有界重试以兼容 GitHub 最终一致性延迟）。
   - 创建基线规则集 `McpTier main baseline`（禁删、禁强推、线性历史、需 PR、需解决讨论、仅 Squash、需签名）。
   - 创建受管文件接入 PR `chore(governance): 接入 <repo>`（6 个受管文件，引用 `Refs #<接入Issue>`）。所有者须审核实际差异、必需检查和绑定摘要，评论 `/mcptier approve <摘要>` 后**手动 Squash 合并**；机器人不得自行合并。
   - 合并后回读核验 `main` 引用、`tree.sha`、单父提交与 `verification.verified === true`，再创建 `McpTier governance required checks`（绑定 `mcptier/governance` 与所有者核实的 Governance App ID），并将接入 Issue 标记为 `completed` 关闭及发表完成确认评论与完整工作清单。
3. **所有仓库的所有 PR 均保持所有者手动审批和手动 Squash 合并。** 新建空仓初始接入 PR、存量非空仓、共享三仓（`mcptier-market`/`.github`/`mcptier-gov`）、升级 PR 或存在漂移的 PR 都不例外。任一环节存在漂移（例如非受管规则集、未签名主提交、受管文件冲突或合并提交签名未通过回读）时，不得激活必需检查或关闭接入 Issue，须先修复并重新验收。

## 流程二：本地 `gh` 命令直接操作（零新增命令）

### 日常建仓与接入（驱动 Worker）

```sh
# 1. 创建公开 SHA-256 空仓（触发 Worker 准备接入；初始 PR 仍须所有者手动审批合并）
gh api -X POST /orgs/McpTier/repos \
  -f name=<repo> -f visibility=public -f hash_algorithm=sha256 -F auto_init=false

# 2. 可选：核验接入单与规则集终态，或在任意开放 Issue 评论 /mcptier sync 手动触发管理员核验同步
gh issue list -R McpTier/<repo> --state all
gh api /repos/McpTier/<repo>/rulesets
gh issue comment <issue号> -R McpTier/<repo> --body "/mcptier sync"
```

### 纯 `gh api` 核验与应急命令

```sh
# 核对对象格式（必须为 sha256）
gh api /repos/McpTier/<repo>/hash-algorithm

# 核对仓库合并选项与自动删分支
gh api /repos/McpTier/<repo> \
  --jq '{visibility,default_branch,allow_squash_merge,allow_merge_commit,allow_rebase_merge,delete_branch_on_merge}'

# 核对私密漏洞报告与 Actions 工作流权限
gh api /repos/McpTier/<repo>/private-vulnerability-reporting
gh api /repos/McpTier/<repo>/actions/permissions/workflow

# 核对生效分支规则集
gh api /repos/McpTier/<repo>/rulesets
gh api /repos/McpTier/<repo>/rules/branches/main

# 应急手动补齐设置（仅在 Worker 不可用时使用）
gh api -X PATCH /repos/McpTier/<repo> \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false -F delete_branch_on_merge=true
gh api -X PUT /repos/McpTier/<repo>/private-vulnerability-reporting
gh api -X PUT /repos/McpTier/<repo>/actions/permissions/workflow \
  -f default_workflow_permissions=read -F can_approve_pull_request_reviews=false
```

## 日常 PR 审批（纯 GitHub / `gh` 评论）

每个开放非草稿 PR 的 `mcptier/governance` 检查在未获授权时，会直接在 Check Run 摘要中打印精确的审批命令（已绑定仓库 ID、Issue、PR、base/head SHA、规则版本 `mcptier-v1`、Issue 与 PR 正文摘要、`Refs/Closes` 模式）：

- 中间 PR（`Refs #N`）：由组织所有者发表**未编辑** PR 评论：
  ```sh
  gh pr comment <pr号> -R McpTier/<repo> --body "/mcptier approve <摘要>"
  ```
- 最终交付 PR（`Closes #N`，须确认无待发布/待部署/待跨仓验证）：
  ```sh
  gh pr comment <pr号> -R McpTier/<repo> --body "/mcptier approve-close <摘要>"
  ```
- 撤销授权（写入 D1 永久账本并触发失败重检；删除评论无法恢复旧授权）：
  ```sh
  gh pr comment <pr号> -R McpTier/<repo> --body "/mcptier revoke"
  ```

检查通过后由所有者手动 **Squash merge**；所有风险等级保持 `autoMerge: false`。所有者在当前对话中针对具体仓库与 PR 编号直接发出一次性明确授权后，可由 AI 代理代执行上述标准 `gh pr comment` 审批评论与 `gh pr merge --squash --delete-branch`（合并前须确认全部必需检查通过，严禁 `--admin`、`--auto` 及任何间接或常驻授权）。

## 一次性全局 Git 签名配置（换机一次）

无需按仓安装任何工具或 Hook。新设备一次性执行标准 Git 配置即可对所有克隆仓生效：

```sh
git config --global gpg.format ssh
git config --global commit.gpgsign true
git config --global user.signingkey ~/.ssh/<你的签名公钥>.pub
```

## 市场与发布

- MCP 服务仓根目录只使用 `mcptier.json` 作为 Manifest；`metadata.name` 与仓库短名一致，`metadata.version` 使用 semver 且相对市场索引严格递增。不得使用 `mcptier.yaml` 或其他并行清单。
- 发布包使用 `@mcptier/` npm scope。README 必须具备介绍、使用说明和开发进度章节；开发进度须区分已发布、已部署与待验证状态。
- 发布顺序固定为 Release → 测试/冒烟 → npm OIDC/provenance → 市场索引 PR → 所有者手动合并。冒烟测试必须真实启动服务并完成 `initialize` 与 `tools/list` 握手。
- `registry.manifestUrl` 必须指向 Release tag 或完整 commit SHA 的不可变 raw URL，例如 `https://raw.githubusercontent.com/McpTier/<repo>/v<version>/mcptier.json`；禁止指向 `main`、其他分支或浮动标签。
- 注册条目必须记录 `npmPackage`、`npmIntegrity`、`gitTag`、`gitCommit`、`manifestSha256`，并在创建索引 PR 前回读不可变 Manifest，核对名称、版本与原始字节摘要。
- npm 发布必须先于市场上架。市场索引生成、校验或 PR 失败时，只重试索引自动化；不得重复 `npm publish`、覆盖同版本或重新发布同一产物。
- Cloudflare 资源命名、部署顺序与回滚见 [Cloudflare 手册](CLOUDFLARE.md)；完整发布门禁与失败回滚见 [发布与上架手册](RELEASE.md)。本文不声称任何包已发布或索引 PR 已合并。

## 受管文件变更说明

- 当前受管基线版本为 `mcptier-v1`，共 6 个受管文件：`AGENTS.md`、`PROJECT.md`、`CLAUDE.md`、`GEMINI.md`、`.claude/settings.json` 与 `.gitignore`。
- `AGENTS.md`、`CLAUDE.md`、`GEMINI.md` 采用首行自校验标记（`id`、`version`、`checksum`）实现整文件受管：版本兼容且校验和匹配时自动更新；正文被篡改、标记不匹配或出现未知版本时，`mergeManagedFile` 以「受管文件冲突」中止，不会覆盖文件。
- `PROJECT.md` 仅在缺失时创建初始模板，存在后永不覆盖、永不冲突，供各仓自由维护项目说明与加严规则。
- 受管文件采用 greenfield 接入：`RETIRED_MANAGED_PATHS` 为空，不存在历史受管路径。仅当 `mergeManagedFile` 被显式调用且传入未知路径（如 `docs/GOVERNANCE-CORE.md`）时，才返回受管文件冲突（`unknown-managed-path`）。`reconcile` 自动同步只遍历当前 6 个受管路径，不会扫描或删除 `docs/GOVERNANCE-CORE.md` 等未知历史文件；因此不会因该文件触发冲突，而是将其原样保留。

## 故障恢复

- 事件遗漏或限流时检查投递记录、安装范围及限流重试时间。可在 GitHub App 重投，或在任意 Issue 评论 `/mcptier sync` 触发管理员验证同步，或等待下一次 6 小时配置巡检。
- 检查失联时暂停合并，核对 App 来源、权限和服务版本。恢复可信服务后重新检查，禁止移除必需检查放行。
- 配置漂移时比对最近验证快照，保留无关设置。经所有者批准通过 `/mcptier sync` 或应急 `gh api` 恢复受影响配置，文件通过回退 PR 恢复。定时巡检遇到既有三仓（`shared`）或已关单仓库的非受管文件类漂移时，除输出脱敏结构化日志 `mcptier.drift` 外，会在目标仓幂等维护唯一开放告警单 `治理配置漂移告警：<repo>`（标记 `<!-- mcptier-governance:drift:v1 -->`）。
- 凭据泄露时停用相关自动化，撤销并轮换受影响凭据，作废旧授权并审计影响范围后重新验收。
- 每次演练或恢复在原 Issue 记录时间、仓库 ID、规则版本、提交、步骤、预期、实测、脱敏证据链接和遗留风险。未验证项保持待验。
