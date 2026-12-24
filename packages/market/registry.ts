import { compareSemver, isValidSemver, MANIFEST_API_VERSION, REGISTRY_API_VERSION, validateManifest, type McpManifest } from './schema.ts'
export {REGISTRY_API_VERSION} from './schema.ts'

/**
 * 市场索引契约。
 *
 * 索引仓 McpTier/mcptier-market 以「一服务一文件」方式维护 registry/<name>.json,
 * 便于 diff 审阅与单服务回滚;registry/index.json 为聚合视图,由脚本从各条目生成,
 * 不手工维护。
 */

export const REGISTRY_DIR = 'registry'
export const REGISTRY_INDEX_PATH = 'registry/index.json'

export type RegistryStatus = 'published' | 'deprecated'

export type RegistryEntry = {
  apiVersion: string
  name: string
  version: string
  status: RegistryStatus
  summary: string
  repository: string
  manifestUrl: string
  publishedAt: string
  npmPackage: string
  npmIntegrity: string
  gitTag: string
  gitCommit: string
  manifestSha256: string
  install: {
    command: string
    args: string[]
  }
}

export type RegistryIndex = {
  apiVersion: string
  generatedAt: string
  entries: Array<{
    name: string
    version: string
    status: RegistryStatus
    summary: string
    repository: string
    manifestUrl: string
    publishedAt: string
    npmPackage: string
    npmIntegrity: string
    gitTag: string
    gitCommit: string
    manifestSha256: string
  }>
}

export type RegistryIssue = { path: string, message: string }

const REGISTRY_ENTRY_FIELDS = [
  'apiVersion', 'name', 'version', 'status', 'summary', 'repository',
  'manifestUrl', 'publishedAt', 'npmPackage', 'npmIntegrity', 'gitTag',
  'gitCommit', 'manifestSha256', 'install'
] as const

export type RegistryEntryContext = {
  repository: string
  manifestUrl: string
  publishedAt: string
  npmPackage: string
  npmIntegrity: string
  gitTag: string
  gitCommit: string
  manifestSha256: string
}

const validTimestamp = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/.test(value)) return false
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) return false
  const date = new Date(parsed)
  const fraction = /\.(\d+)Z$/.exec(value)?.[1] ?? ''
  return date.getUTCFullYear() === Number(value.slice(0, 4)) &&
    date.getUTCMonth() + 1 === Number(value.slice(5, 7)) &&
    date.getUTCDate() === Number(value.slice(8, 10)) &&
    date.getUTCHours() === Number(value.slice(11, 13)) &&
    date.getUTCMinutes() === Number(value.slice(14, 16)) &&
    date.getUTCSeconds() === Number(value.slice(17, 19)) &&
    date.getUTCMilliseconds() === Number((fraction + '000').slice(0, 3))
}

const validImmutableManifestUrl = (value: unknown, repository: unknown): value is string => {
  if (typeof value !== 'string' || typeof repository !== 'string') return false
  let url: URL
  try { url = new URL(value) } catch { return false }
  if (url.protocol !== 'https:' || url.hostname !== 'raw.githubusercontent.com' ||
      url.username || url.password || url.port || url.search || url.hash) return false
  const match = /^\/McpTier\/([a-z0-9][a-z0-9-]*)\/([^/]+)\/mcptier\.json$/.exec(url.pathname)
  if (!match || `McpTier/${match[1]}` !== repository) return false
  const ref = match[2]
  return /^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(ref) ||
    (ref.startsWith('v') && isValidSemver(ref.slice(1)))
}

/** 依据清单生成注册表条目;清单非法时返回错误而非条目。 */
export function buildRegistryEntry(
  manifest: McpManifest,
  context: RegistryEntryContext
): { entry?: RegistryEntry, issues: RegistryIssue[] } {
  const issues: RegistryIssue[] = []
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    return {issues: [{path: '$', message: '注册上下文必须是对象'}]}
  }
  const validation = validateManifest(manifest, /^McpTier\/([a-z0-9][a-z0-9-]*)$/.exec(context?.repository ?? '')?.[1])
  if (!validation.ok) {
    for (const issue of validation.issues) issues.push({path: `manifest.${issue.path}`, message: issue.message})
    return {issues}
  }
  if (!isValidSemver(manifest.metadata.version)) {
    issues.push({ path: 'metadata.version', message: '版本必须是 semver' })
  }
  if (!/^McpTier\/[a-z0-9][a-z0-9-]*$/.test(context.repository)) {
    issues.push({ path: 'repository', message: '仓库名必须形如 McpTier/<name>' })
  }
  if (!validImmutableManifestUrl(context.manifestUrl, context.repository)) {
    issues.push({ path: 'manifestUrl', message: '必须是指向当前仓库 v<semver> 标签或完整提交 SHA 的不可变 raw Manifest URL' })
  }
  if (!validTimestamp(context.publishedAt)) {
    issues.push({ path: 'publishedAt', message: '发布时间必须是 UTC ISO-8601' })
  }
  if (issues.length) return { issues }
  const entry: RegistryEntry = {
    apiVersion: REGISTRY_API_VERSION,
    name: manifest.metadata.name,
    version: manifest.metadata.version,
    status: 'published',
    summary: manifest.metadata.description,
    repository: context.repository,
    manifestUrl: context.manifestUrl,
    publishedAt: context.publishedAt,
    npmPackage: context.npmPackage,
    npmIntegrity: context.npmIntegrity,
    gitTag: context.gitTag,
    gitCommit: context.gitCommit,
    manifestSha256: context.manifestSha256,
    install: {
      command: 'npx',
      args: ['-y', `@mcptier/${manifest.metadata.name}@${manifest.metadata.version}`]
    }
  }
  const checked = validateRegistryEntry(entry)
  if (!checked.ok) return {issues: checked.issues}
  return {
    issues,
    entry
  }
}

