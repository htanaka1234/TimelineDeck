import { useEffect, useRef, useState } from 'react'
import { Plus, RotateCcw, X } from 'lucide-react'
import {
  assignShortcut,
  comboLabel,
  defaultShortcuts,
  keyCombo,
  maxShortcutKeys,
  shortcutKeys,
  shortcutOwners,
  shortcutProblem,
  type ShortcutAction,
  type Shortcuts,
} from '@timelinedeck/core/shortcuts'
import { IconButton, useText } from './controls'

// The key being replaced, or an empty string for an additional one.
type Recording = { action: ShortcutAction; old: string; problem?: string }
type Conflict = { action: ShortcutAction; keys: string[]; owners: ShortcutAction[] }

function KeyRecorder({ finish, press }: { finish: () => void; press: (e: KeyboardEvent) => void }) {
  const t = useText()
  const button = useRef<HTMLButtonElement>(null)
  useEffect(() => button.current?.focus(), [])
  return (
    <button
      ref={button}
      className="chip on key-recorder"
      onBlur={finish}
      onKeyDown={(e) => {
        // Keep the window's own shortcuts, such as Esc, from running.
        e.preventDefault()
        e.stopPropagation()
        if (e.key === 'Escape') finish()
        else press(e.nativeEvent)
      }}
      onKeyUp={(e) => e.preventDefault()}
    >
      {t('キーを押してください（Esc で中止）', 'Press a key (Esc to cancel)')}
    </button>
  )
}

