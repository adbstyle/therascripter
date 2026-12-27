import { execSync } from 'child_process'
import { release, totalmem } from 'os'

export interface SystemInfo {
  osVersion: string
  chip: string
  totalMemoryGB: number
}

function getChipName(): string {
  try {
    return execSync('sysctl -n machdep.cpu.brand_string', {
      encoding: 'utf-8',
      timeout: 3000
    }).trim()
  } catch {
    return 'Unbekannt'
  }
}

function getMacOSVersion(): string {
  try {
    return execSync('sw_vers -productVersion', {
      encoding: 'utf-8',
      timeout: 3000
    }).trim()
  } catch {
    return `Darwin ${release()}`
  }
}

let cached: SystemInfo | null = null

/** macOS-Version, Chip und Arbeitsspeicher — ändern sich nicht, solange die App läuft. */
export function getSystemInfo(): SystemInfo {
  cached ??= {
    osVersion: getMacOSVersion(),
    chip: getChipName(),
    totalMemoryGB: Math.round(totalmem() / (1024 * 1024 * 1024))
  }
  return cached
}
