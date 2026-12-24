/**
 * 疑似凭据扫描。
 *
 * 扫描只做「疑似」判定:命中不等于真实密钥,但必须由人确认后再放行。
 */

export type SecretFinding = {
  path: string
  line: number
  rule: string
  excerpt: string
}

export type SecretScanOptions = {
  /** 额外忽略的文件名后缀(小写)。 */
  ignoreSuffixes?: string[]
}

/** 明确是占位符的写法,不视为疑似凭据。 */
const PLACEHOLDER = /(?:^|[^a-z])(?:x{4,}|y{4,}|z{4,}|todo|tbd|changeme|placeholder|example|dummy|your[-_]?\w+|fake|sample|test[-_]?key)(?:$|[^a-z])/i

const RULES: Array<{ name: string, pattern: RegExp }> = [
  { name: 'aws-access-key-id', pattern: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'github-token', pattern: /\bgh[pousr]_[A-Za-z0-9]{36,}\b/ },
  { name: 'github-fine-grained-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{50,}\b/ },
  { name: 'slack-token', pattern: /\bxox[abposr]-[A-Za-z0-9-]{10,}\b/ },
  { name: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'stripe-secret-key', pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/ },
  { name: 'openai-key', pattern: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { name: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{32,}\b/ },
  { name: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/ },
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/ },
  { name: 'private-key-block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----/ },
  { name: 'generic-bearer', pattern: /\bBearer[ \t]+[A-Za-z0-9._~+/-]{24,}={0,2}\b/ }
]

/** 高熵疑似密钥:长度 >= 20 且含大小写字母与数字,且排除占位符。 */
const HIGH_ENTROPY = /^[A-Za-z0-9_\-+/=.]{20,}$/
const hasMixed = (value: string) => /[a-z]/.test(value) && /[A-Z]/.test(value) && /[0-9]/.test(value)

/** 常见环境变量赋值形态:KEY=value / "key": "value" / key: value */
const ASSIGNMENT = /(?:^|["']?)([A-Za-z_][A-Za-z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|PRIVATE)[A-Za-z0-9_]*)["']?\s*[:=]\s*["']?([^"'\s,}]{8,})["']?/gi

function isIgnored(path: string, options: SecretScanOptions): boolean {
  const suffixes = options.ignoreSuffixes ?? []
  const lower = path.toLowerCase()
  return suffixes.some(suffix => lower.endsWith(suffix.toLowerCase()))
}

/** 扫描单段文本(可含多行),返回疑似凭据。 */
export function scanText(text: string, path = '', options: SecretScanOptions = {}): SecretFinding[] {
  if (isIgnored(path, options)) return []
  const findings: SecretFinding[] = []
  const lines = text.split(/\r?\n/)

  for (const rule of RULES) {
    const pattern = new RegExp(rule.pattern.source, rule.pattern.flags.includes('g') ? rule.pattern.flags : rule.pattern.flags + 'g')
    for (const [index, line] of lines.entries()) {
      pattern.lastIndex = 0
      let match: RegExpExecArray | null
      while ((match = pattern.exec(line)) !== null) {
        if (PLACEHOLDER.test(match[0])) continue
        findings.push({
          path,
          line: index + 1,
          rule: rule.name,
          excerpt: excerpt(line, match.index)
        })
      }
    }
  }

  for (const [index, line] of lines.entries()) {
    ASSIGNMENT.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = ASSIGNMENT.exec(line)) !== null) {
      const value = match[2]
      if (!value || PLACEHOLDER.test(value)) continue
      if (!HIGH_ENTROPY.test(value) || !hasMixed(value)) continue
      findings.push({
        path,
        line: index + 1,
        rule: 'generic-secret-assignment',
        excerpt: excerpt(line, match.index)
      })
    }
  }

  return dedupe(findings)
}

function dedupe(findings: SecretFinding[]): SecretFinding[] {
  const seen = new Set<string>()
  const result: SecretFinding[] = []
  for (const finding of findings) {
    const key = `${finding.path}:${finding.line}:${finding.rule}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push(finding)
  }
  return result
}

/** 截取可疑片段,只保留结构信息,不复制完整凭据内容。 */
function excerpt(line: string, index: number): string {
  const start = Math.max(0, index)
  const slice = line.slice(start, start + 48)
  const masked = slice.replace(/[A-Za-z0-9_\-+/=]{12,}/g, '***')
  return masked.trim().slice(0, 64)
}

/**
 * 扫描 GitHub PR 差异补丁。
 *
 * 只检查新增行(以 + 开头),避免把已存在的历史内容反复报为新增问题。
 */
export function scanPatch(patch: string, path: string, options: SecretScanOptions = {}): SecretFinding[] {
  if (typeof patch !== 'string' || !patch) return []
  const added = patch
    .split(/\r?\n/)
    .filter(line => line.startsWith('+') && !line.startsWith('+++'))
    .map(line => line.slice(1))
    .join('\n')
  return scanText(added, path, options)
}
