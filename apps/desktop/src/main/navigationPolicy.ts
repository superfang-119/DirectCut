// Copyright (c) 2026 方知微 (Fang Zhiwei) — DirectCut

export interface MainWindowNavigationOptions {
  appFileUrl: string
  devUrl?: string
}

export function isAllowedMainWindowNavigation(targetUrl: string, options: MainWindowNavigationOptions): boolean {
  try {
    const target = new URL(targetUrl)
    const app = new URL(options.appFileUrl)
    if (target.protocol === 'file:' && target.protocol === app.protocol && target.host === app.host && target.pathname === app.pathname && target.search === app.search) {
      return true
    }
    if (options.devUrl) {
      const dev = new URL(options.devUrl)
      return target.origin === dev.origin
    }
    return false
  } catch {
    return false
  }
}

export function buildProductionContentSecurityPolicy(): string {
  return "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: directstudio-media: studio-media: https://huggingface.co https://*.hf.co; font-src 'self' data:; media-src 'self' blob: data: directstudio-media: studio-media:; connect-src 'self' http://127.0.0.1:* http://localhost:* directstudio-media: studio-media:; object-src 'none'; base-uri 'self'"
}
