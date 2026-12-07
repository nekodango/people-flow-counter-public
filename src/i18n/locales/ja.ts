export const ja = {
  privacy: {
    label: 'プライバシー',
    close: 'プライバシー説明を閉じる',
  },
  locale: {
    label: '言語',
    names: {
      ja: '日本語',
      en: 'English',
    },
  },
  camera: {
    heading: 'Camera',
    start: 'Camera開始',
    stop: 'Camera停止',
    controls: {
      heading: 'Camera操作',
      detectionOverlay: '検出表示',
    },
    settings: 'カメラ設定',
    select: {
      label: 'Camera選択',
      placeholder: 'Cameraを選択してください',
    },
    facing: {
      label: 'Camera方向',
      front: 'Front',
      rear: 'Rear',
    },
    action: {
      switchFront: 'Front Cameraに切り替える',
      switchRear: 'Rear Cameraに切り替える',
    },
    status: {
      idle: 'Cameraは開始されていません',
      requesting: 'Cameraの使用許可を確認しています',
      active: 'Cameraを使用中です',
      switching: 'Cameraを切り替えています',
      stopped: 'Cameraは停止しています',
      unavailable: 'Cameraを利用できません',
      notInitialized: 'Cameraはまだ初期化されていません',
    },
    error: {
      unsupported: 'このブラウザではCamera機能を利用できません。',
      insecureContext: 'Cameraを利用するにはHTTPSまたはlocalhostでページを開いてください。',
      permissionDenied:
        'Cameraの使用が許可されていません。ブラウザのサイト設定を確認してください。',
      deviceNotFound: '利用可能なCameraが見つかりません。',
      deviceBusy: 'Cameraがほかのアプリやタブで使用されている可能性があります。',
      constraintFailed: '選択した条件でCameraを開始できませんでした。',
      deviceDisconnected: '使用中のCameraが切断されました。',
      unknown: 'Cameraの開始中に予期しないエラーが発生しました。',
    },
  },
  detection: {
    status: {
      waitingForCamera: 'Cameraの開始を待っています',
      loading: 'MoveNetモデルを読み込んでいます',
      ready: '人物検出を開始する準備ができました',
      running: '人物を検出しています',
      paused: '人物検出を一時停止しています',
      unavailable: '人物検出を利用できません',
      disposed: '人物検出を終了しました',
    },
    preparation: {
      camera: 'カメラを準備しています…',
      detection: '人物検出を準備しています…',
      adjusting: '端末に合わせて調整しています…',
    },
    optimization: {
      inProgress: '人物検出を調整しています…',
      resuming: 'まもなく再開します',
    },
    error: {
      backendUnavailable: 'この端末では人物検出用のWebGLを初期化できませんでした。',
      modelLoadFailed: '人物検出モデルを読み込めませんでした。通信状態を確認してください。',
      inferenceFailed: '人物検出が停止しました。カメラを停止してから、もう一度開始してください。',
    },
  },
  counter: {
    heading: 'People Counter',
    in: 'IN',
    out: 'OUT',
    direction: 'IN方向',
    total: '通過合計',
    reset: {
      title: 'Counter Reset',
      description: 'カウントを0に戻しますか？',
      confirm: 'リセット',
    },
  },
  measurement: {
    start: '計測を開始',
    finish: '計測を終了',
    running: '計測中',
    runningLock: '計測中はカメラ・判定線・IN/OUT方向を変更できません',
    save: {
      unavailable: 'この計測は端末に保存できません。結果はこのページのメモリ内にのみ保持されます。',
      saving: '端末に保存中',
      saved: '端末に保存済み',
      failed: '端末への保存に失敗しました。',
      through: '保存できた範囲は {time} までです。',
      none: 'まだ保存できたデータはありません。',
      previous: '前回の計測：{status}',
    },
    autoFinish: {
      pageHidden: '画面が非表示になったため計測を終了しました',
      sourceLost: 'カメラ入力が停止したため計測を終了しました',
      inferenceFailed: '人物検出が停止したため計測を中断しました',
    },
    result: {
      latest: '直前の計測結果',
      incompleteCounts: '集計は中断時点までの値です。通過人数に漏れがある可能性があります。',
      startedAt: '開始',
      endedAt: '終了',
      endReason: '終了理由',
      source: '入力',
      reason: {
        userFinish: '操作による終了',
        sourceLost: 'カメラ入力停止',
        sourceEnded: '入力終了',
        pageHidden: '画面非表示',
        inferenceFailed: '推論エラーによる中断',
      },
      sourceKind: {
        camera: 'カメラ',
        demo: 'デモ',
      },
    },
  },
  line: {
    heading: '判定線',
    description: '判定ポイント（足元）が判定線を越えるとカウントします。',
    edit: '判定線設定',
    reverseDirection: 'IN / OUT方向を反転',
    editing: '判定線設定中',
    pauseCounting: 'カウント一時停止中',
    preparingToPause: 'カウント停止を準備中',
    gate: {
      preparing: '準備が完了すると判定線を設定できます',
      optimizing: '人物検出の調整が完了すると判定線を設定できます',
    },
    guide: {
      draw: 'Camera映像上をドラッグして判定線を引いてください。',
      continue: 'そのまま終点までドラッグしてください',
      preview: '線を確認し、使用するかキャンセルしてください。',
      overlayDraw: '映像上をドラッグして判定線を引いてください',
      overlayPreview: '線を確認して「この線を使う」を押してください',
    },
    confirm: 'この線を使う',
    cancel: 'キャンセル',
    error: {
      tooShort: '線が短すぎます。もう少し長く引いてください',
      displaySizeChanged: '表示サイズが変わりました。もう一度線を引いてください',
    },
    accessibility: {
      editingAwaiting: '判定線設定中。映像上をドラッグして判定線を引いてください',
      editingDrawing: '判定線設定中。そのまま終点までドラッグしてください',
      editingPreview: '判定線設定中。線を確認して「この線を使う」を押してください',
      aToBIn: '判定線。AからBがIN、BからAがOUTです。',
      bToAIn: '判定線。BからAがIN、AからBがOUTです。',
    },
  },
  debug: {
    disclosure: '詳細 / Debug',
    detectedPeople: '検出人数',
    skeleton: 'Skeletonを表示',
    running: '動作中',
    stopped: '停止中',
    latest: '最新',
    noEvents: 'Eventはまだありません',
  },
  common: {
    cancel: 'キャンセル',
  },
} as const

type WidenCatalogLeaves<T> = {
  -readonly [Key in keyof T]: T[Key] extends string ? string : WidenCatalogLeaves<T[Key]>
}

export type MessageSchema = WidenCatalogLeaves<typeof ja>
