import Darwin
import Foundation

/// Eine JSON-Nachricht als Zeile; nil, wenn sie sich nicht darstellen lässt.
func encodeLine(_ object: [String: Any]) -> Data? {
    guard JSONSerialization.isValidJSONObject(object),
          var data = try? JSONSerialization.data(
              withJSONObject: object, options: [.sortedKeys, .withoutEscapingSlashes])
    else { return nil }
    data.append(0x0A)
    return data
}

/// Schreibt alles, auch wenn `write` nur einen Teil annimmt.
func writeAll(_ fd: Int32, _ data: Data) -> Bool {
    data.withUnsafeBytes { (bytes: UnsafeRawBufferPointer) -> Bool in
        guard let base = bytes.baseAddress else { return true }
        var offset = 0
        while offset < bytes.count {
            let written = write(fd, base + offset, bytes.count - offset)
            if written > 0 {
                offset += written
            } else if written < 0 && errno == EINTR {
                continue
            } else if written < 0 && errno == EAGAIN {
                var waiting = pollfd(fd: fd, events: Int16(POLLOUT), revents: 0)
                _ = poll(&waiting, 1, -1)
            } else {
                return false
            }
        }
        return true
    }
}

/// stdout trägt ausschliesslich das Protokoll; das Lock hält die Zeilen
/// nebenläufiger Aufrufe auseinander. Die offenen Aufrufe zählen unter demselben
/// Lock: wer eine Antwort gelesen hat, findet ihren Aufruf schon abgeschlossen.
final class Output {
    private let lock = NSLock()
    private var openCalls = 0

    func callStarted() {
        lock.lock()
        defer { lock.unlock() }
        openCalls += 1
    }

    func send(_ message: [String: Any], endsCall: Bool = false) {
        let line = encodeLine(message)
        lock.lock()
        defer { lock.unlock() }
        if endsCall { openCalls -= 1 }
        // Die KI-Anwendung liest nicht mehr
        if let line, !writeAll(1, line) { exit(0) }
    }

    /// Führt `body` nur aus, wenn kein Aufruf offen ist und niemand schreibt.
    func whenIdle(_ body: () -> Void) {
        lock.lock()
        defer { lock.unlock() }
        if openCalls == 0 { body() }
    }
}
