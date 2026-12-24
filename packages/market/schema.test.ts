import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MANIFEST_API_VERSION, MANIFEST_KIND, MANIFEST_PATH,
  compareSemver, isValidSemver, parseAndValidateManifest, parseSemver, validateManifest
} from './schema.ts'

const valid = () => ({
  apiVersion: MANIFEST_API_VERSION,
  kind: MANIFEST_KIND,
  metadata: {name: 'demo', version: '1.2.3', description: 'Demo MCP server'},
  spec: {transport: 'stdio', runtime: 'node', command: 'node', args: ['server.js'], entry: 'server.js'}
})

test('semver 接受合法版本并拒绝非法数字、前缀和预发布标识', () => {
  for (const version of ['0.0.0', '1.2.3', '1.2.3-alpha.1', '1.2.3+build.5', '1.2.3-rc.1+build.5']) {
    assert.equal(isValidSemver(version), true, version)
    assert.ok(parseSemver(version), version)
  }
  for (const version of ['', '1', '1.2', 'v1.2.3', '01.2.3', '1.02.3', '1.2.03', '-1.2.3',
    '1.2.3-', '1.2.3-01', '1.2.3-alpha..1', '1.2.3+', '1.2.3+build..1', '1.2.3.4']) {
    assert.equal(isValidSemver(version), false, version)
    assert.equal(parseSemver(version), null, version)
  }
  assert.deepEqual(parseSemver('1.2.3-rc.1+build.5'), {major: 1, minor: 2, patch: 3, prerelease: 'rc.1'})
})

test('semver 优先级遵循规范，忽略 build metadata', () => {
  const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta',
    '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0']
  for (let i = 0; i < ordered.length; i++) {
    assert.equal(compareSemver(ordered[i], ordered[i]), 0)
    for (let j = i + 1; j < ordered.length; j++) {
      assert.equal(compareSemver(ordered[i], ordered[j]), -1, `${ordered[i]} < ${ordered[j]}`)
      assert.equal(compareSemver(ordered[j], ordered[i]), 1)
    }
  }
  assert.equal(compareSemver('1.0.0+one', '1.0.0+two'), 0)
  assert.equal(compareSemver('2.0.0', '1.99.99'), 1)
  assert.equal(compareSemver('bad', '1.0.0'), null)
})

test('semver prerelease 数字段按数值比较且短前缀优先', () => {
  assert.equal(compareSemver('1.0.0-1', '1.0.0-alpha'), -1)
  assert.equal(compareSemver('1.0.0-alpha', '1.0.0-alpha.1'), -1)
  assert.equal(compareSemver('1.0.0-beta.2', '1.0.0-beta.11'), -1)
  assert.equal(compareSemver('1.0.0-rc.1', '1.0.0'), -1)
})

test('最小合法清单通过，metadata.name 与仓库短名绑定', () => {
  const result = validateManifest(valid(), 'demo')
  assert.deepEqual(result, {ok: true, issues: [], manifest: valid()})
  assert.equal(MANIFEST_PATH, 'mcptier.json')
  const mismatch = validateManifest(valid(), 'other')
  assert.equal(mismatch.ok, false)
  assert.equal(mismatch.manifest, undefined)
  assert.ok(mismatch.issues.some(issue => issue.path === 'metadata.name'))
})

test('清单结构、版本、描述、地址与入口严格校验', () => {
  const cases: Array<(value: any) => void> = [
    value => { value.apiVersion = 'mcptier/v2' },
    value => { value.kind = 'Other' },
    value => { value.metadata.name = 'Demo' },
    value => { value.metadata.version = '1.2' },
    value => { value.metadata.description = ' ' },
    value => { value.metadata.description = 'x'.repeat(201) },
    value => { value.metadata.homepage = 'http://example.test' },
    value => { value.metadata.tags = ['Bad Tag'] },
    value => { value.spec.transport = 'websocket' },
    value => { value.spec.runtime = 'ruby' },
    value => { value.spec.command = '' },
    value => { value.spec.args = [1] },
    value => { value.spec.entry = '/absolute.js' },
    value => { value.spec.entry = '../escape.js' }
  ]
  for (const mutate of cases) {
    const value: any = valid()
    mutate(value)
    const result = validateManifest(value, 'demo')
    assert.equal(result.ok, false, JSON.stringify(value))
    assert.ok(result.issues.length > 0)
  }
  assert.equal(validateManifest(null).issues[0].path, '$')
  assert.equal(validateManifest([]).issues[0].path, '$')
  assert.equal(validateManifest({}).ok, false)
})

test('环境变量、工具、权限和兼容性校验重复项及类型', () => {
  const value: any = valid()
  value.spec.requiredEnv = [
    {name: 'API_KEY', required: true, description: 'API key'},
    {name: 'API_KEY', required: false, description: 'duplicate'}
  ]
  value.spec.tools = [
    {name: 'good_tool', description: 'good'},
    {name: 'good_tool', description: 'duplicate'}
  ]
  value.spec.permissions = {network: 'all'}
  value.spec.compatibility = {protocolVersion: '', clients: [1]}
  const result = validateManifest(value)
  const paths = result.issues.map(issue => issue.path)
  assert.ok(paths.includes('spec.requiredEnv[1].name'))
  assert.ok(paths.includes('spec.tools[1].name'))
  assert.ok(paths.includes('spec.permissions.network'))
  assert.ok(paths.includes('spec.compatibility.protocolVersion'))
  assert.ok(paths.includes('spec.compatibility.clients'))
})

test('JSON 解析错误返回可读 issue', () => {
  const result = parseAndValidateManifest('{', 'demo')
  assert.equal(result.ok, false)
  assert.equal(result.issues[0].path, '$')
  assert.match(result.issues[0].message, /不是合法 JSON/)
})
