/**
 * The Studio reads another folder: nothing the page holds belongs to it, so the page starts again
 * from its Workspace level. Asked for by the page that opened the folder and by the server's
 * announcement to every page, it happens once.
 */
let leaving = false

export function startAgainAtWorkspace(): void {
  if (leaving) return
  leaving = true
  window.location.assign('/workspace')
}
