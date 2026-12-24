import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {files} from './files.ts'

const script=fileURLToPath(new URL('../../scripts/render-managed.mjs',import.meta.url))
const temporary=t=>{
  const root=mkdtempSync(join(tmpdir(),'mcptier-render-'))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}
const render=(root,repo='demo')=>spawnSync(process.execPath,[script,root,repo],{encoding:'utf8'})
const write=(root,path,content)=>{
  const dest=join(root,path)
  mkdirSync(dirname(dest),{recursive:true})
  writeFileSync(dest,content)
}

test('render-managed 仅创建缺失文件，二次执行不重写既有内容',async t=>{
  const root=temporary(t)
  const first=render(root)
  assert.equal(first.status,0,first.stderr)
  assert.match(first.stdout,/已创建/)
  const managed=await files('demo')
  for(const [path,content] of Object.entries(managed)) assert.equal(readFileSync(join(root,path),'utf8'),content)

  const second=render(root)
  assert.equal(second.status,0,second.stderr)
  assert.doesNotMatch(second.stdout,/已创建|已更新/)
  assert.match(second.stdout,/保持不变/)
  for(const [path,content] of Object.entries(managed)) assert.equal(readFileSync(join(root,path),'utf8'),content)
})

test('render-managed 保留 PROJECT.md 并合并用户扩展',async t=>{
  const root=temporary(t)
  const managed=await files('demo')
  for(const [path,content] of Object.entries(managed)) write(root,path,content)
  const project='# 自定义项目指南\n\n仅本仓维护。\n'
  const gitignore='node_modules/\n/staging/*\n!/staging/README.md\n.env\n'
  const settings=JSON.stringify({permissions:{allow:['Read']},attribution:{commit:'old',pr:'old',custom:'keep'}},null,4)+'\n'
  write(root,'PROJECT.md',project)
  write(root,'.gitignore',gitignore)
  write(root,'.claude/settings.json',settings)

  const result=render(root)
  assert.equal(result.status,0,result.stderr)
  assert.equal(readFileSync(join(root,'PROJECT.md'),'utf8'),project)
  assert.equal(readFileSync(join(root,'.gitignore'),'utf8'),gitignore)
  assert.deepEqual(JSON.parse(readFileSync(join(root,'.claude/settings.json'),'utf8')),{
    permissions:{allow:['Read']},attribution:{commit:'',pr:'',sessionUrl:false,custom:'keep'}
  })
  assert.match(result.stdout,/已更新 .*\.claude\/settings\.json/)
})

test('render-managed 冲突时非零退出且不会部分写入',async t=>{
  const root=temporary(t)
  const custom='# 用户手写规则\n'
  write(root,'AGENTS.md',custom)
  const result=render(root)
  assert.equal(result.status,1)
  assert.match(result.stderr,/受管文件冲突：AGENTS\.md（unrecognized-managed-file）/)
  assert.equal(readFileSync(join(root,'AGENTS.md'),'utf8'),custom)
  assert.equal(existsSync(join(root,'CLAUDE.md')),false)
  assert.equal(existsSync(join(root,'PROJECT.md')),false)
})
