import type { CountingLineMessageCode } from '@/composables/useCountingLine'
import type { CameraErrorCode } from '@/types/camera'
import type { PoseDetectorErrorCode } from '@/types/pose'

export const CAMERA_ERROR_TRANSLATION_KEYS = {
  unsupported: 'camera.error.unsupported',
  'insecure-context': 'camera.error.insecureContext',
  'permission-denied': 'camera.error.permissionDenied',
  'device-not-found': 'camera.error.deviceNotFound',
  'device-busy': 'camera.error.deviceBusy',
  'constraint-failed': 'camera.error.constraintFailed',
  'device-disconnected': 'camera.error.deviceDisconnected',
  unknown: 'camera.error.unknown',
} as const satisfies Record<CameraErrorCode, string>

export const POSE_ERROR_TRANSLATION_KEYS = {
  'backend-unavailable': 'detection.error.backendUnavailable',
  'model-load-failed': 'detection.error.modelLoadFailed',
  'inference-failed': 'detection.error.inferenceFailed',
} as const satisfies Record<PoseDetectorErrorCode, string>

export const COUNTING_LINE_MESSAGE_TRANSLATION_KEYS = {
  'line-too-short': 'line.error.tooShort',
  'display-size-changed': 'line.error.displaySizeChanged',
} as const satisfies Record<CountingLineMessageCode, string>

type ValueOf<T> = T[keyof T]
export type RuntimeMessageTranslationKey =
  | ValueOf<typeof CAMERA_ERROR_TRANSLATION_KEYS>
  | ValueOf<typeof POSE_ERROR_TRANSLATION_KEYS>
  | ValueOf<typeof COUNTING_LINE_MESSAGE_TRANSLATION_KEYS>

export function getCameraErrorTranslationKey(code: CameraErrorCode): RuntimeMessageTranslationKey {
  return CAMERA_ERROR_TRANSLATION_KEYS[code]
}

export function getPoseErrorTranslationKey(
  code: PoseDetectorErrorCode,
): RuntimeMessageTranslationKey {
  return POSE_ERROR_TRANSLATION_KEYS[code]
}

export function getCountingLineMessageTranslationKey(
  code: CountingLineMessageCode,
): RuntimeMessageTranslationKey {
  return COUNTING_LINE_MESSAGE_TRANSLATION_KEYS[code]
}
