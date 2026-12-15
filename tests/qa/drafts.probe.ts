import { it, describe, expect } from 'vitest'
import { inputFor, parseNotes, redact } from '../../lib/ai'
import { draftRisk } from '../../lib/drafts/check'
import { analyze } from '../../lib/triage'
import type { Snapshot } from '../../lib/types'

const snapshot: Snapshot = {
  issue: {
    number: 44,
    repo: 'demo/document',
    author: 'user',
    state: 'open',
    locked: false,
    count: 0,
    labels: ['bug'],
    title: 'Layout fails to update after changing color',
    body: 'The preview does not change.',
    created: '2026-12-01T01:02:03Z',
    updated: '2026-12-01T01:02:03Z',
  },
  comments: [],
  complete: true,
}
function checklist(steps: string, expected = 'The preview updates.') {
  const body =
    '### Steps to reproduce\n' +
    steps +
    '\n### Expected behavior\n' +
    expected +
    '\n### Actual behavior\nThe preview stays red.'
  const result = analyze({ ...snapshot, issue: { ...snapshot.issue, body } }, [])
  expect(result.action).toBe('reproduce')
  return result.draft?.en
}
describe('复测清单的可执行信息', () => {
  it('W01 无特殊符号的命令与结果完整保留', () => {
    expect(checklist('Run npm run preview.')).toContain('npm run preview')
  })
  it('W02 依赖名称不能被作为账号提及清除而留下含义不同的安装命令', () => {
    const draft = checklist('Run npm install @sample/theme and open the preview.')
    expect(draft).not.toContain('npm install  and')
    expect(draft).toContain('sample/theme')
  })
  it('W03 CSS 颜色值不能当成 Issue 编号而截去数字', () => {
    expect(checklist('Click Apply.', 'The background should be #123456.')).toContain('#123456')
  })
  it('W04 多步操作应保留最终触发步骤或明确标记有省略', () => {
    const draft = checklist('1. Open the editor.\n2. Select a color.\n3. Click Apply.')
    expect(draft).toMatch(/Apply|…|more steps|see (?:the )?(?:report|issue)/i)
  })
})
describe('本机模型的发送前预览及输出约束', () => {
  const input = inputFor(analyze(snapshot, []), 'zh')
  const valid = {
    summary: '预览没有更新。',
    points: [{ text: '更新颜色后预览仍保持原样。', evidenceIds: ['issue'] }],
    draft: '请提供复现示例。',
  }
  it('W05 只引用给定证据的中文回复可供选择', () => {
    expect(parseNotes(JSON.stringify(valid), input).draft).toBe(valid.draft)
  })
  it('W06 模型擅自添加别的 Issue 编号时丢弃结果', () => {
    expect(() => parseNotes(JSON.stringify({ ...valid, draft: '请对照 #123。' }), input)).toThrow()
  })
  it('W07 中英文混合场景下遮盖邮箱和个人路径，保留诊断信息', () => {
    const message = redact('构建失败 · user@example.org · C:\\Users\\Example\\project\\src.ts · Node 22.2.0')
    expect(message).not.toMatch(/example|project/i)
    expect(message).toContain('Node 22.2.0')
  })
  it('W08 带空格的 Windows 用户目录仍应完整遮盖', () => {
    const message = redact('Build failed at "C:\\Users\\Demo Person\\PrivateFolder\\index.ts" on Node 22.2.0')
    expect(message).not.toMatch(/Person|PrivateFolder/)
    expect(message).toContain('Node 22.2.0')
  })
  it('W09 中文冒号后直接跟邮箱时应一并遮盖地址', () => {
    expect(redact('联系邮箱：sample@example.org，报错 EACCES')).not.toContain('sample')
  })
  it('W10 仅允许已核对的本仓库引用，仍提示跨仓引用', () => {
    expect(draftRisk('This might be related to #42.', 42)).toBeUndefined()
    expect(draftRisk('See sample/other#42', 42)).toBeTruthy()
  })
})
