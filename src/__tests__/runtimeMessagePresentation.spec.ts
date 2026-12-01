import { describe, expect, it } from 'vitest'

import {
  CAMERA_ERROR_TRANSLATION_KEYS,
  COUNTING_LINE_MESSAGE_TRANSLATION_KEYS,
  POSE_ERROR_TRANSLATION_KEYS,
  getCameraErrorTranslationKey,
  getCountingLineMessageTranslationKey,
  getPoseErrorTranslationKey,
} from '@/presentation/runtimeMessagePresentation'
import type { CameraErrorCode } from '@/types/camera'
import type { PoseDetectorErrorCode } from '@/types/pose'
import { createTestI18n } from './testI18n'

describe('runtime message presentation', () => {
  it.each([
    ['unsupported', 'このブラウザではCamera機能を利用できません。'],
    ['insecure-context', 'Cameraを利用するにはHTTPSまたはlocalhostでページを開いてください。'],
    [
      'permission-denied',
      'Cameraの使用が許可されていません。ブラウザのサイト設定を確認してください。',
    ],
    ['device-not-found', '利用可能なCameraが見つかりません。'],
    ['device-busy', 'Cameraがほかのアプリやタブで使用されている可能性があります。'],
    ['constraint-failed', '選択した条件でCameraを開始できませんでした。'],
    ['device-disconnected', '使用中のCameraが切断されました。'],
    ['unknown', 'Cameraの開始中に予期しないエラーが発生しました。'],
  ] satisfies ReadonlyArray<readonly [CameraErrorCode, string]>)(
    'maps Camera code %s to the existing Japanese presentation',
    (code, expected) => {
      const i18n = createTestI18n('ja')
      expect(i18n.global.t(getCameraErrorTranslationKey(code))).toBe(expected)
    },
  )

  it.each([
    ['backend-unavailable', 'この端末では人物検出用のWebGLを初期化できませんでした。'],
    ['model-load-failed', '人物検出モデルを読み込めませんでした。通信状態を確認してください。'],
    [
      'inference-failed',
      '人物検出が停止しました。カメラを停止してから、もう一度開始してください。',
    ],
  ] satisfies ReadonlyArray<readonly [PoseDetectorErrorCode, string]>)(
    'maps Pose code %s to the existing Japanese presentation',
    (code, expected) => {
      const i18n = createTestI18n('ja')
      expect(i18n.global.t(getPoseErrorTranslationKey(code))).toBe(expected)
    },
  )

  it('maps Counting Line codes to the existing Japanese presentation', () => {
    const i18n = createTestI18n('ja')
    expect(i18n.global.t(getCountingLineMessageTranslationKey('line-too-short'))).toBe(
      '線が短すぎます。もう少し長く引いてください',
    )
    expect(i18n.global.t(getCountingLineMessageTranslationKey('display-size-changed'))).toBe(
      '表示サイズが変わりました。もう一度線を引いてください',
    )
  })

  it('renders the same runtime codes in English through the active catalog', () => {
    const i18n = createTestI18n('en')

    expect(i18n.global.t(getCameraErrorTranslationKey('permission-denied'))).toBe(
      "Camera access was not allowed. Check this site's browser settings.",
    )
    expect(i18n.global.t(getPoseErrorTranslationKey('inference-failed'))).toBe(
      'Person detection stopped. Stop the camera and start it again.',
    )
    expect(i18n.global.t(getCountingLineMessageTranslationKey('line-too-short'))).toBe(
      'The line is too short. Draw a longer line.',
    )
  })

  it('maps every runtime code to translation keys present in both catalogs', () => {
    const jaI18n = createTestI18n('ja')
    const enI18n = createTestI18n('en')
    const translationKeys = [
      ...Object.values(CAMERA_ERROR_TRANSLATION_KEYS),
      ...Object.values(POSE_ERROR_TRANSLATION_KEYS),
      ...Object.values(COUNTING_LINE_MESSAGE_TRANSLATION_KEYS),
    ]

    for (const key of translationKeys) {
      expect(jaI18n.global.te(key, 'ja')).toBe(true)
      expect(enI18n.global.te(key, 'en')).toBe(true)
    }
  })
})
