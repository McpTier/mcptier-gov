import test from 'node:test'
import assert from 'node:assert/strict'
import {Blocked,check,context} from './index.ts'
import {reconcile} from '../core/index.ts'
import {digest} from './acceptance.ts'
import {desiredChecksRuleset,desiredRuleset} from '../core/policy.ts'

const head='a'.repeat(64),base='b'.repeat(64),now=Math.floor(Date.now()/1000)
const repo={id:1,full_name:'McpTier/demo',visibility:'public'}
const other={id:2,full_name:'McpTier/other',visibility:'public'}
const author={name:'User',email:'user@example.org'}
const commit={author,committer:author,message:'fix: 修正',verification:{verified:true}}

function fixture() {
  const state={body:'Refs #2\n背景 #8，关联 McpTier/other#9。',title:'修改',message:'fix: 修正',head,
    issue:{id:3,number:2,state:'open',title:'修改',body:'验收',type:{name:'Task'},
      issue_dependencies_summary:{blocked_by:0}},deps:[],membership:'admin',cross:false,checkRuns:[],
    files:[{filename:'index.ts',patch:'+ok'}],changedFiles:1,commitRows:[{sha:head,commit}],commitCount:1,paginate:false,
    productFiles:new Map()}
  const calls=[]
  const owner=(body,at=now)=>({body,user:{type:'User',id:9,login:'owner'},created_at:new Date(at*1000).toISOString(),updated_at:new Date(at*1000).toISOString()})
  const stamp=()=>new Date(now*1000).toISOString()
  const resolver=async name=>{calls.push(['resolve',name]);return 'read-other'}
  const list=(url,rows)=>{
    if(!state.paginate) return Response.json(rows)
    const parsed=new URL(url)
    if(parsed.searchParams.get('page')==='2') return Response.json(rows.slice(1))
    const next=new URL(url)
    next.searchParams.set('page','2')
    return Response.json(rows.slice(0,1),{headers:{link:`<${next.href}>; rel="next"`}})
  }
  globalThis.fetch=async(url,opt={})=>{
    const parsed=new URL(url)
    const path=parsed.pathname
    calls.push([path,opt.headers?.Authorization])
    const cross=path.startsWith('/repos/McpTier/other')
    if(cross) assert.equal(opt.headers.Authorization,'Bearer read-other')
    else assert.equal(opt.headers.Authorization,'Bearer governance')
    assert.equal(opt.headers['User-Agent'],'McpTier-Governance')
    if(opt.method==='POST') {
      state.checkRuns.push(JSON.parse(opt.body))
      return Response.json({id:7,name:'mcptier/governance',app:{id:21},head_sha:state.head})
    }
    if(opt.method==='PATCH') {state.output=JSON.parse(opt.body);return Response.json({})}
    const contentsMatch=path.match(/\/contents\/(mcptier\.json|package\.json|package-lock\.json|README\.md)$/)
    if(contentsMatch) {
      assert.equal(parsed.searchParams.get('ref'),state.head)
      const value=state.productFiles.get(contentsMatch[1])
      return value===undefined?new Response('',{status:404}):Response.json({
        type:'file',encoding:'base64',content:Buffer.from(value,'utf8').toString('base64')
      })
    }
    if(path.endsWith('/rulesets')) return list(url,[
      {id:1,name:'McpTier main baseline',target:'branch'},
      {id:2,name:'McpTier governance required checks',target:'branch'}
    ])
    if(path.endsWith('/rulesets/1')) return Response.json({...desiredRuleset(),id:1,source:'McpTier/demo',source_type:'Repository'})
    if(path.endsWith('/rulesets/2')) return Response.json({...desiredChecksRuleset(21),id:2,source:'McpTier/demo',source_type:'Repository'})
    if(path.endsWith('/memberships/outsider')) return new Response('',{status:404})
    if(path.endsWith('/memberships/owner')) {
      if(state.membership==='404') return new Response('',{status:404})
      if(state.membership==='500') return new Response('',{status:500})
      return Response.json({role:'admin',state:'active',user:{id:9}})
    }
    if(path.endsWith('/comments')) return list(url,state.comments||[])
    if(path.endsWith('/files')) return list(url,state.files)
    if(path.endsWith('/commits')) return list(url,(state.paginate?state.commitRows:[{sha:state.head,commit}]).map(row=>({...row,commit:{...commit,message:state.message}})))
    if(path.endsWith('/blocked_by')) return list(url,state.deps)
    if(path.endsWith('/issues/'+state.issue.number)) return Response.json(state.issue)
    if(cross && path==='/repos/McpTier/other') return Response.json(state.crossRepo||other)
    if(path.endsWith('/pulls/4')) return Response.json({number:4,user:{id:10},title:state.title,state:'open',draft:false,
      base:{repo,sha:base,ref:'main'},head:{repo,sha:state.head},body:state.body,commits:state.commitCount,changed_files:state.changedFiles,author_association:'MEMBER'})
    throw Error('unexpected '+path)
  }
  async function approve(resolve, verb) {
    const ctx=await context('demo','governance',4,resolve)
    const command=verb??(ctx.closesIssue?'approve-close':'approve')
    state.comments=[owner(`/mcptier ${command} `+await digest(ctx))]
    return {ctx}
  }
  async function run(resolve) {
    const result=await check('demo','governance','unused',4,{},async()=>0,resolve)
    assert.equal(result.autoMerge,false)
    assert.equal(state.output.output.summary,result.reason)
    return result
  }
  return {state,calls,approve,run,resolver,stamp}
}

