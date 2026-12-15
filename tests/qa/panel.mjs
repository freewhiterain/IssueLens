// Run against a production build. Synthetic fixtures only, no GitHub account or real clipboard.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'

const out = 'test-results/panel'
await mkdir(out, { recursive: true })
const path = resolve('.output/chrome-mv3')
const ctx = await chromium.launchPersistentContext('', {
  channel: 'chromium',
  headless: true,
  executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
  locale: 'zh-CN',
  viewport: { width: 360, height: 900 },
  args: ['--disable-extensions-except=' + path, '--load-extension=' + path],
})
const reports = []
const dataBase = 'https://github.com/sample/editor/'
const reportUrl = dataBase + 'issues/301'
const short = '### Describe the bug\nSaving the document fails.'
const steps = short + '\n### Steps to reproduce\nClick Save.'
const form = {
  name: 'bug.yml',
  path: '.github/ISSUE_TEMPLATE/bug.yml',
  size: 300,
  type: 'file',
  sha: 'abc',
  html_url: dataBase + 'blob/main/.github/ISSUE_TEMPLATE/bug.yml',
}
const yaml = [
  'name: Bug',
  'body:',
  ...['Describe the bug', 'Steps to reproduce', 'Version'].flatMap((name) => [
    '  - type: textarea',
    '    attributes: {label: ' + name + '}',
    '    validations: {required: true}',
  ]),
].join('\n')

const state = {}
const external = []
const aiUrl = 'http://127.0.0.1:11434/api/generate'
const revised = 'Could you send a minimal reproduction and the steps to trigger the save failure?'
async function openAssistant(p, draft) {
  await p.evaluate(() => {
    chrome.permissions.request = async ({ origins }) =>
      origins?.length === 1 && origins[0] === 'http://127.0.0.1/*'
  })
  const requests = []
  await p.route(aiUrl, (route) => {
    requests.push(route.request().postData())
    const response = JSON.stringify({
      summary: '保存文档失败。',
      points: [{ text: '报告未提供复现步骤。', evidenceIds: ['issue'] }],
      draft,
    })
    return route.fulfill({ json: { done: true, done_reason: 'stop', response } })
  })
  await p.locator('summary').filter({ hasText: '用本机 AI 整理' }).click()
  await p.getByRole('button', { name: '用 AI 整理', exact: true }).click()
  await p.getByText('AI 整理 · 需核对', { exact: true }).waitFor()
  assert.equal(requests.length, 1)
  return requests[0]
}

function discussion(count, thanks = false) {
  const created = '2026-02-01T01:00:00Z'
  return Array.from({ length: count }, (_, index) => {
    const id = index + 1
    const member = id === 1
    const author = id === count
    return {
      id,
      html_url: reportUrl + '#issuecomment-' + id,
      user: {
        id: author ? 2 : member ? 3 : 4,
        login: author ? 'reporter' : member ? 'maintainer' : 'reader',
        type: 'User',
      },
      author_association: member ? 'MEMBER' : 'NONE',
      created_at: created,
      updated_at: created,
      body: member
        ? 'Could you provide a minimal reproduction?'
        : author
          ? (thanks ? 'Thanks!\n\n' : '') + 'https://github.com/sample/save-demo'
          : 'The preview sometimes goes blank after saving. '.repeat(25),
    }
  })
}
await ctx.route(/^https?:/, async (route) => {
  const request = route.request()
  const url = new URL(request.url())
  if (url.origin !== 'https://api.github.com' || request.method() !== 'GET') {
    external.push(url.origin)
    return route.abort()
  }
  const reply = (json) => route.fulfill({ json })
  if (url.pathname.endsWith('/contents/.github/ISSUE_TEMPLATE')) return reply([form])
  if (url.pathname.endsWith('/ISSUE_TEMPLATE/bug.yml'))
    return reply({ ...form, encoding: 'base64', content: Buffer.from(yaml).toString('base64') })
  if (url.pathname === '/search/issues') {
    state.searches++
    return reply({ items: state.matches, incomplete_results: false, total_count: state.matches.length })
  }
  if (url.pathname.endsWith('/issues/301/comments')) {
    const page = Number(url.searchParams.get('page') || '1')
    const last = Math.ceil(state.comments.length / 100)
    const link =
      '<https://api.github.com/repos/sample/editor/issues/301/comments?per_page=100&page=' +
      last +
      '>; rel="last"'
    state.commentPages.push(page)
    return route.fulfill({
      json: state.comments.slice((page - 1) * 100, page * 100),
      headers: page === 1 && last > 1 ? { link } : {},
    })
  }
  if (!url.pathname.endsWith('/issues/301')) return route.fulfill({ status: 404, json: {} })
  state.reads++
  if (state.status !== 200) return route.fulfill({ status: state.status, json: {} })
  return reply({
    id: 301,
    number: 301,
    title: state.title,
    body: state.body,
    user: { id: 2, login: 'reporter', type: 'User' },
    html_url: reportUrl,
    created_at: '2026-02-01T00:00:00Z',
    updated_at: state.updated,
    labels: [],
    comments: state.comments.length,
    locked: false,
    state: state.closed ? 'closed' : 'open',
    type: { name: state.kind },
  })
})

