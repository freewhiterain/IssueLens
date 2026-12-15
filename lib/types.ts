export type Ref = { repo: string; number: number }
export type Issue = Ref & {
  title: string
  body: string
  author: string
  created: string
  updated: string
  state: 'open' | 'closed'
  reason?: string
  locked: boolean
  count: number
  labels: string[]
  type?: string
}
export type Comment = {
  id: number
  body: string
  author: string
  role: 'author' | 'member' | 'bot' | 'other'
  created: string
  updated: string
}
export type Snapshot = {
  issue: Issue
  comments: Comment[]
  complete: boolean
  warning?: string
  readAt?: number
  previousBody?: string
  template?: { url: string; required: string[] }
}
export type SearchPage = { items: Issue[]; total: number; incomplete: boolean; query: string }
export type SearchSpec = { scope: 'title' | 'body' | 'title,body'; terms: string }
export type Kind = 'bug' | 'feature' | 'question' | 'unknown'
export type Action =
  | 'review_history'
  | 'check_context'
  | 'wait_for_author'
  | 'compare_issue'
  | 'ask_for_info'
  | 'reproduce'
  | 'review_proposal'
  | 'route_question'
export type Reproduction = { example?: true; steps?: string; expected?: string; actual?: string }
export type Evidence = {
  id: string
  label: string
  excerpt: string
  url: string
  reproduction?: Reproduction
}
export type Match = {
  issue: Issue
  tier: 'compare' | 'reference'
  matches: string[]
  differences: string[]
}
export type Analysis = {
  kind: Kind
  action: Action
  summary: string
  headline: string
  reason: string
  evidence: Evidence[]
  fields: { name: string; status: 'present' | 'missing' | 'uncertain' | 'not_applicable'; detail?: string }[]
  draft?: { purpose: 'reply' | 'checklist'; zh: string; en: string }
}
export type Scenario = {
  id: string
  title: string
  note: string
  snapshot: Snapshot
  candidates: Issue[]
  more?: Issue[]
  outcome: string
}
