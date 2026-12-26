// swift-tools-version: 5.9

import PackageDescription

let package = Package(
    name: "therascript-mcp",
    platforms: [.macOS(.v14)],
    targets: [
        .executableTarget(
            name: "therascript-mcp",
            path: "Sources"
        )
    ]
)
