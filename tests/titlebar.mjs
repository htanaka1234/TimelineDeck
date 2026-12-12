// Approach the title bar from inside the column, below the window's toolbar trigger.
export async function showTitleBar(column) {
  await column.scrollIntoViewIfNeeded()
  await column.hover({ position: { x: 65, y: 22 } })
  await column.locator('.col-head').waitFor()
  await column
    .page()
    .waitForFunction(
      (el) => getComputedStyle(el).opacity === '1',
      await column.locator('.col-head').elementHandle(),
    )
}
