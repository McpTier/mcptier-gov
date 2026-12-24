/**
 * MCP 服务清单契约(McpTier 市场)。
 *
 * 清单文件固定为仓库根目录的 mcptier.json,采用严格 JSON 而非 YAML:
 * JSON 可被 JSON Schema 直接约束,解析零歧义,治理 Worker 与发布流水线无需引入
 * YAML 依赖即可得到完全一致的判定。人工可读性由同目录 README 与 JSON Schema 补足。
 *
 * 清单是上架产物的唯一事实来源:metadata.name 必须与仓库短名一致,
 * metadata.version 遵循 semver 且必须递增。
 */

export const MANIFEST_PATH = 'mcptier.json'
export const MANIFEST_API_VERSION = 'mcptier/v1'
export const MANIFEST_KIND = 'McpServer'
export const REGISTRY_API_VERSION = 'mcptier/v1'

export const TRANSPORTS = ['stdio', 'sse', 'streamable-http'] as const
export const RUNTIMES = ['node', 'bun', 'deno', 'python'] as const
export type Transport = typeof TRANSPORTS[number]
export type Runtime = typeof RUNTIMES[number]

export type ManifestEnv = {
  name: string
  required: boolean
  description: string
}

export type ManifestTool = {
  name: string
  description: string
}

export type McpManifest = {
  apiVersion: string
  kind: string
  metadata: {
    name: string
    version: string
    description: string
    license?: string
    homepage?: string
    tags?: string[]
  }
  spec: {
    transport: Transport
    runtime: Runtime
    runtimeVersion?: string
    command: string
    args: string[]
    entry: string
    requiredEnv?: ManifestEnv[]
    tools?: ManifestTool[]
    permissions?: {
      network?: string[]
      filesystem?: string[]
    }
    compatibility?: {
      protocolVersion?: string
      clients?: string[]
    }
  }
}

export type ManifestIssue = { path: string, message: string }

export type ManifestValidation = {
  ok: boolean
  issues: ManifestIssue[]
  manifest?: McpManifest
}

const NAME_RE = /^[a-z0-9][a-z0-9-]*$/
const TOOL_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,63}$/
const ENV_RE = /^[A-Z][A-Z0-9_]*$/
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string')

/** 解析并比较 semver,非法版本返回 null。 */
export function parseSemver(version: string): { major: number, minor: number, patch: number, prerelease: string } | null {
  if (!isValidSemver(version)) return null
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(version)!
  if (!match) return null
  if (![match[1], match[2], match[3]].every(part => Number.isSafeInteger(Number(part)))) return null
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    prerelease: match[4] ?? ''
  }
}

/** 比较两个 semver:a>b 返回 1,相等返回 0,不可比较返回 null。 */
export function compareSemver(a: string, b: string): number | null {
  const left = parseSemver(a)
  const right = parseSemver(b)
  if (!left || !right) return null
  for (const key of ['major', 'minor', 'patch'] as const) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1
  }
  if (left.prerelease === right.prerelease) return 0
  // 预发布版本低于同号正式版本
  if (left.prerelease === '') return 1
  if (right.prerelease === '') return -1
  const leftParts = left.prerelease.split('.')
  const rightParts = right.prerelease.split('.')
  for (let index = 0; index < Math.max(leftParts.length, rightParts.length); index++) {
    const leftPart = leftParts[index]
    const rightPart = rightParts[index]
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1
    if (leftPart === rightPart) continue
    const leftNumeric = /^\d+$/.test(leftPart)
    const rightNumeric = /^\d+$/.test(rightPart)
    if (leftNumeric && rightNumeric) {
      const leftNumber = BigInt(leftPart)
      const rightNumber = BigInt(rightPart)
      if (leftNumber !== rightNumber) return leftNumber > rightNumber ? 1 : -1
      continue
    }
    if (leftNumeric !== rightNumeric) return leftNumeric ? -1 : 1
    return leftPart > rightPart ? 1 : -1
  }
  return 0
}

export function isValidSemver(version: unknown): version is string {
  return typeof version === 'string' && SEMVER_RE.test(version)
}

/**
 * 校验清单。expectedName 为目标仓库短名;清单 metadata.name 与之不符即失败,
 * 防止一个仓的清单被复制到另一个仓后冒名上架。
 */
