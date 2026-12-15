import { it, expect } from 'vitest'
import { analyze } from '../../lib/triage'
import { inputFor, organize } from '../../lib/ai'
import { scenarios } from '../../lib/examples'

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