test('检查运行 external_id 绑定稳定仓库与 PR',async()=>{
 const f=fixture()
 await f.approve(f.resolver)
 assert.equal((await f.run(f.resolver)).passed,true)
 assert.equal(f.state.checkRuns.at(-1).external_id,'repo:1:pr:4')
})

test('reconcile PR 事件透传撤销存储，缺失时仍失败',async()=>{
 const f=fixture()
 await f.approve(f.resolver)
 const event={number:4,pull_request:{number:4}}
 const passed=await reconcile('demo','governance','unused',event,{revocations:async()=>0})
 assert.equal(passed.passed,true,passed.reason)
 const failed=await reconcile('demo','governance','unused',event)
 assert.equal(failed.passed,false)
 assert.equal(failed.reason,'缺少可信撤销存储')
})

test('Closes 仅在所有者使用 approve-close 确认最终交付时允许',async()=>{
  const f=fixture()
  f.state.body='Closes #12\n背景 #8，关联 McpTier/other#9。'
  f.state.issue.number=12
  await f.approve(f.resolver,'approve')
  assert.match((await f.run(f.resolver)).reason,/Closes 需所有者确认最终交付.*\/mcptier approve-close /)
  await f.approve(f.resolver,'approve-close')
  assert.equal((await f.run(f.resolver)).passed,true)
})

test('标题、引入提交和正文混合关闭指令均拒绝，叙述编号不拒绝',async()=>{
  const f=fixture()
  await f.approve(f.resolver)
  assert.equal((await f.run(f.resolver)).passed,true)
  for(const mutate of [
    s=>s.message='fix(ci): 使用支持 SHA-256 的检出步骤 (#1)',
    s=>s.message='fix: 修复登录问题 (#2)',
    s=>s.title='fix(checks): 修复误判 (#2)',
    s=>s.body='Refs #2\n本次 fix 涉及背景 #8，但不自动关闭。'
  ]) {
    const g=fixture();mutate(g.state);await g.approve(g.resolver)
    assert.equal((await g.run(g.resolver)).passed,true)
  }
  for(const mutate of [
    s=>s.title='Fixes #2',
    s=>s.title='Closes: #3',
    s=>s.title='fix: #2',
    s=>s.message='fix: 修正\nCloses McpTier/demo#2',
    s=>s.body='Refs #2\nResolves #8',
    s=>s.body='Refs #2\nCloses #3',
    s=>s.body='Refs #2\nfixed https://github.com/McpTier/demo/issues/2'
  ]) {
    const g=fixture();await g.approve(g.resolver);mutate(g.state)
    assert.equal((await g.run(g.resolver)).passed,false)
  }
})

