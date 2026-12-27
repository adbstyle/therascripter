// Hilfsprogramm der KI-Verbindungen (#260). Die KI-Anwendung startet es als
// MCP-Server über stdin/stdout; erst ein Werkzeugaufruf erreicht Therascript.
// Mit --identify startet es die App selbst, um den Anfragenden zu prüfen.
import Darwin
import Foundation

// Sonst beendete ein geschlossener Client oder Socket den Prozess beim Schreiben
signal(SIGPIPE, SIG_IGN)

if CommandLine.arguments.contains("--identify") {
    if let line = encodeLine(Identify.report()) { _ = writeAll(1, line) }
    exit(0)
}

guard let executable = Paths.executable(),
      let catalog = ToolCatalog.load(path: Paths.toolsFile(for: executable))
else {
    FileHandle.standardError.write(Data("therascript-mcp: tools.json fehlt oder ist kaputt\n".utf8))
    exit(1)
}

let bundle = Paths.bundle(containing: executable)
let output = Output()

if CommandLine.arguments.contains(SelfReplace.resumedFlag) {
    // Das neue Programm kann andere Werkzeuge haben als das bisherige
    output.send(["jsonrpc": "2.0", "method": "notifications/tools/list_changed"])
}

Bridge(
    mcp: McpProtocol(catalog: catalog, version: Paths.version(bundle: bundle)),
    app: AppConnection(
        // NSHomeDirectory beachtet CFFIXED_USER_HOME (isolierte Testläufe)
        socketPath: NSHomeDirectory() + "/.therascript/run/mcp.sock",
        bundlePath: bundle
    ),
    selfReplace: SelfReplace(path: executable),
    output: output
).run()
