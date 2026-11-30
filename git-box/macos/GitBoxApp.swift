import AppKit
import Darwin
import WebKit

final class GitBoxAppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private var window: NSWindow!
    private var webView: WKWebView!
    private var serverProcess: Process?
    private var serverPort: UInt16 = 18920
    private var isTerminating = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        setupMainMenu()
        setupWindow()
        startLocalServerAndLoad()
        NSApp.activate(ignoringOtherApps: true)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool {
        return true
    }

    func applicationWillTerminate(_ notification: Notification) {
        isTerminating = true
        stopLocalServer()
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // 应用菜单
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "关于 GitBox", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出 GitBox", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        // 编辑菜单（保障 WKWebView 内 Cmd+C / V / X / A / Z 正常工作）
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "编辑")
        editMenu.addItem(withTitle: "撤销", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "重做", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "剪切", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "拷贝", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "粘贴", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "全选", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        // 视图菜单
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "视图")
        let reloadItem = NSMenuItem(title: "重新加载界面", action: #selector(reloadWebView), keyEquivalent: "r")
        reloadItem.target = self
        viewMenu.addItem(reloadItem)
        viewMenuItem.submenu = viewMenu

        NSApp.mainMenu = mainMenu
    }

    private func setupWindow() {
        let frame = NSRect(x: 0, y: 0, width: 1240, height: 820)
        window = NSWindow(
            contentRect: frame,
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered,
            defer: false
        )
        window.title = "GitBox · 多仓库与原型工作区"
        window.minSize = NSSize(width: 880, height: 600)
        window.center()
        window.delegate = self

        let config = WKWebViewConfiguration()
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")
        webView = WKWebView(frame: frame, configuration: config)
        webView.autoresizingMask = [.width, .height]
        window.contentView = webView

        let loadingHTML = """
        <!doctype html><meta charset="utf-8">
        <body style="font-family:-apple-system,sans-serif;display:grid;place-items:center;height:100vh;margin:0;background:#f5f6f8;color:#374151;">
          <div style="text-align:center;">
            <div style="font-size:18px;font-weight:700;margin-bottom:8px;">GitBox 启动中…</div>
            <div style="font-size:13px;color:#6b7280;">正在初始化本地 Git 服务</div>
          </div>
        </body>
        """
        webView.loadHTMLString(loadingHTML, baseURL: nil)
        window.makeKeyAndOrderFront(nil)
    }

    @objc private func reloadWebView() {
        if let url = URL(string: "http://127.0.0.1:\(serverPort)/") {
            webView.load(URLRequest(url: url))
        }
    }

    private func resolveShellPath() -> String {
        let home = NSHomeDirectory()
        var paths: [String] = []

        // 读取用户登录 shell 的 PATH，兼容 nvm / n / homebrew / yarn / pnpm
        let probe = Process()
        probe.executableURL = URL(fileURLWithPath: "/bin/zsh")
        probe.arguments = ["-lc", "printf '%s' \"$PATH\""]
        let pipe = Pipe()
        probe.standardOutput = pipe
        probe.standardError = FileHandle.nullDevice
        do {
            try probe.run()
            probe.waitUntilExit()
            let data = pipe.fileHandleForReading.readDataToEndOfFile()
            if let out = String(data: data, encoding: .utf8), !out.isEmpty {
                paths.append(contentsOf: out.split(separator: ":").map(String.init))
            }
        } catch {
            // fallback below
        }

        let extra = [
            "\(home)/.n/bin",
            "\(home)/.volta/bin",
            "\(home)/.asdf/shims",
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/usr/bin",
            "/bin",
            "/usr/sbin",
            "/sbin",
        ]
        paths.append(contentsOf: extra)

        var seen = Set<String>()
        let unique = paths.filter { !$0.isEmpty && seen.insert($0).inserted }
        return unique.joined(separator: ":")
    }

    private func findNodeBinary(in pathEnv: String) -> String? {
        let fm = FileManager.default
        for dir in pathEnv.split(separator: ":") {
            let candidate = "\(dir)/node"
            if fm.isExecutableFile(atPath: candidate) {
                return candidate
            }
        }
        return nil
    }

    private func pickFreePort(startingFrom startPort: UInt16 = 18920) -> UInt16 {
        for offset: UInt16 in 0..<100 {
            let candidate = startPort + offset
            let fd = socket(AF_INET, SOCK_STREAM, 0)
            if fd < 0 { continue }
            var opt: Int32 = 1
            setsockopt(fd, SOL_SOCKET, SO_REUSEADDR, &opt, socklen_t(MemoryLayout<Int32>.size))
            var addr = sockaddr_in()
            addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
            addr.sin_family = sa_family_t(AF_INET)
            addr.sin_port = candidate.bigEndian
            addr.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
            let bindResult = withUnsafePointer(to: &addr) {
                $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { ptr in
                    Darwin.bind(fd, ptr, socklen_t(MemoryLayout<sockaddr_in>.size))
                }
            }
            Darwin.close(fd)
            if bindResult == 0 {
                return candidate
            }
        }
        return startPort
    }

    private func startLocalServerAndLoad() {
        guard let resourceURL = Bundle.main.resourceURL else {
            showError("无法定位应用内置资源目录。")
            return
        }
        let serverEntry = resourceURL.appendingPathComponent("server/index.mjs").path
        let webDir = resourceURL.appendingPathComponent("web").path
        let pathEnv = resolveShellPath()

        guard let nodePath = findNodeBinary(in: pathEnv) else {
            showError("未在本机找到 Node.js 可执行文件。请先安装 Node.js（支持 Homebrew / n / nvm），然后重新打开 GitBox。")
            return
        }

        serverPort = pickFreePort(startingFrom: 18920)
        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: nodePath)
        proc.arguments = [serverEntry]
        var env = ProcessInfo.processInfo.environment
        env["PATH"] = pathEnv
        env["GIT_BOX_PORT"] = String(serverPort)
        env["GIT_BOX_WEB_DIR"] = webDir
        proc.environment = env

        let errPipe = Pipe()
        proc.standardError = errPipe
        proc.standardOutput = FileHandle.nullDevice
        proc.terminationHandler = { [weak self] p in
            guard let self, !self.isTerminating else { return }
            let errData = errPipe.fileHandleForReading.readDataToEndOfFile()
            let errText = String(data: errData, encoding: .utf8) ?? ""
            DispatchQueue.main.async {
                self.showError("本地服务意外退出（code=\(p.terminationStatus)）。\n\(errText)")
            }
        }

        do {
            try proc.run()
            serverProcess = proc
            waitForHealthAndLoad(attemptsLeft: 40)
        } catch {
            showError("启动本地服务失败：\(error.localizedDescription)")
        }
    }

    private func waitForHealthAndLoad(attemptsLeft: Int) {
        guard attemptsLeft > 0 else {
            showError("本地服务启动超时（端口 \(serverPort)），请重试。")
            return
        }
        let healthURL = URL(string: "http://127.0.0.1:\(serverPort)/api/health")!
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 0.5
        URLSession.shared.dataTask(with: req) { [weak self] _, resp, _ in
            guard let self else { return }
            if let http = resp as? HTTPURLResponse, http.statusCode == 200 {
                DispatchQueue.main.async {
                    let pageURL = URL(string: "http://127.0.0.1:\(self.serverPort)/")!
                    self.webView.load(URLRequest(url: pageURL))
                }
            } else {
                DispatchQueue.global().asyncAfter(deadline: .now() + 0.15) {
                    self.waitForHealthAndLoad(attemptsLeft: attemptsLeft - 1)
                }
            }
        }.resume()
    }

    private func stopLocalServer() {
        guard let proc = serverProcess else { return }
        // 先通知 Node 优雅关闭所有 dev server 子进程
        if let url = URL(string: "http://127.0.0.1:\(serverPort)/api/shutdown") {
            var req = URLRequest(url: url)
            req.httpMethod = "POST"
            req.timeoutInterval = 0.5
            let sem = DispatchSemaphore(value: 0)
            URLSession.shared.dataTask(with: req) { _, _, _ in sem.signal() }.resume()
            _ = sem.wait(timeout: .now() + 0.6)
        }
        if proc.isRunning {
            proc.terminate()
        }
        serverProcess = nil
    }

    private func showError(_ message: String) {
        let escaped = message
            .replacingOccurrences(of: "&", with: "&amp;")
            .replacingOccurrences(of: "<", with: "&lt;")
            .replacingOccurrences(of: ">", with: "&gt;")
            .replacingOccurrences(of: "\n", with: "<br>")
        let html = """
        <!doctype html><meta charset="utf-8">
        <body style="font-family:-apple-system,sans-serif;padding:40px;background:#fef2f2;color:#991b1b;">
          <h2 style="margin-top:0;">GitBox 启动异常</h2>
          <p style="line-height:1.6;">\(escaped)</p>
        </body>
        """
        webView.loadHTMLString(html, baseURL: nil)
    }
}

let app = NSApplication.shared
let delegate = GitBoxAppDelegate()
app.delegate = delegate
app.run()
