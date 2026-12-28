const fs = require('fs')

const MH_MAGIC_64 = 0xfeedfacf
const LC_BUILD_VERSION = 0x32
const MACOS_26 = 26 << 16

/**
 * macOS 26 zeichnet Fensterknöpfe und Fensterecken nur dann in der aktuellen
 * Grösse, wenn das Programm mit dem macOS-26-SDK gebaut ist; sonst behält es die
 * kleineren von früher. Electron ist das erst ab Version 40. Bis zum Wechsel
 * trägt dieses Skript die SDK-Version im Programm nach (LC_BUILD_VERSION, was
 * auch `vtool -set-build-version` ändert). `minos` bleibt unverändert.
 *
 * Muss vor dem Signieren laufen.
 */
function useCurrentWindowStyle(binaryPath) {
  const binary = fs.readFileSync(binaryPath)
  if (binary.readUInt32LE(0) !== MH_MAGIC_64) {
    throw new Error(`${binaryPath} is not a thin 64-bit Mach-O`)
  }
  const commandCount = binary.readUInt32LE(16)
  let offset = 32
  for (let i = 0; i < commandCount; i++) {
    if (binary.readUInt32LE(offset) === LC_BUILD_VERSION) {
      const sdkOffset = offset + 16
      if (binary.readUInt32LE(sdkOffset) >= MACOS_26) return false
      binary.writeUInt32LE(MACOS_26, sdkOffset)
      fs.writeFileSync(binaryPath, binary)
      return true
    }
    offset += binary.readUInt32LE(offset + 4)
  }
  throw new Error(`${binaryPath} has no LC_BUILD_VERSION`)
}

module.exports = { useCurrentWindowStyle }
