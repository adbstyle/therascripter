import Darwin
import Foundation
#if canImport(MachO)
import MachO // _NSGetExecutablePath
#endif

/// Alles, was sich aus dem Ort des eigenen Programms ergibt.
enum Paths {
    static func executable() -> String? {
        var size: UInt32 = 0
        _ = _NSGetExecutablePath(nil, &size)
        var buffer = [CChar](repeating: 0, count: Int(size))
        guard _NSGetExecutablePath(&buffer, &size) == 0,
              let resolved = realpath(buffer, nil)
        else { return nil }
        defer { free(resolved) }
        return String(cString: resolved)
    }

    static func toolsFile(for executable: String) -> String {
        (executable as NSString).deletingLastPathComponent + "/tools.json"
    }

    /// `…/Therascript.app/Contents/Resources/mcp/therascript-mcp` → `…/Therascript.app`.
    /// nil ausserhalb eines Bundles (Entwicklung).
    static func bundle(containing executable: String) -> String? {
        let folder = (executable as NSString).deletingLastPathComponent
        let resources = (folder as NSString).deletingLastPathComponent
        let contents = (resources as NSString).deletingLastPathComponent
        let bundle = (contents as NSString).deletingLastPathComponent
        guard (resources as NSString).lastPathComponent == "Resources",
              (contents as NSString).lastPathComponent == "Contents",
              bundle.hasSuffix(".app")
        else { return nil }
        return bundle
    }

    static func version(bundle: String?) -> String {
        guard let bundle,
              let data = FileManager.default.contents(atPath: bundle + "/Contents/Info.plist"),
              let plist = try? PropertyListSerialization.propertyList(
                  from: data, options: [], format: nil) as? [String: Any],
              let version = plist["CFBundleShortVersionString"] as? String
        else { return "dev" }
        return version
    }
}
