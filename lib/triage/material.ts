import MarkdownIt from 'markdown-it'
import type { Issue, Kind } from '../types'

const markdown = new MarkdownIt('commonmark', { html: false, linkify: false })

export const labels = {
  repro: '复现示例',
  steps: '操作步骤',
  actual: '实际表现',
  expected: '预期结果',
  version: '版本',
  env: '运行环境',
  logs: '报错与日志',
}
export type Field = keyof typeof labels
export type Facts = Partial<Record<Field, string>>
export type Material = {
  facts: Facts
  voice: string
  text: string
  headings: string[]
  sections: Map<string, string>
  hasCode: boolean
  hasImage: boolean
}

const empty =
  /^(?:n[./]?a|none|null|no response|not (?:provided|applicable)|unknown|todo|tbd|暂无|无|没有|未提供|不适用|[-—.]+)$/i
const headingPatterns: [Field, RegExp][] = [
  ['steps', /steps?(?: to reproduce)?|reproduction steps|instructions|复现步骤|重现步骤|操作步骤|如何复现/i],
  ['repro', /repro(?:duction)?\b|(?:reproducible|code) example|sandbox|playground|demo|复现|重现|示例链接/i],
  ['expected', /expect(?:ed|ation)|预期|期望/i],
  ['actual', /actual|current behavio|what happened|实际|当前表现/i],
  ['logs', /\blogs?\b|error message|stack trace|日志|报错|错误信息/i],
  ['env', /environment|system info|operating system|browser|运行环境|系统信息|操作系统/i],
  ['version', /version|版本/i],
]
const versionPattern =
  /(?:\b(?:version|[a-z][\w.-]{1,25}(?:\s+version)?|node\.js)|版本)(?:[:：@ =^~]*v?)\d+\.\d+(?:\.[\dx]+)?(?:-[\w.-]+)?|\bv\d+\.\d+(?:\.[\dx]+)?/i
const envPattern = /\b(?:windows|linux|macos|os x|ubuntu|debian|android|ios|firefox|chrome|safari|edge)\b/i
const diagnostic =
  /\b(?:[A-Za-z]*Error(?:\s*:|\s+at\b)|[A-Z_]*ERR_[A-Z_]+|E[A-Z]{4,}|exception\b|\[?warn(?:ing)?\]?:|[a-z]+ is not a function|port is already in use|imported from external module|cannot find module|build was canceled)|报错[：:]|错误[：:]|异常[：:]/
const stepsPattern =
  /(?:\b(?:npm|pnpm|yarn|bun|npx)\s+(?:run |install|start|dev|build|test)|\b(?:steps? to reproduce|click|press|double-click|navigate to|open the|run the|run `|execute `)\b|点击|运行|执行|按下|重现方法|依次打开|启动命令)/i
const placeholder =
  /^(?:reproduction url|your (?:code|steps) here|paste (?:logs?|here)|https?:\/\/(?:example\.com|vite\.new)\/?)$/i

export function compact(value: string, max = 120) {
  const s = value.replace(/\s+/g, ' ').trim()
  return s.length <= max ? s : s.slice(0, max - 1) + '…'
}

