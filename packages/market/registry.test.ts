import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {
  REGISTRY_API_VERSION, REGISTRY_DIR, REGISTRY_INDEX_PATH,
  buildRegistryEntry, buildRegistryIndex, canPublishVersion, validateRegistryEntry, verifyRegistryManifest
} from './registry.ts'
import type {McpManifest} from './schema.ts'

const manifest = (): McpManifest => ({
  apiVersion: 'mcptier/v1', kind: 'McpServer',
  metadata: {name: 'demo', version: '1.2.3', description: 'Demo server'},
  spec: {transport: 'stdio', runtime: 'node', command: 'node', args: ['server.js'], entry: 'server.js'}
})
const provenance = {
  npmPackage: '@mcptier/demo', npmIntegrity: 'sha512-' + 'A'.repeat(86) + '==',
  gitTag: 'v1.2.3', gitCommit: 'a'.repeat(40), manifestSha256: 'b'.repeat(64)
}
const context = {
  repository: 'McpTier/demo', manifestUrl: 'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json',
  publishedAt: '2026-12-24T00:00:00Z', ...provenance
}

test('依据清单生成不可变 install args 的注册条目', () => {
  const result = buildRegistryEntry(manifest(), context)
  assert.deepEqual(result.issues, [])
  assert.ok(result.entry)
  assert.equal(result.entry.apiVersion, REGISTRY_API_VERSION)
  assert.equal(result.entry.name, 'demo')
  assert.equal(result.entry.status, 'published')
  for (const [key, value] of Object.entries(provenance)) {
    assert.equal(result.entry[key as keyof typeof provenance], value)
  }
  assert.ok(!Object.hasOwn(result.entry, 'source'))
  assert.ok(!Object.hasOwn(result.entry, 'npm'))
  assert.deepEqual(result.entry.install, {command: 'npx', args: ['-y', '@mcptier/demo@1.2.3']})
  assert.notEqual(result.entry.install.args, manifest().spec.args)
  assert.equal(REGISTRY_DIR, 'registry')
  assert.equal(REGISTRY_INDEX_PATH, 'registry/index.json')
})

test('注册条目拒绝非法上下文、仓库名不匹配和错误日期', () => {
  for (const patch of [
    {repository: 'Other/demo'}, {repository: 'McpTier/other'},
    {manifestUrl: 'http://example.test/mcptier.json'},
    {publishedAt: '2026-02-30T00:00:00Z'}, {publishedAt: 'yesterday'}
  ]) {
    const result = buildRegistryEntry(manifest(), {...context, ...patch})
    assert.equal(result.entry, undefined)
    assert.ok(result.issues.length > 0)
  }
  assert.ok(buildRegistryEntry(null as any, context).issues.length > 0)
})

test('manifestUrl 仅接受当前仓库的不可变 tag 或完整提交 raw URL', () => {
  const valid = [
    'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json',
    `https://raw.githubusercontent.com/McpTier/demo/${'a'.repeat(40)}/mcptier.json`,
    `https://raw.githubusercontent.com/McpTier/demo/${'b'.repeat(64)}/mcptier.json`
  ]
  for (const manifestUrl of valid) {
    const built = buildRegistryEntry(manifest(), {...context, manifestUrl,
      gitCommit: manifestUrl.includes('/'+'b'.repeat(64)+'/') ? 'b'.repeat(64) : context.gitCommit})
    assert.equal(built.entry?.manifestUrl, manifestUrl)
    assert.deepEqual(validateRegistryEntry(built.entry), {ok: true, issues: [], entry: built.entry})
  }

  const invalid = [
    'http://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json',
    'https://example.test/McpTier/demo/v1.2.3/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/main/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/master/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/feature/demo/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/latest/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/release-1.2.3/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/v1.2/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/v1.2.3-rc.1/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/other/v1.2.3/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/manifest.json',
    'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json?raw=true',
    'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json#sha256=abc',
    'https://user@raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json',
    'https://raw.githubusercontent.com:444/McpTier/demo/v1.2.3/mcptier.json',
    'https://raw.githubusercontent.com/McpTier/demo/%6dain/mcptier.json'
  ]
  const entry = buildRegistryEntry(manifest(), context).entry!
  for (const manifestUrl of invalid) {
    const built = buildRegistryEntry(manifest(), {...context, manifestUrl})
    assert.equal(built.entry, undefined, manifestUrl)
    assert.ok(built.issues.some(issue => issue.path === 'manifestUrl'), manifestUrl)
    const checked = validateRegistryEntry({...entry, manifestUrl})
    assert.equal(checked.ok, false, manifestUrl)
    assert.ok(checked.issues.some(issue => issue.path === 'manifestUrl'), manifestUrl)
  }
})

