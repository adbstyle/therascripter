// VERSUCHSCODE zu Issue #268.
// Ohne Argument: fd 3 ist der angenommene Unix-Socket. Meldet als JSON, welcher Prozess
// am anderen Ende sitzt (Audit-Token, nicht nur PID) und wie seine Elternkette signiert ist.
// --stdio: meldet auf stderr, wer die Gegenseiten von fd 0 und 1 hält.
import Darwin
import Foundation
import Security

let anthropicRule =
  "anchor apple generic and certificate leaf[subject.OU] = \"Q6L2SF6YDW\""

func emit(_ object: [String: Any], to handle: FileHandle) {
  let data = try! JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
  handle.write(data)
}

func bsdInfo(_ pid: pid_t) -> proc_bsdinfo? {
  var info = proc_bsdinfo()
  let size = Int32(MemoryLayout<proc_bsdinfo>.size)
  return proc_pidinfo(pid, PROC_PIDTBSDINFO, 0, &info, size) == size ? info : nil
}

func pathOf(_ pid: pid_t) -> String {
  var buffer = [CChar](repeating: 0, count: 4096)
  return proc_pidpath(pid, &buffer, UInt32(buffer.count)) > 0 ? String(cString: buffer) : ""
}

func describe(_ pid: pid_t, attributes: [CFString: Any]) -> [String: Any] {
  let info = bsdInfo(pid)
  var result: [String: Any] = [
    "pid": Int(pid), "ppid": Int(info?.pbi_ppid ?? 0), "path": pathOf(pid),
    "identifier": "", "team": "", "cdhash": "", "valid": false, "anthropic": false, "status": 0
  ]
  var code: SecCode?
  let found = SecCodeCopyGuestWithInformation(nil, attributes as CFDictionary, [], &code)
  guard found == errSecSuccess, let code else {
    result["osstatus"] = Int(found)
    return result
  }
  let validity = SecCodeCheckValidity(code, [], nil)
  result["valid"] = validity == errSecSuccess
  result["osstatus"] = Int(validity)

  var rule: SecRequirement?
  if SecRequirementCreateWithString(anthropicRule as CFString, [], &rule) == errSecSuccess, let rule {
    result["anthropic"] = SecCodeCheckValidity(code, [], rule) == errSecSuccess
  }

  var details: CFDictionary?
  let flags = SecCSFlags(rawValue: kSecCSSigningInformation | kSecCSDynamicInformation)
  // SecCodeCopySigningInformation nimmt laut Apple auch ein SecCode an
  if SecCodeCopySigningInformation(unsafeBitCast(code, to: SecStaticCode.self), flags, &details)
    == errSecSuccess, let d = details as? [CFString: Any] {
    result["identifier"] = d[kSecCodeInfoIdentifier] as? String ?? ""
    result["team"] = d[kSecCodeInfoTeamIdentifier] as? String ?? ""
    result["status"] = (d[kSecCodeInfoStatus] as? NSNumber)?.intValue ?? 0
    if let hash = d[kSecCodeInfoUnique] as? Data {
      result["cdhash"] = hash.map { String(format: "%02x", $0) }.joined()
    }
  }
  // Der Prozess hinter der PID darf während der Prüfung nicht gewechselt haben
  let after = bsdInfo(pid)
  if after?.pbi_start_tvsec != info?.pbi_start_tvsec || after?.pbi_start_tvusec != info?.pbi_start_tvusec {
    result["valid"] = false
  }
  return result
}

func byPid(_ pid: pid_t) -> [String: Any] {
  describe(pid, attributes: [kSecGuestAttributePid: Int(pid)])
}

func responsiblePid(_ pid: pid_t) -> Int {
  typealias Fn = @convention(c) (pid_t) -> pid_t
  let all = UnsafeMutableRawPointer(bitPattern: -2)
  guard let symbol = dlsym(all, "responsibility_get_pid_responsible_for_pid") else { return 0 }
  return Int(unsafeBitCast(symbol, to: Fn.self)(pid))
}

func peerPid(_ fd: Int32) -> pid_t? {
  var pid: pid_t = 0
  var size = socklen_t(MemoryLayout<pid_t>.size)
  return getsockopt(fd, 0, 2 /* LOCAL_PEERPID */, &pid, &size) == 0 ? pid : nil
}

if CommandLine.arguments.contains("--stdio") {
  var out: [String: Any] = [:]
  for fd in [Int32(0), Int32(1)] {
    var st = stat()
    fstat(fd, &st)
    let kind = st.st_mode & S_IFMT
    let name = kind == S_IFSOCK ? "socket" : kind == S_IFIFO ? "pipe" : "andere"
    let peer = peerPid(fd)
    out["fd\(fd)"] = ["art": name, "peerPid": Int(peer ?? 0), "peerPath": peer.map(pathOf) ?? ""]
  }
  emit(out, to: .standardError)
  exit(0)
}

var token = audit_token_t()
var size = socklen_t(MemoryLayout<audit_token_t>.size)
guard getsockopt(3, 0, 6 /* LOCAL_PEERTOKEN */, &token, &size) == 0 else {
  emit(["error": "LOCAL_PEERTOKEN: errno \(errno)"], to: .standardOutput)
  exit(0)
}
let peerId = pid_t(bitPattern: token.val.5)
let tokenData = withUnsafeBytes(of: &token) { Data($0) }
let peer = describe(peerId, attributes: [kSecGuestAttributeAudit: tokenData])

var chain: [[String: Any]] = []
var next = pid_t(bsdInfo(peerId)?.pbi_ppid ?? 0)
while next > 1 && chain.count < 12 {
  let entry = byPid(next)
  chain.append(entry)
  next = pid_t(entry["ppid"] as! Int)
}

emit(
  [
    "host": byPid(getppid()), "peer": peer, "chain": chain,
    "responsiblePid": responsiblePid(peerId)
  ], to: .standardOutput)
