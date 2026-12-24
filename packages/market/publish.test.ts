import test from 'node:test'
import assert from 'node:assert/strict'
import {buildRegistryEntry} from './registry.ts'
import type {McpManifest} from './schema.ts'
import {
  classifyRisk, evaluatePublishGate, scanRepositoryFiles, sensitivePathReasons,
  type PublishGateInput
} from './publish.ts'

const manifest = (): McpManifest => ({
  apiVersion: 'mcptier/v1', kind: 'McpServer',
  metadata: {name: 'demo', version: '1.2.3', description: 'Demo server'},
  spec: {transport: 'stdio', runtime: 'node', command: 'node', args: ['server.js'], entry: 'server.js'}
})
const validInput = (): PublishGateInput => ({
  manifest: manifest(), expectedName: 'demo', smokeTestPassed: true,
  checksPassed: true, lockfilePresent: true, installScripts: [], secretFindings: [],
  manifestBytesVerified: true
})

test('上架门禁在所有条件满足时放行', () => {
  assert.deepEqual(evaluatePublishGate(validInput()), {allowed: true, reasons: []})
})

test('发布证据缺失或非数组时 fail-closed', () => {
  for (const field of ['secretFindings', 'installScripts', 'manifestBytesVerified'] as const) {
    const input: any = validInput()
    delete input[field]
    const result = evaluatePublishGate(input)
    assert.equal(result.allowed, false, field)
    assert.ok(result.reasons.length > 0)
  }
  for (const field of ['secretFindings', 'installScripts'] as const) {
    assert.equal(evaluatePublishGate({...validInput(), [field]: null} as any).allowed, false)
  }
  assert.equal(evaluatePublishGate({...validInput(), manifestBytesVerified: false}).allowed, false)
})

test('同版本仅在已发布、字节已验证且规范化条目完全一致时幂等', () => {
  const current = buildRegistryEntry(manifest(), {
    repository: 'McpTier/demo', manifestUrl: 'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json', publishedAt: '2026-12-24T00:00:00Z',
    npmPackage: '@mcptier/demo', npmIntegrity: 'sha512-' + 'A'.repeat(86) + '==',
    gitTag: 'v1.2.3', gitCommit: 'a'.repeat(40), manifestSha256: 'b'.repeat(64)
  }).entry!
  const base = {...validInput(), currentRegistryEntry: current}
  assert.equal(evaluatePublishGate(base).allowed, false)
  assert.equal(evaluatePublishGate({...base, nextRegistryEntry: current}).allowed, true)
  const reordered = Object.fromEntries(Object.entries(current).reverse()) as unknown as typeof current
  assert.equal(evaluatePublishGate({...base, nextRegistryEntry: reordered}).allowed, true)
  assert.equal(evaluatePublishGate({...base, nextRegistryEntry: current, manifestBytesVerified: false}).allowed, false)
  for (const next of [
    {...current, summary: 'changed'},
    {...current, publishedAt: '2026-12-25T00:00:00Z'},
    {...current, install: {command: 'npx', args: ['-y', '@mcptier/demo@9.9.9']}}
  ]) assert.equal(evaluatePublishGate({...base, nextRegistryEntry: next}).allowed, false)
  assert.equal(evaluatePublishGate({...base, nextRegistryEntry: current,
    currentRegistryEntry: {...current, status: 'deprecated'}}).allowed, false)
})

test('上架门禁逐项报告清单、版本、冒烟、检查、锁文件、脚本和密钥失败', () => {
  const current = buildRegistryEntry(manifest(), {
    repository: 'McpTier/demo', manifestUrl: 'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json', publishedAt: '2026-12-24T00:00:00Z',
    npmPackage: '@mcptier/demo', npmIntegrity: 'sha512-' + 'A'.repeat(86) + '==',
    gitTag: 'v1.2.3', gitCommit: 'a'.repeat(40), manifestSha256: 'b'.repeat(64)
  }).entry!
  const input: PublishGateInput = {
    ...validInput(),
    manifest: {...manifest(), metadata: {...manifest().metadata, name: 'other', version: '0.9.0'}},
    expectedName: 'demo', currentRegistryEntry: current,
    smokeTestPassed: false, checksPassed: false, lockfilePresent: false,
    installScripts: ['preinstall', 'postinstall', 'preinstall'],
    secretFindings: [{path: '.env', line: 1, rule: 'generic-secret-assignment', excerpt: '***'}]
  }
  const result = evaluatePublishGate(input)
  assert.equal(result.allowed, false)
  const text = result.reasons.join('\n')
  assert.match(text, /metadata.name/)
  assert.match(text, /版本回退/)
  assert.match(text, /冒烟测试/)
  assert.match(text, /类型检查/)
  assert.match(text, /锁文件/)
  assert.match(text, /preinstall, postinstall/)
  assert.match(text, /疑似凭据/)
})

test('既有注册条目非法也会阻止发布', () => {
  const current = buildRegistryEntry(manifest(), {
    repository: 'McpTier/demo', manifestUrl: 'https://raw.githubusercontent.com/McpTier/demo/v1.2.3/mcptier.json', publishedAt: '2026-12-24T00:00:00Z',
    npmPackage: '@mcptier/demo', npmIntegrity: 'sha512-' + 'A'.repeat(86) + '==',
    gitTag: 'v1.2.3', gitCommit: 'a'.repeat(40), manifestSha256: 'b'.repeat(64)
  }).entry!
  const result = evaluatePublishGate({...validInput(), currentRegistryEntry: {...current, version: 'bad'}})
  assert.equal(result.allowed, false)
  assert.match(result.reasons.join('\n'), /既有注册条目非法/)
})

test('风险分类仅用于披露，不以 low/high 改变所有者批准要求', () => {
  assert.equal(classifyRisk({sensitivePaths: [], internal: true, changedFiles: 1, containsCode: false}), 'low')
  assert.equal(classifyRisk({sensitivePaths: [], internal: true, changedFiles: 21, containsCode: false}), 'medium')
  assert.equal(classifyRisk({sensitivePaths: ['package.json'], internal: true, changedFiles: 1, containsCode: false}), 'high')
  assert.equal(classifyRisk({sensitivePaths: [], internal: false, changedFiles: 1, containsCode: false}), 'high')
  assert.equal(classifyRisk({sensitivePaths: [], internal: true, changedFiles: 1, containsCode: true}), 'high')
})

test('敏感路径原因识别受保护路径与关键词', () => {
  assert.deepEqual(sensitivePathReasons(['package.json', 'docs/notes.txt', 'src/security/auth.ts']), [
    'package.json:命中受保护路径', 'src/security/auth.ts:命中敏感关键词'
  ])
})

test('仓库内容扫描汇总多文件疑似凭据', () => {
  const findings = scanRepositoryFiles([
    {path: 'a.env', content: 'AWS_ACCESS_KEY_ID=AKIA' + 'A'.repeat(16)},
    {path: 'b.txt', content: 'nothing'},
    {path: 'c.pem', content: '-----BEGIN PRIVATE KEY-----'}
  ])
  assert.deepEqual(findings.map(finding => finding.path).sort(), ['a.env', 'c.pem'])
})
