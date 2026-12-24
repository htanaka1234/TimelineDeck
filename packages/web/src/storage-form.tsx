import { useState } from 'react'
import { FileJson, FolderOpen, RotateCcw, X } from 'lucide-react'
import { IconButton, useText } from './controls'
import type { Info, RestorePreview, StoragePaths } from '@timelinedeck/core/model'

export function StorageForm({ info, cancel }: { info: Info; cancel: () => void }) {
  const t = useText()
  const [paths, setPaths] = useState(info.storage!)
  const [preview, setPreview] = useState<RestorePreview>()
  const [busy, setBusy] = useState(false)
  const pathError = t(
    'アプリの外にある、書き込み可能な保存先を指定してください。',
    'Choose writable folders outside the installation.',
  )
  const [error, setError] = useState(info.storageError ? pathError : '')
  function resetImport() {
    setPreview(undefined)
    setPaths(info.storage!)
    setError('')
  }
  async function selectFile(source?: 'electron') {
    const storage = window.deck.capabilities.storage!
    const result = await storage.pickSettings(source).catch(() => 'invalid' as const)
    if (!result) return
    resetImport()
    if (result === 'invalid') {
      if (source === 'electron') {
        setError(
          t(
            'Electron 版の設定を読み込めません。JSON を選択してください。',
            'Could not read Electron settings. Choose a JSON file.',
          ),
        )
        return
      }
      setError(
        t(
          'このファイルは復元できません。TimelineDeck の設定 JSON を選んでください。',
          'Choose a valid TimelineDeck settings JSON file.',
        ),
      )
      return
    }
    setPreview(result)
    setPaths(result.storage)
  }
  async function apply() {
    setBusy(true)
    try {
      if (await window.deck.capabilities.storage!.applyStorage(paths, preview?.id)) return
    } catch {}
    setBusy(false)
    setError(pathError)
  }
  function folder(key: keyof StoragePaths, label: string, detail: string) {
    const set = (value: string) => {
      setPaths((old) => ({ ...old, [key]: value }))
      setError('')
    }
    return (
      <div className="storage-field">
        <label htmlFor={key}>{label}</label>
        <div className="row">
          <input id={key} value={paths[key]} spellCheck={false} onChange={(e) => set(e.target.value)} />
          <IconButton
            icon={FolderOpen}
            label={label + t('を選択', ' · Browse')}
            onClick={async () => {
              const dir = await window.deck.capabilities.storage!.pickDirectory()
              if (dir) set(dir)
            }}
          />
          <IconButton
            icon={RotateCcw}
            label={label + t('を既定値に戻す', ' · Reset')}
            hidden={!info.data} onClick={() => set(info.data!)}
          />
        </div>
        <small>{detail}</small>
      </div>
    )
  }
  return (
    <div className="storage-form">
      <div className="storage-content">
        <div className="storage-import">
          <div className="row">
            <FileJson size={19} />
            <strong>{t('設定の復元（任意）', 'Restore settings (optional)')}</strong>
            <div className="grow" />
            <button className="secondary" onClick={() => selectFile()}>
              {t('JSON を選択', 'Choose JSON')}
            </button>
            {info.runtime.name === 'WebView2' && (
              <button className="secondary" onClick={() => selectFile('electron')}>
                {t('Electron 版から引き継ぐ', 'Import from Electron')}
              </button>
            )}
          </div>
          {preview ? (
            <div className="row">
              <strong className="path">{preview.file}</strong>
              <small>
                {preview.profiles} {t('アカウント', 'accounts')} · {preview.decks} {t('デッキ', 'decks')}
              </small>
              <IconButton icon={X} label={t('選択を解除', 'Clear selection')} onClick={resetImport} />
            </div>
          ) : (
            <small>
              {t(
                '選択しない場合は現在の設定を使います。JSON にログイン情報は含まれません。',
                'Leave blank to keep your settings. JSON backups do not include login sessions.',
              )}
            </small>
          )}
          {preview && (
            <small>
              {t(
                '既存の設定をバックアップしてから置き換えます。保存先を確認してください。',
                'Existing settings will be backed up before replacement. Review both paths below.',
              )}
            </small>
          )}
        </div>
        {folder(
          'profile',
          t('プロファイルの保存先', 'Profile folder'),
          info.runtime.name === 'WebView2'
            ? t('Air の画面用プロファイルを保存します。', 'Stores the Air interface profile.')
            : t('アプリのプロファイルと拡張機能を保存します。', 'Stores the app profile and extensions.'),
        )}
        {folder(
          'session',
          t('セッションの保存先', 'Session folder'),
          t(
            'アカウント別の Cookie、ログイン状態、キャッシュを保存します。',
            'Stores account cookies, sign-in sessions and cache.',
          ),
        )}
        <p className="hint">
          {t(
            '信頼できる専用フォルダーを選んでください。変更前のデータは移動しません。空のフォルダーでは再ログインが必要です。',
            'Choose trusted, dedicated folders. Existing data will not move. Empty folders require signing in again.',
          )}
        </p>
        <strong>{t('設定ファイル（固定）', 'Settings file (fixed)')}</strong>
        <small className="path">{info.settingsFile}</small>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </div>
      <div className="storage-actions row">
        <button className="secondary" onClick={cancel} disabled={busy}>
          {info.setup && !info.storageError ? t('あとで設定', 'Set up later') : t('キャンセル', 'Cancel')}
        </button>
        <button
          className="primary"
          onClick={apply}
          disabled={busy || !paths.profile.trim() || !paths.session.trim()}
        >
          {info.setup && !info.storageError
            ? preview
              ? t('復元して完了', 'Restore and finish')
              : t('保存して完了', 'Save and finish')
            : preview
              ? t('復元して再起動', 'Restore and restart')
              : t('保存して再起動', 'Save and restart')}
        </button>
      </div>
    </div>
  )
}