test('构建条目强制校验扁平来源契约', () => {
  const cases = [
    {gitTag: '1.2.3'},
    {gitTag: 'v1.2'},
    {gitTag: 'v1.2.4'},
    {manifestUrl: 'https://raw.githubusercontent.com/McpTier/demo/v9.9.9/mcptier.json'},
    {manifestUrl: `https://raw.githubusercontent.com/McpTier/demo/${'c'.repeat(40)}/mcptier.json`},
    {gitCommit: 'a'.repeat(39)},
    {gitCommit: 'g'.repeat(40)},
    {manifestSha256: 'b'.repeat(63)},
    {npmPackage: '@mcptier/other'},
    {npmIntegrity: 'sha256-' + 'A'.repeat(86)}
  ]
  for (const patch of cases) {
    const result = buildRegistryEntry(manifest(), {...context, ...patch})
    assert.equal(result.entry, undefined, JSON.stringify(patch))
    assert.ok(result.issues.length > 0)
  }
})

test('注册条目逐字段校验且仅合法时返回 entry', () => {
  const entry = buildRegistryEntry(manifest(), context).entry!
  assert.deepEqual(validateRegistryEntry(entry), {ok: true, issues: [], entry})
  const mutations: Array<(value: any) => void> = [
    value => { value.apiVersion = 'v0' }, value => { value.name = 'Demo' },
    value => { value.version = '1.2' }, value => { value.status = 'draft' },
    value => { value.summary = '' }, value => { value.repository = 'demo' },
    value => { value.manifestUrl = 'file:///tmp/mcptier.json' },
    value => { value.publishedAt = '2026-13-01T00:00:00Z' },
    value => { value.gitTag = '1.2.3' },
    value => { value.gitCommit = 'a'.repeat(41) },
    value => { value.manifestSha256 = 'b'.repeat(63) },
    value => { value.npmPackage = '@mcptier/other' },
    value => { value.npmIntegrity = 'sha256-' + 'A'.repeat(86) },
    value => { value.source = {} },
    value => { value.npm = {} },
    value => { value.install = null }, value => { value.install.command = '' },
    value => { value.install.args = [1] }, value => { value.install.command = 'node' },
    value => { value.install.args = ['server.js'] }, value => { value.install.extra = true }
  ]
  for (const mutate of mutations) {
    const value = structuredClone(entry)
    mutate(value)
    const result = validateRegistryEntry(value)
    assert.equal(result.ok, false)
    assert.equal(result.entry, undefined)
    assert.ok(result.issues.length > 0)
  }
  for (const key of ['unexpected', 'source', 'npm']) {
    const result = validateRegistryEntry({...entry, [key]: {}})
    assert.equal(result.ok, false, key)
    assert.equal(result.entry, undefined, key)
    assert.ok(result.issues.some(issue => issue.path === key && issue.message === '不允许的额外字段'), key)
  }
  assert.equal(validateRegistryEntry(null).ok, false)
})

