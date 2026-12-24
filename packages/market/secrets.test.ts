import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import {scanPatch, scanText} from './secrets.ts'

const rules: Array<[string, string]> = [
  ['aws-access-key-id', 'AKIA' + 'A'.repeat(16)],
  ['github-token', 'ghp_' + 'A'.repeat(36)],
  ['github-fine-grained-pat', 'github_pat_' + 'A'.repeat(50)],
  ['slack-token', 'xoxb-' + 'A'.repeat(12)],
  ['google-api-key', 'AIza' + 'A'.repeat(35)],
  ['stripe-secret-key', 'sk_live_' + 'A'.repeat(20)],
  ['openai-key', 'sk-' + 'A'.repeat(32)],
  ['anthropic-key', 'sk-ant-' + 'A'.repeat(32)],
  ['npm-token', 'npm_' + 'A'.repeat(36)],
  ['jwt', 'eyJ' + 'A'.repeat(12) + '.' + 'B'.repeat(12) + '.' + 'C'.repeat(12)],
  ['private-key-block', '-----BEGIN PRIVATE KEY-----'],
  ['generic-bearer', 'Bearer ' + 'A'.repeat(30)]
]

test('每类疑似凭据规则均可命中并报告路径与行号', () => {
  for (const [rule, value] of rules) {
    const findings = scanText(`first line\nvalue=${value}\n`, 'config.env')
    assert.ok(findings.some(finding => finding.rule === rule), rule)
    assert.ok(findings.every(finding => finding.path === 'config.env' && finding.line === 2))
  }
})

test('正则源码不含退格等控制字符，边界规则保持有效', () => {
  const source = readFileSync(join(import.meta.dirname, 'secrets.ts'), 'utf8')
  const controls = Array.from(source).filter(char => char.charCodeAt(0) < 32 && !['\n', '\r', '\t'].includes(char))
  assert.deepEqual(controls, [])
  assert.ok(source.includes('\\s*[:=]\\s*'))
  assert.ok(source.includes('text.split(/\\r?\\n/)'))
  assert.ok(source.includes('.split(/\\r?\\n/)'))
  assert.ok(source.includes(".join('\\n')"))
  assert.ok(!source.includes(')s*[:=]s*'))
  for (const [rule, value] of rules) {
    assert.ok(scanText(value).some(finding => finding.rule === rule), `${rule} 正例`)
  }
})

test('赋值正则保留空白转义并按 CRLF 正确报告行号', () => {
  const findings = scanText('first\r\nAPI_KEY \t= \t"AbCd1234Efgh5678Ijkl"\r\nlast', 'config.env')
  assert.ok(findings.some(finding => finding.rule === 'generic-secret-assignment' && finding.line === 2))
})

test('过短、错误前缀和嵌入单词中的疑似凭据不命中', () => {
  const negatives: Array<[string, string?]> = [
    ['AKIA' + 'A'.repeat(15)],
    ['ghp_' + 'A'.repeat(35)],
    ['xoxb-' + 'A'.repeat(9)],
    ['AIza' + 'A'.repeat(34)],
    ['sk_live_' + 'A'.repeat(15)],
    ['sk-' + 'A'.repeat(31)],
    ['sk-ant-' + 'A'.repeat(31), 'anthropic-key'],
    ['npm_' + 'A'.repeat(35)],
    ['eyJ' + 'A'.repeat(12) + '.' + 'B'.repeat(12) + '.' + 'C'.repeat(9)],
    ['Bearer ' + 'A'.repeat(23)],
    ['xAKIA' + 'A'.repeat(16)],
    ['xghp_' + 'A'.repeat(36)]
  ]
  for (const [value, forbiddenRule] of negatives) {
    const findings = scanText(value)
    if (forbiddenRule) assert.ok(findings.every(finding => finding.rule !== forbiddenRule), value)
    else assert.deepEqual(findings, [], value)
  }
})

test('占位符、普通文本和忽略后缀不产生误报', () => {
  assert.deepEqual(scanText('API_KEY=your_api_key\nTOKEN=xxxxxxxxxxxxxxxx\nOPENAI_KEY=sk-' + 'x'.repeat(32)), [])
  assert.deepEqual(scanText('A normal README sentence without credentials.'), [])
  assert.deepEqual(scanText('ghp_' + 'A'.repeat(36), 'fixture.lock', {ignoreSuffixes: ['.lock']}), [])
})

test('通用赋值扫描识别大小写数字混合的高熵值', () => {
  const findings = scanText('const config = { API_KEY: "AbCd1234Efgh5678Ijkl" }\n', 'src/config.ts')
  assert.ok(findings.some(finding => finding.rule === 'generic-secret-assignment'))
})

test('同一行多个凭据均被发现且摘要遮蔽完整值', () => {
  const first = 'ghp_' + 'A'.repeat(36)
  const second = 'npm_' + 'B'.repeat(36)
  const findings = scanText(`${first} ${second}`, 'tokens.txt')
  assert.equal(findings.filter(finding => finding.rule === 'github-token').length, 1)
  assert.equal(findings.filter(finding => finding.rule === 'npm-token').length, 1)
  for (const finding of findings) {
    assert.ok(!finding.excerpt.includes(first))
    assert.ok(!finding.excerpt.includes(second))
  }
})

test('PR 补丁只扫描新增行并保留原始文件路径', () => {
  const patch = `+++ b/config.env\n-OLD_TOKEN=xxxxxxxx\n+NEW_TOKEN=${'AbCd1234'.repeat(5)}\n context`
  const findings = scanPatch(patch, 'config.env')
  assert.ok(findings.length > 0)
  assert.ok(findings.every(finding => finding.path === 'config.env' && finding.line === 1))
  assert.deepEqual(scanPatch('-ghp_' + 'A'.repeat(36), 'config.env'), [])
  assert.deepEqual(scanPatch('', 'config.env'), [])
})
