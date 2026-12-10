import AppKit

struct RunningApp: Encodable {
    let app: String
    let bundleId: String
}

func printJSON<T: Encodable>(_ value: T) throws {
    let data = try JSONEncoder().encode(value)
    print(String(decoding: data, as: UTF8.self))
}

let workspace = NSWorkspace.shared
switch CommandLine.arguments.dropFirst().first {
case "frontmost":
    guard let app = workspace.frontmostApplication else { exit(1) }
    let windows = CGWindowListCopyWindowInfo(.optionOnScreenOnly, kCGNullWindowID) as? [[String: Any]]
    let window = windows?.first {
        $0[kCGWindowOwnerPID as String] as? pid_t == app.processIdentifier
            && $0[kCGWindowLayer as String] as? Int == 0
    }
    try printJSON([
        "app": app.localizedName ?? "",
        "bundleId": app.bundleIdentifier ?? "",
        "title": window?[kCGWindowName as String] as? String ?? "",
    ])
case "apps":
    let apps = workspace.runningApplications
        .filter { $0.activationPolicy == .regular }
        .map { RunningApp(app: $0.localizedName ?? "", bundleId: $0.bundleIdentifier ?? "") }
        .sorted { $0.app.localizedStandardCompare($1.app) == .orderedAscending }
    try printJSON(apps)
default:
    exit(64)
}
