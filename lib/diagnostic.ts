// Bare English words can also start with E (EDITOR, EXPORT, ERROR).
// Only known system/package errors qualify without a structured prefix.
const errors = new Set(
  (
    'EACCES EADDRINUSE EADDRNOTAVAIL EAFNOSUPPORT EAGAIN EALREADY EBADF EBUSY ECANCELED ' +
    'ECONNABORTED ECONNREFUSED ECONNRESET EEXIST EFAULT EFBIG EHOSTUNREACH EINTR EINVAL ' +
    'EIO EISDIR ELOOP EMFILE EMSGSIZE ENAMETOOLONG ENETDOWN ENETUNREACH ENFILE ENOBUFS ' +
    'ENODEV ENOENT ENOMEM ENOSPC ENOSYS ENOTCONN ENOTDIR ENOTEMPTY ENOTFOUND ENOTSUP ' +
    'EOVERFLOW EPERM EPIPE EPROTO EROFS ETIMEDOUT ETXTBSY EWOULDBLOCK EXDEV ' +
    'EBADENGINE EINTEGRITY ENOTARGET ERESOLVE ESOCKETTIMEDOUT'
  ).split(' '),
)

export function errorCode(line: string) {
  const codes = /\b(?:E[A-Z]{2,24}|(?:ERR|E|EAI|[A-Z]{2,12}_ERR)_[A-Z0-9_]{2,26}|(?:TS|CS|NG|E)\d{3,5})\b/g
  for (const code of line.matchAll(codes)) {
    if (/^[A-Z]+$/.test(code[0]) && !errors.has(code[0])) continue
    return code
  }
}
