import Cocoa
import WebKit
import LocalAuthentication
import Security

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
    private var window: NSWindow!
    private var webView: WKWebView!
    private let homeURL = URL(string: "https://utilitiesbydrishtant.netlify.app")!

    func applicationDidFinishLaunching(_ notification: Notification) {
        setupMainMenu()
        setupWindowAndWebView()
    }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        if !flag {
            window.makeKeyAndOrderFront(nil)
        }
        return true
    }

    private let biometricService = "com.drishtant.utilities.biometric"

    private func isBiometricAvailable() -> Bool {
        let ctx = LAContext()
        var err: NSError?
        return ctx.canEvaluatePolicy(.deviceOwnerAuthenticationWithBiometrics, error: &err)
    }

    private func keychainSave(key: String, email: String, password: String) -> Bool {
        let payload: [String: String] = ["email": email, "password": password]
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []) else { return false }
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: biometricService,
            kSecAttrAccount as String: key
        ]
        SecItemDelete(query as CFDictionary)
        var addQuery = query
        addQuery[kSecValueData as String] = data
        addQuery[kSecAttrAccessible as String] = kSecAttrAccessibleWhenUnlockedThisDeviceOnly
        return SecItemAdd(addQuery as CFDictionary, nil) == errSecSuccess
    }

    private func keychainHas(key: String) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: biometricService,
            kSecAttrAccount as String: key,
            kSecReturnAttributes as String: false,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        return SecItemCopyMatching(query as CFDictionary, nil) == errSecSuccess
    }

    private func keychainGet(key: String) -> (email: String, password: String)? {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: biometricService,
            kSecAttrAccount as String: key,
            kSecReturnData as String: true,
            kSecMatchLimit as String: kSecMatchLimitOne
        ]
        var result: AnyObject?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess,
              let data = result as? Data,
              let obj = try? JSONSerialization.jsonObject(with: data, options: []) as? [String: String],
              let email = obj["email"],
              let password = obj["password"] else { return nil }
        return (email, password)
    }

    @discardableResult
    private func keychainDelete(key: String) -> Bool {
        let query: [String: Any] = [
            kSecClass as String: kSecClassGenericPassword,
            kSecAttrService as String: biometricService,
            kSecAttrAccount as String: key
        ]
        let status = SecItemDelete(query as CFDictionary)
        return status == errSecSuccess || status == errSecItemNotFound
    }

    private func buildBiometricSeedMap() -> [String: Bool] {
        var map: [String: Bool] = [:]
        for k in ["gcp-ops-admin", "visual-archive-admin", "notion-admin"] {
            map[k] = keychainHas(key: k)
        }
        return map
    }

    private func dispatchBiometricResult(_ payload: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: payload, options: []),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = "window.dispatchEvent(new CustomEvent('NATIVE_BIOMETRIC_RESULT', { detail: \(json) }));"
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    private func setupWindowAndWebView() {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.allowsAirPlayForMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let contentController = config.userContentController
        contentController.add(self, name: "macBridge")

        let biometricAvailable = isBiometricAvailable() ? "true" : "false"
        let seedData = (try? JSONSerialization.data(withJSONObject: buildBiometricSeedMap(), options: [])) ?? Data("{}".utf8)
        let seedJson = String(data: seedData, encoding: .utf8) ?? "{}"

        // Inject native Mac bridge & traffic-light safe padding flag
        let bridgeScript = """
        (function() {
          document.documentElement.dataset.macApp = 'true';
          if (!document.getElementById('__mac_hide_scrollbars')) {
            const st = document.createElement('style');
            st.id = '__mac_hide_scrollbars';
            st.textContent = 'html, body, * { scrollbar-width: none !important; } ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }';
            (document.head || document.documentElement).appendChild(st);
          }
          const send = (payload) => {
            try { window.webkit.messageHandlers.macBridge.postMessage(payload); } catch {}
          };
          const bridge = {
            triggerHaptic: (type) => send({ action: 'haptic', type: type || 'click' }),
            openExternalUrl: (url) => send({ action: 'openExternal', url: String(url || '') }),
          };
          window.NativeDownloadBridge = {
            saveFile: (filename, mimeType, base64) => send({
              action: 'downloadFile',
              filename: String(filename || 'photograph.jpg'),
              mimeType: String(mimeType || 'image/jpeg'),
              base64: String(base64 || '')
            })
          };
          window.MacAppBridge = bridge;
          if (!window.IOSAppBridge && !window.AndroidAppBridge) {
            window.IOSAppBridge = bridge;
          }
          const credCache = \(seedJson);
          window.NativeBiometricBridge = {
            isAvailable: () => \(biometricAvailable),
            hasCredential: (key) => !!credCache[String(key || '')],
            deleteCredential: (key) => {
              const k = String(key || '');
              credCache[k] = false;
              send({ action: 'biometricDelete', key: k });
              return true;
            },
            authenticateAndSave: (requestId, key, email, password, reason) => {
              const k = String(key || '');
              credCache[k] = true;
              send({
                action: 'biometricSave',
                requestId: String(requestId || ''),
                key: k,
                email: String(email || ''),
                password: String(password || ''),
                reason: String(reason || 'Authenticate to save credentials')
              });
            },
            authenticateAndGet: (requestId, key, reason) => {
              send({
                action: 'biometricGet',
                requestId: String(requestId || ''),
                key: String(key || ''),
                reason: String(reason || 'Unlock with Touch ID')
              });
            }
          };
          window.addEventListener('mousedown', function(e) {
            if (e.button !== 0 || e.clientY > 68) return;
            const target = e.target;
            if (target && target.closest && target.closest('button, a, input, select, textarea, [role="button"], .tool-tab-pill, .story-close-btn')) {
              return;
            }
            send({ action: 'startDrag' });
          }, true);
          window.addEventListener('message', function(e) {
            if (e.data && e.data.type === 'UTILITIES_HAPTIC') {
              bridge.triggerHaptic(e.data.hapticType || 'click');
            }
          });
        })();
        """
        contentController.addUserScript(
            WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        )

        let initialRect = NSRect(x: 0, y: 0, width: 1280, height: 840)
        window = NSWindow(
            contentRect: initialRect,
            styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
            backing: .buffered,
            defer: false
        )
        window.title = "Utilities by Drishtant"
        window.titleVisibility = .hidden
        window.titlebarAppearsTransparent = true
        window.isMovableByWindowBackground = true
        window.minSize = NSSize(width: 460, height: 580)
        window.center()
        window.setFrameAutosaveName("UtilitiesByDrishtantMainWindow")

        webView = WKWebView(frame: window.contentView!.bounds, configuration: config)
        webView.autoresizingMask = [.width, .height]
        webView.navigationDelegate = self
        webView.uiDelegate = self
        webView.allowsBackForwardNavigationGestures = true
        webView.setValue(false, forKey: "drawsBackground")

        window.contentView?.addSubview(webView)
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        webView.load(URLRequest(url: homeURL))
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any],
              let action = body["action"] as? String else { return }

        if action == "startDrag" {
            DispatchQueue.main.async { [weak self] in
                if let event = NSApp.currentEvent {
                    self?.window.performDrag(with: event)
                }
            }
        } else if action == "haptic" {
            let hapticType = (body["type"] as? String) ?? "click"
            let pattern: NSHapticFeedbackManager.FeedbackPattern =
                (hapticType == "heavy" || hapticType == "success") ? .levelChange : .alignment
            NSHapticFeedbackManager.defaultPerformer.perform(pattern, performanceTime: .now)
        } else if action == "openExternal",
                  let urlStr = body["url"] as? String,
                  let url = URL(string: urlStr) {
            NSWorkspace.shared.open(url)
        } else if action == "downloadFile",
                  let filename = body["filename"] as? String,
                  let b64 = body["base64"] as? String,
                  let data = Data(base64Encoded: b64) {
            DispatchQueue.main.async { [weak self] in
                let panel = NSSavePanel()
                panel.nameFieldStringValue = filename
                panel.canCreateDirectories = true
                panel.directoryURL = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first
                let presentPanel = {
                    if panel.runModal() == .OK, let dest = panel.url {
                        try? data.write(to: dest)
                    }
                }
                if let win = self?.window {
                    panel.beginSheetModal(for: win) { resp in
                        if resp == .OK, let dest = panel.url {
                            try? data.write(to: dest)
                        }
                    }
                } else {
                    presentPanel()
                }
            }
        } else if action == "biometricDelete",
                  let key = body["key"] as? String {
            keychainDelete(key: key)
        } else if action == "biometricSave",
                  let requestId = body["requestId"] as? String,
                  let key = body["key"] as? String,
                  let email = body["email"] as? String,
                  let password = body["password"] as? String {
            let reason = (body["reason"] as? String) ?? "Enable Touch ID login"
            let ctx = LAContext()
            ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { [weak self] ok, err in
                guard let self = self else { return }
            if ok && self.keychainSave(key: key, email: email, password: password) {
                self.dispatchBiometricResult(["requestId": requestId, "success": true])
            } else {
                self.dispatchBiometricResult([
                    "requestId": requestId,
                    "success": false,
                    "error": err?.localizedDescription ?? "Authentication cancelled"
                ])
            }
            }
        } else if action == "biometricGet",
                  let requestId = body["requestId"] as? String,
                  let key = body["key"] as? String {
            guard let creds = keychainGet(key: key) else {
                dispatchBiometricResult(["requestId": requestId, "success": false, "error": "No saved credentials"])
                return
            }
            let reason = (body["reason"] as? String) ?? "Unlock with Touch ID"
            let ctx = LAContext()
            ctx.evaluatePolicy(.deviceOwnerAuthentication, localizedReason: reason) { [weak self] ok, err in
                guard let self = self else { return }
                if ok {
                    self.dispatchBiometricResult([
                        "requestId": requestId,
                        "success": true,
                        "email": creds.email,
                        "password": creds.password
                    ])
                } else {
                    self.dispatchBiometricResult([
                        "requestId": requestId,
                        "success": false,
                        "error": err?.localizedDescription ?? "Authentication failed"
                    ])
                }
            }
        }
    }

    // MARK: - Sync Keychain state on page finish
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let data = try? JSONSerialization.data(withJSONObject: buildBiometricSeedMap(), options: []),
              let json = String(data: data, encoding: .utf8) else { return }
        let js = """
        if (window.NativeBiometricBridge) {
          const map = \(json);
          window.NativeBiometricBridge.hasCredential = (k) => !!map[String(k || '')];
        }
        """
        webView.evaluateJavaScript(js, completionHandler: nil)
    }

    // MARK: - External Links (target="_blank")
    func webView(
        _ webView: WKWebView,
        createWebViewWith configuration: WKWebViewConfiguration,
        for navigationAction: WKNavigationAction,
        windowFeatures: WKWindowFeatures
    ) -> WKWebView? {
        if let url = navigationAction.request.url {
            NSWorkspace.shared.open(url)
        }
        return nil
    }

    // MARK: - Menu Bar & Keyboard Shortcuts
    @objc private func reloadPage(_ sender: Any?) {
        webView.reload()
    }

    @objc private func goHome(_ sender: Any?) {
        webView.load(URLRequest(url: homeURL))
    }

    private func setupMainMenu() {
        let mainMenu = NSMenu()

        // App Menu
        let appMenuItem = NSMenuItem()
        mainMenu.addItem(appMenuItem)
        let appMenu = NSMenu()
        appMenu.addItem(withTitle: "About Utilities by Drishtant", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "Hide Utilities", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        appMenu.addItem(withTitle: "Quit Utilities", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        appMenuItem.submenu = appMenu

        // Edit Menu (enables Cmd+C, Cmd+V, Cmd+X, Cmd+A, Cmd+Z inside WebViews)
        let editMenuItem = NSMenuItem()
        mainMenu.addItem(editMenuItem)
        let editMenu = NSMenu(title: "Edit")
        editMenu.addItem(withTitle: "Undo", action: Selector(("undo:")), keyEquivalent: "z")
        editMenu.addItem(withTitle: "Redo", action: Selector(("redo:")), keyEquivalent: "Z")
        editMenu.addItem(.separator())
        editMenu.addItem(withTitle: "Cut", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Copy", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Paste", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Select All", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        editMenuItem.submenu = editMenu

        // View Menu
        let viewMenuItem = NSMenuItem()
        mainMenu.addItem(viewMenuItem)
        let viewMenu = NSMenu(title: "View")
        viewMenu.addItem(withTitle: "Reload", action: #selector(reloadPage(_:)), keyEquivalent: "r")
        viewMenu.addItem(withTitle: "Home", action: #selector(goHome(_:)), keyEquivalent: "H")
        viewMenu.addItem(.separator())
        viewMenu.addItem(withTitle: "Toggle Full Screen", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        viewMenuItem.submenu = viewMenu

        // Window Menu
        let windowMenuItem = NSMenuItem()
        mainMenu.addItem(windowMenuItem)
        let windowMenu = NSMenu(title: "Window")
        windowMenu.addItem(withTitle: "Minimize", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
        windowMenu.addItem(withTitle: "Close", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
        windowMenuItem.submenu = windowMenu

        NSApp.mainMenu = mainMenu
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.regular)
let delegate = AppDelegate()
app.delegate = delegate
app.run()
