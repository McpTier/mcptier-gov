#!/usr/bin/env node
/**
 * 渲染受管文件到目标仓。
 *
 * 用法:
 *   node scripts/render-managed.mjs <目标仓绝对路径> <仓库短名>
 *
 * 受管文件通过 mergeManagedFile 合并:缺失时创建,既有内容按核心规则更新,
 * PROJECT.md 与用户扩展保留;任何冲突都在写入前中止。
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { files, mergeManagedFile } from '../packages/core/files.ts'

const [target, shortName] = process.argv.slice(2)
if (!target || !shortName) {
  console.error('用法: node scripts/render-managed.mjs <目标仓绝对路径> <仓库短名>')
  process.exit(2)
}

const managed = await files(shortName)
const plans = []
for (const path of Object.keys(managed)) {
  const dest = join(target, path)
  let current = null
  try { current = readFileSync(dest, 'utf8') }
  catch (error) { if (error?.code !== 'ENOENT') throw error }
  const merged = await mergeManagedFile(shortName, path, current)
  if (merged.status === 'conflict') {
    console.error(`受管文件冲突：${path}（${merged.reason ?? 'unknown'}）`)
    process.exit(1)
  }
  if (merged.status !== 'unchanged' && typeof merged.content !== 'string') {
    console.error(`受管文件合并结果无效：${path}`)
    process.exit(1)
  }
  plans.push({path, dest, status: merged.status, content: merged.content})
}

for (const plan of plans) {
  if (plan.status === 'unchanged') {
    console.log('保持不变', plan.dest)
    continue
  }
  mkdirSync(dirname(plan.dest), { recursive: true })
  writeFileSync(plan.dest, plan.content)
  console.log(plan.status === 'create' ? '已创建' : '已更新', plan.dest)
}
console.log('受管文件共', Object.keys(managed).length, '个')
