import { canPublishVersion, validateRegistryEntry, type RegistryEntry } from './registry.ts'
import { validateManifest, type McpManifest } from './schema.ts'
import { scanText, type SecretFinding } from './secrets.ts'

/**
 * 上架门禁。
 *
 * 「合进 main」与「进入市场索引」是两件事:前者是源码变更,后者是对外供给产物。
 * 门禁把上架所需条件集中判定,治理检查与发布流水线共用同一套结论,避免两处口径漂移。
 */

export type PublishGateInput = {
  manifest: unknown
  expectedName?: string
  currentRegistryEntry?: RegistryEntry
  nextRegistryEntry?: RegistryEntry
  /** 冒烟测试结果:真实启动服务并完成 initialize + tools/list 握手。 */
  smokeTestPassed?: boolean
  /** 仓库内容扫描出的疑似凭据。 */
  secretFindings: SecretFinding[]
  /** 依赖锁文件是否存在。 */
  lockfilePresent?: boolean
  /** package.json 中是否声明了安装期脚本。 */
  installScripts: string[]
  /** 是否已按注册条目核对 Manifest 原始字节 SHA-256。 */
  manifestBytesVerified: boolean
  /** 类型检查与单元测试结果。 */
  checksPassed?: boolean
}

export type PublishGateResult = {
  allowed: boolean
  reasons: string[]
}

export type RiskLevel = 'low' | 'medium' | 'high'

function normalizedJson(value: unknown): string {
  return JSON.stringify(value, (_key, item) => {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) return item
    return Object.fromEntries(Object.entries(item).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0))
  })
}

export type RiskFactors = {
  /** 是否触及安全、依赖、权限、发布、密钥等高危路径。 */
  sensitivePaths: string[]
  /** 是否为内部贡献者(同仓且具备成员身份)。 */
  internal: boolean
  /** 变更文件数。 */
  changedFiles: number
  /** 是否包含代码文件(相对文档与纯文本)。 */
  containsCode: boolean
}

const SENSITIVE = /(?:^|\/)(?:\.github\/workflows\/|package\.json$|package-lock\.json$|mcptier\.json$|\.env|\.npmrc|\.gitignore$|Dockerfile|mcptier-gov|\.claude\/settings\.json$)/i
const SENSITIVE_KEYWORD = /(?:security|policy|governance|deploy|release|publish|secret|credential|token|permission|dependabot|workflow)/i

/**
 * 风险分级。低风险可进入自动合并通道,高风险必须人工授权。
 *
 * 分级只看可客观核验的因子:是否触及高危路径、贡献者是否内部、是否包含代码、变更规模。
 */
export function classifyRisk(factors: RiskFactors): RiskLevel {
  if (factors.sensitivePaths.length > 0) return 'high'
  if (!factors.internal) return 'high'
  if (factors.containsCode) return 'high'
  if (factors.changedFiles > 20) return 'medium'
  return 'low'
}

/** 判定高危路径命中原因,便于把结论写进检查摘要。 */
export function sensitivePathReasons(paths: string[]): string[] {
  const reasons: string[] = []
  for (const path of paths) {
    if (SENSITIVE.test(path)) reasons.push(`${path}:命中受保护路径`)
    else if (SENSITIVE_KEYWORD.test(path)) reasons.push(`${path}:命中敏感关键词`)
  }
  return reasons
}

/** 上架门禁判定:任一条件不满足即拒绝,并给出具体原因。 */
export function evaluatePublishGate(input: PublishGateInput): PublishGateResult {
  const reasons: string[] = []

  const validation = validateManifest(input.manifest, input.expectedName)
  if (!validation.ok) {
    for (const issue of validation.issues) reasons.push(`清单非法 ${issue.path}:${issue.message}`)
  }

  if (input.manifest !== null && typeof input.manifest === 'object' && !Array.isArray(input.manifest)) {
    const metadata = (input.manifest as Record<string, unknown>).metadata
    const nextVersion = metadata !== null && typeof metadata === 'object' && !Array.isArray(metadata)
      ? (metadata as Record<string, unknown>).version
      : undefined
    if (typeof nextVersion === 'string') {
      const current = input.currentRegistryEntry
      if (current && nextVersion === current.version) {
        const idempotent = current.status === 'published' && input.manifestBytesVerified === true &&
          input.nextRegistryEntry !== undefined && normalizedJson(current) === normalizedJson(input.nextRegistryEntry)
        if (!idempotent) reasons.push('同版本发布仅允许已发布且字节证据已验证的完全相同注册条目')
      } else {
        const version = canPublishVersion(current?.version, nextVersion)
        if (!version.allowed) reasons.push(version.reason)
      }
    }
  }
  if (input.currentRegistryEntry) {
    const entryCheck = validateRegistryEntry(input.currentRegistryEntry)
    if (!entryCheck.ok) {
      for (const issue of entryCheck.issues) reasons.push(`既有注册条目非法 ${issue.path}:${issue.message}`)
    }
  }
  if (input.nextRegistryEntry) {
    const entryCheck = validateRegistryEntry(input.nextRegistryEntry)
    if (!entryCheck.ok) {
      for (const issue of entryCheck.issues) reasons.push(`新注册条目非法 ${issue.path}:${issue.message}`)
    }
  }

  if (input.smokeTestPassed !== true) reasons.push('冒烟测试未通过(需真实启动服务并完成 initialize 与 tools/list 握手)')
  if (input.checksPassed !== true) reasons.push('类型检查或单元测试未通过')
  if (input.lockfilePresent !== true) reasons.push('缺少依赖锁文件')
  if (!Array.isArray(input.installScripts)) reasons.push('缺少安装期脚本扫描证据')
  else if (input.installScripts.length > 0) {
    reasons.push(`禁止安装期脚本:${[...new Set(input.installScripts)].join(', ')}`)
  }
  if (!Array.isArray(input.secretFindings)) reasons.push('缺少疑似凭据扫描证据')
  else if (input.secretFindings.length > 0) {
    const first = input.secretFindings[0]
    reasons.push(`疑似凭据 ${input.secretFindings.length} 处(首个:${first.rule} @ ${first.path}:${first.line})`)
  }
  if (input.manifestBytesVerified !== true) reasons.push('Manifest 原始字节 SHA-256 未验证')

  return { allowed: reasons.length === 0, reasons }
}

/** 扫描仓库文件内容,返回疑似凭据汇总。 */
export function scanRepositoryFiles(files: Array<{ path: string, content: string }>): SecretFinding[] {
  const findings: SecretFinding[] = []
  for (const file of files) {
    findings.push(...scanText(file.content, file.path))
  }
  return findings
}

export type { McpManifest }
