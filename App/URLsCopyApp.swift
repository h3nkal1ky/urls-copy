import AppKit

@main
@MainActor
struct URLsCopyApp {
    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        app.finishLaunching()
        app.activate()

        let alert = NSAlert()
        alert.messageText = "URL's copy"
        alert.informativeText = "Откройте Safari → Настройки → Расширения и включите URL's copy. Нажмите иконку копирования на панели Safari, чтобы скопировать ссылки."
        alert.addButton(withTitle: "Готово")
        alert.runModal()
    }
}
