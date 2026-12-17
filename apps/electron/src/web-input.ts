import { ipcRenderer } from 'electron'

// Electron's before-mouse-event omits modifiers, even for Shift-clicks.
function reportShift(event: MouseEvent) {
  if (event.isTrusted) ipcRenderer.send('web-shift', event.shiftKey)
}
window.addEventListener('mousedown', reportShift, true)
window.addEventListener('mouseup', reportShift, true)
