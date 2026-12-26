import Darwin
import Foundation

/// Liest stdin mit eigenem Zeilenpuffer. Werkzeugaufrufe laufen nebenläufig,
/// damit ein wartender Aufruf weder `ping` noch andere Aufrufe blockiert.
final class Bridge {
    private let mcp: McpProtocol
    private let app: AppConnection
    private let selfReplace: SelfReplace
    private let output: Output
    private let calls = DispatchQueue(label: "therascript-mcp.calls", attributes: .concurrent)
    private var buffer = Data()

    init(mcp: McpProtocol, app: AppConnection, selfReplace: SelfReplace, output: Output) {
        self.mcp = mcp
        self.app = app
        self.selfReplace = selfReplace
        self.output = output
    }

    func run() -> Never {
        var chunk = [UInt8](repeating: 0, count: 64 * 1024)
        while true {
            var waiting = pollfd(fd: 0, events: Int16(POLLIN), revents: 0)
            if poll(&waiting, 1, -1) < 0 {
                if errno == EINTR { continue }
                exit(1)
            }
            // Vor dem Lesen: was noch im Kernel liegt, erbt das neue Programm
            if buffer.isEmpty { output.whenIdle { selfReplace.replaceIfChanged() } }

            let count = read(0, &chunk, chunk.count)
            if count < 0 && (errno == EINTR || errno == EAGAIN) { continue }
            // Ende von stdin: auf offene Aufrufe wartet niemand mehr
            guard count > 0 else { exit(0) }
            buffer.append(contentsOf: chunk[0..<count])
            handleLines()
        }
    }

    private func handleLines() {
        while let end = buffer.firstIndex(of: 0x0A) {
            let line = Data(buffer[buffer.startIndex..<end])
            buffer.removeSubrange(buffer.startIndex...end)
            if line.allSatisfy({ $0 == 0x20 || $0 == 0x09 || $0 == 0x0D }) { continue }
            handle(line)
        }
        if buffer.count > AppConnection.maxLineBytes { exit(1) }
    }

    private func handle(_ line: Data) {
        switch mcp.handle(line) {
        case .ignore:
            break
        case .reply(let message):
            output.send(message)
        case .call(let id, let tool, let arguments):
            output.callStarted()
            calls.async {
                let response: [String: Any]
                switch self.app.call(tool: tool, arguments: arguments) {
                case .answer(let text, let isError):
                    response = toolResult(id, text: text, isError: isError)
                case .stale:
                    response = toolResult(id, text: self.staleText(), isError: true)
                }
                self.output.send(response, endsCall: true)
            }
        }
    }

    private func staleText() -> String {
        // Vor der nächsten Anfrage ersetzt sich das Programm selbst
        if selfReplace.isOutdated {
            return "Therascript wurde aktualisiert. Bitte noch einmal fragen."
        }
        // Nochmals fragen hülfe nicht: die geöffnete App ist eine andere Kopie
        return "Diese KI-Anwendung ist mit einer anderen Kopie von Therascript eingerichtet als "
            + "der geöffneten. Die Person muss Therascript unter Einstellungen → KI-Verbindungen "
            + "erneut einrichten und danach diese KI-Anwendung neu starten."
    }
}
