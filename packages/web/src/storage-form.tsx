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
    'アプリの本体フォルダーやドライブ直下（C:\\ など）以外で、書き込みできるフォルダーを選んでください。',
    'Choose writable folders outside the app folder and drive root (such as C:\\).',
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
            '通常版 TimelineDeck の設定を読み込めませんでした。バックアップファイルを選んでください。',
            'Could not read standard TimelineDeck settings. Choose a backup file.',
          ),
        )
        return
      }
      setError(
        t(
          'このファイルは復元できません。TimelineDeck のバックアップファイル（.json）を選んでください。',
          'Cannot restore this file. Choose a valid TimelineDeck settings backup (.json).',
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
            label={label + t('を標準に戻す', ' · Reset')}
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
            <button id="import-backup" className="secondary" onClick={() => selectFile()}>
              {t('バックアップファイルを選ぶ', 'Choose backup file')}
            </button>
            {info.runtime.name === 'WebView2' && (
              <button id="import-electron" className="secondary" onClick={() => selectFile('electron')}>
                {t('通常版から引き継ぐ', 'Import from standard version')}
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
                '選ばない場合は今の設定のまま使います。バックアップに X のログイン状態は含まれません。',
                'Leave blank to keep your settings. Backups do not include X sign-in sessions.',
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
          t('アプリデータの保存先', 'App data folder'),
          info.runtime.name === 'WebView2'
            ? t('Air の画面データやダウンロード設定を保存します。', 'Stores Air interface data and download settings.')
            : t('アプリ本体のデータと拡張機能を保存します。', 'Stores app data and extensions.'),
        )}
        {folder(
          'session',
          t('ログイン情報などの保存先', 'Sign-in data folder'),
          info.runtime.name === 'WebView2'
            ? t(
                'アカウントごとの X のログイン状態、一時データ、拡張機能を保存します。',
                'Stores per-account X sign-in data, temporary files and extensions.',
              )
            : t(
                'アカウントごとの X のログイン状態と一時データを保存します。',
                'Stores per-account X sign-in data and temporary files.',
              ),
        )}
        <p className="hint">
          {t(
            '初めて使う場合は変えずにそのまま進められます。変更しても前のフォルダーのデータは自動で移動せず、空のフォルダーでは再ログインが必要です。',
            'First-time users can keep the defaults. Changing folders does not move existing data, and empty folders require signing in again.',
          )}
        </p>
        <strong>{t('設定ファイルの場所（変更できません）', 'Settings file location (fixed)')}</strong>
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
