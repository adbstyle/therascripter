import Darwin
import Foundation
import Security

/// Prüfmodus (--identify): fd 3 ist der von der App angenommene Socket. Meldet,
/// wie dieser Prozess, die Gegenseite und deren Eltern signiert sind. Das Urteil
/// fällt die App, hier wird nur erhoben.
enum Identify {
    private static let socketFd: Int32 = 3
    private static let anthropicRule =
        "anchor apple generic and certificate leaf[subject.OU] = \"Q6L2SF6YDW\""
    private static let maxChain = 12

    static func report() -> [String: Any] {
        // Audit-Token statt nur PID: eine PID kann inzwischen neu vergeben sein.
        // SOL_LOCAL = 0, LOCAL_PEERTOKEN = 0x006 (sys/un.h)
        var token = audit_token_t()
        var size = socklen_t(MemoryLayout<audit_token_t>.size)
        guard getsockopt(socketFd, 0, 0x006, &token, &size) == 0 else {
            return ["error": "LOCAL_PEERTOKEN: errno \(errno)"]
        }
        let peerPid = pid_t(bitPattern: token.val.5)
        let tokenData = withUnsafeBytes(of: &token) { Data($0) }

        let own = describe(getpid(), code: ownCode())
        let peer = describe(peerPid, code: guest([kSecGuestAttributeAudit: tokenData]))

        var chain: [[String: Any]] = []
        var next = pid_t(peer["ppid"] as? Int ?? 0)
        while next > 1 && chain.count < maxChain {
            let entry = describe(next, code: guest([kSecGuestAttributePid: Int(next)]))
            chain.append(entry)
            next = pid_t(entry["ppid"] as? Int ?? 0)
        }
        return ["self": own, "peer": peer, "chain": chain]
    }

    private static func ownCode() -> SecCode? {
        var code: SecCode?
        return SecCodeCopySelf([], &code) == errSecSuccess ? code : nil
    }

    private static func guest(_ attributes: [CFString: Any]) -> SecCode? {
        var code: SecCode?
        let status = SecCodeCopyGuestWithAttributes(nil, attributes as CFDictionary, [], &code)
        return status == errSecSuccess ? code : nil
    }

    private static func describe(_ pid: pid_t, code: SecCode?) -> [String: Any] {
        let before = bsdInfo(pid)
        var identifier = ""
        var team = ""
        var cdhash = ""
        var valid = false
        var anthropic = false

        if let code {
            valid = SecCodeCheckValidity(code, [], nil) == errSecSuccess

            var rule: SecRequirement?
            if SecRequirementCreateWithString(anthropicRule as CFString, [], &rule) == errSecSuccess,
               let rule {
                anthropic = SecCodeCheckValidity(code, [], rule) == errSecSuccess
            }

            var details: CFDictionary?
            let flags = SecCSFlags(rawValue: kSecCSSigningInformation | kSecCSDynamicInformation)
            // SecCodeCopySigningInformation nimmt laut Apple auch ein SecCode an
            let staticCode = unsafeBitCast(code, to: SecStaticCode.self)
            if SecCodeCopySigningInformation(staticCode, flags, &details) == errSecSuccess,
               let info = details as? [CFString: Any] {
                identifier = info[kSecCodeInfoIdentifier] as? String ?? ""
                team = info[kSecCodeInfoTeamIdentifier] as? String ?? ""
                if let hash = info[kSecCodeInfoUnique] as? Data {
                    cdhash = hash.map { String(format: "%02x", $0) }.joined()
                }
            }
        }

        // Hinter der PID darf während der Prüfung kein anderer Prozess stehen
        let after = bsdInfo(pid)
        if before == nil || before?.pbi_start_tvsec != after?.pbi_start_tvsec
            || before?.pbi_start_tvusec != after?.pbi_start_tvusec {
            valid = false
            anthropic = false
        }

        return [
            "pid": Int(pid), "ppid": Int(before?.pbi_ppid ?? 0), "path": path(of: pid),
            "identifier": identifier, "team": team, "cdhash": cdhash,
            "valid": valid, "anthropic": anthropic
        ]
    }

    private static func bsdInfo(_ pid: pid_t) -> proc_bsdinfo? {
        var info = proc_bsdinfo()
        let size = Int32(MemoryLayout<proc_bsdinfo>.size)
        return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size ? info : nil
    }

    private static func path(of pid: pid_t) -> String {
        var buffer = [CChar](repeating: 0, count: 4096)
        return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : ""
    }
}
