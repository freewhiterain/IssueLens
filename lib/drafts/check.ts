// A package and a team, or a color and an issue, can have identical spellings.
// Only treat them as literals in a checklist with explicit technical context.
const packageContext =
  /\b(?:(?:npm|pnpm|yarn|bun)[ \t]+(?:i|install|add)(?:[ \t]+(?:--?[\w-]+|@[\w.-]+\/[\w.^~@+-]+))*[ \t]+['"`]?|(?:from|import)[ \t]+['"`])$/i
const colorContext =
  /(?:\b(?:background(?:-color)?|colou?r|fill|stroke|hex)|颜色|背景色|色值)\s*(?:(?:should be|is|to|为|是|应为|[:=：])\s*)?$/i

function filterChecklist(value: string, remove: 'references' | 'literals') {
  return value.replace(/@\S+|#\d[\da-f]{2,7}\b|#\d+/gi, (token, offset: number) => {
    const before = value.slice(Math.max(0, offset - 160), offset)
    const literal = token.startsWith('@')
      ? /^@[\w.-]+\/[\w.-]+(?:@[\w.^~+-]+)?['"`]?[,;)]?$/.test(token) && packageContext.test(before)
      : [4, 5, 7, 9].includes(token.length) && colorContext.test(before)
    const kind = literal ? 'literals' : 'references'
    return remove === kind ? '' : token
  })
}

export function sanitizeChecklist(value: string) {
  return filterChecklist(value, 'references')
}

// Run both after generation and after manual changes. Never auto-post.
export function draftRisk(
  text: string,
  allowed?: number,
  purpose?: 'reply' | 'checklist',
): string | undefined {
  if (purpose === 'checklist') text = filterChecklist(text, 'literals')
  if (/\bduplicate\s+of\b|^\s*[\/\\][a-z][\w-]*/im.test(text)) return '可能触发 GitHub 判重或机器人命令'
  if (/(^|[^\w])@[\w-]+/u.test(text)) return '包含账号提及'
  if (/[a-z][\w+.-]*:\/\/|www\.|\]\s*\(|<[^>]+>/i.test(text)) return '包含外部链接或标记'
  if (/[\w-]+\/[\w.-]+#\d+/.test(text)) return '包含其他仓库的编号'
  for (const match of text.matchAll(/#(\d+)/g)) {
    if (match[1] !== String(allowed)) return '包含未确认的编号'
  }
}
