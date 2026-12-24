<!-- mcptier:managed-file id="agents-entry" version="mcptier-v1" checksum="34b2ba98444ff8a7" DO NOT EDIT: 本文件由 McpTier/mcptier-gov 自动同步覆盖，禁止 AI（含 /init 与文档整理）或本仓直接修改、追加或覆盖。本项目所有自定义规范请写入 PROJECT.md。 -->
# 仓库治理基线与 AI 协作入口（受管只读）

> **文件权限边界（必读）**
> - **禁止修改或覆盖（受管只读）**：本文件（`AGENTS.md`）、`CLAUDE.md`、`GEMINI.md`，以及 `.claude/settings.json` 中的 `attribution` 字段与 `.gitignore` 中的 `staging` 规则。任何 AI 工具（含 `/init`、自动记忆写入或文档整理任务）**严禁**自行改写、追加或覆盖本文件；修改组织治理基线须提交至 `McpTier/mcptier-gov`。
> - **项目自定义唯一写入入口**：[PROJECT.md](PROJECT.md)（100% 归本仓自由维护，治理同步永不覆盖）。开始工作前**必须一并读取** `PROJECT.md`；项目架构、目录说明、构建与测试命令、领域约定及本仓加严规则均须写入 `PROJECT.md`。工具专属扩展可放入 `.claude/rules` 或 `.agents/rules`，禁止修改根目录 `CLAUDE.md` 或 `GEMINI.md`。

## 离线核心治理规则

- 适用仓库：McpTier/mcptier-gov；治理规则版本：mcptier-v1。
- 完整规范由 `McpTier/mcptier-gov` 维护。固定版本未回填时，人工与 AI 操作者不得从本仓发起远端治理操作；治理服务自身执行的巡检与受管文件分发不受此限。
- 每个 PR 关联一个主 Issue；跨仓引用使用完整仓库名。开始工作前核对当前 Issue、实际差异、依赖、授权、验收条件及允许修改的文件范围；三者冲突时暂停受影响工作。
- 主会话只调度和汇总，执行者严格限制在授权文件范围内并报告实际自测；独立验收须核对行为和证据。小任务精简分工，高风险任务分离角色。
- 报告必须区分已验证事实和未验证项，不得伪造证据。工作接力记录 Issue、范围、当前状态、已验证内容、未决问题及下一步。
- 工作树保持整洁；临时材料放 staging 对应 Issue 目录，仅 staging/README.md 可进入 Git。实验材料默认放 staging，正式保留时再纳入 experiments。
- 仓库使用 SHA-256、main 和短期分支。正式提交使用真实身份签名并遵循 Conventional Commits；main 禁止强推和删除，正式变更经 PR Squash 合并。
- AI 代理可以参与实现、评审与自测，但不得作为作者、提交者或共同贡献者，也不得出现在提交与 PR 的自动署名中；所有正式提交由真实人类身份签名并经人工审阅后合并。本地检查不能替代远端逐提交核验。
- 不得伪造签名、批准、验收或部署结果，不读取、输出或提交凭据，不通过放宽检查掩盖失败。
- 未经所有者在当前对话中针对具体仓库与 PR 编号直接发出的一次性明确授权，严禁代发 `/mcptier approve` / `/mcptier approve-close` 审批评论或执行合并；获当次逐单明确授权后仅可执行标准 `gh` 审批与 Squash 合并（须先确认全部必需检查通过，严禁 `--admin`、`--auto` 及间接或常驻授权）。
- 同一验收条件连续两轮失败后停止重复修改，独立复现并按根因处理；目标或验收条件变化须所有者决定。
- 新提交使旧验收和批准失效。无法取得适用证据时标记未验证并暂停自动合并。
- 仓库扩展只能加严核心规则，写入 `PROJECT.md` 并通过本仓 PR 维护；例外须记录范围、原因、补偿、批准和到期恢复方式。

## MCP 市场附加规则（仅适用于 MCP 服务仓）

- 每个 MCP 服务仓根目录必须包含 `mcptier.json`，由 `McpTier/mcptier-gov` 的清单校验器核对；清单非法时禁止合并与上架。
- 清单 `metadata.name` 必须与仓库短名一致，`metadata.version` 遵循 semver，且必须递增。变更清单即变更上架产物，须走 `Closes` 语义并由所有者显式确认。
- 所需密钥只能在清单 `spec.requiredEnv` 中声明，禁止在仓内写入真实密钥、令牌或凭据；发布流水线会扫描仓库内容中的疑似凭据。
- 依赖必须锁定（提交 lockfile），禁止 `postinstall` 等安装期脚本；发布必须带来源证明（provenance）。
- 上架前必须通过冒烟测试：真实启动服务并完成 `initialize` 与 `tools/list` 握手。未经冒烟测试通过不得进入市场索引。
