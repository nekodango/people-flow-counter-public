export type VideoSource =
  | {
      readonly kind: 'camera'
      readonly stream: MediaStream | null
    }
  | {
      readonly kind: 'demo'
      readonly src: string
    }

export type DemoPlaybackStatus = 'idle' | 'loading' | 'ready' | 'playing' | 'error'

export type DemoVideoErrorCode = 'load-failed' | 'decode-failed' | 'playback-failed'

export interface DemoVideoError {
  readonly code: DemoVideoErrorCode
}
