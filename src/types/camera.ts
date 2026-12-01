export type CameraFacingMode = 'user' | 'environment'

export type CameraStatus = 'idle' | 'requesting' | 'active' | 'switching' | 'stopped' | 'error'

export type CameraErrorCode =
  | 'unsupported'
  | 'insecure-context'
  | 'permission-denied'
  | 'device-not-found'
  | 'device-busy'
  | 'constraint-failed'
  | 'device-disconnected'
  | 'unknown'

export interface CameraError {
  readonly code: CameraErrorCode
}

export interface CameraDevice {
  deviceId: string
  label: string
}
