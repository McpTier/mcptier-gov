import {digest} from './acceptance.ts'
import {risk,mergePolicy,validCommit,validAttributionText,version} from './policy.ts'
import {CHECKS_NAME,evaluateRulesets} from '../core/policy.ts'
import {productRepositoryGate} from './product-gate.ts'
import {scanPatch} from '../market/secrets.ts'

const sha = (s:string)=>typeof s==='string' && /^[a-f0-9]{64}$/.test(s)
const name='mcptier/governance'
const org='McpTier'
const slug=/^[a-z0-9_.-]+$/i
function validRepo(s:string) {return slug.test(s) && s!=='.' && s!=='..'}
const id=(n:any)=>Number.isSafeInteger(n)&&n>0
const closing=/\b(?:close[sd]?|fix(?:es|ed)?|resolve[sd]?)(?::[ \t]*|[ \t]+)(?:#\d+|[\w.-]+\/[\w.-]+#\d+|https?:\/\/github\.com\/[\w.-]+\/[\w.-]+\/(?:issues|pull)\/\d+)/i
export function primaryReference(body:string,repo:string) {
  const text=String(body??'').replaceAll('\r\n','\n')
  const refs=[...text.matchAll(/^(Refs|Closes) +(?:McpTier\/([\w.-]+))?#([1-9]\d*) *$/gim)]
  need(refs.length===1,'仅允许一条独立的 Refs 或 Closes 主 Issue 引用')
  const ref=refs[0], source=ref[2]||repo, issue=Number(ref[3])
  need(validRepo(source)&&id(issue),'主 Issue 引用无效')
  const closingLine=ref[1].toLowerCase()==='closes'
  const extra=text.replace(ref[0],'')
  // Narrative auxiliary numbers are fine, but never another GitHub closing directive.
  need(!closing.test(extra),'正文仅允许主 Issue 行包含关闭指令')
  return {source,issue,closes:closingLine}
}
export class Blocked extends Error {}
function need(ok:unknown,message:string):asserts ok {
  if(!ok) throw new Blocked(message)
}
export type ResolveReadToken = (repo:string)=>Promise<string>
function client(repo:string,token:string,n:number,resolveReadToken?:ResolveReadToken) {
  need(validRepo(repo)&&id(n),'无效目标')
  const root='/repos/'+org+'/'+repo
  const pull=root+'/pulls/'+n
  const readTokens=new Map<string,Promise<string>>()
  async function request(path:string,method:string,auth:string,body?:unknown):Promise<Response> {
    let res:Response
    try {
      res=await fetch('https://api.github.com'+path,{method,redirect:'error',
        headers:{Authorization:'Bearer '+auth,Accept:'application/vnd.github+json',
          'X-GitHub-Api-Version':'2026-03-10','User-Agent':'McpTier-Governance','Content-Type':'application/json'},
        body:body===undefined?undefined:JSON.stringify(body)})
    } catch { throw new Blocked('GitHub 取证失败') }
    return res
  }
  async function decode(res:Response):Promise<any> {
    if(!res.ok) {
      const e=new Blocked('GitHub 取证失败') as Blocked & {status:number}
      e.status=res.status
      throw e
    }
    try { return await res.json() as any } catch { throw new Blocked('GitHub 响应无效') }
  }
  async function authFor(path:string,method='GET') {
    let auth=token
    const m=path.match(/^\/repos\/McpTier\/([\w.-]+)(?:\/|$)/)
    if(m?.[1] && m[1]!==repo) {
      const target='/repos/'+org+'/'+m[1]
      need(method==='GET','跨仓仅允许只读取证')
      need(typeof resolveReadToken==='function','缺少跨仓只读令牌解析器')
      let pending=readTokens.get(target)
      if(!pending) {
        pending=(async()=>{
          let value:string
          try { value=await resolveReadToken(target.slice('/repos/'.length)) }
          catch { throw new Blocked('跨仓只读令牌解析失败') }
          need(typeof value==='string' && value.trim().length>0,'跨仓只读令牌无效')
          const ir=await decode(await request(target,'GET',value))
          need(ir.full_name===target.slice('/repos/'.length) && ir.visibility==='public' && id(ir.id),
            '跨仓只读令牌身份或公开性不匹配')
          return value
        })()
        readTokens.set(target,pending)
        pending.catch(()=>readTokens.delete(target))
      }
      auth=await pending
    }
    return auth
  }
  async function api(path:string,method='GET',body?:unknown) {
    const auth=await authFor(path,method)
    return decode(await request(path,method,auth,body))
  }
  async function all(path:string) {
    const rows:any[]=[]
    let next:string|null=path
    const seen=new Set<string>()
    while(next) {
      need(!seen.has(next),'GitHub 分页存在循环')
      seen.add(next)
      const res=await request(next,'GET',await authFor(next))
      const page=await decode(res)
      need(Array.isArray(page),'GitHub 列表响应无效')
      rows.push(...page)
      const link=res.headers.get('link')??''
      const match=/<([^>]+)>;\s*rel="next"/.exec(link)
      next=null
      if(match) {
        let url:URL
        try { url=new URL(match[1]) } catch { throw new Blocked('GitHub 分页地址无效') }
        need(url.origin==='https://api.github.com' && !url.username && !url.password,'GitHub 分页地址无效')
        next=url.pathname+url.search
      }
    }
    return rows
  }
  async function current() {
    const p=await api(pull)
    need(p.number===n && p.base.repo.full_name===org+'/'+repo && p.base.repo.visibility==='public'
      && id(p.base.repo.id) && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(p.head.sha),'无效 PR')
    return p
  }
  async function collect(p:any) {
    need(p.state==='open' && p.draft===false && p.base.ref==='main' && sha(p.head.sha) &&
      sha(p.base.sha) && p.head.sha!==p.base.sha,'需开放的非草稿 PR、main 和 SHA-256')
    const body=String(p.body??'')
    const {source,issue,closes}=primaryReference(body,repo)
    need(validAttributionText([String(p.title??'')]) && validAttributionText(body.split(/\r?\n/)),
      'PR 标题或正文包含禁止署名')
    const issueRoot='/repos/'+org+'/'+source
    const ir=source===repo?p.base.repo:await api(issueRoot)
    need(ir.full_name===org+'/'+source && ir.visibility==='public' && id(ir.id),'Issue 仓库无效')
    const path=issueRoot+'/issues/'+issue
    const i=await api(path)
    need(id(i.id)&&i.number===issue && !i.pull_request && i.state==='open' && i.body?.trim() &&
      ['Task','Bug','Feature','Design','Spike'].includes(i.type?.name),'无效 Issue 或类型')
    const deps=await all(path+'/dependencies/blocked_by?per_page=100')
    need(Array.isArray(deps) && deps.every(d=>id(d.id)&&(d.state==='open'||d.state==='closed')),'依赖不可见')
    const open=deps.filter(d=>d.state==='open')
    need(open.length===0,'Issue 仍受阻')
    const summary=i.issue_dependencies_summary
    need(summary===undefined||summary===null || (Number.isSafeInteger(summary.blocked_by)&&summary.blocked_by>=0&&
      summary.blocked_by<=open.length),'依赖不可见')
    const commits=await all(pull+'/commits?per_page=100')
    need(commits.length===p.commits && commits.at(-1)?.sha===p.head.sha &&
      commits.every((c:any)=>sha(c.sha)&&validCommit(c.commit)),'提交不完整、签名或署名不合规')
    need(!closing.test(String(p.title??'')) && commits.every((c:any)=>!closing.test(c.commit.message)),
      '标题或引入提交不能包含 GitHub 关闭指令')
    const files=await all(pull+'/files?per_page=100')
    need(files.length>0 && files.length===p.changed_files,'差异不完整')
    need(files.every((file:any)=>typeof file?.filename==='string' && file.filename.length>0),'差异文件无效')
    for (const file of files) {
      need(typeof file.patch==='string' && file.patch.trim().length>0,file.filename)
      const findings = scanPatch(file.patch, file.filename)
      if (findings.length > 0) {
        const first = findings[0]
        throw new Blocked(`${first.rule} ${first.path}:${first.line}`)
      }
    }
    const level=risk(files,p.head.repo?.id===p.base.repo.id && ['MEMBER','OWNER'].includes(p.author_association))
    const filesDigest=await digest(files.map((file:any)=>file.filename).sort())
    const productReasons=await productRepositoryGate(repo,p.head.sha,files,async(path,head)=>{
      let data:any
      try { data=await api(root+'/contents/'+path+'?ref='+head) }
      catch(error) {
        if(error instanceof Blocked && (error as Blocked & {status?:number}).status===404) return null
        throw error
      }
      need(data?.type==='file',`产品文件读取失败:${path}`)
      if(path==='package-lock.json') return ''
      need(data.encoding==='base64' && typeof data.content==='string',`产品文件内容无效:${path}`)
      try {
        const bytes=Uint8Array.from(atob(data.content.replace(/\s/g,'')),char=>char.charCodeAt(0))
        return new TextDecoder('utf-8',{fatal:true,ignoreBOM:false}).decode(bytes)
      } catch { throw new Blocked(`产品文件内容无效:${path}`) }
    })
    need(productReasons.length===0,'MCP 产品仓门禁：'+productReasons.join('；'))
    // Comments change updated_at. Bind actual issue fields and PR text instead.
    const issueDigest=await digest([i.id,i.title,i.body,i.type.name,i.milestone?.id??null,
      deps.map(d=>d.id).sort(),p.title,body,p.user.id])
    return {repositoryId:p.base.repo.id,issueRepositoryId:ir.id,issue,pr:n,base:p.base.sha,
      head:p.head.sha,version,issueDigest,filesDigest,risk:level,closesIssue:closes}
  }
  return {root,pull,api,all,current,collect}
}
export async function context(repo:string,token:string,n:number,resolveReadToken?:ResolveReadToken) {
  const c=client(repo,token,n,resolveReadToken)
  return await c.collect(await c.current())
}
// Trusted service dependency, never supplied by a webhook. Zero means read only.
export type RevocationStore = (repositoryId:number, pr:number, observedAt:number)=>Promise<number>

export async function check(repo:string, governanceToken:string, automationToken:string, number:number, event:any, revocations?:RevocationStore, resolveReadToken?:ResolveReadToken) {
  void automationToken
  void event // Webhooks trigger re-evaluation only.
  const {api,all,root,current,collect}=client(repo,governanceToken,number,resolveReadToken)
  const first=await current()
  const head=first.head.sha
  const run=await api(root+'/check-runs','POST',{name,head_sha:head,status:'in_progress',
    external_id:'repo:'+first.base.repo.id+':pr:'+number})
  need(id(run.id),'缺少检查 ID')
  let requiredCheckBound:boolean|null=null
  let passed=false,reason='GitHub 数据无效'
  try {
    need(run.name===name && run.head_sha===head && id(run.app?.id),'检查来源异常')
    async function rules() {
      const summaries=await all(root+'/rulesets?per_page=100')
      const details:any[]=[]
      for(const summary of summaries) {
        need(id(summary?.id),'规则集编号无效')
        if(summary.target!=='branch') continue
        const detail=await api(root+'/rulesets/'+summary.id)
        need(detail?.id===summary.id && Array.isArray(detail.conditions?.ref_name?.include),'规则集详情缺失')
        details.push({...detail,source:detail.source??summary.source,source_type:detail.source_type??summary.source_type})
      }
      const managed=details.find(rule=>rule.name===CHECKS_NAME)
      if(!managed) return false
      if(managed.source!==org+'/'+repo || managed.source_type!=='Repository') {
        throw new Blocked('main 必需检查规则集来源不匹配')
      }
      const requiredRules=Array.isArray(managed.rules)?managed.rules.filter((rule:any)=>rule?.type==='required_status_checks'):[]
      need(requiredRules.length>0,'main 必需检查配置不完整')
      for(const rule of requiredRules) {
        const checks=rule.parameters?.required_status_checks
        need(Array.isArray(checks) && checks.length>0,'main 必需检查配置不完整')
        for(const item of checks) {
          need(typeof item?.context==='string' && item.context.trim(),'main 检查名称无效')
          if(item.context===name) need(item.integration_id===run.app.id,'main 必需检查须绑定 Governance App ID')
        }
      }
      const evaluation=evaluateRulesets(details,repo,run.app.id)
      if(evaluation.status==='compliant') return true
      return false
    }
    const initialBinding=await rules()
    if(!initialBinding) requiredCheckBound=false
    const binding=await collect(first)
    const bindingDigest=await digest(binding)
    const command=(binding.closesIssue?'/mcptier approve-close ':'/mcptier approve ')+bindingDigest
    let cutoff=0
    async function syncRevocations(observedAt=0) {
      need(typeof revocations==='function','缺少可信撤销存储')
      let stored:number
      try { stored=await revocations(binding.repositoryId,binding.pr,observedAt) }
      catch { throw new Blocked('撤销记录不可用') }
      need(Number.isSafeInteger(stored) && stored>=Math.max(cutoff,observedAt),'撤销时间无效或回退')
      cutoff=stored
    }
    async function evidence() {
      const comments=await all(root+'/issues/'+number+'/comments?per_page=100')
      let approvedAt=0
      for(const c of comments) {
        if(c.user?.type!=='User'|| !id(c.user.id) || !c.created_at || c.created_at!==c.updated_at ||
          !(c.body===command || c.body==='/mcptier revoke')) continue
        let m:any
        try { m=await api('/orgs/'+org+'/memberships/'+encodeURIComponent(c.user.login)) }
        catch(e) { if(e instanceof Blocked && (e as Blocked & {status?:number}).status===404) continue
          throw e }
        if(m.role!=='admin'||m.state!=='active'||m.user.id!==c.user.id) continue
        const at=Math.floor(Date.parse(c.created_at)/1000)
        need(id(at),'所有者评论时间无效')
        if(c.body==='/mcptier revoke') await syncRevocations(at)
        else approvedAt=Math.max(approvedAt,at)
      }
      await syncRevocations()
      need(mergePolicy(binding.risk,approvedAt>cutoff).allowed,
        binding.closesIssue
          ? 'Closes 需所有者确认最终交付（无待发布/待部署/待跨仓验证），评论 '+command
          : '需所有者授权主 Issue 和本次变更，评论 '+command)
      return {approvedAt}
    }
    const proof=await evidence()
    const latest=await current()
    need(latest.head.sha===head && latest.base.sha===first.base.sha &&
      await digest(await collect(latest))===bindingDigest,'PR 或 Issue 已变化')
    need((await evidence()).approvedAt===proof.approvedAt,'授权状态变化')
    need(await rules()===initialBinding,'检查期间绑定变化，请重检')
    requiredCheckBound=initialBinding
    const final=await current()
    await syncRevocations()
    need(proof.approvedAt>cutoff,'授权已撤销')
    need(final.base.repo.id===binding.repositoryId && final.head.sha===head && final.base.sha===binding.base && final.base.ref==='main' &&
      final.state==='open' && final.draft===false && final.body===first.body && final.title===first.title,
      '提交或 PR 内容已变化')
    passed=true
    reason=binding.risk+(requiredCheckBound?' · 已授权，main 已绑定本 App，仅所有者手动合并':' · 已授权，main 未绑定必需检查')
  } catch(e) { if(e instanceof Blocked) reason=e.message }
  const status=requiredCheckBound===false?'预检 · 未绑定':requiredCheckBound===true?'已绑定本 App':'绑定未确认'
  await api(root+'/check-runs/'+run.id,'PATCH',{status:'completed',conclusion:passed?'success':'failure',
    output:{title:status+(passed?' · 治理检查通过':' · 治理检查未通过'),summary:reason}})
  return {passed,reason,requiredCheckBound,autoMerge:false}
}
