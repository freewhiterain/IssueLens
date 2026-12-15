import { readFile, mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const svg = await readFile('assets/lens.svg', 'utf8')
await mkdir('public/icon', { recursive: true })
const browser = await chromium.launch({
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  channel: 'chromium',
})
try {
  const page = await browser.newPage()
  for (const side of [16, 32, 48, 128]) {
    await page.setViewportSize({ width: side, height: side })
    await page.setContent('<style>body{margin:0}svg{width:100%;height:100%}</style>' + svg)
    await page.screenshot({ path: 'public/icon/' + side + '.png', omitBackground: true })
  }
} finally {
  await browser.close()
}
