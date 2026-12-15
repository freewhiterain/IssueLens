import { it, expect } from 'vitest'
import { analyze } from '../../lib/triage'
import { inputFor, organize } from '../../lib/ai'
import { scenarios } from '../../lib/examples'
import type { Snapshot } from '../../lib/types'

// Only redacted examples, never the current tab.
for (const [id, lang] of [
  ['vite-missing', 'zh'],
  ['vite-missing', 'en'],
  ['vue-waiting', 'zh'],
] as const) {
  it(`本机 Ollama 推理与证据引用 · ${id} · ${lang}`, async () => {
    const model = process.env.ISSUELENS_MODEL || 'qwen3-vl:8b'
    const report = scenarios.find((s) => s.id === id)!
    const data = inputFor(analyze(report.snapshot, []), lang)
    const response = await organize(data, model, new AbortController().signal)
    expect(response.points.length).toBeGreaterThan(0)
    if (id === 'vue-waiting') expect(response.draft).toBe('')
    else {
      expect(response.draft).toMatch(lang === 'zh' ? /端口/ : /port/i)
      expect(response.draft).toMatch(lang === 'zh' ? /复现/ : /reproduc/i)
    }
    console.log(
      model,
      response.summary,
      response.draft,
      response.points.map((p) => p.evidenceIds),
    )
  }, 50000)
}

const at = '2026-09-01T00:00:00Z'
for (const [name, body, comments] of [
  [
    '作者补充示例',
    'Saving a note crashes the editor.',
    ['Could you provide a minimal reproduction?', 'Thanks!\nhttps://github.com/sample/note-demo'],
  ],
  [
    '预期与实际',
    '### Steps to reproduce\n1. Open settings\n2. Click Apply\n### Expected behavior\nThe toolbar turns blue.\n### Actual behavior\nThe toolbar stays red.',
    [],
  ],
] as const) {
  it(
    '本机复测材料与引文 · ' + name,
    async () => {
      const snapshot: Snapshot = {
        issue: {
          repo: 'sample/synthetic-notes',
          number: 10,
          title: name,
          body,
          type: 'Bug',
          author: 'reporter',
          state: 'open',
          locked: false,
          labels: [],
          count: comments.length,
          created: at,
          updated: at,
        },
        comments: comments.map((text, i) => ({
          id: i + 1,
          body: text,
          role: i ? 'author' : 'member',
          author: i ? 'reporter' : 'member',
          created: at,
          updated: at,
        })),
        complete: true,
      }
      const data = inputFor(analyze(snapshot, []), 'en')
      const response = await organize(
        data,
        process.env.ISSUELENS_MODEL || 'qwen3-vl:8b',
        new AbortController().signal,
      )
      console.log(name, JSON.stringify(response))
      expect(response.draft).toBe('')
      expect(response.points.flatMap((p) => p.evidenceIds)).toContain(comments.length ? 'c2' : 'issue')
      if (!comments.length) {
        const combined = [response.summary, ...response.points.map((p) => p.text)].join(' ')
        expect(combined).toMatch(/蓝|blue/i)
        expect(combined).toMatch(/红|red/i)
      }
    },
    50000,
  )
}
