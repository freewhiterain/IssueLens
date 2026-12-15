import type { Issue } from '../types'
import { clean, similarity, words, type Score } from './text'

// Conservative vocabulary. "Favorite" is not sufficient to imply "pin to
// top". A desired position must be stated separately in the proposal.
const objects: Record<string, RegExp> = {
  仓库: /\b(?:repos?|repositor(?:y|ies))\b|仓库/i,
  分支: /\bbranch(?:es)?\b|分支/i,
  标签页: /\btabs?\b|标签页/i,
  标签: /\b(?:labels?|tags?)\b|标签(?!页)/i,
  文件: /\bfiles?\b|文件/i,
  评论: /\bcomments?\b|评论/i,
  提交: /\bcommits?\b|提交记录/i,
  列: /\bcolumns?\b|表格列/i,
  议题: /\bissues?\b|议题/i,
}
const actions: Record<string, RegExp> = {
  隐藏: /\b(?:hide|hiding|remove)\b|隐藏|移除/i,
  固定: /\bpin(?:ned|ning)?\b|固定|置顶/i,
  收藏: /\b(?:favou?rites?|star(?:red)?)\b|收藏|加星/i,
  排序: /\b(?:sort(?:ing)?|reorder)\b|排序/i,
  过滤: /\bfilter(?:ing)?\b|筛选|过滤/i,
  导出: /\bexport(?:ing)?\b|导出/i,
  复制: /\bcopy(?:ing)?\b|复制/i,
  搜索: /\bsearch(?:ing)?\b|搜索/i,
}
const targets: Record<string, RegExp> = {
  置顶: /(?:\b(?:at|to|on) (?:the )?(?:very )?top\b|\bpin(?:ned)? first\b|置顶|固定在顶部)/i,
  最近使用: /\b(?:most recently used|last access(?:ed)?|by recency)\b|按最近使用/i,
  剪贴板: /\bclipboard\b|剪贴板/i,
  CSV: /\bcsv\b/i,
  JSON: /\bjson\b/i,
  按名称: /alphabetically|by name|按名称/i,
}

type Term = { key: string; pattern: RegExp; token: string; at: number }

function detect(text: string, vocabulary: Record<string, RegExp>) {
  let first: Term | undefined
  for (const [key, pattern] of Object.entries(vocabulary)) {
    const match = pattern.exec(text)
    if (match && (!first || match.index < first.at))
      first = { key, pattern, token: match[0].toLowerCase(), at: match.index }
  }
  return first
}

