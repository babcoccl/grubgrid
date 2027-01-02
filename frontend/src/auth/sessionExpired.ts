const KEY = 'suppergrid:session-expired'

export function markSessionExpired() {
  try {
    window.sessionStorage.setItem(KEY, '1')
  } catch {
    // The notice is optional; signing out must still happen in privacy mode.
  }
}

export function isSessionExpired() {
  try {
    return window.sessionStorage.getItem(KEY) === '1'
  } catch {
    return false
  }
}

export function clearSessionExpired() {
  try {
    window.sessionStorage.removeItem(KEY)
  } catch {
    // ignore storage failures
  }
}
