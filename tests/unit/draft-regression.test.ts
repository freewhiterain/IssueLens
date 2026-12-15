import { describe, it, expect } from 'vitest'
import { redact } from '../../lib/ai'
import { draftRisk, sanitizeChecklist } from '../../lib/drafts/check'

describe('包含空格的用户目录', () => {
  it.each([
    '"C:\\Users\\Demo Person\\Demo Project\\src.ts"',
    "'/Users/Example Person/Private Files/src.ts'",
    '`/home/demo/Private Files/src.ts`',
    'C:\\Users\\Demo Person\\src.ts',
    '“C:\\Users\\Demo Person\\Private Notes\\src.ts”',
    '"/Users/Demo O’Connor/Working Files/index.ts"',
    '"C:\\\\Users\\\\Demo Person\\\\src.ts"',
  ])('遮盖 %s 并保留后续诊断版本', (path) => {
    expect(redact('At ' + path + ' on Node 22.2.0')).toBe('At [目录] on Node 22.2.0')
  })
  it('引号中的路径被截断时不留下个人信息，也不吞掉下一行', () => {
    expect(redact('"/Users/Demo Person/Private Dir\nNode 22')).toBe('[目录]\nNode 22')
  })
})
describe('复测清单与回复区别处理', () => {
  it.each([
    'Run npm install @sample/theme and preview.',
    'pnpm add -D @sample/theme@2.1.0',
    'npm install @sample/main @sample/theme',
    "import { theme } from '@sample/theme';",
    'The background should be #123456.',
    'color: #12f;',
    '背景色为 #112233',
  ])('在清单中保留有明确语境的技术文本 %s', (value) => {
    expect(sanitizeChecklist(value)).toBe(value)
    expect(draftRisk(value, undefined, 'checklist')).toBeUndefined()
    expect(draftRisk(value)).toBeTruthy()
  })
  it.each([
    'npm install @sample/theme then ask @someone',
    'Thanks @org/team',
    'Feedback from @org/team',
    'Set background #123456 and see #123456',
    'See sample/other#42',
  ])('同一清单仍提示真实引用 %s', (value) => {
    expect(draftRisk(value, 42, 'checklist')).toBeTruthy()
    expect(sanitizeChecklist(value)).not.toMatch(/@someone|@org\/team|see #123456|other#42/)
  })
})