// Prefer the noun acted on. In "export repository comments" the repository
// qualifies comments, while in "export comments from a repository" it is a location.
function subjectIn(text: string, action?: Term) {
  const after = action ? text.slice(action.at + action.token.length) : ''
  const direct = after.split(/[.,;，。；\n]|\b(?:from|to|into|in|of|by|as)\b|到|为/i, 1)[0] ?? ''
  let subject = detect(direct, objects)
  const phrase = subject ? direct : text
  subject ??= detect(phrase, objects)
  while (subject) {
    const end = subject.at + subject.token.length
    const rest = phrase.slice(end, end + 40)
    const next = detect(rest, objects)
    if (!next || !/^[ \t]*(?:['’]s|的)?[ \t]*$/i.test(rest.slice(0, next.at))) break
    subject = { ...next, at: end + next.at }
  }
  return subject
}

function negated(text: string, action: Term) {
  const before = text.slice(Math.max(0, action.at - 60), action.at)
  const after = text.slice(action.at + action.token.length, action.at + action.token.length + 60)
  return (
    /(?:\b(?:not(?!\s+only\b)|never|don['’]t|disable|disabling|prevent|forbid|stop|disallow|avoid)\b|不要|请勿|禁止|停用|禁用|不应|不允许|不再|避免)[^,.;，。；\n!?！？]{0,40}$/i.test(
      before,
    ) || /^[^,.;，。；\n!?！？]{0,40}\b(?:disabled|forbidden|not allowed)\b/i.test(after)
  )
}

function proposal(text: string) {
  let skipDepth = 0
  return text
    .split(/\r?\n/)
    .filter((line) => {
      const heading = /^ {0,3}(#{1,6})\s+(.+)/.exec(line)
      if (heading?.[1] && heading[2] && (!skipDepth || heading[1].length <= skipDepth)) {
        skipDepth = /^(?:context\b|background\b|technical implementation\b|背景|具体实现)/i.test(heading[2])
          ? heading[1].length
          : 0
      }
      return !skipDepth
    })
    .join('\n')
}

function intent(issue: Issue) {
  const text = clean(issue.body).slice(0, 4000)
  const body = proposal(text)
  const title = clean(issue.title)
  const titleAction = detect(title, actions)
  const bodyAction = detect(body, actions)
  const action = titleAction ?? bodyAction
  const subject = subjectIn(title, titleAction) ?? subjectIn(body, bodyAction)
  const target = detect(title, targets) ?? detect(body, targets)
  const blocked = !!(
    (titleAction && negated(title, titleAction)) ||
    (bodyAction && bodyAction.key === action?.key && negated(body, bodyAction))
  )
  // An explicit constraint on the result distinguishes a fixed position
  // from briefly appearing first after a sort.
  const persistent =
    target?.key === '置顶' &&
    /\balways\b[^\n.]{0,35}\btop\b|regardless of (?:how )?recent|永久置顶|始终(?:在顶部|置顶)/i.test(
      title + '\n' + body,
    )
  return { subject, action, target, persistent, body, blocked }
}

export function featureTerms(issue: Issue, second: boolean): string {
  const { subject, action, body, target } = intent(issue)
  if (!second) {
    if (action && subject && action.token !== subject.token) return action.token + ' ' + subject.token
    return words(issue.title).slice(0, 3).join(' ')
  }
  // Search for the object separately so "top of the repository list"
  // also finds proposals phrased as "repositories at the top of the list".
  const list = body.match(/\btop of the (?:(\w+) )?list\b/i)
  const outcome =
    target?.key === '置顶' && list && (!list[1] || subject?.pattern.test(list[1]))
      ? 'top of the list'
      : target?.token
  if (subject && outcome) {
    const objectWord =
      body
        .replace(/^#+[^\n]*/gm, '')
        .match(subject.pattern)?.[0]
        ?.toLowerCase() ?? subject.token
    return objectWord + ' "' + outcome + '"'
  }
  return words(body)
    .filter((word) => !issue.title.toLowerCase().includes(word.toLowerCase()))
    .slice(0, 3)
    .join(' ')
}

export function featureScorer(issue: Issue) {
  const a = intent(issue)
  return (other: Issue): Score => {
    const b = intent(other)
    const sameObject = !!a.subject && a.subject.key === b.subject?.key
    const sameGoal = !!a.target && a.target.key === b.target?.key
    const pinAndFavorite = [a.action, b.action].every((v) => v?.key === '固定' || v?.key === '收藏')
    const compatible =
      !!a.action &&
      (a.action.key === b.action?.key || (sameGoal && a.target?.key === '置顶' && pinAndFavorite))
    const matches: string[] = [],
      differences: string[] = []
    if (
      a.blocked !== b.blocked ||
      (a.subject && b.subject && !sameObject) ||
      (a.action && b.action && !compatible && !pinAndFavorite) ||
      (a.target && b.target && !sameGoal)
    ) {
      return { score: 0, strong: false, matches, differences }
    }

    if (sameObject) matches.push('对象一致 · ' + a.subject?.key)
    if (compatible) matches.push('操作相近 · ' + a.action?.key)
    if (sameGoal) matches.push('预期结果一致 · ' + a.target?.key)
    else differences.push('缺少共同的预期结果，需确认具体场景')
    if (a.action && b.action && a.action.key !== b.action.key) {
      differences.push('本单使用 ' + a.action.token + '，旧单使用 ' + b.action.token)
    }
    const closeTitle = similarity(issue.title, other.title) >= 0.4
    if (closeTitle) matches.push('标题关键词相似')
    const strong = sameObject && compatible && sameGoal
    const sameConstraint = strong && a.persistent && b.persistent
    if (sameConstraint) matches.push('明确要求持续置顶')
    // An explicit outcome constraint should outweigh incidental title overlap.
    const score = closeTitle || matches.length >= 2 ? matches.length + Number(sameConstraint) : 0
    return { score, strong, matches, differences }
  }
}