export function ShortcutSettings({
  shortcuts,
  save,
}: {
  shortcuts?: Shortcuts
  save: (shortcuts: Shortcuts) => void
}) {
  const t = useText()
  const [recording, record] = useState<Recording>()
  const [conflict, setConflict] = useState<Conflict>()
  const groups: [string, [ShortcutAction, string][]][] = [
    [
      t('アプリ', 'App'),
      [
        ['compose', t('投稿画面を開く', 'Compose')],
        ['search', t('検索欄に移動（文字入力中も使える）', 'Focus search box (works while typing)')],
        ['find', t('検索欄に移動（文字入力中を除く）', 'Focus search box (when not typing)')],
        ['sidebar', t('サイドバーの表示を切り替え', 'Toggle sidebar')],
        ['toolbar', t('操作バーを表示して投稿ボタンに移動', 'Reveal toolbar and focus Compose')],
        ['fullscreen', t('全画面表示を切り替え', 'Toggle fullscreen')],
        ['help', t('ショートカットキーの設定を開く', 'Open shortcut settings')],
        ['quit', t('TimelineDeck を終了', 'Quit TimelineDeck')],
      ],
    ],
    [
      t('タイル', 'Tiles'),
      [
        ['left', t('前のタイルを選択', 'Select previous tile')],
        ['right', t('次のタイルを選択', 'Select next tile')],
        ['firstTile', t('最初のタイルを選択', 'Select first tile')],
        ['lastTile', t('最後のタイルを選択', 'Select last tile')],
        ['moveLeft', t('タイルを前に移動', 'Move tile back')],
        ['moveRight', t('タイルを次に移動', 'Move tile forward')],
        ['reload', t('再読み込み', 'Reload')],
        ['back', t('戻る', 'Go back')],
      ],
    ],
    [
      t('タイムラインとポスト', 'Timeline and posts'),
      [
        ['top', t('先頭へ移動', 'Go to top')],
        ['bottom', t('末尾へ移動', 'Go to bottom')],
        ['newerHead', t('次の先頭位置へ移動（新しい投稿）', 'Jump to a newer timeline start')],
        ['olderHead', t('前の先頭位置へ移動（古い投稿）', 'Jump to an older timeline start')],
        ['previous', t('前のポストを選択', 'Select previous post')],
        ['next', t('次のポストを選択', 'Select next post')],
        ['like', t('選択したポストにいいね', 'Like selected post')],
        ['repost', t('選択したポストをリポスト', 'Repost selected post')],
        ['bookmark', t('選択したポストをブックマーク', 'Bookmark selected post')],
      ],
    ],
    [
      t('投稿画面', 'Composer'),
      [
        ['submit', t('投稿する', 'Send post')],
        ['nextProfile', t('次の投稿アカウントに切り替え', 'Next posting account')],
        ['previousProfile', t('前の投稿アカウントに切り替え', 'Previous posting account')],
      ],
    ],
  ]
  const fixed = [
    ['Ctrl', t('押している間、タイル番号を表示', 'Show tile numbers while held')],
    ['Ctrl + 1–9', t('番号でタイルを選択', 'Select a tile by number')],
    [t('Shift + マウスホイール', 'Shift + Wheel'), t('横スクロール', 'Scroll horizontally')],
    ['Esc', t('閉じる', 'Close')],
  ]
  const labels = Object.fromEntries(groups.flatMap(([, rows]) => rows)) as Record<ShortcutAction, string>

  function assign(action: ShortcutAction, keys: string[]) {
    record(undefined)
    const owners = shortcutOwners(action, keys, shortcuts)
    if (owners.length) return setConflict({ action, keys, owners })
    setConflict(undefined)
    save(assignShortcut(action, keys, shortcuts))
  }
  function start(action: ShortcutAction, old = '') {
    setConflict(undefined)
    record({ action, old })
  }
  function press({ action, old }: Recording, e: KeyboardEvent) {
    // Wait for the key that goes with a modifier, and ignore keys taken by an input method.
    if (e.isComposing || /^(?:Control|Shift|Alt|AltGraph|Meta|CapsLock|Process|Dead|Unidentified)$/.test(e.key))
      return
    const combo = keyCombo(e)
    const problem = combo ? shortcutProblem(action, combo) : 'reserved'
    if (problem)
      return record({
        action,
        old,
        problem:
          problem === 'command'
            ? t(
                'この操作には Ctrl と文字などの組み合わせか、F1〜F24 を使ってください。',
                'Use Ctrl with a key such as a letter, or F1–F24, for this action.',
              )
            : t(
                'このキーは割り当てられません。Alt との組み合わせや、文字の編集などに使うキーは対象外です。',
                'This key cannot be assigned. Alt combinations and keys used for editing are not available.',
              ),
      })
    const keys = shortcutKeys(action, shortcuts)
    if (keys.includes(combo)) return record(undefined)
    assign(action, old ? keys.map((key) => (key === old ? combo : key)) : [...keys, combo])
  }

  return (
    <>
      <div className="row start">
        <p className="hint grow">
          {t(
            '割り当てたキーをクリックすると変更できます。＋で追加し、×で外します。変更は全デッキにすぐ反映されます。',
            'Click a key to change it. Use + to add one and × to remove it. Changes apply to every deck immediately.',
          )}
        </p>
        <button
          className="secondary"
          disabled={!Object.keys(shortcuts ?? {}).length}
          onClick={() => {
            record(undefined)
            setConflict(undefined)
            save({})
          }}
        >
          {t('すべて初期値に戻す', 'Reset all')}
        </button>
      </div>
      {groups.map(([title, rows]) => (
        <section key={title}>
          <h3>{title}</h3>
          {rows.map(([action, label]) => {
            const keys = shortcutKeys(action, shortcuts)
            const active = recording?.action === action ? recording : undefined
            const recorder = active && (
              <KeyRecorder finish={() => record(undefined)} press={(e) => press(active, e)} />
            )
            return (
              <div className="shortcut" key={action} data-action={action} role="group" aria-label={label}>
                <div className="line">
                  <span>{label}</span>
                  <div className="shortcut-keys">
                    {keys.map((key) =>
                      active?.old === key ? (
                        <span key={key}>{recorder}</span>
                      ) : (
                        <span className="shortcut-key" key={key}>
                          <button
                            className="chip"
                            title={t('キーを変更', 'Change key')}
                            onClick={() => start(action, key)}
                          >
                            {comboLabel(key)}
                          </button>
                          <IconButton
                            icon={X}
                            size={13}
                            label={t(`${comboLabel(key)} を外す`, `Remove ${comboLabel(key)}`)}
                            onClick={() =>
                              assign(
                                action,
                                keys.filter((k) => k !== key),
                              )
                            }
                          />
                        </span>
                      ),
                    )}
                    {!keys.length && !active && <small>{t('なし', 'None')}</small>}
                    {active && !active.old && recorder}
                    {!active && keys.length < maxShortcutKeys && (
                      <IconButton
                        icon={Plus}
                        size={15}
                        label={t('キーを追加', 'Add key')}
                        onClick={() => start(action)}
                      />
                    )}
                    {shortcuts?.[action] && !active && (
                      <IconButton
                        icon={RotateCcw}
                        size={14}
                        label={t('初期値に戻す', 'Reset')}
                        onClick={() => assign(action, defaultShortcuts[action])}
                      />
                    )}
                  </div>
                </div>
                {active?.problem && (
                  <p className="shortcut-note" role="alert">
                    {active.problem}
                  </p>
                )}
                {conflict?.action === action && (
                  <div className="shortcut-note row" role="alert">
                    <span className="grow">
                      {t(
                        `${conflict.owners.map((owner) => `「${labels[owner]}」`).join('')}で使用中です。こちらに割り当てると、元の操作から外れます。`,
                        `Used by ${conflict.owners.map((owner) => `“${labels[owner]}”`).join(', ')}. Assigning it here removes it there.`,
                      )}
                    </span>
                    <button className="secondary" onClick={() => setConflict(undefined)}>
                      {t('キャンセル', 'Cancel')}
                    </button>
                    <button
                      className="primary"
                      onClick={() => {
                        setConflict(undefined)
                        save(assignShortcut(action, conflict.keys, shortcuts))
                      }}
                    >
                      {t('割り当てる', 'Assign')}
                    </button>
                  </div>
                )}
              </div>
            )
          })}
        </section>
      ))}
      <h3>{t('変更できない操作', 'Fixed controls')}</h3>
      {fixed.map(([key, label]) => (
        <div className="line" key={key}>
          {label}
          <kbd>{key}</kbd>
        </div>
      ))}
      <p className="hint">
        {t(
          'タイルの上端にマウスを少し置くと、上のバーが現れます。そのバーをつかんで別のタイルの上半分・下半分に重ねると縦に並べられ、左右の端に置くと横の別列になります。ウィンドウの外へ出すと別のデッキへ移したり新しいデッキを作れます。',
          'Hover near the top of a tile to show its title bar. Drag the bar onto the upper or lower half of a tile to stack them, or to a side edge for a separate column. Drag outside the window to move the tile to another deck or start a new deck.',
        )}
      </p>
    </>
  )
}