test('PR 标题和正文只拒绝署名形态的禁止身份',async()=>{
 const plain=fixture()
 plain.state.title='docs: 补充 Claude 署名检查'
 plain.state.body='Refs #2\n补充 Claude 署名检查，普通提及不受影响。'
 await plain.approve(plain.resolver)
 assert.equal((await plain.run(plain.resolver)).passed,true)
 const title=fixture()
 title.state.title='🤖 Generated with [Claude Code](https://claude.ai/session/example)'
 await assert.rejects(()=>title.approve(title.resolver),/PR 标题或正文包含禁止署名/)
 const body=fixture()
 body.state.body='Refs #2\nCo-authored-by: Claude <noreply@anthropic.com>'
 await assert.rejects(()=>body.approve(body.resolver),/PR 标题或正文包含禁止署名/)
})

test('PR 署名检查剥离 Markdown 装饰并识别拆行',async()=>{
 for(const body of [
   'Refs #2\n> Co-authored-by: Claude <noreply@anthropic.com>',
   'Refs #2\n<!-- Co-authored-by: Claude -->',
   'Refs #2\n- Co-authored-by: Claude',
   'Refs #2\n1. Co-authored-by: Claude',
   'Refs #2\n**Co-authored-by:** Claude',
   'Refs #2\nCo-authored-by:\nClaude <noreply@anthropic.com>',
   'Refs #2\n🤖 Generated with Claude Code',
   'Refs #2\nGenerated with Claude Code',
   'Refs #2\nGenerated by Claude',
   'Refs #2\nGenerated using Claude Code',
   'Refs #2\n| Co-authored-by: Claude |',
   'Refs #2\n# Co-authored-by: Claude',
   'Refs #2\nCo-authored-by:Claude',
   'Refs #2\n- Generated by Claude 的初稿经过人工重写'
 ]) {
   const f=fixture();f.state.body=body
   await assert.rejects(()=>f.approve(f.resolver),/PR 标题或正文包含禁止署名/)
 }
 const title=fixture()
 title.state.title='**🤖 Generated with [Claude Code](https://claude.ai/session/example)**'
 await assert.rejects(()=>title.approve(title.resolver),/PR 标题或正文包含禁止署名/)
 for(const body of [
   'Refs #2\n> 这段讨论提到 Claude，但不是署名形态。',
   'Refs #2\n> Generated 报告显示 Claude 参与了排查',
   'Refs #2\n`Author` 字段说明，提及 Claude 时按署名规则处理',
   'Refs #2\n> Author: 这一行摘自规范原文',
   'Refs #2\n我们咨询了 Claude 的实现细节',
   'Refs #2\nAuthor:\n这是一段普通说明。'
 ]) {
   const f=fixture();f.state.body=body
   await f.approve(f.resolver)
   assert.equal((await f.run(f.resolver)).passed,true)
 }
})

test('PR 署名检查复用同形字与零宽字符归一化',async()=>{
 const title=fixture()
 title.state.title='🤖 Generated with Clаudе Code'
 await assert.rejects(()=>title.approve(title.resolver),/PR 标题或正文包含禁止署名/)
 const body=fixture()
 body.state.body='Refs #2\nCo-authored-by: c\u200Blaude'
 await assert.rejects(()=>body.approve(body.resolver),/PR 标题或正文包含禁止署名/)
})

test('缺失、无效、PR、关闭 Issue 及开放阻塞依赖拒绝',async()=>{
 for(const mutate of [s=>delete s.issue,s=>s.issue={...s.issue,pull_request:{}},
   s=>s.issue.state='closed',s=>s.issue.body=' ',s=>s.issue.type={name:'Unknown'},
   s=>s.deps=[{id:8,state:'open'}],s=>s.issue.issue_dependencies_summary.blocked_by=1]) {
   const f=fixture();mutate(f.state)
   await assert.rejects(()=>context('demo','governance',4))
 }
})