try {
  const sw = ctx.serviceWorkers()[0] ?? (await ctx.waitForEvent('serviceworker', { timeout: 8000 }))
  const id = new URL(sw.url()).host
  const url = 'chrome-extension://' + id + '/sidepanel.html'
  async function scenario(name, body, run) {
    Object.assign(state, {
      title: 'Editor fails to save',
      body,
      reads: 0,
      searches: 0,
      commentPages: [],
      comments: [],
      matches: [],
      kind: 'Bug',
      status: 200,
      updated: '2026-02-01T00:00:00Z',
      closed: false,
    })
    const p = await ctx.newPage()
    p.setDefaultTimeout(4500)
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    const button = (name) => p.getByRole('button', { name, exact: true })
    const text = p.getByLabel('可编辑草稿')
    const decision = () => p.locator('.next h2').innerText()
    const screenshot = async (label) => {
      await p.evaluate(() => window.scrollTo(0, 0))
      await p.screenshot({ path: out + '/' + label + '.png', fullPage: true })
    }
    const trace = {}
    const record = async (label) => {
      trace[label] = {
        reads: state.reads,
        searches: state.searches,
        commentPages: [...state.commentPages],
        action: await decision(),
        editor: (await text.count()) ? await text.inputValue() : null,
        copyEnabled: (await p.locator('.writing .solid:enabled').count()) > 0,
        warnings: await p.locator('.warning').allInnerTexts(),
        written: await p.evaluate(() => window.qaWritten),
      }
    }
    try {
      await p.goto(url)
      await p.evaluate(() => {
        window.qaWritten = []
        Object.defineProperty(navigator, 'clipboard', {
          value: {
            writeText: async (text) => {
              if (window.qaDeny) throw Error('Test clipboard unavailable')
              window.qaWritten.push(text)
            },
          },
        })
      })
      await p.getByLabel('公开 Issue 链接').fill(reportUrl)
      await button('分析链接').click()
      await p.getByText(/检索 1/).waitFor()
      await record('initial')
      await run({ p, button, text, decision, record, screenshot, trace })
      assert.deepEqual(errors, [])
      reports.push({ name, pass: true, trace })
    } catch (error) {
      await screenshot(name + '-failure').catch(() => {})
      reports.push({ name, pass: false, trace, error: String(error), errors })
    } finally {
      await p.close()
    }
  }
  await scenario('P01-refresh-and-classify', short, async ({ button, p, record, trace, screenshot }) => {
    state.status = 503
    await button('刷新').click()
    await p.getByText(/暂不可复制/).waitFor()
    await record('afterError')
    await screenshot('P01-blocked')
    assert.equal(trace.afterError.copyEnabled, false)
    await p.getByLabel('问题类型').selectOption('bug')
    await p
      .locator('.kind')
      .evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))))
    await record('afterType')
    if (trace.afterType.copyEnabled) await button('复制草稿').click()
    await record('final')
    assert.deepEqual(trace.final.written, [], '切换类型并未取得新数据，仍应阻止复制上次的内容')
    await p.getByText(/暂不可复制/).waitFor()
    assert.equal(await button('复制草稿').isEnabled(), false)
    await screenshot('P01-after-type-change')
  })
  await scenario('P02-template-then-refresh', steps, async ({ button, p, record, trace, screenshot }) => {
    await p.locator('summary').filter({ hasText: '报告信息' }).click()
    await button('检查仓库表单').click()
    await p.getByText(/必填项包括/).waitFor()
    await record('checked')
    assert.match(trace.checked.editor, /version/i)
    await screenshot('P02-checked')
    const search = p.waitForResponse((r) => r.url().includes('/search/issues'))
    await button('刷新').click()
    await search
    await p.getByText(/检索 1/).waitFor()
    await record('refreshed')
    assert.equal(trace.refreshed.reads, 2)
    assert.ok(
      trace.refreshed.action === trace.checked.action || trace.refreshed.warnings.some((w) => /表单/.test(w)),
      '同一份材料刷新后应继续遵守已匹配的必填项，或明确提示检查已失效',
    )
    assert.match(trace.refreshed.editor, /version/i)
    await screenshot('P02-after-refresh')
    state.body = steps + '\n### Version\n1.4.0'
    state.updated = '2026-02-02T00:00:00Z'
    await button('刷新').click()
    await p.getByRole('heading', { name: '复测清单' }).waitFor()
    assert.match(await p.getByLabel('可编辑草稿').inputValue(), /1\.4\.0/)
    state.body = 'Entirely new description with no form headings.'
    state.updated = '2026-02-03T00:00:00Z'
    await button('刷新').click()
    await p.getByText(/继续使用通用检查/).waitFor()
    assert.equal(await p.getByText(/必填项包括/).count(), 0)
  })
  await scenario('P03-draft-after-change', short, async ({ p, text, button, record, trace, screenshot }) => {
    await text.fill('Could you send your steps?')
    state.body = steps
    state.updated = '2026-02-02T00:00:00Z'
    await button('刷新').click()
    await button('保留我的编辑').waitFor()
    await p.getByText(/检索 1/).waitFor()
    await record('changed')
    assert.equal(trace.changed.copyEnabled, false)
    await screenshot('P03-review')
    await text.press('End')
    await text.press('Space')
    await record('typedSpace')
    if (trace.typedSpace.copyEnabled) await button('复制清单').click()
    await record('final')
    assert.deepEqual(trace.final.written, [], '仅输入一个空格不应将旧追问当成新复测清单复制')
    assert.equal(trace.typedSpace.copyEnabled, false)
    await button('使用新草稿').click()
    await button('复制清单').click()
    await record('accepted')
    assert.match(trace.accepted.written[0], /Click Save/)
    assert.doesNotMatch(trace.accepted.written[0], /Could you send/)
  })
  await scenario('P04-closed', short, async ({ text, button, p, record, trace }) => {
    await text.fill('Updated draft')
    state.closed = true
    state.updated = '2026-02-02T00:00:00Z'
    await button('刷新').click()
    await p.getByRole('heading', { name: '查看关闭记录' }).waitFor()
    await record('closed')
    assert.equal(trace.closed.copyEnabled, false)
    assert.equal(trace.closed.editor, 'Updated draft')
  })
  await scenario('P05-clipboard', short, async ({ text, p, button }) => {
    await p.evaluate(() => {
      window.qaDeny = true
    })
    await button('复制草稿').click()
    await p.getByText(/手动复制/).waitFor()
    assert(await text.evaluate((t) => t.selectionStart === 0 && t.selectionEnd === t.value.length))
  })
  await scenario('P06-retry-after-error', short, async ({ text, p, button, record, trace }) => {
    await text.fill('Keep my draft')
    state.status = 404
    await button('刷新').click()
    await p.getByText(/暂不可复制/).waitFor()
    state.status = 200
    const response = p.waitForResponse((r) => r.url().includes('/search/issues'))
    await button('重新读取').click()
    await response
    await button('复制草稿').click()
    await record('retry')
    assert.deepEqual(trace.retry.written, ['Keep my draft'])
    assert.equal(trace.retry.reads, 3)
  })
  await scenario('P07-narrow-long-text', short, async ({ p, button }) => {
    state.title = 'Long title ' + 'Module'.repeat(38)
    state.body = steps + '\n### Actual behavior\n' + 'X'.repeat(1024)
    await p.setViewportSize({ width: 320, height: 600 })
    await button('刷新').click()
    await p.getByText(/^Long title/).waitFor()
    await p.locator('summary').filter({ hasText: '报告信息' }).click()
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  })
  await scenario('P08-offline-replay', short, async ({ p, button }) => {
    const before = [state.reads, state.searches]
    await button('历史回放').click()
    await p.getByLabel('历史案例').selectOption('desktop-pin')
    await button('换一种搜法').click()
    await p.getByText('优先核对 #8183').waitFor()
    assert.deepEqual([state.reads, state.searches], before)
    assert.deepEqual(external, [])
  })
  await scenario('P09-thanks-and-link', short, async ({ p, button, record, trace, screenshot }) => {
    state.comments = discussion(2, true)
    state.updated = '2026-02-02T00:00:00Z'
    await button('刷新').click()
    await p.getByText(/已读 2\/2/).waitFor()
    await p.locator('summary').filter({ hasText: '报告信息' }).click()
    await p.getByText('https://github.com/sample/save-demo', { exact: true }).waitFor()
    await record('updated')
    assert.notEqual(trace.updated.action, '等待作者补充', '已识别复现链接，不应继续等待')
    assert.equal(trace.updated.action, '用补充材料复测')
    assert(await p.locator('.trail a[href$="#issuecomment-2"]').count())
    assert.match(trace.updated.editor, /reproduction/i)
    assert.doesNotMatch(trace.updated.editor, /https?:\/\//)
    await screenshot('P09-replied')
  })
  await scenario('P10-opposite-intent', short, async ({ p, button, record, trace }) => {
    state.title = 'Export comments as JSON'
    state.kind = 'Feature'
    state.body = '### Proposed solution\nEnable JSON export for all comments.'
    state.updated = '2026-02-02T00:00:00Z'
    state.matches = [
      {
        id: 24,
        number: 24,
        title: 'Do not export comments as JSON',
        body: 'Disable JSON export for all comments.',
        user: { id: 7, login: 'prior', type: 'User' },
        html_url: dataBase + 'issues/24',
        created_at: '2025-01-01T00:00:00Z',
        updated_at: '2025-01-01T00:00:00Z',
        labels: [],
        comments: 0,
        locked: false,
        state: 'open',
        type: { name: 'Feature' },
      },
    ]
    await button('刷新').click()
    await p.getByText(/检索 1 · 已读 1\/1/).waitFor()
    await record('updated')
    assert.equal(trace.updated.action, '评估功能提案', '语义相反的提案不应优先关联')
    assert.equal(await button('确认关联并起草').count(), 0)
  })
  for (const n of [200, 201]) {
    await scenario(
      n === 200 ? 'P11-complete-200' : 'P12-partial-201',
      short,
      async ({ p, button, record, trace }) => {
        state.comments = discussion(n)
        state.updated = '2026-02-02T00:00:00Z'
        const start = performance.now()
        await button('刷新').click()
        await p.getByText(n === 200 ? /已读 200\/200/ : /已读 101\/201/).waitFor()
        await record('updated')
        trace.updated.ms = Math.round(performance.now() - start)
        assert.deepEqual(trace.updated.commentPages, n === 200 ? [1, 2] : [1, 3])
        if (n === 200) {
          assert.equal(trace.updated.action, '用补充材料复测')
          assert(await p.locator('.trail a[href$="#issuecomment-200"]').count())
        } else {
          assert.equal(trace.updated.action, '先核对未读内容')
          assert.equal(trace.updated.editor, null)
        }
      },
    )
  }
  await scenario('P13-ai-unchanged', short, async ({ p, text, button }) => {
    await button('中文').click()
    const original = await text.inputValue()
    await openAssistant(p, original)
    assert.equal(await button('替换当前草稿').count(), 0)
    assert(await p.getByText(/与原稿一致/).isVisible())
    assert.equal(await text.inputValue(), original)
  })
  await scenario('P14-ai-keeps-edits', short, async ({ p, text, button }) => {
    const original = await text.inputValue()
    const manual = 'Manually edited reply'
    await text.fill(manual)
    const payload = await openAssistant(p, original.replaceAll(' ', '  \n '))
    assert(!payload.includes(manual))
    assert(payload.includes(original))
    assert.equal(await button('替换当前草稿').count(), 0)
    assert(await p.getByText(/与原稿一致/).isVisible())
    assert.equal(await text.inputValue(), manual)
  })
  await scenario('P15-ai-explicit-replace', short, async ({ p, text, button }) => {
    const manual = revised.replace('send a', 'send  a')
    await text.fill(manual)
    await openAssistant(p, revised)
    const replace = button('替换当前草稿')
    assert.equal(await replace.count(), 0)
    assert(await p.getByText(/与当前草稿一致/).isVisible())
    assert.equal(await text.inputValue(), manual)
    await text.fill('My own reply')
    await replace.waitFor()
    assert.equal(await text.inputValue(), 'My own reply')
    await replace.click()
    assert.equal(await text.inputValue(), revised)
    assert.equal(await replace.count(), 0)
  })
  for (const cancel of [false, true]) {
    await scenario(cancel ? 'P17-ai-cancel' : 'P16-ai-retry-failed', short, async ({ p, text, button }) => {
      await text.fill('Keep this edit')
      await openAssistant(p, revised)
      assert(await button('替换当前草稿').isVisible())
      // A cancelled request stays pending until the browser aborts it.
      await p.route(aiUrl, (route) => (cancel ? undefined : route.fulfill({ status: 503, json: {} })))
      const request = p.waitForRequest(aiUrl)
      await button('用 AI 整理').click()
      await request
      if (cancel) await button('取消整理').click()
      else await p.getByText(/HTTP 503/).waitFor()
      await button('用 AI 整理').waitFor()
      assert.equal(await button('替换当前草稿').count(), 0)
      assert.equal(await p.getByText('AI 整理 · 需核对', { exact: true }).count(), 0)
      assert.equal(await text.inputValue(), 'Keep this edit')
    })
  }
} finally {
  await ctx.close()
  await writeFile(out + '/panel.json', JSON.stringify(reports, null, 2))
}
for (const item of reports) console.log(item.pass ? 'PASS' : 'FAIL', item.name, item.error ?? '')
const failures = reports.filter((r) => !r.pass)
console.log('Browser probes:', reports.length, 'Failed:', failures.length)
if (failures.length) process.exitCode = 1