export function validateManifest(raw: unknown, expectedName?: string): ManifestValidation {
  const issues: ManifestIssue[] = []
  const fail = (path: string, message: string) => issues.push({ path, message })

  if (!isObject(raw)) {
    fail('$', '清单必须是 JSON 对象')
    return { ok: false, issues }
  }

  if (raw.apiVersion !== MANIFEST_API_VERSION) {
    fail('apiVersion', `必须等于 ${MANIFEST_API_VERSION}`)
  }
  if (raw.kind !== MANIFEST_KIND) {
    fail('kind', `必须等于 ${MANIFEST_KIND}`)
  }

  const metadata = raw.metadata
  if (!isObject(metadata)) {
    fail('metadata', '必须存在且为对象')
  } else {
    const name = metadata.name
    if (typeof name !== 'string' || !NAME_RE.test(name)) {
      fail('metadata.name', '必须是小写 kebab-case,且不以分隔符开头')
    } else if (expectedName !== undefined && name !== expectedName) {
      fail('metadata.name', `必须与仓库短名 ${expectedName} 一致,当前为 ${name}`)
    }
    if (!isValidSemver(metadata.version)) {
      fail('metadata.version', '必须是 semver(x.y.z)')
    }
    if (typeof metadata.description !== 'string' || !metadata.description.trim()) {
      fail('metadata.description', '必须是非空字符串')
    } else if (metadata.description.length > 200) {
      fail('metadata.description', '长度不得超过 200 字符')
    }
    if (metadata.license !== undefined && (typeof metadata.license !== 'string' || !metadata.license.trim())) {
      fail('metadata.license', '若提供必须是非空字符串')
    }
    if (metadata.homepage !== undefined && (typeof metadata.homepage !== 'string' || !/^https:\/\//.test(metadata.homepage))) {
      fail('metadata.homepage', '若提供必须是 https 绝对地址')
    }
    if (metadata.tags !== undefined) {
      if (!isStringArray(metadata.tags)) fail('metadata.tags', '必须是字符串数组')
      else if (metadata.tags.length > 10) fail('metadata.tags', '标签数量不得超过 10 个')
      else if (metadata.tags.some(tag => !/^[a-z0-9][a-z0-9-]*$/.test(tag))) {
        fail('metadata.tags', '每个标签必须是小写 kebab-case')
      }
    }
  }

  const spec = raw.spec
  if (!isObject(spec)) {
    fail('spec', '必须存在且为对象')
    return { ok: issues.length === 0, issues }
  }

  if (!TRANSPORTS.includes(spec.transport as Transport)) {
    fail('spec.transport', `必须是 ${TRANSPORTS.join(' / ')} 之一`)
  }
  if (!RUNTIMES.includes(spec.runtime as Runtime)) {
    fail('spec.runtime', `必须是 ${RUNTIMES.join(' / ')} 之一`)
  }
  if (spec.runtimeVersion !== undefined && (typeof spec.runtimeVersion !== 'string' || !spec.runtimeVersion.trim())) {
    fail('spec.runtimeVersion', '若提供必须是非空字符串')
  }
  if (typeof spec.command !== 'string' || !spec.command.trim()) {
    fail('spec.command', '必须是非空字符串')
  }
  if (!isStringArray(spec.args)) {
    fail('spec.args', '必须是字符串数组')
  }
  if (typeof spec.entry !== 'string' || !spec.entry.trim()) {
    fail('spec.entry', '必须是非空字符串')
  } else {
    if (spec.entry.startsWith('/')) fail('spec.entry', '不得是绝对路径')
    if (spec.entry.split('/').some(part => part === '..')) fail('spec.entry', '不得包含 .. 路径穿越')
  }

  if (spec.requiredEnv !== undefined) {
    if (!Array.isArray(spec.requiredEnv)) {
      fail('spec.requiredEnv', '必须是数组')
    } else {
      const seen = new Set<string>()
      for (const [index, item] of spec.requiredEnv.entries()) {
        const path = `spec.requiredEnv[${index}]`
        if (!isObject(item)) {
          fail(path, '必须是对象')
          continue
        }
        if (typeof item.name !== 'string' || !ENV_RE.test(item.name)) {
          fail(`${path}.name`, '必须是大写蛇形环境变量名')
        } else if (seen.has(item.name)) {
          fail(`${path}.name`, `环境变量 ${item.name} 重复声明`)
        } else {
          seen.add(item.name)
        }
        if (typeof item.required !== 'boolean') fail(`${path}.required`, '必须是布尔值')
        if (typeof item.description !== 'string' || !item.description.trim()) {
          fail(`${path}.description`, '必须是非空字符串')
        }
      }
    }
  }

  if (spec.tools !== undefined) {
    if (!Array.isArray(spec.tools)) {
      fail('spec.tools', '必须是数组')
    } else {
      const seen = new Set<string>()
      for (const [index, item] of spec.tools.entries()) {
        const path = `spec.tools[${index}]`
        if (!isObject(item)) {
          fail(path, '必须是对象')
          continue
        }
        if (typeof item.name !== 'string' || !TOOL_RE.test(item.name)) {
          fail(`${path}.name`, '必须是合法工具名(字母开头,仅含字母数字下划线)')
        } else if (seen.has(item.name)) {
          fail(`${path}.name`, `工具 ${item.name} 重复声明`)
        } else {
          seen.add(item.name)
        }
        if (typeof item.description !== 'string' || !item.description.trim()) {
          fail(`${path}.description`, '必须是非空字符串')
        }
      }
    }
  }

  if (spec.permissions !== undefined) {
    if (!isObject(spec.permissions)) {
      fail('spec.permissions', '必须是对象')
    } else {
      for (const key of ['network', 'filesystem'] as const) {
        const value = spec.permissions[key]
        if (value !== undefined && !isStringArray(value)) {
          fail(`spec.permissions.${key}`, '必须是字符串数组')
        }
      }
    }
  }

  if (spec.compatibility !== undefined) {
    if (!isObject(spec.compatibility)) {
      fail('spec.compatibility', '必须是对象')
    } else {
      const protocolVersion = spec.compatibility.protocolVersion
      if (protocolVersion !== undefined && (typeof protocolVersion !== 'string' || !protocolVersion.trim())) {
        fail('spec.compatibility.protocolVersion', '若提供必须是非空字符串')
      }
      const clients = spec.compatibility.clients
      if (clients !== undefined && !isStringArray(clients)) {
        fail('spec.compatibility.clients', '必须是字符串数组')
      }
    }
  }

  return { ok: issues.length === 0, issues, manifest: issues.length === 0 ? raw as unknown as McpManifest : undefined }
}

/** 解析 JSON 文本并校验;解析失败返回可读错误。 */
export function parseAndValidateManifest(text: string, expectedName?: string): ManifestValidation {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return {
      ok: false,
      issues: [{ path: '$', message: `清单不是合法 JSON:${error instanceof Error ? error.message : '解析失败'}` }]
    }
  }
  return validateManifest(raw, expectedName)
}
