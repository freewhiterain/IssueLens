import { expect, it } from 'vitest'
import { loadSnapshot, searchIssues } from '../../lib/github'
import { suggest, rank } from '../../lib/search'
import type { Issue } from '../../lib/types'

// The GitHub index changes over time. Check transport and invariants; report
// recall separately rather than treating a drift in best-match ranking as a bug.
const samples = [
  { repo: 'vitejs/vite', number: 17517, kind: 'bug', original: 15890, rounds: 1 },
  { repo: 'desktop/desktop', number: 22312, kind: 'feature', original: 8183, rounds: 2 },
] as const

for (const sample of samples) {
  const { repo, number, kind, original, rounds } = sample
  it('公开 REST 检索与排序 · ' + repo + '#' + number, async () => {
    const signal = AbortSignal.timeout(55_000)
    const { issue, comments, complete } = await loadSnapshot({ repo, number }, signal)
    expect(issue.number).toBe(number)
    expect(issue.repo).toBe(repo)
    console.log(
      '评论 %d/%d，%s。按创建时间筛选旧单，正文和排名为实测时可见版本。',
      comments.length,
      issue.count,
      complete ? '已读全' : '部分可用',
    )

    const pool = new Map<number, Issue>()
    for (let round = 1; round <= rounds; round++) {
      const spec = suggest(issue, kind, round > 1)
      if (!spec) throw new Error('未能自动提取有效的检索词，请核对报告是否已编辑。')
      const page = await searchIssues(issue, spec, signal)
      for (const item of page.items) {
        expect(item.repo).toBe(repo)
        expect(Date.parse(item.created)).toBeLessThan(Date.parse(issue.created))
        expect(item.number).not.toBe(number)
        pool.set(item.number, item)
      }
      const sorted = rank(issue, [...pool.values()], kind)
      const apiRank = page.items.findIndex((item) => item.number === original)
      const finalRank = sorted.findIndex((item) => item.issue.number === original)
      console.log('第 %d 轮 · %s', round, page.query)
      console.log(
        'GitHub 返回 %d 条，已读 %d 条%s，合并去重后 %d 条。候选前三名为 %s',
        page.total,
        page.items.length,
        page.incomplete ? '（结果不完整）' : '',
        pool.size,
        sorted.map((item) => '#' + item.issue.number).join('、') || '无',
      )
      console.log(
        '对照原单 #%d · 本轮 API %s，合并排序 %s',
        original,
        apiRank < 0 ? '当前页未命中' : '第 ' + (apiRank + 1) + ' 位',
        finalRank < 0 ? '未进前三' : '第 ' + (finalRank + 1) + ' 位',
      )
      expect(sorted.length).toBeLessThanOrEqual(3)
      if (page.total && !page.items.length) throw new Error('返回条目全部被过滤，请检查 API 格式。')
    }
  })
}
