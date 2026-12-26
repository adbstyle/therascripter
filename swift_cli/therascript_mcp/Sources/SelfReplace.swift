import Darwin
import Foundation

/// Nach einem Update liegt unter demselben Pfad ein neues Programm. Die
/// KI-Anwendung hält diesen Prozess am Leben, deshalb ersetzt er sich selbst:
/// gleicher Prozess, gleiche Pipes, neues Programm.
struct SelfReplace {
    static let resumedFlag = "--resumed"

    private struct FileIdentity: Equatable {
        let device: UInt64
        let inode: UInt64
        let seconds: Int
        let nanoseconds: Int

        init?(path: String) {
            var info = stat()
            guard stat(path, &info) == 0 else { return nil }
            device = UInt64(truncatingIfNeeded: info.st_dev)
            inode = UInt64(truncatingIfNeeded: info.st_ino)
            seconds = Int(info.st_mtimespec.tv_sec)
            nanoseconds = Int(info.st_mtimespec.tv_nsec)
        }
    }

    private let path: String
    private let atStart: FileIdentity?

    init(path: String) {
        self.path = path
        atStart = FileIdentity(path: path)
    }

    /// Unter dem eigenen Pfad liegt ein anderes, ausführbares Programm. Fehlt
    /// die Datei gerade (Update läuft), geht es mit dem alten Stand weiter.
    var isOutdated: Bool {
        guard let atStart, let now = FileIdentity(path: path) else { return false }
        return now != atStart && access(path, X_OK) == 0
    }

    /// Kehrt nur zurück, wenn nichts zu tun ist oder der Wechsel scheitert.
    func replaceIfChanged() {
        guard isOutdated else { return }

        // Signalmaske und offene Dateien gehen an das neue Programm über
        var mask = sigset_t()
        sigemptyset(&mask)
        sigprocmask(SIG_SETMASK, &mask, nil)
        for fd in Int32(0)...2 { _ = fcntl(fd, F_SETFD, 0) }

        var arguments: [UnsafeMutablePointer<CChar>?] = [
            strdup(path), strdup(Self.resumedFlag), nil
        ]
        execv(path, &arguments)
        arguments.forEach { free($0) }
    }
}
