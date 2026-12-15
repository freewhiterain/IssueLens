// Queries contain only plain search words (and generated phrase quotes).
// A quoted log line is useful here, unlike quoted conversational text.
const stop = new Set(
  (
    'a an the and or not is are was were be has been have does do by for if in into from of ' +
    'at to on with after before when this that my your our using use users add allow option ' +
    'support bug report feature request feat proposal question help need please how can should ' +
    'could would want sometimes error warning fails failure failed broken problem issue fix ' +
    'works working does true false no response undefined null expected actual steps reproduce ' +
    'reproduction describe system info logs version example template new'
  ).split(' '),
)

export function clean(input: string): string {
  return input
    .slice(0, 65536)
    .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
    .replace(/(?:^|\s)(?:authorization|bearer|password|token|secret|api[_-]?key)\b[^\n\r]*/gi, ' ')
    .replace(/\S+/g, (part) => (/[/\\@]|^www\./i.test(part) ? ' ' : part))
    .replace(/\b(?:gh[pousr]_|github_pat_|sk-|AKIA)[\w-]+|\b[\da-f]{10,}\b|\b[\w-]{33,}\b/gi, ' ')
}

export function words(text: string): string[] {
  const tokens = clean(text).match(/[a-z][a-z\d_-]*|[\p{Script=Han}]+/giu) ?? []
  return Array.from(
    new Set(
      tokens.filter(
        (word) =>
          word.length >= 2 && word.length <= 32 && !stop.has(word.toLowerCase()) && !/\d{5}/.test(word),
      ),
    ),
  )
}

export function similarity(a: string, b: string): number {
  function terms(text: string) {
    return new Set(
      words(text.toLowerCase()).flatMap((word) =>
        /^[\p{Script=Han}]{3,}$/u.test(word)
          ? Array.from({ length: word.length - 1 }, (_, i) => word.slice(i, i + 2))
          : [word],
      ),
    )
  }
  const left = terms(a),
    right = terms(b)
  if (Math.min(left.size, right.size) < 2) return 0
  let overlap = 0
  for (const term of left) if (right.has(term)) overlap++
  return overlap / (left.size + right.size - overlap)
}

export type Score = { score: number; strong: boolean; matches: string[]; differences: string[] }