test('依赖全部关闭时放行，开放或不可见依赖分别拒绝',async()=>{
 const closed=[{id:8,state:'closed'},{id:9,state:'closed'}]
 for(const [name,deps,summary] of [
   ['无依赖',[],{blocked_by:0,total_blocked_by:0}],
   ['已关闭依赖',closed,{blocked_by:0,total_blocked_by:2}],
   ['无 summary',closed,undefined],
   ['null summary',closed,null]
 ]) {
   const f=fixture();f.state.deps=deps
   if(summary===undefined) delete f.state.issue.issue_dependencies_summary
   else f.state.issue.issue_dependencies_summary=summary
   await f.approve(f.resolver)
   assert.equal((await f.run(f.resolver)).passed,true,name)
 }
 const blocked=fixture();blocked.state.deps=[{id:8,state:'open'}]
 blocked.state.issue.issue_dependencies_summary={blocked_by:1,total_blocked_by:1}
 await assert.rejects(()=>context('demo','governance',4),/Issue 仍受阻/)
 const invisible=fixture();invisible.state.deps=closed
 invisible.state.issue.issue_dependencies_summary={blocked_by:1,total_blocked_by:3}
 await assert.rejects(()=>context('demo','governance',4),/依赖不可见/)
})

test('外部用户与成员 404 忽略，其他成员故障拒绝',async()=>{
  const f=fixture()
  const {ctx,proof}=await f.approve(f.resolver)
  f.state.comments.unshift({body:'/mcptier approve '+await digest(ctx),user:{type:'User',id:88,login:'outsider'},
    created_at:f.stamp(),updated_at:f.stamp()})
  assert.equal((await f.run(f.resolver)).passed,true)
  f.state.comments=f.state.comments.slice(1)
  f.state.membership='404'
  assert.match((await f.run(f.resolver)).reason,/授权/)
  f.state.comments[0].user.id=88
  f.state.membership='500'
  assert.equal((await f.run(f.resolver)).passed,false)
})

test('跨仓必须使用解析器提供的单仓令牌并回读公开身份',async()=>{
  const f=fixture()
  f.state.body='Refs McpTier/other#12'
  f.state.issue.number=12
  f.state.cross=true
  const {ctx}=await f.approve(f.resolver)
  assert.equal(ctx.issueRepositoryId,2)
  assert.equal((await f.run(f.resolver)).passed,true)
  assert(f.calls.filter(c=>c[0]==='resolve').length>=2)
  assert(f.calls.some(c=>c[0]==='/repos/McpTier/other'))
  await assert.rejects(()=>context('demo','governance',4))
  assert.equal((await f.run()).passed,false)
  for(const crossRepo of [{...other,full_name:'McpTier/elsewhere'},{...other,visibility:'private'}, {...other,id:undefined}]) {
    f.state.crossRepo=crossRepo
    assert.equal((await f.run(f.resolver)).passed,false)
  }
  f.state.crossRepo=other
  f.state.body='Refs Other/demo#12'
  await assert.rejects(()=>context('demo','governance',4,f.resolver))
})

test('旧授权不能重放到新 head 或更换主引用',async()=>{
  const f=fixture()
  const {ctx}=await f.approve(f.resolver)
  f.state.body='Refs #2\n关联 #99'
  assert.equal((await f.run(f.resolver)).passed,false)
  f.state.body='Refs #2\n背景 #8，关联 McpTier/other#9。'
  assert.equal((await f.run(f.resolver)).passed,true)
  f.state.head='c'.repeat(64)
  assert.match((await f.run(f.resolver)).reason,/授权/)
  assert.equal(ctx.head,head)
})

test('commits、files、comments、dependencies 与 rulesets 均跟随 Link 完成页',async()=>{
  const f=fixture()
  f.state.paginate=true
  f.state.files=[{filename:'z.ts',patch:'+ok'},{filename:'a.ts',patch:'+ok'}]
  f.state.changedFiles=2
  f.state.commitRows=[{sha:'d'.repeat(64),commit},{sha:head,commit}]
  f.state.commitCount=2
  f.state.deps=[{id:8,state:'closed'}]
  await f.approve(f.resolver)
  f.state.comments.unshift({body:'hello',user:{type:'User',id:88,login:'outsider'},
    created_at:f.stamp(),updated_at:f.stamp()})
  const result=await f.run(f.resolver)
  assert.equal(result.passed,true,result.reason)
  for(const suffix of ['/commits','/files','/comments','/blocked_by','/rulesets']) {
    assert.ok(f.calls.filter(call=>call[0].endsWith(suffix)).length>=2,`${suffix} 未读取第二页`)
  }
})

