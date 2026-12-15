import { expect, it } from 'vitest'
import { parseIssue, issueUrl } from '../../lib/browser/context'

it('识别详情页，去除锚点、尾斜杠和查询参数', () => {
  const url = 'https://github.com/example-org/project.name/issues/92'
  expect(issueUrl(parseIssue(url + '/?foo=1#issuecomment-321')!)).toBe(url)
})
it.each([
  'https://github.com/x/y/issues/0',
  'https://gitlab.com/x/y/issues/2',
  'https://github.com/owner/repo/pull/93',
  'https://github.com/owner/repo/issues',
  'https://github.com/x/y/issues/10/extra',
  'https://github.com/owner/repo/issues/new',
  'http://github.com/a/b/issues/20',
  'https://github.com/a/b/issues/9999999999999999999',
  'https://github.com/u/a/../b/issues/1',
  'https://github.com:4000/a/b/issues/9',
  'https://user@github.com/a/b/issues/2',
  'https://github.com/owner/repo/issues/-1',
])('拒绝非标准公开地址 %s', (url) => {
  expect(parseIssue(url)).toBeUndefined()
})