/** 校验单个注册表条目。 */
export function validateRegistryEntry(raw: unknown): { ok: boolean, issues: RegistryIssue[], entry?: RegistryEntry } {
  const issues: RegistryIssue[] = []
  const fail = (path: string, message: string) => issues.push({ path, message })
  const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

  if (!isObject(raw)) {
    fail('$', '条目必须是 JSON 对象')
    return { ok: false, issues }
  }
  if (raw.apiVersion !== REGISTRY_API_VERSION) fail('apiVersion', `必须等于 ${REGISTRY_API_VERSION}`)
  if (typeof raw.name !== 'string' || !/^[a-z0-9][a-z0-9-]*$/.test(raw.name)) fail('name', '必须是小写 kebab-case')
  if (!isValidSemver(raw.version)) fail('version', '必须是 semver')
  if (raw.status !== 'published' && raw.status !== 'deprecated') fail('status', '必须是 published 或 deprecated')
  if (typeof raw.summary !== 'string' || !raw.summary.trim()) fail('summary', '必须是非空字符串')
  if (typeof raw.repository !== 'string' || !/^McpTier\/[a-z0-9][a-z0-9-]*$/.test(raw.repository)) {
    fail('repository', '必须形如 McpTier/<name>')
  }
  if (!validImmutableManifestUrl(raw.manifestUrl, raw.repository)) {
    fail('manifestUrl', '必须是指向当前仓库 v<semver> 标签或完整提交 SHA 的不可变 raw Manifest URL')
  } else {
    const ref = new URL(raw.manifestUrl).pathname.split('/')[3]
    if (ref.startsWith('v') && raw.gitTag !== ref) fail('manifestUrl', '标签必须与 gitTag 一致')
    if (!ref.startsWith('v') && raw.gitCommit !== ref) fail('manifestUrl', '提交 SHA 必须与 gitCommit 一致')
  }
  if (!validTimestamp(raw.publishedAt)) {
    fail('publishedAt', '必须是 UTC ISO-8601')
  }
  if (typeof raw.name === 'string' && typeof raw.repository === 'string' &&
      /^McpTier\/[a-z0-9][a-z0-9-]*$/.test(raw.repository) && raw.repository !== `McpTier/${raw.name}`) {
    fail('repository', '必须与条目 name 一致')
  }
  for (const key of Object.keys(raw)) {
    if (!(REGISTRY_ENTRY_FIELDS as readonly string[]).includes(key)) {
      fail(key, '不允许的额外字段')
    }
  }
  if (typeof raw.gitTag !== 'string' || !raw.gitTag.startsWith('v') || !isValidSemver(raw.gitTag.slice(1))) {
    fail('gitTag', '必须是 v<semver>')
  } else if (isValidSemver(raw.version) && raw.gitTag !== `v${raw.version}`) {
    fail('gitTag', '必须等于 v<version>')
  }
  if (typeof raw.gitCommit !== 'string' || !/^(?:[0-9a-fA-F]{40}|[0-9a-fA-F]{64})$/.test(raw.gitCommit)) {
    fail('gitCommit', '必须是 40 或 64 位十六进制提交 ID')
  }
  if (typeof raw.manifestSha256 !== 'string' || !/^[0-9a-fA-F]{64}$/.test(raw.manifestSha256)) {
    fail('manifestSha256', '必须是 64 位十六进制 SHA-256')
  }
  if (typeof raw.npmPackage !== 'string' || raw.npmPackage !== `@mcptier/${raw.name}`) {
    fail('npmPackage', `必须为 @mcptier/${raw.name}`)
  }
  if (typeof raw.npmIntegrity !== 'string' || !raw.npmIntegrity.startsWith('sha512-')) {
    fail('npmIntegrity', '必须以 sha512- 开头')
  }
  if (!isObject(raw.install)) {
    fail('install', '必须是对象')
  } else {
    const keys = Object.keys(raw.install).sort()
    const expected = isValidSemver(raw.version) && typeof raw.name === 'string'
      ? {command: 'npx', args: ['-y', `@mcptier/${raw.name}@${raw.version}`]}
      : undefined
    if (!expected || keys.length !== 2 || keys[0] !== 'args' || keys[1] !== 'command' ||
        raw.install.command !== expected.command || !Array.isArray(raw.install.args) ||
        raw.install.args.length !== expected.args.length ||
        raw.install.args.some((item, index) => item !== expected.args[index])) {
      fail('install', `必须精确为 {command:'npx',args:['-y','@mcptier/${raw.name}@${raw.version}']}`)
    }
  }
  return { ok: issues.length === 0, issues, entry: issues.length === 0 ? raw as unknown as RegistryEntry : undefined }
}

