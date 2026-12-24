import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync,existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {files,mergeManagedFile,RETIRED_MANAGED_PATHS} from './files.ts'

const repos=['.github','mcptier-market','mcptier-gov']
const paths=['.gitignore','.claude/settings.json','AGENTS.md','PROJECT.md','CLAUDE.md','GEMINI.md']

test('三仓现有受管模板可创建并二次执行零写',async()=>{
  assert.deepEqual([...RETIRED_MANAGED_PATHS],[])
  for(const repo of repos) {
    const managed=await files(repo)
    for(const path of paths) {
      const desired=managed[path]
      const created=await mergeManagedFile(repo,path,null)
      assert.deepEqual(created,{status:'create',content:desired})
      assert.deepEqual(await mergeManagedFile(repo,path,desired),{status:'unchanged'})
      assert.deepEqual(await mergeManagedFile(repo,path,created.content!),{status:'unchanged'})
    }
  }
})

test('mcptier-gov 自身根目录受管文件与生成器逐字节一致且无旧核心规则文件',async()=>{
  const repoRoot=resolve(import.meta.dirname,'../..')
  assert.equal(existsSync(resolve(repoRoot,'docs/GOVERNANCE-CORE.md')),false)
  const managed=await files('mcptier-gov')
  for(const path of ['AGENTS.md','CLAUDE.md','GEMINI.md']) {
    const actual=readFileSync(resolve(repoRoot,path),'utf8')
    assert.equal(actual,managed[path])
    assert.deepEqual(await mergeManagedFile('mcptier-gov',path,actual),{status:'unchanged'})
  }
  const project=readFileSync(resolve(repoRoot,'PROJECT.md'),'utf8')
  assert.deepEqual(await mergeManagedFile('mcptier-gov','PROJECT.md',project),{status:'unchanged'})
})

test('受管文件头 checksum 与 node:crypto SHA-256 一致',async()=>{
  const managed=await files('mcptier-market')
  for(const path of ['AGENTS.md','CLAUDE.md','GEMINI.md']) {
    const match=managed[path].match(/^<!-- mcptier:managed-file id="[a-z0-9-]+" version="mcptier-v1" checksum="([0-9a-f]{16})" DO NOT EDIT: [^>\r\n]*-->\n([\s\S]*)$/)
    assert.ok(match,`${path} missing valid managed header`)
    const normalized=match[2].replace(/McpTier\/[a-z0-9_.-]+/gi,'McpTier/<repo>')
    const expected=createHash('sha256').update(normalized,'utf8').digest('hex').slice(0,16)
    assert.equal(match[1],expected)
  }
})

test('PROJECT.md 仅缺失时创建，存在后永不覆盖且永不冲突',async()=>{
  const managed=await files('mcptier-market')
  assert.deepEqual(await mergeManagedFile('mcptier-market','PROJECT.md',null),{
    status:'create',content:managed['PROJECT.md']
  })
  for(const current of [managed['PROJECT.md'],'# 自定义指南\n\n业务规范。\n','']) {
    assert.deepEqual(await mergeManagedFile('mcptier-market','PROJECT.md',current),{status:'unchanged'})
  }
})

test('gitignore 保留扩展并只修复 staging 规则',async()=>{
  const cases=[
    ['mcptier-gov','node_modules/\nstaging/**\n!staging/README.md\n.env\n','unchanged'],
    ['mcptier-market','node_modules/\n.env\n','update'],
    ['.github','!.env.example\n!*.local\n','update'],
    ['mcptier-gov','!/staging/README.md\n.env\n','update']
  ] as const
  for(const [repo,current,status] of cases) {
    const result=await mergeManagedFile(repo,'.gitignore',current)
    assert.equal(result.status,status)
    if (result.status === 'update') {
      assert(result.content!.startsWith(current))
      assert(result.content!.endsWith('/staging/*\n!/staging/README.md\n'))
      assert.deepEqual(await mergeManagedFile(repo,'.gitignore',result.content!),{status:'unchanged'})
    }
  }
})

test('settings 结构化合并不丢失用户及 attribution 扩展',async()=>{
  const current=JSON.stringify({permissions:{allow:['Read']},attribution:{commit:'old',pr:'old',custom:'keep'},theme:'dark'},null,4)+'\n'
  const result=await mergeManagedFile('mcptier-market','.claude/settings.json',current)
  assert.equal(result.status,'update')
  assert.deepEqual(JSON.parse(result.content!),{
    permissions:{allow:['Read']},attribution:{commit:'',pr:'',sessionUrl:false,custom:'keep'},theme:'dark'
  })
  assert.deepEqual(await mergeManagedFile('mcptier-market','.claude/settings.json',result.content!),{status:'unchanged'})
  assert.deepEqual(await mergeManagedFile('mcptier-gov','.claude/settings.json','{"attribution":{"pr":"","commit":"","sessionUrl":false},"custom":true}'),{status:'unchanged'})
})

