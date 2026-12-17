import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

// Shared by the two QR views, including while a closed view's transaction drains.
export const qrWriteBusy = ref(false)
export const qrImportListRevision = ref(0)

export function qrError(error: unknown, fallback: string) {
  switch ((error as DOMException | null)?.name) {
    case 'QuotaExceededError':
      return 'quota'
    case 'BlockedError':
      return 'blocked'
    case 'VersionError':
      return 'version'
    case 'DataError':
      return 'invalid'
    case 'NotSupportedError':
      return (error as DOMException).message === 'Web Locks unavailable' ? 'locks' : 'unavailable'
    case 'SecurityError':
    case 'NotAllowedError':
    case 'InvalidStateError':
      return 'unavailable'
    default:
      return fallback
  }
}

export function useQrImportText() {
  return useI18n({
    useScope: 'local',
    messages: {
      ja: {
        select: 'CSV用に選択',
        selected: '選択件数',
        intervals: '合計区間数',
        intervalCount: '区間数 · {count}',
        other: '他ページ選択数',
        atCapacity: '選択件数が上限に達しました。別の計測を選ぶには、1件解除してください。',
        oneOverLimit:
          '単件の上限（{limit}区間）を超えた計測があります。該当する計測の選択を解除してください。',
        totalOverLimit: '合計区間数が上限を超えています。選択を減らしてからCSVを準備してください。',
        clear: '全解除',
        remove: '選択を解除',
        stale: '再登録された計測です。選択を解除して選び直してください。',
        end: '一括出力を終了',

        history: '保存したQR受信結果',
        source: 'QR取込',
        empty: '保存したQR受信結果はありません。',
        save: '結果を保存',
        ready: 'この受信結果はまだ保存していません。',
        saving: '保存中…',
        saved: '結果を保存しました。',
        'already-saved': '同じ結果が保存済みです。',
        'different-granularity': '同じ結果が別の集計粒度で保存済みです。',
        'different-revision': '同じ計測の別の版が保存済みです。',
        'content-conflict': '同じセッションIDで内容が異なります。転送元を確認してください。',
        'local-session': 'この端末の計測履歴に原本があります。',
        existing: '同じIDのQR受信結果があります。保存操作で内容を照合できます。',
        revision: '版',
        received: '受信日時',
        stored: '保存日時',
        savedDetail: '保存済みの詳細を開く',
        storedVersion: '保存済み：版 {revision}・{minutes}分',
        incomingVersion: '受信：版 {revision}・{minutes}分',
        migrate:
          '初回保存の前に、同じstaging環境の全タブで計測を終了し、最終保存を確認して、古いタブを閉じてください。保存形式を更新すると、v1専用の旧版は履歴を開けなくなります。以後は新版を使用してください。',
        confirm: '確認して保存',
        delete: 'QR受信結果を削除',
        ask: 'このQR受信結果を削除しますか？',
        deleted: 'QR受信結果を削除しました。',
        deletedSelection: 'QR受信結果を削除し、CSV出力の選択から1件外しました。',
        missing: 'この結果は既に削除されています。',
        changed: 'この結果は別タブで再登録されました。詳細を開き直してください。',
        quota: '保存容量が不足しています。空き容量を確保してから再試行してください。',
        blocked:
          '別タブが履歴を使用しています。計測の最終保存を確認し、古いタブを閉じて再試行してください。',
        version: 'この履歴は未対応の版です。対応する新版で開いてください。',
        invalid: '保存データを検証できません。転送元の結果を確認してください。',
        unavailable:
          '端末内の保存機能を利用できません。ブラウザのサイトデータ設定を確認してください。',
        locks: '安全に初回保存を行うにはWeb Locks対応のブラウザで開いてください。',
        saveError: '保存できませんでした。受信結果を開いたまま再試行してください。',
        deleteError: '削除できませんでした。詳細を再読み込みして確認してください。',
        readError: '保存済みの結果を読み取れませんでした。もう一度確認してください。',
      },
      en: {
        select: 'Select for CSV',
        selected: 'Selected measurements',
        intervals: 'Total intervals',
        intervalCount: 'Intervals · {count}',
        other: 'Selected on other pages',
        atCapacity: 'Selection limit reached. Deselect one measurement to select another.',
        oneOverLimit:
          'A measurement exceeds the individual limit of {limit} intervals. Deselect it to prepare CSV.',
        totalOverLimit: 'Total interval limit exceeded. Select fewer measurements to prepare CSV.',
        clear: 'Clear selection',
        remove: 'Deselect',
        stale: 'This measurement was saved again. Deselect it and select again.',
        end: 'Finish batch export',

        history: 'Saved QR results',
        source: 'QR import',
        empty: 'No QR results have been saved.',
        save: 'Save result',
        ready: 'You have not saved this received result yet.',
        saving: 'Saving…',
        saved: 'Result saved.',
        'already-saved': 'The same result is already saved.',
        'different-granularity': 'The same result is saved at another interval.',
        'different-revision': 'Another revision of this measurement is saved.',
        'content-conflict': 'The session ID matches but the contents conflict. Check the source.',
        'local-session': 'The original measurement is in this device’s measurement history.',
        existing: 'A QR result with this ID exists. Select Save result to compare it.',
        revision: 'Revision',
        received: 'Received at',
        stored: 'Saved at',
        savedDetail: 'View saved details',
        storedVersion: 'Saved: revision {revision}, {minutes} min',
        incomingVersion: 'Received: revision {revision}, {minutes} min',
        migrate:
          'Before the first save, end measurements in all tabs on this staging site, verify their final saves, and close old tabs. Saving updates the storage format. Older v1-only builds can no longer open this history. Use the updated app from now on.',
        confirm: 'Confirm and save',
        delete: 'Delete QR result',
        ask: 'Delete this QR result?',
        deleted: 'QR result deleted.',
        deletedSelection: 'QR result deleted and removed from the CSV selection.',
        missing: 'This result has already been deleted.',
        changed: 'Another tab registered this result again. Reopen its details to review it.',
        quota: 'Storage is full. Free up space and try again.',
        blocked: 'Another tab is using history. Verify its final save, close old tabs, then retry.',
        version: 'This history uses an unsupported version. Open it with a compatible updated app.',
        invalid: 'The saved data could not be verified. Check the result at the source.',
        unavailable: 'Device storage is unavailable. Check site data permissions.',
        locks: 'For safe first-time setup, open this site in a browser with Web Locks support.',
        saveError: 'Could not save. Keep the received result open and try again.',
        deleteError: 'Could not delete. Refresh the details and check again.',
        readError: 'Could not read the saved result. Try again.',
      },
    },
  }).t
}
