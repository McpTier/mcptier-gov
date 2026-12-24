import test from 'node:test'
import assert from 'node:assert/strict'
import {productRepositoryGate} from './product-gate.ts'

const head = 'a'.repeat(64)
const manifest = (name = 'demo', version = '1.2.3') => JSON.stringify({
  apiVersion: 'mcptier/v1', kind: 'McpServer',
  metadata: {name, version, description: 'Demo server'},
  spec: {transport: 'stdio', runtime: 'node', command: 'node', args: ['server.js'], entry: 'server.js'}
})
const pkg = (name = '@mcptier/demo', version = '1.2.3', scripts: Record<string, string> = {}) =>
  JSON.stringify({name, version, scripts})
const readme = (...sections: string[]) => sections.map(section => `## ${section}\n\n内容。\n`).join('\n')
const validFiles = () => new Map([
  ['mcptier.json', manifest()],
  ['package.json', pkg()],
  ['package-lock.json', '{"lockfileVersion":3}'],
  ['README.md', readme('介绍', '使用说明', '开发进度')]
])
const reader = (files: Map<string, string>, calls: Array<[string, string]> = []) => async (path: string, sha: string) => {
  calls.push([path, sha])
  return files.get(path) ?? null
}
const changed = (filename: string) => [{filename, status: 'modified'}]

test('共享三仓与未触及产品文件的 PR 不读取 head 内容', async () => {
  for (const repo of ['mcptier-market', '.github', 'mcptier-gov']) {
    assert.deepEqual(await productRepositoryGate(repo, head, changed('README.md'), async () => {
      throw Error('共享仓不应读取产品文件')
    }), [])
  }
  assert.deepEqual(await productRepositoryGate('demo', head, changed('src/index.ts'), async () => {
    throw Error('无关变更不应读取产品文件')
  }), [])
})

test('合法产品仓门禁通过并读取四个 head 文件', async () => {
  const calls: Array<[string, string]> = []
  assert.deepEqual(await productRepositoryGate('demo', head, changed('README.md'), reader(validFiles(), calls)), [])
  assert.deepEqual(calls.map(([path]) => path), ['mcptier.json', 'package.json', 'package-lock.json', 'README.md'])
  assert.ok(calls.every(([, sha]) => sha === head))
})

test('任一产品文件缺失均明确失败', async () => {
  for (const path of ['mcptier.json', 'package.json', 'package-lock.json', 'README.md']) {
    const files = validFiles()
    files.delete(path)
    const reasons = await productRepositoryGate('demo', head, changed('package.json'), reader(files))
    assert.ok(reasons.includes(`缺少 ${path}`), path)
  }
})

test('清单名称、版本和 JSON 结构受校验', async () => {
  for (const [text, pattern] of [
    [manifest('other'), /metadata.name/],
    [manifest('demo', '1.2'), /metadata.version/],
    ['{', /不是合法 JSON/]
  ] as const) {
    const files = validFiles()
    files.set('mcptier.json', text)
    const reasons = await productRepositoryGate('demo', head, changed('mcptier.json'), reader(files))
    assert.ok(reasons.some(reason => pattern.test(reason)), reasons.join('；'))
  }
})

test('包名、版本一致性与安装期脚本受校验', async () => {
  const cases: Array<[string, RegExp]> = [
    [pkg('@mcptier/other'), /package.json name/],
    [pkg('@mcptier/demo', '9.9.9'), /version 不一致/],
    [pkg('@mcptier/demo', '1.2.3', {preinstall: 'node x.js'}), /preinstall/],
    [pkg('@mcptier/demo', '1.2.3', {install: 'node x.js'}), /install/],
    [pkg('@mcptier/demo', '1.2.3', {postinstall: 'node x.js'}), /postinstall/],
    ['{', /不是合法 JSON/],
    ['[]', /必须是 JSON 对象/]
  ]
  for (const [text, pattern] of cases) {
    const files = validFiles()
    files.set('package.json', text)
    const reasons = await productRepositoryGate('demo', head, changed('package.json'), reader(files))
    assert.ok(reasons.some(reason => pattern.test(reason)), reasons.join('；'))
  }
})

test('README 必须同时包含介绍、使用说明和开发进度标题', async () => {
  for (const missing of ['介绍', '使用说明', '开发进度']) {
    const files = validFiles()
    files.set('README.md', readme('介绍', '使用说明', '开发进度').replace(new RegExp(`## ${missing}\\n\\n内容。\\n`), ''))
    const reasons = await productRepositoryGate('demo', head, changed('README.md'), reader(files))
    assert.ok(reasons.some(reason => reason.includes(`缺少“${missing}”`)), reasons.join('；'))
  }
})

test('README 只接受完整章节名并跳过 fenced code block', async () => {
  for (const text of [
    '## 介绍性广告\n## 使用说明\n## 开发进度\n',
    '## 介绍\n## 这不是使用说明章节\n## 开发进度\n',
    '## 介绍\n## 使用说明\n## 开发进度补充\n',
    '```md\n## 介绍\n## 使用说明\n## 开发进度\n```\n',
    '~~~~\n## 介绍\n## 使用说明\n## 开发进度\n~~~~\n'
  ]) {
    const files = validFiles()
    files.set('README.md', text)
    const reasons = await productRepositoryGate('demo', head, changed('README.md'), reader(files))
    assert.ok(reasons.some(reason => reason.includes('README.md')), text)
  }
  const files = validFiles()
  files.set('README.md', '```md\n## 广告\n```\n  ##   介绍   ##  \n使用说明\n-------\n### 开发进度 ###\n')
  assert.deepEqual(await productRepositoryGate('demo', head, changed('README.md'), reader(files)), [])
})
