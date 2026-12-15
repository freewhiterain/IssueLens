import { parse } from 'yaml'
import { z } from 'zod'
import { extract } from '../triage/material'
import type { Issue, Snapshot } from '../types'
import { get, GitHubError } from './client'
import { repoPath } from './repo'

const limit = 64 * 1024
const entrySchema = z.object({
  type: z.string(),
  name: z.string(),
  path: z.string(),
  sha: z.string(),
  size: z.int().nonnegative(),
  html_url: z.string().nullable(),
})
const fileSchema = entrySchema.extend({
  encoding: z.literal('base64'),
  content: z.string().max(100_000),
  target: z.never().optional(),
  submodule_git_url: z.never().optional(),
})
const formSchema = z.object({
  body: z
    .array(
      z.object({
        type: z.string(),
        attributes: z.object({ label: z.string().max(200).optional() }).optional(),
        validations: z.object({ required: z.boolean().optional() }).optional(),
      }),
    )
    .max(150),
})

function select(entries: z.infer<typeof entrySchema>[], issue: Issue, headings: Set<string>) {
  const files = entries.filter(
    (e) =>
      e.type === 'file' &&
      e.size <= limit &&
      /^[-\w.]+\.ya?ml$/i.test(e.name) &&
      !/^config\.ya?ml$/i.test(e.name) &&
      e.path === '.github/ISSUE_TEMPLATE/' + e.name,
  )
  const context = [issue.type, ...issue.labels, issue.title, ...headings].join(' ').replaceAll('_', ' ')
  const bug = /\b(bug|regression|steps to reproduce)\b|故障|复现步骤/i.test(context)
  const feature = /\b(feature|enhancement|proposed solution)\b|功能请求|功能建议/i.test(context)
  if (bug && feature) return
  const bugName = /bug|defect/i
  const featureName = /feature|enhance/i
  // A shared "Description" heading alone must not override a conflicting issue type.
  if (files.length === 1) {
    const only = files[0]!
    if ((feature && bugName.test(only.name)) || (bug && featureName.test(only.name))) return
    return only
  }
  if (!bug && !feature) return
  const hint = bug ? bugName : featureName
  const matches = files.filter((f) => hint.test(f.name))
  return matches.length === 1 ? matches[0] : undefined
}

function normalize(name: string) {
  return name.toLowerCase().trim().replace(/\s+/g, ' ')
}

// Require concrete Markdown heading overlap, even for an unambiguous file name.
export async function loadTemplate(issue: Issue, signal: AbortSignal): Promise<Snapshot['template']> {
  const path = repoPath(issue) + '/contents/'
  const headings = new Set(extract(issue.body).headings.map(normalize))
  if (!headings.size) return
  try {
    const files = await get(path + '.github/ISSUE_TEMPLATE', { signal, seconds: 1800 }, (raw) =>
      z.array(entrySchema).parse(raw),
    )
    const chosen = select(files, issue, headings)
    if (!chosen) return
    const data = await get(path + chosen.path, { signal, revision: chosen.sha, seconds: 1800 }, (raw) => {
      const file = fileSchema.parse(raw)
      if (
        file.type !== 'file' ||
        file.size > limit ||
        file.sha !== chosen.sha ||
        file.path !== chosen.path ||
        !file.html_url?.toLowerCase().startsWith(`https://github.com/${issue.repo.toLowerCase()}/blob/`)
      )
        return null
      const decoded = Uint8Array.from(atob(file.content), (c) => c.charCodeAt(0))
      if (decoded.length > limit) return null
      const yaml = new TextDecoder('utf-8', { fatal: true }).decode(decoded)
      const form = formSchema.parse(parse(yaml, { maxAliasCount: 0, logLevel: 'error' }))
      const inputs = form.body.filter(
        (e) => ['input', 'textarea', 'dropdown'].includes(e.type) && e.attributes?.label,
      )
      return {
        url: file.html_url,
        fields: inputs.map((e) => ({
          name: e.attributes!.label!,
          required: e.validations?.required === true,
        })),
      }
    })
    if (!data) return
    const matched = data.fields.filter((f) => headings.has(normalize(f.name)))
    if (matched.length < Math.max(1, Math.ceil(data.fields.length / 2))) return
    const required = data.fields.filter((f) => f.required).map((f) => f.name)
    if (required.length) return { url: data.url, required }
  } catch (error) {
    signal.throwIfAborted()
    if (error instanceof GitHubError && error.status === 404) return
    throw error
  }
}
