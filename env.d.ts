/// <reference types="vite/client" />

declare const __APP_VERSION__: string

declare module '*PRIVACY.md' {
  const sections: Record<'ja' | 'en', string>
  export default sections
}
