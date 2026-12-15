import { errorCode } from '../diagnostic'
import type { Issue } from '../types'
import { clean, similarity, words, type Score } from './text'

type Signal = { key: string; terms: string; part?: string; at: number }

// Error codes are high-precision only in the *main* diagnostic. Common class
// names such as TypeError are not treated as stable signatures on their own.
function diagnostic(line: string): Signal | undefined {
  const code = errorCode(line)
  if (code) return { key: code[0], terms: code[0], at: code.index }

  // Extract invariant portions of the compiler warning, omitting module names
  // and the variable-length list of source paths from the query.
  const unused = line.match(
    /\b(imported from external module)\s+["'`]([^"'`]{1,60})["'`]\s+(but never used in)\b/i,
  )
  if (unused?.[1] && unused[3])
    return {
      at: unused.index ?? 0,
      key: unused[1].toLowerCase() + ' … ' + unused[3].toLowerCase(),
      terms: '"' + unused[1] + '" "' + unused[3] + '"',
      part: unused[2] === '[package]' ? undefined : unused[2],
    }
  const hint = line.match(
    /\b(?:not a constructor|cannot find module|is not a function|port is already in use|cannot read properties of undefined|maximum call stack size exceeded|failed to resolve import|heap out of memory|permission denied|connection refused|unexpected token|module not found)\b/i,
  )
  const raw =
    hint?.[0] ?? line.match(/\b(?:[a-z]*error|warning|exception|panic|fatal)\s*:\s*([a-z][\w -]{7,78})/i)?.[1]
  if (!raw) return
  const phrase = raw.trim().split(/\s+/).slice(0, 6).join(' ').toLowerCase()
  if (phrase.split(' ').length >= 2 && !/\b(?:and|or|not)\b$/i.test(phrase)) {
    const part = line.match(/(?:module|import|property|reading)\s+['"`]([\w.-]+)['"`]/i)?.[1]
    return { key: phrase, terms: '"' + phrase + '"', part, at: line.indexOf(raw) }
  }
}

const phases = [
  ['构建', /\b(?:(?:vite|pnpm|npm run|yarn) build|during (?:the )?build|build error)\b|构建时|构建阶段/gi],
  ['开发服务', /\b(?:dev server|npm run dev|pnpm dev|yarn dev)\b|开发服务器/gi],
  ['运行', /\b(?:at runtime|runtime error|during runtime)\b|运行时/gi],
] as const

// Bind the phase to the nearest diagnostic context. A successful command
// elsewhere in the report is not the phase of the failure.
function phase(text: string, at: number) {
  let nearest: string | undefined
  let distance = 200
  const start = Math.max(0, at - distance)
  const nearby = text.slice(start, at + distance)
  for (const [name, pattern] of phases) {
    for (const marker of nearby.matchAll(pattern)) {
      const end = marker.index + marker[0].length
      if (/^[ \t]*(?:succeeds?\b|succeeded\b|passed\b|works\b|成功)/i.test(nearby.slice(end))) continue
      const gap = Math.max(marker.index + start - at, at - start - end, 0)
      if (gap < distance) {
        nearest = name
        distance = gap
      }
    }
  }
  return nearest
}

function evidence(issue: Issue) {
  const text = clean(
    (issue.title + '\n' + issue.body)
      .replace(/(external module )["']@[\w.-]+\/[\w.-]+["']/gi, '$1"[package]"')
      .replace(/\b(vue|react|node|vite|typescript)@(?=\d+\.\d+\.\d+\b)/gi, '$1 '),
  )
  const main = text.split(/^#{1,6}\s*(?:logs?|附加日志|系统信息|system info)\s*$/im, 1)[0] ?? ''
  let primary: Signal | undefined
  for (const line of main.matchAll(/[^\r\n]+/g)) {
    const value = diagnostic(line[0].slice(0, 512))
    if (!value) continue
    primary = { ...value, at: line.index + value.at }
    break
  }
  const versions = new Map<string, string>()
  const pattern =
    /\b(vite|node(?:\.js)?|react|vue|python|typescript|rollup|npm|pnpm|yarn)(?: version)?(?:[:@\s]+)[~^]?v?(\d+\.\d+(?:\.\d+)?)(?:\s*=>\s*(\d+\.\d+\.\d+))?\b/gi
  for (const match of text.matchAll(pattern)) {
    if (match[1] && match[2]) versions.set(match[1].toLowerCase(), match[3] ?? match[2])
  }
  const platform = text.match(/\b(?:linux|macos|windows|android|ios)\b/i)?.[0]
  const symbols = words(main.slice(0, 2400)).filter((token) => /[a-z][A-Z]|[_-][a-z]/.test(token))
  return { text, primary, phase: primary && phase(main, primary.at), versions, platform, symbols }
}

export function bugTerms(issue: Issue) {
  return evidence(issue).primary?.terms
}

export function bugScorer(issue: Issue) {
  const a = evidence(issue)
  return (candidate: Issue): Score => {
    const b = evidence(candidate)
    const matches: string[] = [],
      differences: string[] = []
    let score = 0
    const equal = !!a.primary && a.primary.key === b.primary?.key
    const conflict = !!(a.primary && b.primary && !equal) || !!(a.phase && b.phase && a.phase !== b.phase)
    if (a.primary && equal) {
      score += 5
      matches.push('主要报错一致 · ' + a.primary.key)
    } else if (
      a.primary &&
      a.primary.key
        .toLowerCase()
        .split(' … ')
        .every((p) => b.text.toLowerCase().includes(p))
    ) {
      score += 1
      matches.push('仅附加内容命中相同报错')
    }
    const shared =
      a.symbols.find((s) => b.symbols.includes(s)) ??
      (a.primary?.part === b.primary?.part ? a.primary?.part : undefined)
    if (shared) {
      score += 2
      matches.push('共同符号 · ' + shared)
    }
    if (similarity(issue.title, candidate.title) >= 0.4) {
      score++
      matches.push('标题关键词相似')
    }
    if (conflict) score -= 3
    function diff(name: string, left?: string, right?: string) {
      if (left && right && left.toLowerCase() !== right.toLowerCase()) {
        differences.push(name + ' · 本单 ' + left + '，旧单 ' + right)
      }
    }
    diff('主要报错', a.primary?.key, b.primary?.key)
    diff('发生阶段', a.phase, b.phase)
    diff('依赖或属性', a.primary?.part, b.primary?.part)
    for (const [pkg, version] of a.versions) diff(pkg + ' 版本', version, b.versions.get(pkg))
    diff('平台', a.platform, b.platform)
    return { score, strong: equal && score >= 5 && !conflict, matches, differences }
  }
}