test('审批摘要绑定排序后的文件列表，文件变化使旧授权失效',async()=>{
  const f=fixture()
  const first=await context('demo','governance',4)
  f.state.files=[{filename:'z.ts',patch:'+ok'},{filename:'a.ts',patch:'+ok'}]
  f.state.changedFiles=2
  const forward=await context('demo','governance',4)
  f.state.files=[{filename:'a.ts',patch:'+ok'},{filename:'z.ts',patch:'+ok'}]
  const reversed=await context('demo','governance',4)
  assert.equal(forward.filesDigest,reversed.filesDigest)
  assert.notEqual(first.filesDigest,forward.filesDigest)
  await f.approve(f.resolver)
  f.state.files=[{filename:'other.ts',patch:'+ok'}]
  f.state.changedFiles=1
  assert.equal((await f.run(f.resolver)).passed,false)
})

test('PR 检查对产品仓读取 head 并执行 MCP 产品门禁',async()=>{
  const f=fixture()
   f.state.files=[{filename:'README.md',status:'modified',patch:'+ok'}]
  f.state.productFiles.set('mcptier.json',JSON.stringify({
    apiVersion:'mcptier/v1',kind:'McpServer',metadata:{name:'demo',version:'1.2.3',description:'Demo'},
    spec:{transport:'stdio',runtime:'node',command:'node',args:['server.js'],entry:'server.js'}
  }))
  f.state.productFiles.set('package.json',JSON.stringify({name:'@mcptier/demo',version:'1.2.3',scripts:{}}))
  f.state.productFiles.set('package-lock.json','{"lockfileVersion":3}')
  f.state.productFiles.set('README.md','## 介绍\n\nDemo\n\n## 使用说明\n\nRun\n\n## 开发进度\n\nDone\n')
  await f.approve(f.resolver)
  const result=await f.run(f.resolver)
  assert.equal(result.passed,true,result.reason)
  const paths=new Set(f.calls.map(call=>call[0]).filter(path=>path.includes('/contents/')).map(path=>path.split('/').pop()))
  assert.deepEqual([...paths].sort(),['README.md','mcptier.json','package-lock.json','package.json'])
})

test('产品仓缺少 lockfile 时 PR 检查在授权前失败',async()=>{
  const f=fixture()
   f.state.files=[{filename:'package.json',status:'modified',patch:'+ok'}]
  f.state.productFiles.set('mcptier.json',JSON.stringify({
    apiVersion:'mcptier/v1',kind:'McpServer',metadata:{name:'demo',version:'1.2.3',description:'Demo'},
    spec:{transport:'stdio',runtime:'node',command:'node',args:['server.js'],entry:'server.js'}
  }))
  f.state.productFiles.set('package.json',JSON.stringify({name:'@mcptier/demo',version:'1.2.3',scripts:{}}))
  f.state.productFiles.set('README.md','## 介绍\n## 使用说明\n## 开发进度\n')
  const result=await f.run(f.resolver)
  assert.equal(result.passed,false)
  assert.match(result.reason,/MCP 产品仓门禁：缺少 package-lock\.json/)
})

test('PR files 缺少有效非空 patch 时 fail closed 且错误仅含文件名',async()=>{
   for(const patch of [undefined,null,'',' \n\t',123]) {
     const f=fixture()
     f.state.files=[{filename:'src/private-config.ts',status:'modified'}]
     if(patch!==undefined) f.state.files[0].patch=patch
     await assert.rejects(()=>context('demo','governance',4),error=>{
       assert.ok(error instanceof Blocked)
       assert.equal(error.message,'src/private-config.ts')
       return true
     })
   }
 })

test('PR files patch 命中凭据时阻断且错误不泄露凭据',async()=>{
  const f=fixture()
  const credential='AKIA'+'A'.repeat(16)
  f.state.files=[{filename:'src/config.ts',status:'added',patch:`+const key = "${credential}"\n`}]
  await assert.rejects(()=>context('demo','governance',4),error=>{
    assert.equal(error.message,'aws-access-key-id src/config.ts:1')
    assert.ok(!error.message.includes(credential))
    return true
  })
  f.state.files[0].patch='-const key = "'+credential+'"\n+const safe = true\n'
  await f.approve(f.resolver)
  assert.equal((await f.run(f.resolver)).passed,true)
})
