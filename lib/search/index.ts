import type { Issue, Kind, Match, SearchSpec } from '../types'
import { bugScorer, bugTerms } from './bug'
import { featureScorer, featureTerms } from './feature'
import { words } from './text'

/** Return only the user-editable part. The transport owns scope restrictions. */
export function suggest(issue: Issue, kind: Kind, second = false): SearchSpec | undefined {
  if (kind !== 'feature' && kind !== 'bug') return
  let terms = ''
  let scope: SearchSpec['scope'] = 'title,body'
  if (kind === 'feature') {
    terms = featureTerms(issue, second)
    if (!second) scope = 'title'
  } else {
    const signal = bugTerms(issue)
    if (signal && !second) {
      terms = signal
      scope = 'body'
    } else {
      const source = second && !signal ? issue.body : issue.title
      terms = words(source).slice(0, 3).join(' ')
    }
  }
  if (!terms || !/^[\p{L}\d_" -]{2,100}$/u.test(terms) || /\b(?:OR|AND|NOT)\b/.test(terms)) return
  return { terms, scope }
}

/** One searchable issue number per repository. Only earlier reports qualify. */
export function rank(issue: Issue, candidates: Issue[], kind: Kind): Match[] {
  if (kind !== 'feature' && kind !== 'bug') return []
  const seen = new Set([issue.number])
  const grade = kind === 'bug' ? bugScorer(issue) : featureScorer(issue)
  const eligible: { score: number; match: Match }[] = []
  for (const candidate of candidates) {
    if (
      seen.has(candidate.number) ||
      candidate.repo.toLowerCase() !== issue.repo.toLowerCase() ||
      !(Date.parse(candidate.created) < Date.parse(issue.created))
    )
      continue
    seen.add(candidate.number)
    const { score, strong, matches, differences } = grade(candidate)
    if (score <= 0) continue
    eligible.push({
      score,
      match: { issue: candidate, tier: strong ? 'compare' : 'reference', matches, differences },
    })
  }
  return eligible
    .sort(
      (a, b) => Number(b.match.tier === 'compare') - Number(a.match.tier === 'compare') || b.score - a.score,
    )
    .slice(0, 3)
    .map((item) => item.match)
}
