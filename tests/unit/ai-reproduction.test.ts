import { describe, expect, it } from 'vitest'
import { inputFor, parseNotes } from '../../lib/ai'
import { analyze } from '../../lib/triage'
import type { Snapshot } from '../../lib/types'

const issue = {
  repo: 'sample/editor',
  number: 42,
  author: 'reporter',
  title: 'Saving notes fails',
  type: 'Bug',
  labels: [],
  state: 'open',
  locked: false,
  created: '2026-09-01T00:00:00Z',
  updated: '2026-09-02T00:00:00Z',
} as const
const crash = 'Saving a note crashes the editor.'
const prompt = 'Could you provide a minimal reproduction?'
const link = 'https://github.com/sample/note-demo'
const form =
  '### Steps to reproduce\n1. Open settings\n2. Click Apply\n### Expected behavior\nThe toolbar turns blue.\n### Actual behavior\nThe toolbar stays red.'
function context(body: string, ...posts: string[]) {
  const snapshot: Snapshot = {
    issue: { ...issue, labels: [], body, count: posts.length },
    complete: true,
    comments: posts.map((text, i) => ({
      id: i + 1,
      body: text,
      created: issue.updated,
      updated: issue.updated,
      author: i ? 'reporter' : 'member',
      role: i ? 'author' : 'member',
    })),
  }
  const analysis = analyze(snapshot, [])
  return inputFor(analysis, 'zh')
}
const point = (id: string, text = '已有可供验证的材料，可记录实际表现并与作者预期对照。') => ({
  text,
  evidenceIds: [id],
})
const response = (...points: ReturnType<typeof point>[]) =>
  JSON.stringify({ summary: '保存笔记时编辑器崩溃。', points, draft: '' })

describe('本机整理使用可追溯的复现材料', () => {
  const input = context(crash, prompt, 'Thanks!\n\n' + link)
  it('整理作者提供的材料时，不得把待复测写成已有本地复测结果', () => {
    const example = point('c2', '已提供复现示例。')
    expect(() =>
      parseNotes(response(point('issue', '复测中，实际表现与作者预期不符。'), example), input),
    ).toThrow()
    expect(() => parseNotes(response(point('c2', '我们已在本地复现。')), input)).toThrow()
    expect(() =>
      parseNotes(response(example, point('issue', '问题已确认存在，但未执行复测。')), input),
    ).toThrow()
    expect(() =>
      parseNotes(response(point('c2', '作者给出了最小示例，建议在本地复测。')), input),
    ).not.toThrow()
  })
  it('B04 标明示例所在评论，不发送原始地址', () => {
    expect(input.action).toBe('reproduce')
    expect(input.evidence.find((e) => e.id === 'c2')).toMatchObject({ reproduction: { example: true } })
    expect(input.evidence.find((e) => e.id === 'issue')).not.toHaveProperty('reproduction.example')
    expect(JSON.stringify(input)).not.toContain('note-demo')
  })
  it('B04 拒绝只引首帖或提问者的回复，即使编号本身有效', () => {
    expect(() => parseNotes(response(point('issue')), input)).toThrow()
    expect(() => parseNotes(response(point('c1')), input)).toThrow()
    expect(parseNotes(response(point('c2')), input).points[0]?.evidenceIds).toEqual(['c2'])
  })
  it('结论需要就近引用，不能用另一要点的正确引文抵消错误', () => {
    const unrelated = point('issue', '作者已补充复现示例。')
    expect(() => parseNotes(response(unrelated, point('c2')), input)).toThrow()
    expect(() =>
      parseNotes(response(point('issue', '编辑器在保存时崩溃。'), point('c2')), input),
    ).not.toThrow()
  })
  it('版本回复不替代更早的复现示例', () => {
    const multi = context(crash, prompt, 'Thanks! ' + link, 'Node 22.2.0')
    expect(() => parseNotes(response(point('c3', '已提供复现示例。')), multi)).toThrow()
    expect(() => parseNotes(response(point('c2', '已提供复现示例。')), multi)).not.toThrow()
  })
  it('B08 为首帖保留操作、预期和实际结果', () => {
    const input = context(form)
    expect(input.action).toBe('reproduce')
    expect(input.evidence[0]).toMatchObject({
      id: 'issue',
      reproduction: {
        steps: expect.stringMatching(/Open settings.*Click Apply/),
        expected: 'The toolbar turns blue.',
        actual: 'The toolbar stays red.',
      },
    })
    expect(input.draft).toBe('')
  })
  it('跨评论分别归属步骤和结果，不能将作者回复归到首帖', () => {
    const input = context(
      '### Actual behavior\nSaving crashes.',
      'Please share the steps.',
      'Click Save.\nExpected: Saved.',
    )
    expect(input.evidence.find((e) => e.id === 'c2')).toMatchObject({
      reproduction: { steps: 'Click Save.', expected: 'Saved.' },
    })
    expect(input.evidence.find((e) => e.id === 'issue')).toMatchObject({
      reproduction: { actual: 'Saving crashes.' },
    })
    expect(() => parseNotes(response(point('issue', '操作步骤为点击保存。')), input)).toThrow()
  })
  it('新复现字段同样遮盖路径、链接和邮箱', () => {
    const input = context(
      '### Steps to reproduce\nClick Save in "C:\\Users\\Demo Person\\Private\\index.ts".\n### Expected behavior\nContact demo@example.org\n### Actual behavior\nError: https://example.org/demo',
    )
    expect(input.evidence[0]).toMatchObject({
      reproduction: {
        steps: expect.stringContaining('[目录]'),
        expected: expect.stringContaining('[邮箱]'),
        actual: expect.stringContaining('[链接]'),
      },
    })
    expect(JSON.stringify(input)).not.toMatch(/Private|Demo Person|example\.org/)
  })
  it('等待补充时不附带复测材料', () => {
    const input = context(form, prompt)
    expect(input.action).toBe('wait_for_author')
    expect(input.evidence.every((e) => !('reproduction' in e))).toBe(true)
  })
})
