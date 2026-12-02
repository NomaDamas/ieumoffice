export function applyAndroidConfig(genRoot?: string): {
  applied: boolean
  manifestPath?: string
  reason?: string
  v2Test?: boolean
}

export function isV2TestAppEnabled(env?: Record<string, string | undefined>): boolean

export function applyIosConfig(genRoot?: string): {
  applied: boolean
  plistPath?: string
  entitlementsOut?: string
  reason?: string
}
