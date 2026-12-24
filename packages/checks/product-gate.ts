import {parseAndValidateManifest} from '../market/schema.ts'

const SHARED_REPOSITORIES = new Set(['mcptier-market', '.github', 'mcptier-gov'])
const PRODUCT_PATHS = ['mcptier.json', 'package.json', 'package-lock.json', 'README.md']
const TRIGGER_PATHS = new Set(PRODUCT_PATHS)
const README_SECTIONS = ['介绍', '使用说明', '开发进度']

export type ProductFile = {filename?: unknown, status?: unknown}
export type ProductTextReader = (path: string, head: string) => Promise<string | null>

function markdownHeadings(markdown: string): string[] {
  const headings: string[] = []
  let fence: {char: string, length: number} | undefined
  let previous = ''
  for (const line of markdown.split(/\r?\n/)) {
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      if (marker && marker[1][0] === fence.char && marker[1].length >= fence.length && !marker[2].trim()) {
        fence = undefined
      }
      previous = ''
      continue
    }
    if (marker) {
      fence = {char: marker[1][0], length: marker[1].length}
      previous = ''
      continue
    }
    const atx = /^ {0,3}#{1,6}(?:[ \t]+(.*)|[ \t]*)$/.exec(line)
    if (atx) headings.push((atx[1] ?? '').replace(/[ \t]+#+[ \t]*$/, '').trim())
    else if (/^ {0,3}(=+|-+)[ \t]*$/.test(line) && previous.trim()) headings.push(previous.trim())
    previous = line
  }
  return headings
}

/** 非共享 MCP 产品仓的源码门禁；共享三仓不适用。 */
export async function productRepositoryGate(
  repo: string,
  head: string,
  files: ProductFile[],
  readText: ProductTextReader
): Promise<string[]> {
  if (SHARED_REPOSITORIES.has(repo)) return []
  if (!files.some(file => typeof file.filename === 'string' && TRIGGER_PATHS.has(file.filename))) return []

  const reasons: string[] = []
  const contents = new Map<string, string>()
  for (const path of PRODUCT_PATHS) {
    const content = await readText(path, head)
    if (content === null) {
      reasons.push(`缺少 ${path}`)
    } else {
      contents.set(path, content)
    }
  }

  const manifestText = contents.get('mcptier.json')
  let manifestVersion: string | undefined
  if (manifestText !== undefined) {
    const validation = parseAndValidateManifest(manifestText, repo)
    if (!validation.ok) {
      reasons.push(...validation.issues.map(issue => `mcptier.json ${issue.path}:${issue.message}`))
    } else {
      manifestVersion = validation.manifest!.metadata.version
    }
  }

  const packageText = contents.get('package.json')
  if (packageText !== undefined) {
    let value: unknown
    try { value = JSON.parse(packageText) } catch { reasons.push('package.json 不是合法 JSON') }
    if (value !== undefined) {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        reasons.push('package.json 必须是 JSON 对象')
      } else {
        const pkg = value as Record<string, unknown>
        if (pkg.name !== `@mcptier/${repo}`) reasons.push(`package.json name 必须为 @mcptier/${repo}`)
        if (typeof pkg.version !== 'string' || !pkg.version) {
          reasons.push('package.json version 必须是非空字符串')
        } else if (manifestVersion !== undefined && pkg.version !== manifestVersion) {
          reasons.push('mcptier.json 与 package.json version 不一致')
        }
        const scripts = pkg.scripts
        if (scripts !== undefined && (scripts === null || typeof scripts !== 'object' || Array.isArray(scripts))) {
          reasons.push('package.json scripts 必须是对象')
        } else if (scripts !== undefined) {
          const forbidden = ['preinstall', 'install', 'postinstall']
            .filter(name => Object.hasOwn(scripts as Record<string, unknown>, name))
          if (forbidden.length) reasons.push(`禁止安装期脚本:${forbidden.join(', ')}`)
        }
      }
    }
  }

  const readme = contents.get('README.md')
  if (readme !== undefined) {
    const headings = markdownHeadings(readme)
    for (const section of README_SECTIONS) {
      if (!headings.includes(section)) reasons.push(`README.md 缺少“${section}”章节`)
    }
  }

  return reasons
}