/**
 * 判断新版本能否替换既有条目。
 *
 * 规则:版本必须严格递增;同版本一律拒绝,由发布门禁核对完整证据后判定幂等;
 * 版本回退或不可比较一律拒绝。
 */
export function canPublishVersion(current: string | undefined, next: string): { allowed: boolean, reason: string } {
  if (!isValidSemver(next)) return { allowed: false, reason: '新版本不是合法 semver' }
  if (current === undefined) return { allowed: true, reason: '首次上架' }
  const comparison = compareSemver(next, current)
  if (comparison === null) return { allowed: false, reason: '无法比较新旧版本' }
  if (comparison === 0) return { allowed: false, reason: '同版本发布必须由发布门禁核验完整证据' }
  if (comparison < 0) return { allowed: false, reason: `版本回退:${current} → ${next}` }
  return { allowed: true, reason: `版本递增:${current} → ${next}` }
}

/** 拉取不可变 Manifest 原始字节并核对摘要、名称和版本。 */
export async function verifyRegistryManifest(
  entry: RegistryEntry,
  fetcher: typeof fetch = fetch
): Promise<{ok: boolean, issues: RegistryIssue[]}> {
  const checked = validateRegistryEntry(entry)
  if (!checked.ok) return {ok: false, issues: checked.issues.map(issue => ({...issue, path: `entry.${issue.path}`}))}
  let response: Response
  try {
    response = await fetcher(entry.manifestUrl, {method: 'GET', redirect: 'error'})
  } catch {
    return {ok: false, issues: [{path: '$', message: 'Manifest 拉取失败'}]}
  }
  if (!response.ok || response.redirected) {
    return {ok: false, issues: [{path: '$', message: 'Manifest 请求失败或发生重定向'}]}
  }
  let bytes: ArrayBuffer
  try { bytes = await response.arrayBuffer() }
  catch { return {ok: false, issues: [{path: '$', message: 'Manifest 响应读取失败'}]} }
  const actual = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('')
  if (actual !== entry.manifestSha256.toLowerCase()) {
    return {ok: false, issues: [{path: 'manifestSha256', message: 'Manifest 原始字节 SHA-256 不匹配'}]}
  }
  let raw: unknown
  try { raw = JSON.parse(new TextDecoder('utf-8', {fatal: true}).decode(bytes)) }
  catch { return {ok: false, issues: [{path: '$', message: 'Manifest 不是合法 UTF-8 JSON'}]} }
  const validation = validateManifest(raw, entry.name)
  if (!validation.ok) return {ok: false, issues: validation.issues}
  if (validation.manifest!.metadata.version !== entry.version) {
    return {ok: false, issues: [{path: 'metadata.version', message: '必须与注册条目 version 一致'}]}
  }
  return {ok: true, issues: []}
}

/** 由各条目生成聚合索引视图(按名称升序)。 */
export function buildRegistryIndex(entries: RegistryEntry[], generatedAt: string): RegistryIndex {
  return {
    apiVersion: REGISTRY_API_VERSION,
    generatedAt,
    entries: [...entries]
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      .map(entry => ({
        name: entry.name,
        version: entry.version,
        status: entry.status,
        summary: entry.summary,
        repository: entry.repository,
        manifestUrl: entry.manifestUrl,
        publishedAt: entry.publishedAt,
        npmPackage: entry.npmPackage,
        npmIntegrity: entry.npmIntegrity,
        gitTag: entry.gitTag,
        gitCommit: entry.gitCommit,
        manifestSha256: entry.manifestSha256
      }))
  }
}

export const MANIFEST_API = MANIFEST_API_VERSION