function unfilled(value: string) {
  const cleaned = value.replace(/[*_`~]/g, '').trim()
  return !cleaned || empty.test(cleaned) || placeholder.test(cleaned)
}

export function aliasOf(title: string): Field | undefined {
  return headingPatterns.find(([, pattern]) => pattern.test(title))?.[0]
}

function isDemo(url: string, underRepro: boolean) {
  try {
    const address = new URL(url)
    if (address.protocol !== 'https:' && address.protocol !== 'http:') return false
    if (!address.pathname.slice(1) && !address.hash && !address.search) return false
    if (/^(?:www\.)?example\.(?:com|org|net)$/i.test(address.hostname)) return false
    if (/\/(?:issues|pull|discussions)\/\d+/i.test(address.pathname)) return false
    return (
      underRepro ||
      /(^|\.)(?:stackblitz\.com|codesandbox\.io|codepen\.io|jsfiddle\.net|play\.vuejs\.org|gist\.github\.com|sveltelab\.dev|replit\.com)$/i.test(
        address.hostname,
      ) ||
      (address.hostname === 'github.com' && /^\/[^/]+\/[^/]+\/?$/.test(address.pathname))
    )
  } catch {
    return false
  }
}

/** Tease apart authored prose and diagnostic content. A quoted log is useful,
 * but a quote of a maintainer's request isn't another request. */
export function extract(body: string): Material {
  const facts: Facts = {}
  const prose: string[] = []
  const text: string[] = []
  const sections = new Map<string, string>()
  const headings: string[] = []
  let quote = 0
  let heading = ''
  let inHeading = false
  let hasCode = false
  let hasImage = false
  const tokens = markdown.parse(body.replace(/<!--[\s\S]*?-->/g, ''), {})
  for (const token of tokens) {
    switch (token.type) {
      case 'blockquote_open':
        quote++
        continue
      case 'blockquote_close':
        quote--
        continue
      case 'heading_open':
        inHeading = true
        continue
      case 'heading_close':
        inHeading = false
        continue
    }
    const code = token.type === 'fence' || token.type === 'code_block'
    if (!code && token.type !== 'inline') continue
    let raw = token.content.trim()
    // GitHub often embeds pasted screenshots as HTML. Do not treat an image's
    // URL, dimensions or alt attribute as prose or a reproduction link.
    if (!code && !quote && /<img\b[^>]*>/i.test(raw)) {
      hasImage = true
      raw = raw.replace(/<img\b[^>]*>/gi, ' ').trim()
    }
    if (inHeading) {
      if (!quote) {
        heading = raw.replace(/[*`]/g, '').trim()
        headings.push(heading)
      }
      continue
    }
    if (unfilled(raw) || /^\[[ xX]\]\s/.test(raw)) continue
    const value = raw.replace(/`/g, '')
    const lines = value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => !unfilled(line))
    if (!lines.length) continue
    const first = lines[0]!
    const field = aliasOf(heading)
    const error = lines.find((line) => diagnostic.test(line) || /(?:error|warning): /i.test(line))
    if (error) facts.logs ??= compact(error)
    if (quote) continue

    if (token.children?.some((c) => c.type === 'image')) hasImage = true
    const desc = value.replace(/!\[[^\]]*\]\([^)]*\)/g, '').trim()
    if (!desc) continue
    if (heading) sections.set(heading.toLowerCase(), compact(desc))
    if (field && field !== 'repro') facts[field] ??= compact(first)
    if (!code) {
      // Commands in fenced blocks are data. Inline markup remains useful for field names.
      prose.push(desc.replace(/\[([^\]]+)\]\([^)]+\)|https?:\/\/\S+/g, '$1'))
      text.push(desc)
      const underRepro =
        field === 'repro' || field === 'steps' || /repro\b|example|demo|复现|重现/i.test(desc)
      const urls = desc.match(/https?:\/\/[^\s<>)\]"'，。]+/g) ?? []
      const demo = urls.find((url) => isDemo(url, underRepro))
      if (demo) facts.repro ??= compact(demo)
    } else if (
      !error &&
      /\b(?:import|const|return|def|function|class|export|print|let|console)\b|<(?:template|script)|[({;]\s*$/m.test(
        value,
      )
    ) {
      hasCode = true
    }

    for (const line of lines) {
      const version = line.match(versionPattern)?.[0]
      if (version) facts.version ??= compact(version)
      if (envPattern.test(line)) facts.env ??= compact(line)
      if (stepsPattern.test(line)) facts.steps ??= compact(line)
      // A supplementary report often gives both observations on one line.
      // Keep each observation in its own field for the reproduction checklist.
      const measures = line.split(
        /(?<=[.!?。！？;；])\s*(?=(?:expected|actual|预期(?:结果)?|实际(?:结果|表现)?)\s*[:：])/i,
      )
      for (const part of measures) {
        const expected = part.match(/^(?:(?:what I )?expect(?:ed)?|期望|预期(?:结果)?)\s*[:： ]\s*(.+)/i)
        const actual = part.match(/^(?:actual(?:ly)?|instead|实际(?:结果|表现)?)\s*[:： ]\s*(.+)/i)
        if (expected?.[1] && !unfilled(expected[1])) facts.expected = compact(expected[1])
        if (actual?.[1] && !unfilled(actual[1])) facts.actual = compact(actual[1])
      }
    }
  }
  if (hasCode && facts.steps && !facts.repro) facts.repro = '代码块与运行步骤'
  if (facts.logs) facts.actual ??= facts.logs
  return { facts, voice: prose.join('\n'), text: text.join('\n'), headings, sections, hasCode, hasImage }
}

function explicitKind(value: string): Kind | undefined {
  if (/\b(?:bug|regression|defect)\b|故障|缺陷|错误报告/i.test(value)) return 'bug'
  if (/\b(?:feature(?:[ -]request)?|enhancement|proposal)\b|新功能|功能(?:建议|需求|请求)|提案/i.test(value))
    return 'feature'
  if (/\b(?:question|q&a|usage question)\b|咨询|使用疑问/i.test(value)) return 'question'
}

export function classify(issue: Issue, material: Material): Kind {
  const marked = new Set([issue.type ?? '', ...issue.labels].map(explicitKind).filter(Boolean))
  if (marked.size > 1) return 'unknown'
  const tag = [...marked][0]
  const headings = material.headings.join(' ')
  const feature =
    /feature request|what problem does this feature|proposed (?:solution|api)|suggested solution|功能(?:场景|提案|建议)|建议方案/i.test(
      headings,
    )
  const bug = /describe the bug|bug report|bug description|故障描述|错误报告/i.test(headings)
  const form = feature ? 'feature' : bug ? 'bug' : undefined
  if ((feature && bug) || (form && tag && tag !== form)) return 'unknown'
  if (tag || form) return (tag || form)!
  const title = issue.title.trim()
  if (
    /^\[?(?:bug|feature|enhancement|proposal|question|regression|defect)\b|功能(?:建议|请求|需求)|新功能|提案|错误报告|使用疑问/i.test(
      title,
    )
  ) {
    return explicitKind(title) ?? 'unknown'
  }
  if (/^(?:how (?:can|do|to)|can i|is (?:it|there)|why (?:is|does)|如何|请问|怎么|能否请教)/i.test(title))
    return 'question'
  if (
    /^(?:please |allow |support |add |enable |建议|支持|希望|增加)|\bfeature request\b/i.test(
      title + '\n' + material.voice.slice(0, 120),
    )
  )
    return 'feature'
  if (
    material.facts.logs ||
    material.facts.actual ||
    material.facts.repro ||
    /\b(?:error|crash(?:es)?|broken|fails?|failed|incorrect|unexpected|ignored|regression|does not|doesn't|not working|cannot)\b|崩溃|无法|失败|错误|异常|报错|无效|不生效|出错|闪退|卡死/i.test(
      title,
    )
  )
    return 'bug'
  return 'unknown'
}
