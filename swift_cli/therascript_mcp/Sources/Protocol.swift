import Foundation

// MCP (JSON-RPC 2.0, eine Nachricht pro Zeile): alles, was ohne die App geht.

/// Werkzeuge und Hinweistext aus tools.json (Kopie von src/shared/ai/tools.json).
struct ToolCatalog {
    let instructions: String
    let tools: [[String: Any]]

    static func load(path: String) -> ToolCatalog? {
        guard let data = FileManager.default.contents(atPath: path),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let instructions = root["serverInstructions"] as? String,
              let tools = root["tools"] as? [[String: Any]]
        else { return nil }
        return ToolCatalog(instructions: instructions, tools: tools)
    }

    func contains(_ name: String) -> Bool {
        tools.contains { $0["name"] as? String == name }
    }
}

enum McpAction {
    case reply([String: Any])
    /// Braucht die App; die Antwort folgt später.
    case call(id: Any, tool: String, arguments: [String: Any])
    case ignore
}

struct McpProtocol {
    private static let knownVersions = ["2024-11-05", "2025-03-26", "2025-06-18", "2025-11-25"]
    private static let defaultVersion = "2025-06-18"

    let catalog: ToolCatalog
    let version: String

    func handle(_ line: Data) -> McpAction {
        guard let value = try? JSONSerialization.jsonObject(with: line, options: [.fragmentsAllowed])
        else { return .reply(rpcError(NSNull(), -32700, "Parse error")) }
        guard let message = value as? [String: Any]
        else { return .reply(rpcError(NSNull(), -32600, "Invalid request")) }

        let id = message["id"]
        guard let method = message["method"] as? String else {
            // Antworten des Clients: dieser Server stellt selbst keine Anfragen
            if message["result"] != nil || message["error"] != nil { return .ignore }
            return .reply(rpcError(id ?? NSNull(), -32600, "Invalid request"))
        }
        // Benachrichtigungen werden nie beantwortet
        guard let id else { return .ignore }
        let params = message["params"] as? [String: Any] ?? [:]

        switch method {
        case "initialize":
            return .reply(rpcResult(id, initializeResult(params)))
        case "ping":
            return .reply(rpcResult(id, [:]))
        case "tools/list":
            return .reply(rpcResult(id, ["tools": catalog.tools]))
        case "tools/call":
            guard let name = params["name"] as? String, catalog.contains(name) else {
                return .reply(rpcError(id, -32602, "Unknown tool"))
            }
            let arguments = params["arguments"]
            guard arguments == nil || arguments is NSNull || arguments is [String: Any] else {
                return .reply(rpcError(id, -32602, "Invalid arguments"))
            }
            return .call(id: id, tool: name, arguments: arguments as? [String: Any] ?? [:])
        default:
            return .reply(rpcError(id, -32601, "Method not found"))
        }
    }

    private func initializeResult(_ params: [String: Any]) -> [String: Any] {
        let requested = params["protocolVersion"] as? String ?? ""
        return [
            "protocolVersion": Self.knownVersions.contains(requested)
                ? requested : Self.defaultVersion,
            "capabilities": ["tools": ["listChanged": true]],
            "serverInfo": ["name": "therascript", "version": version],
            "instructions": catalog.instructions
        ]
    }
}

func rpcResult(_ id: Any, _ result: [String: Any]) -> [String: Any] {
    ["jsonrpc": "2.0", "id": id, "result": result]
}

func rpcError(_ id: Any, _ code: Int, _ message: String) -> [String: Any] {
    ["jsonrpc": "2.0", "id": id, "error": ["code": code, "message": message] as [String: Any]]
}

func toolResult(_ id: Any, text: String, isError: Bool) -> [String: Any] {
    let content = [["type": "text", "text": text]]
    return rpcResult(id, ["content": content, "isError": isError])
}
