import { expect, it } from 'vitest'
import { loadSnapshot } from '../../lib/github'
import { analyze } from '../../lib/triage'

// These were open on 2026-12-15. Use the current public discussion for the
// first suggestion, before any search. Changes in status are expected.
const samples = [
  { repo: 'microsoft/vscode', number: 353477 },
  { repo: 'desktop/desktop', number: 21049 },
  { repo: 'vuejs/core', number: 14091 },
]

for (const ref of samples) {
  it(`公开 Issue 初审 · ${ref.repo}#${ref.number}`, async () => {
    const snapshot = await loadSnapshot(ref, AbortSignal.timeout(30_000))
    const { issue, comments, complete } = snapshot
    expect(issue).toMatchObject(ref)
    if (complete) expect(comments).toHaveLength(issue.count)

    const result = analyze(snapshot, [])
    const origin = `https://github.com/${ref.repo}/issues/${ref.number}`
    const sources = new Set([origin, ...comments.map((c) => origin + '#issuecomment-' + c.id)])
    expect(result.evidence.length).toBeGreaterThan(0)
    expect(result.evidence.length).toBeLessThanOrEqual(3)
    for (const e of result.evidence) {
      expect(sources.has(e.url)).toBe(true)
      expect(e.excerpt.trim()).not.toBe('')
    }

    if (issue.state === 'closed' || issue.locked) expect(result.action).toBe('review_history')
    else if (!complete || comments.length !== issue.count) expect(result.action).toBe('check_context')
    if (result.action === 'ask_for_info') expect(result.draft?.purpose).toBe('reply')
    else if (result.action === 'reproduce') expect(result.draft?.purpose).toBe('checklist')
    else expect(result.draft).toBeUndefined()

    console.log(
      '%s · %s · 评论 %d/%d · %s → %s（%s）',
      origin,
      issue.state,
      comments.length,
      issue.count,
      result.kind,
      result.action,
      result.headline,
    )
    console.log(
      result.reason,
      result.evidence.map((e) => e.label + ' · ' + e.excerpt),
    )
  })
}
