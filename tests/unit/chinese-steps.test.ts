import { describe, expect, it } from 'vitest'
import { analyze } from '../../lib/triage'
import { extract } from '../../lib/triage/material'
import type { Issue } from '../../lib/types'

function report(title: string, body: string) {
  const issue: Issue = {
    repo: 'sample/notes',
    number: 1,
    title,
    body,
    type: 'Bug',
    author: 'reporter',
    created: '2026-09-01T00:00:00Z',
    updated: '2026-09-01T00:00:00Z',
    state: 'open',
    locked: false,
    labels: [],
    count: 0,
  }
  return analyze({ issue, complete: true, comments: [] }, [])
}

describe('中文复现步骤', () => {
  it.each(['运行环境', '环境'])('B13/B14 仅给出%s时仍需询问步骤', (label) => {
    const result = report('保存失败', '保存失败。' + label + '是 Windows 11。')
    expect(result.action).toBe('ask_for_info')
    expect(result.fields.find((f) => f.name === '运行环境')?.detail).toContain('Windows 11')
    expect(result.fields.find((f) => f.name === '操作步骤')?.status).toBe('missing')
    expect(result.draft?.zh).toMatch(/最小示例.*操作步骤/)
  })

  it.each(['运行', '开启'])('B06/B15 同时%s两个服务时发生冲突，仍需启动参数', (verb) => {
    const title = '第二个服务启动失败'
    const result = report(
      title,
      title + '。两个服务同时' + verb + '时，出现 Error: EADDRINUSE on port 4567。',
    )
    expect(result.action).toBe('ask_for_info')
    expect(result.draft?.zh).toMatch(/最小示例.*两个服务的启动命令和端口配置/)
    expect(result.draft?.en).toMatch(/minimal reproduction.*startup commands.*port settings/)
  })

  it.each([
    '运行时抛出异常',
    '程序正在运行中',
    '两个服务同时运行，出现错误',
    '执行环境为 Linux',
    '服务同时运行.',
    '两个服务同时运行，启动命令未知',
  ])('作者补充的状态描述不当作步骤 · %s', (line) => {
    expect(extract(line, 'comment').facts.steps).toBeUndefined()
  })

  it.each([
    '运行 npm run dev',
    '运行 python app.py',
    '执行 ./start.sh',
    '运行示例程序',
    '启动命令：node server.js',
    '在项目目录运行客户端',
    '点击保存',
    '按下回车键',
  ])('保留环境描述之后的具体操作 · %s', (step) => {
    const result = report('保存失败', '运行环境是 Windows 11。\n' + step + '。')
    expect(result.action).toBe('reproduce')
    expect(result.fields.find((f) => f.name === '操作步骤')?.detail).toBe(step + '。')
  })

  it('保留步骤章节中未写出命令的操作及顺序', () => {
    const body = '### 复现步骤\n1. 导入项目\n2. 选择默认配置\n3. 启动两个服务\n### 实际表现\n报错'
    expect(extract(body).facts.steps).toBe('导入项目 → 选择默认配置 → 启动两个服务')
  })
})