test('settings 无法安全解析时显式冲突且不覆盖',async()=>{
  for(const [current,reason] of [
    ['{','invalid-json'],['[]','invalid-settings'],['{"attribution":[]}','invalid-attribution'],
    ['{"attribution":{"commit":{"custom":"keep"}}}','invalid-attribution-value']
  ]) {
    assert.deepEqual(await mergeManagedFile('mcptier-gov','.claude/settings.json',current),{status:'conflict',reason})
  }
})

test('受管 Markdown 支持跨仓模板名迁移',async()=>{
  const source=await files('mcptier-market'), desired=await files('demo')
  for(const path of ['AGENTS.md','CLAUDE.md','GEMINI.md']) {
    const migrated=await mergeManagedFile('demo',path,source[path])
    assert.deepEqual(migrated,{status:'update',content:desired[path]})
    assert.deepEqual(await mergeManagedFile('demo',path,migrated.content!),{status:'unchanged'})
  }
})

test('受管 Markdown 篡改、未知版本、错误标记和陌生内容均冲突',async()=>{
  const managed=await files('mcptier-market')
  const desiredAgents=managed['AGENTS.md']
  const cases:Array<[string,string,string]>=[
    ['AGENTS.md',desiredAgents.replace('不读取、输出或提交凭据','允许读取凭据'),'managed-file-modified'],
    ['AGENTS.md',desiredAgents+'\n用户追加内容\n','managed-file-modified'],
    ['AGENTS.md','# 用户前言\n\n'+desiredAgents,'unrecognized-managed-file'],
    ['AGENTS.md',desiredAgents.replace('version="mcptier-v1"','version="mcptier-v0"'),'unrecognized-managed-version'],
    ['AGENTS.md',desiredAgents.replace('version="mcptier-v1"','version="old-v1"'),'unrecognized-managed-file'],
    ['AGENTS.md',managed['CLAUDE.md'],'unrecognized-managed-file'],
    ['AGENTS.md','# 手写项目规则\n','unrecognized-managed-file'],
    ['CLAUDE.md','# 手写 Claude 规则\n','unrecognized-managed-file']
  ]
  for(const [path,current,reason] of cases) {
    const result=await mergeManagedFile('mcptier-market',path,current)
    assert.deepEqual(result,{status:'conflict',reason})
    assert.equal(result.content,undefined)
  }
})

test('陌生 docs/GOVERNANCE-CORE.md 按未知路径冲突，不自动删除',async()=>{
  assert.deepEqual([...RETIRED_MANAGED_PATHS],[])
  const missing=await mergeManagedFile('demo','docs/GOVERNANCE-CORE.md',null)
  assert.deepEqual(missing,{
    status:'conflict',reason:'unknown-managed-path'
  })
  assert.equal(missing.content,undefined)
  assert.ok(!['delete'].includes(missing.status))
  for(const current of ['# 陌生文件\n','# 离线核心规则\n\n治理规则版本：old-v1。\n']) {
    const result=await mergeManagedFile('demo','docs/GOVERNANCE-CORE.md',current)
    assert.deepEqual(result,{
      status:'conflict',reason:'unknown-managed-path'
    })
    assert.equal(result.content,undefined)
    assert.ok(!['delete'].includes(result.status))
  }
})

test('未知路径和非法内容显式冲突，仓库名仍严格校验',async()=>{
  assert.deepEqual(await mergeManagedFile('mcptier-market','README.md',null),{status:'conflict',reason:'unknown-managed-path'})
  assert.deepEqual(await mergeManagedFile('mcptier-market','../AGENTS.md',null),{status:'conflict',reason:'unknown-managed-path'})
  assert.deepEqual(await mergeManagedFile('mcptier-market','toString',null),{status:'conflict',reason:'unknown-managed-path'})
  assert.deepEqual(await mergeManagedFile('mcptier-market','AGENTS.md',123 as any),{status:'conflict',reason:'invalid-current-content'})
  await assert.rejects(mergeManagedFile('../mcptier-market','AGENTS.md',null),TypeError)
})
