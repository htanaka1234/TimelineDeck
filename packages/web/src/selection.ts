export function selectedPostText(post: Element) {
  const selection = window.getSelection()
  return selection &&
    !selection.isCollapsed &&
    post.contains(selection.anchorNode) &&
    post.contains(selection.focusNode)
    ? selection.toString().trim()
    : ''
}
