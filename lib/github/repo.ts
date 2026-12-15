import type { Ref } from '../types'
import { GitHubError } from './client'

export function repoPath(ref: Ref) {
  if (
    !Number.isSafeInteger(ref.number) ||
    ref.number < 1 ||
    !/^[a-z0-9][a-z0-9-]{0,38}\/(?!\.{1,2}$)[\w.-]{1,100}$/i.test(ref.repo)
  ) {
    throw new GitHubError('请检查仓库地址和 Issue 编号。')
  }
  return '/repos/' + ref.repo.split('/').map(encodeURIComponent).join('/')
}
