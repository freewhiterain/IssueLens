import { describe, expect, it } from 'vitest'
import { scenarios } from '../../lib/examples'
import { analyze, inferKind } from '../../lib/triage'
import { rank, suggest } from '../../lib/search'
import type { Action, Kind } from '../../lib/types'

// Kept separate from the examples: changing the retrospective explanation
// must have no effect on the result at the selected cutoff.
const expected: Record<string, [Kind, Action]> = {
  'vite-missing': ['bug', 'ask_for_info'],
  'vue-waiting': ['bug', 'wait_for_author'],
  'vue-replied': ['bug', 'reproduce'],
  'vite-warning': ['bug', 'compare_issue'],
  'desktop-pin': ['feature', 'review_proposal'],
  'vue-proposal': ['feature', 'review_proposal'],
  'vite-edited': ['bug', 'check_context'],
  'vite-closed': ['bug', 'review_history'],
}

function replay(id: string, second = false) {
  const { snapshot, candidates, more } = scenarios.find((s) => s.id === id)!
  const kind = inferKind(snapshot.issue)
  const pool = second ? [...candidates, ...(more ?? [])] : candidates
  const matches = rank(snapshot.issue, pool, kind)
  return { snapshot, matches, ...analyze(snapshot, matches, kind) }
}

describe('公开报告回放与初审联动', () => {
  for (const [id, [kind, action]] of Object.entries(expected)) {
    it(id + ' → ' + action, () => {
      const result = replay(id)
      expect(result).toMatchObject({ kind, action })
      expect(result.evidence.length).toBeGreaterThan(0)
      expect(result.evidence.length).toBeLessThanOrEqual(3)
      const { issue, comments } = result.snapshot
      const origin = 'https://github.com/' + issue.repo + '/issues/'
      const urls = [
        origin + issue.number,
        ...comments.map((c) => origin + issue.number + '#issuecomment-' + c.id),
        ...result.matches.map((m) => origin + m.issue.number),
      ]
      for (const e of result.evidence) {
        expect(urls).toContain(e.url)
        expect(e.excerpt).not.toBe('')
      }
      if (action !== 'ask_for_info' && action !== 'reproduce') expect(result.draft).toBeUndefined()
    })
  }

  it('双服务案例只问最小项目、启动命令与端口，保留已有的版本、日志', () => {
    const { draft, fields } = replay('vite-missing')
    expect(draft?.purpose).toBe('reply')
    expect(draft?.zh).toMatch(/复现.*启动命令.*端口/)
    expect(draft?.en).toMatch(/reproduction.*commands.*port/)
    expect(draft?.en).not.toMatch(/version|logs/i)
    for (const name of ['版本', '报错与日志']) {
      expect(fields.find((f) => f.name === name)?.status).toBe('present')
    }
  })

  it('只使用截止时点可见的评论，补充后提供可复测清单', () => {
    const waiting = replay('vue-waiting')
    const replied = replay('vue-replied')
    expect(waiting.snapshot.issue.body).toBe(replied.snapshot.issue.body)
    expect(waiting.snapshot.comments.every((c) => c.updated < '2026-07-20T07:00:00Z')).toBe(true)
    expect(replied.snapshot.comments.every((c) => c.updated < '2026-07-20T14:00:00Z')).toBe(true)
    expect(waiting.evidence.some((e) => e.url.endsWith('5019319406'))).toBe(true)
    expect(replied.evidence.some((e) => e.url.endsWith('5022698016'))).toBe(true)
    expect(replied.evidence.map((e) => e.label)).toEqual(['原始报告', '项目成员', '作者补充'])
    expect(replied.evidence[0]?.excerpt).toContain('watcher')
    expect(replied.evidence[2]?.excerpt).not.toContain('###')
    expect(replied.draft?.purpose).toBe('checklist')
    expect(replied.draft?.en).toContain('vue 3.6.0-rc.1')
    expect(replied.draft?.en).toMatch(/toggle.*twice/)
    expect(replied.draft?.en).toMatch(/^- Expected\s+watchCalls=3\.?$/m)
    expect(replied.draft?.en).toMatch(/^- Reported\s+watchCalls=1, show=false/m)
  })

  it('补搜能改变提案建议，忽略强候选后回到评估，不因负例自动判重', () => {
    const first = replay('desktop-pin')
    const next = replay('desktop-pin', true)
    expect(suggest(first.snapshot.issue, first.kind)).not.toEqual(
      suggest(first.snapshot.issue, first.kind, true),
    )
    expect(next.headline).toContain('#8183')
    expect(next.matches.some((m) => m.issue.number === 9156)).toBe(false)
    expect(analyze(next.snapshot, next.matches, next.kind, 8183).draft?.en).toContain('#8183')
    expect(
      analyze(
        next.snapshot,
        next.matches.filter((m) => m.issue.number !== 8183),
      ).action,
    ).toBe('review_proposal')
  })

  it('引用中保留日志，结案时不得自行填入原单编号', () => {
    expect(replay('vite-warning').headline).toContain('#15890')
    const { snapshot } = replay('vite-closed')
    const history = analyze(snapshot, replay('vite-warning').matches, undefined, 15890)
    expect(history.action).toBe('review_history')
    expect(history.draft).toBeUndefined()
    expect(history.reason).toContain('重复')
    expect(JSON.stringify(history)).not.toContain('15890')
  })
})
