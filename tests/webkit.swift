import AppKit
import WebKit

@MainActor
final class SyntheticTab: NSObject, WKWebExtensionTab {
    weak var owner: SyntheticWindow?
    let address: URL?
    let pinned: Bool

    init(_ address: URL?, pinned: Bool = false) {
        self.address = address
        self.pinned = pinned
    }

    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { owner }
    func url(for context: WKWebExtensionContext) -> URL? { address }
    func isPinned(for context: WKWebExtensionContext) -> Bool { pinned }
}

@MainActor
final class SyntheticWindow: NSObject, WKWebExtensionWindow {
    let members: [SyntheticTab]
    let privateBrowsing: Bool

    init(_ tabs: [SyntheticTab], privateBrowsing: Bool = false) {
        self.members = tabs
        self.privateBrowsing = privateBrowsing
        super.init()
        for tab in tabs { tab.owner = self }
    }

    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { members }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { members.last }
    func isPrivate(for context: WKWebExtensionContext) -> Bool { privateBrowsing }
    func windowType(for context: WKWebExtensionContext) -> WKWebExtension.WindowType { .normal }
}

@MainActor
final class TestBrowser: NSObject, WKWebExtensionControllerDelegate {
    var windows: [SyntheticWindow] = []
    var titles: [String] = []

    func webExtensionController(_ controller: WKWebExtensionController,
                                openWindowsFor context: WKWebExtensionContext) -> [any WKWebExtensionWindow] {
        windows
    }

    func webExtensionController(_ controller: WKWebExtensionController,
                                didUpdate action: WKWebExtension.Action,
                                forExtensionContext context: WKWebExtensionContext) {
        titles.append(action.label)
    }
}

@main
@MainActor
struct WebKitChecks {
    static func main() async {
        do {
            try await runChecks()
        } catch {
            fputs("\(error.localizedDescription)\n", stderr)
            exit(1)
        }
    }

    static func runChecks() async throws {
        guard CommandLine.arguments.count == 3, CommandLine.arguments[2] == "--write-clipboard" else {
            print("Usage: webkit-checks <extension-resource-directory> --write-clipboard")
            print("Replaces the general pasteboard with synthetic example.test URLs on success.")
            exit(2)
        }
        _ = NSApplication.shared
        let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
        let ext = try await WKWebExtension(resourceBaseURL: directory)
        guard ext.errors.isEmpty else { throw Failure(description: "Manifest or resources: \(ext.errors)") }

        for count in [5, 100, 500] {
            let clock = ContinuousClock()
            let browser = TestBrowser()
            let items = (0..<count).map { "https://\($0.isMultiple(of: 2) ? "a" : "b").example.test/\($0)" }
            let tabs = items.enumerated().map { index, item in
                SyntheticTab(URL(string: item + "?utm_source=fixture"), pinned: index == 0)
            }
            let split = count / 2
            browser.windows = [
                SyntheticWindow(Array(tabs[..<split])),
                SyntheticWindow(Array(tabs[split...]) + [
                    SyntheticTab(nil), SyntheticTab(URL(string: items[0])),
                    SyntheticTab(URL(string: "https://denied.example.test/")),
                ]),
                SyntheticWindow([SyntheticTab(URL(string: "https://private.example.test/"))], privateBrowsing: true),
            ]
            let controller = WKWebExtensionController(configuration: .nonPersistent())
            controller.delegate = browser
            let context = WKWebExtensionContext(for: ext)
            context.grantedPermissions = [.tabs: .distantFuture, .clipboardWrite: .distantFuture]
            // Supply a private fixture so the extension has to exclude it itself.
            context.hasAccessToPrivateData = true
            try controller.load(context)
            defer { try? controller.unload(context) }
            let clipboard = NSPasteboard.general
            if count == 5 {
                let before = clipboard.changeCount
                try await invoke(context, browser: browser, tab: tabs[split - 1])
                guard clipboard.changeCount == before,
                      browser.titles.contains("URL's copy · Нет доступных HTTP(S) URL · без доступного URL: 8") else {
                    throw Failure(description: "Unexpected result without host grants: \(browser.titles)")
                }
                print("No host grants: all synthetic tab URLs hidden, clipboard unchanged")
            }
            for host in ["a.example.test", "b.example.test"] {
                let pattern = try WKWebExtension.MatchPattern(string: "https://\(host)/*")
                context.setPermissionStatus(.grantedExplicitly, for: pattern)
            }

            var measurements: [Double] = []
            for run in 0..<6 {
                let before = clipboard.changeCount
                let started = clock.now
                context.performAction(for: tabs[split - 1])
                let title = "URL's copy · Скопировано: \(count) · без доступного URL: 2"
                try await waitForCopy(context, clipboard: clipboard, changeCount: before,
                                      title: title, count: count)
                let elapsed = started.duration(to: clock.now).components
                guard
                      clipboard.string(forType: .string) == items.joined(separator: "\n"),
                      clipboard.availableType(from: [.html, .rtf]) == nil else {
                    throw Failure(description: "Unexpected result for \(count) synthetic tabs: \(browser.titles)")
                }
                // WebKit can suppress duplicate status updates. Let the previous callback return
                // before performing the next action, outside the measured interval.
                try await Task.sleep(for: .milliseconds(50))
                if run > 0 {
                    measurements.append(Double(elapsed.seconds) * 1000 + Double(elapsed.attoseconds) / 1e15)
                }
            }
            if count == 5 {
                for pattern in ext.requestedPermissionMatchPatterns {
                    context.setPermissionStatus(.grantedExplicitly, for: pattern)
                }
                let before = clipboard.changeCount
                context.performAction(for: tabs[split - 1])
                try await waitForCopy(context, clipboard: clipboard, changeCount: before,
                                      title: "URL's copy · Скопировано: 6 · без доступного URL: 1", count: 6)
                let expected = (items + ["https://denied.example.test/"]).joined(separator: "\n")
                guard clipboard.string(forType: .string) == expected else {
                    throw Failure(description: "Incorrect clipboard text after granting all HTTP(S) sites")
                }
                print("HTTP(S) grants: both normal windows included, private window excluded")
            }
            measurements.sort()
            print(String(format: "%d synthetic tabs, two host grants: 5 warm clicks, median %.1f ms, max %.1f ms",
                         count, measurements[2], measurements[4]))
        }
    }

    static func invoke(_ context: WKWebExtensionContext, browser: TestBrowser, tab: SyntheticTab) async throws {
        browser.titles.removeAll()
        context.performAction(for: tab)
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(5))
        while !browser.titles.contains(where: { $0.contains("Скопировано:") || $0.contains("Не удалось") || $0.contains("Нет доступных") }) {
            guard clock.now < deadline else { throw Failure(description: "Timed out: \(browser.titles)") }
            try await Task.sleep(for: .milliseconds(5))
        }
    }

    static func waitForCopy(_ context: WKWebExtensionContext, clipboard: NSPasteboard,
                            changeCount: Int, title: String, count: Int) async throws {
        let clock = ContinuousClock()
        let deadline = clock.now.advanced(by: .seconds(5))
        while clipboard.changeCount == changeCount || context.action(for: nil)?.label != title ||
            context.action(for: nil)?.badgeText != String(count) {
            guard clock.now < deadline else {
                throw Failure(description: "Expected \(title), got \(context.action(for: nil)?.label ?? "no action")")
            }
            try await Task.sleep(for: .milliseconds(5))
        }
    }

    struct Failure: LocalizedError {
        let description: String
        var errorDescription: String? { description }
    }
}