test('发布版本允许首次和递增，同版本交由发布门禁，拒绝回退与非法版本', () => {
  assert.deepEqual(canPublishVersion(undefined, '1.0.0'), {allowed: true, reason: '首次上架'})
  assert.equal(canPublishVersion('1.0.0', '1.0.0').allowed, false)
  assert.equal(canPublishVersion('1.0.0', '1.0.1').allowed, true)
  assert.equal(canPublishVersion('1.0.0', '1.0.0-alpha').allowed, false)
  assert.equal(canPublishVersion('1.0.0', '0.9.9').allowed, false)
  assert.equal(canPublishVersion('bad', '1.0.0').allowed, false)
  assert.equal(canPublishVersion('1.0.0', 'bad').allowed, false)
})

test('verifyRegistryManifest 校验不可变 URL、原始字节摘要、名称与版本', async () => {
  const entry = buildRegistryEntry(manifest(), context).entry!
  const bytes = Buffer.from(JSON.stringify(manifest()))
  entry.manifestSha256 = createHash('sha256').update(bytes).digest('hex')
  const calls: Array<[string, RequestInit | undefined]> = []
  const fetcher: typeof fetch = async (url, init) => {
    calls.push([String(url), init])
    return new Response(bytes, {status: 200})
  }
  assert.deepEqual(await verifyRegistryManifest(entry, fetcher), {ok: true, issues: []})
  assert.deepEqual(calls, [[entry.manifestUrl, {method: 'GET', redirect: 'error'}]])
  const redirected = new Response(bytes, {status: 200})
  Object.defineProperty(redirected, 'redirected', {value: true})
  for (const response of [new Response(bytes, {status: 404}), redirected]) {
    const result = await verifyRegistryManifest(entry, async () => response)
    assert.equal(result.ok, false)
    assert.match(result.issues[0].message, /失败或发生重定向/)
  }
  const mismatch = await verifyRegistryManifest(entry, async () => new Response(Buffer.from('{}')))
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.issues[0].path, 'manifestSha256')
  const network = await verifyRegistryManifest(entry, async () => { throw Error('offline') })
  assert.equal(network.ok, false)
  assert.equal(network.issues[0].message, 'Manifest 拉取失败')
})

test('verifyRegistryManifest 拒绝错误名称、版本与非法 JSON', async () => {
  const entry = buildRegistryEntry(manifest(), context).entry!
  for (const [value, path] of [
    [{...manifest(), metadata: {...manifest().metadata, name: 'other'}}, 'metadata.name'],
    [{...manifest(), metadata: {...manifest().metadata, version: '9.9.9'}}, 'metadata.version'],
    [null, '$']
  ] as const) {
    const bytes = Buffer.from(value === null ? '{' : JSON.stringify(value))
    const candidate = {...entry, manifestSha256: createHash('sha256').update(bytes).digest('hex')}
    const result = await verifyRegistryManifest(candidate, async () => new Response(bytes))
    assert.equal(result.ok, false)
    assert.equal(result.issues[0].path, path)
  }
})

test('聚合索引按名称排序且不修改输入', () => {
  const first = buildRegistryEntry(manifest(), context).entry!
  const second = {...first, name: 'alpha', repository: 'McpTier/alpha', npmPackage: '@mcptier/alpha'}
  const input = [first, second]
  const snapshot = structuredClone(input)
  const index = buildRegistryIndex(input, context.publishedAt)
  assert.deepEqual(input, snapshot)
  assert.deepEqual(index.entries.map(entry => entry.name), ['alpha', 'demo'])
  assert.equal(index.apiVersion, REGISTRY_API_VERSION)
  assert.equal(index.generatedAt, context.publishedAt)
  assert.ok(index.entries.every(entry => !('install' in entry)))
  const demo = index.entries.find(entry => entry.name === 'demo')!
  for (const [key, value] of Object.entries(provenance)) assert.equal(demo[key as keyof typeof provenance], value)
  assert.ok(index.entries.every(entry => !Object.hasOwn(entry, 'source') && !Object.hasOwn(entry, 'npm')))
})
