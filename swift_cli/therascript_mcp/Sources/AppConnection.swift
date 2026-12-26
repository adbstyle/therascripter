import Darwin
import Foundation

enum AppReply {
    case answer(text: String, isError: Bool)
    /// Das Programm passt nicht mehr zur laufenden App.
    case stale
}

/// Eine Verbindung zum Unix-Socket der App pro Werkzeugaufruf.
struct AppConnection {
    static let maxLineBytes = 8 * 1024 * 1024
    private static let launchTimeout: TimeInterval = 30
    private static let reopenInterval: TimeInterval = 5
    /// Deutlich über der Zeit, die die App auf den Entscheid der Person wartet
    private static let replyTimeoutMs = 120_000

    let socketPath: String
    /// nil in der Entwicklung: dann lässt sich die App nicht öffnen
    let bundlePath: String?

    func call(tool: String, arguments: [String: Any]) -> AppReply {
        guard let request = encodeLine(["v": 1, "tool": tool, "args": arguments]),
              request.count <= Self.maxLineBytes
        else { return failure("Die Anfrage ist zu gross.") }

        var connection = openSocket()
        if connection == nil {
            guard let bundle = bundlePath else {
                return failure(
                    "Therascript läuft nicht. Bitte starten Sie Therascript und fragen Sie noch einmal.")
            }
            connection = launchAndConnect(bundle)
        }
        guard let fd = connection else {
            return failure(
                "Therascript liess sich nicht öffnen. Bitte öffnen Sie Therascript und fragen Sie noch einmal.")
        }
        defer { close(fd) }

        guard writeAll(fd, request), let line = readReply(fd), let reply = parse(line) else {
            return failure("Therascript hat nicht geantwortet. Bitte fragen Sie noch einmal.")
        }
        return reply
    }

    private func failure(_ text: String) -> AppReply {
        .answer(text: text, isError: true)
    }

    private func openSocket() -> Int32? {
        var address = sockaddr_un()
        address.sun_family = sa_family_t(AF_UNIX)
        let path = Array(socketPath.utf8)
        // Mit abschliessender Null, sonst würde der Pfad still abgeschnitten
        guard path.count < MemoryLayout.size(ofValue: address.sun_path) else { return nil }
        withUnsafeMutableBytes(of: &address.sun_path) { $0.copyBytes(from: path) }

        let fd = socket(AF_UNIX, SOCK_STREAM, 0)
        guard fd >= 0 else { return nil }
        // Weder `open` noch ein neues Programm (execv) erben die Verbindung
        _ = fcntl(fd, F_SETFD, FD_CLOEXEC)
        let status = withUnsafePointer(to: &address) { pointer in
            pointer.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                connect(fd, $0, socklen_t(MemoryLayout<sockaddr_un>.size))
            }
        }
        if status == 0 { return fd }
        close(fd)
        return nil
    }

    private func launchAndConnect(_ bundle: String) -> Int32? {
        let deadline = DispatchTime.now() + Self.launchTimeout
        var nextOpen = DispatchTime.now()
        while DispatchTime.now() < deadline {
            // Wiederholt: eine App, die sich gerade beendet, startet der erste
            // Aufruf nicht neu, und sein Fehler ist nicht endgültig
            if DispatchTime.now() >= nextOpen {
                openApp(bundle)
                nextOpen = DispatchTime.now() + Self.reopenInterval
            }
            Thread.sleep(forTimeInterval: 0.25)
            if let fd = openSocket() { return fd }
        }
        return nil
    }

    private func openApp(_ bundle: String) {
        let opener = Process()
        opener.executableURL = URL(fileURLWithPath: "/usr/bin/open")
        // -g: nach vorn holt sich die App selbst, wenn sie etwas zu fragen hat
        opener.arguments = ["-g", "-a", bundle]
        // `open` darf nicht auf den Protokollkanal schreiben
        opener.standardInput = FileHandle.nullDevice
        opener.standardOutput = FileHandle.nullDevice
        opener.standardError = FileHandle.nullDevice
        do { try opener.run() } catch { return }
        opener.waitUntilExit()
    }

    private func readReply(_ fd: Int32) -> Data? {
        var line = Data()
        var chunk = [UInt8](repeating: 0, count: 64 * 1024)
        let deadline = DispatchTime.now() + .milliseconds(Self.replyTimeoutMs)
        while line.count <= Self.maxLineBytes {
            let now = DispatchTime.now()
            guard now < deadline else { return nil }
            let remaining = (deadline.uptimeNanoseconds - now.uptimeNanoseconds) / 1_000_000
            var waiting = pollfd(fd: fd, events: Int16(POLLIN), revents: 0)
            let ready = poll(&waiting, 1, Int32(remaining) + 1)
            if ready < 0 && errno == EINTR { continue }
            guard ready > 0 else { return nil }

            let count = read(fd, &chunk, chunk.count)
            if count < 0 && errno == EINTR { continue }
            guard count > 0 else { return nil }
            if let end = chunk[0..<count].firstIndex(of: 0x0A) {
                line.append(contentsOf: chunk[0..<end])
                return line
            }
            line.append(contentsOf: chunk[0..<count])
        }
        return nil
    }

    private func parse(_ line: Data) -> AppReply? {
        guard let reply = try? JSONSerialization.jsonObject(with: line) as? [String: Any]
        else { return nil }
        if reply["stale"] as? Bool == true { return .stale }
        guard let text = reply["text"] as? String else { return nil }
        return .answer(text: text, isError: reply["isError"] as? Bool ?? false)
    }
}
