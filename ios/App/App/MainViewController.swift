import UIKit
import WebKit
import AVFoundation
import LocalAuthentication
import Security
import Capacitor

@objc(MainViewController)
class MainViewController: CAPBridgeViewController, WKScriptMessageHandler, AVSpeechSynthesizerDelegate, UIGestureRecognizerDelegate {

    // Pre-warmed Taptic Engine generators for zero-latency tactile feedback
    private let lightImpact = UIImpactFeedbackGenerator(style: .light)
    private let mediumImpact = UIImpactFeedbackGenerator(style: .medium)
    private let heavyImpact = UIImpactFeedbackGenerator(style: .heavy)
    private let rigidImpact = UIImpactFeedbackGenerator(style: .rigid)
    private let selectionFeedback = UISelectionFeedbackGenerator()

    // Native Text-to-Speech
    private let synthesizer = AVSpeechSynthesizer()
    private var speechQueue: [String] = []

    // Interactive left-edge swipe gesture for predictive back navigation
    private var edgeBackGesture: UIScreenEdgePanGestureRecognizer!
    private var isInAppBackEnabled = false
    private var isDarkStatusBar = false
    private var hasConfiguredWebView = false
    private var nativeSplashOverlay: UIView?
    private var nativeSplashIconView: UIImageView?
    private var hasAnimatedNativeSplash = false
    private let storageDefaultsKey = "ios_webview_local_storage_v1"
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

    private func buildBridgeScript() -> String {
        let savedMap = (UserDefaults.standard.dictionary(forKey: storageDefaultsKey) as? [String: [String: String]]) ?? [:]
        let jsonData = (try? JSONSerialization.data(withJSONObject: savedMap, options: [])) ?? Data("{}".utf8)
        let savedJson = String(data: jsonData, encoding: .utf8) ?? "{}"
        let biometricAvailable = isBiometricAvailable() ? "true" : "false"
        let bioSeedData = (try? JSONSerialization.data(withJSONObject: buildBiometricSeedMap(), options: [])) ?? Data("{}".utf8)
        let bioSeedJson = String(data: bioSeedData, encoding: .utf8) ?? "{}"

        return """
        (function() {
            // 1. Restore & persist localStorage across iOS WKWebView restarts (including cross-origin iframes)
            if (!window.__iosStorageBridgeInstalled) {
                window.__iosStorageBridgeInstalled = true;
                try {
                    var origin = window.location.origin;
                    var snapshot = \(savedJson);
                    var originData = snapshot[origin];
                    if (originData && typeof originData === 'object') {
                        Object.keys(originData).forEach(function(k) {
                            try {
                                if (window.localStorage.getItem(k) === null) {
                                    window.localStorage.setItem(k, originData[k]);
                                }
                            } catch (e) {}
                        });
                    }

                    var origSetItem = Storage.prototype.setItem;
                    var origRemoveItem = Storage.prototype.removeItem;
                    var origClear = Storage.prototype.clear;

                    Storage.prototype.setItem = function(k, v) {
                        origSetItem.apply(this, arguments);
                        if (this === window.localStorage) {
                            var valStr = String(v);
                            if (valStr.length <= 65536) {
                                try {
                                    window.webkit.messageHandlers.iosStorage.postMessage({
                                        op: 'set', origin: window.location.origin, key: String(k), value: valStr
                                    });
                                } catch (e) {}
                            }
                        }
                    };

                    Storage.prototype.removeItem = function(k) {
                        origRemoveItem.apply(this, arguments);
                        if (this === window.localStorage) {
                            try {
                                window.webkit.messageHandlers.iosStorage.postMessage({
                                    op: 'remove', origin: window.location.origin, key: String(k)
                                });
                            } catch (e) {}
                        }
                    };

                    Storage.prototype.clear = function() {
                        origClear.apply(this, arguments);
                        if (this === window.localStorage) {
                            try {
                                window.webkit.messageHandlers.iosStorage.postMessage({
                                    op: 'clear', origin: window.location.origin
                                });
                            } catch (e) {}
                        }
                    };
                } catch (e) {}
            }

            if (window.__iosNativeBridgesInstalled) return;
            window.__iosNativeBridgesInstalled = true;

            window.IOSHapticsBridge = {
                click: function() { window.webkit.messageHandlers.iosHaptics.postMessage({ type: 'click' }); },
                tick: function() { window.webkit.messageHandlers.iosHaptics.postMessage({ type: 'tick' }); },
                heavy: function() { window.webkit.messageHandlers.iosHaptics.postMessage({ type: 'heavy' }); },
                zoomStep: function() { window.webkit.messageHandlers.iosHaptics.postMessage({ type: 'zoom_step' }); },
                zoomEnd: function() { window.webkit.messageHandlers.iosHaptics.postMessage({ type: 'zoom_end' }); },
                performHaptic: function(t) { window.webkit.messageHandlers.iosHaptics.postMessage({ type: t || 'click' }); }
            };

            window.IOSTTSBridge = {
                speak: function(text) { window.webkit.messageHandlers.iosTTS.postMessage({ action: 'speak', text: text || '' }); },
                stop: function() { window.webkit.messageHandlers.iosTTS.postMessage({ action: 'stop' }); }
            };

            window.IOSThemeBridge = {
                setSystemBarTheme: function(isDark) { window.webkit.messageHandlers.iosTheme.postMessage({ isDark: !!isDark }); }
            };

            window.IOSAppBridge = {
                hasNativeSplash: function() { return true; },
                getInitialLaunchAppId: function() { return ''; },
                openExternalUrl: function(url) { window.webkit.messageHandlers.iosApp.postMessage({ action: 'openExternal', url: url || '' }); }
            };

            window.NativeDownloadBridge = {
                saveFile: function(filename, mimeType, base64) {
                    window.webkit.messageHandlers.iosApp.postMessage({
                        action: 'downloadFile',
                        filename: String(filename || 'photograph.jpg'),
                        mimeType: String(mimeType || 'image/jpeg'),
                        base64: String(base64 || '')
                    });
                }
            };

            window.IOSBackBridge = {
                setBackEnabled: function(enabled) { window.webkit.messageHandlers.iosBack.postMessage({ enabled: !!enabled }); }
            };

            var bioCredCache = \(bioSeedJson);
            window.NativeBiometricBridge = {
                isAvailable: function() { return \(biometricAvailable); },
                hasCredential: function(key) { return !!bioCredCache[String(key || '')]; },
                deleteCredential: function(key) {
                    var k = String(key || '');
                    bioCredCache[k] = false;
                    window.webkit.messageHandlers.iosBiometric.postMessage({ action: 'delete', key: k });
                    return true;
                },
                authenticateAndSave: function(requestId, key, email, password, reason) {
                    var k = String(key || '');
                    bioCredCache[k] = true;
                    window.webkit.messageHandlers.iosBiometric.postMessage({
                        action: 'save',
                        requestId: String(requestId || ''),
                        key: k,
                        email: String(email || ''),
                        password: String(password || ''),
                        reason: String(reason || 'Enable Face ID / Touch ID login')
                    });
                },
                authenticateAndGet: function(requestId, key, reason) {
                    window.webkit.messageHandlers.iosBiometric.postMessage({
                        action: 'get',
                        requestId: String(requestId || ''),
                        key: String(key || ''),
                        reason: String(reason || 'Unlock with Face ID / Touch ID')
                    });
                }
            };
        })();
        """
    }

    override var preferredStatusBarStyle: UIStatusBarStyle {
        return isDarkStatusBar ? .lightContent : .darkContent
    }

    override func capacitorDidLoad() {
        super.capacitorDidLoad()
        configureWebView()
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        synthesizer.delegate = self
        prepareHaptics()
        configureWebView()
        setupEdgeBackGesture()
        setupNativeSplashOverlay()
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        webView?.evaluateJavaScript(buildBridgeScript(), completionHandler: nil)
        runNativeSplashExitIfNeeded()
    }

    private func setupNativeSplashOverlay() {
        let overlay = UIView(frame: view.bounds)
        overlay.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        overlay.backgroundColor = .black
        overlay.isUserInteractionEnabled = false

        let iconView = UIImageView(image: UIImage(named: "Splash"))
        iconView.contentMode = .center
        iconView.translatesAutoresizingMaskIntoConstraints = false
        overlay.addSubview(iconView)

        NSLayoutConstraint.activate([
            iconView.centerXAnchor.constraint(equalTo: overlay.centerXAnchor),
            iconView.centerYAnchor.constraint(equalTo: overlay.centerYAnchor)
        ])

        view.addSubview(overlay)
        self.nativeSplashOverlay = overlay
        self.nativeSplashIconView = iconView
    }

    private func runNativeSplashExitIfNeeded() {
        guard !hasAnimatedNativeSplash,
              let overlay = nativeSplashOverlay,
              let iconView = nativeSplashIconView else { return }
        hasAnimatedNativeSplash = true

        DispatchQueue.main.asyncAfter(deadline: .now() + 0.28) { [weak self] in
            UIView.animate(withDuration: 0.14, delay: 0, options: [.curveEaseOut]) {
                iconView.transform = CGAffineTransform(scaleX: 0.84, y: 0.84)
            } completion: { _ in
                let timing = UICubicTimingParameters(controlPoint1: CGPoint(x: 0.4, y: 0.0), controlPoint2: CGPoint(x: 0.2, y: 1.0))
                let animator = UIViewPropertyAnimator(duration: 0.48, timingParameters: timing)
                animator.addAnimations {
                    iconView.transform = CGAffineTransform(scaleX: 22.0, y: 22.0)
                    iconView.alpha = 0.0
                    overlay.alpha = 0.0
                }
                animator.addCompletion { _ in
                    overlay.removeFromSuperview()
                    self?.nativeSplashOverlay = nil
                    self?.nativeSplashIconView = nil
                }
                animator.startAnimation()
            }
        }
    }

    private func prepareHaptics() {
        lightImpact.prepare()
        mediumImpact.prepare()
        heavyImpact.prepare()
        rigidImpact.prepare()
        selectionFeedback.prepare()
    }

    private func configureWebView() {
        guard !hasConfiguredWebView, let webView = self.webView else { return }
        hasConfiguredWebView = true

        // True edge-to-edge under notch / Dynamic Island / home indicator, no rubber-band bounce, and no accidental page zoom
        webView.scrollView.bounces = false
        webView.scrollView.bouncesZoom = false
        webView.scrollView.minimumZoomScale = 1.0
        webView.scrollView.maximumZoomScale = 1.0
        webView.scrollView.contentInsetAdjustmentBehavior = .never
        webView.allowsBackForwardNavigationGestures = false

        let contentController = webView.configuration.userContentController
        let handlerNames = ["iosHaptics", "iosTTS", "iosTheme", "iosApp", "iosBack", "iosStorage", "iosBiometric"]
        for name in handlerNames {
            contentController.removeScriptMessageHandler(forName: name)
            contentController.add(self, name: name)
        }

        // Inject into all frames (including tool iframes) so haptics & persistent storage work directly
        let scriptSource = buildBridgeScript()
        let userScript = WKUserScript(source: scriptSource, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        contentController.addUserScript(userScript)
        webView.evaluateJavaScript(scriptSource, completionHandler: nil)
    }

    private func setupEdgeBackGesture() {
        guard let webView = self.webView else { return }
        edgeBackGesture = UIScreenEdgePanGestureRecognizer(target: self, action: #selector(handleEdgeBackPan(_:)))
        edgeBackGesture.edges = .left
        edgeBackGesture.delegate = self
        edgeBackGesture.isEnabled = false
        webView.addGestureRecognizer(edgeBackGesture)
    }

    func gestureRecognizer(_ gestureRecognizer: UIGestureRecognizer, shouldRecognizeSimultaneouslyWith otherGestureRecognizer: UIGestureRecognizer) -> Bool {
        return false
    }

    @objc private func handleEdgeBackPan(_ gesture: UIScreenEdgePanGestureRecognizer) {
        guard isInAppBackEnabled else { return }
        let translation = gesture.translation(in: view)
        let velocity = gesture.velocity(in: view)
        let threshold = max(160.0, view.bounds.width * 0.42)
        let progress = Float(min(1.0, max(0.0, translation.x / threshold)))
        let touch = gesture.location(in: view)

        switch gesture.state {
        case .began:
            triggerHaptic("tick")
            dispatchBackGesture(type: "START", progress: 0.0, touchX: Float(touch.x), touchY: Float(touch.y))
        case .changed:
            dispatchBackGesture(type: "PROGRESS", progress: progress, touchX: Float(touch.x), touchY: Float(touch.y))
        case .ended:
            if progress > 0.30 || velocity.x > 420.0 {
                triggerHaptic("click")
                dispatchBackGesture(type: "INVOKED", progress: 1.0, touchX: Float(touch.x), touchY: Float(touch.y))
            } else {
                dispatchBackGesture(type: "CANCELLED", progress: 0.0, touchX: Float(touch.x), touchY: Float(touch.y))
            }
        case .cancelled, .failed:
            dispatchBackGesture(type: "CANCELLED", progress: 0.0, touchX: Float(touch.x), touchY: Float(touch.y))
        default:
            break
        }
    }

    private func dispatchBackGesture(type: String, progress: Float, touchX: Float, touchY: Float) {
        let js = """
        window.dispatchEvent(new CustomEvent('NATIVE_PREDICTIVE_BACK', {
            detail: { type: '\(type)', progress: \(progress), edge: 0, touchX: \(touchX), touchY: \(touchY) }
        }));
        """
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }

    // MARK: - WKScriptMessageHandler
    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let body = message.body as? [String: Any] else { return }

        switch message.name {
        case "iosHaptics":
            let type = body["type"] as? String ?? "click"
            triggerHaptic(type)

        case "iosTTS":
            let action = body["action"] as? String ?? ""
            if action == "speak", let text = body["text"] as? String {
                speakText(text)
            } else if action == "stop" {
                stopSpeaking()
            }

        case "iosTheme":
            if let isDark = body["isDark"] as? Bool {
                isDarkStatusBar = isDark
                DispatchQueue.main.async { [weak self] in
                    self?.setNeedsStatusBarAppearanceUpdate()
                }
            }

        case "iosApp":
            if let action = body["action"] as? String {
                if action == "openExternal",
                   let urlStr = body["url"] as? String,
                   let url = URL(string: urlStr.trimmingCharacters(in: .whitespacesAndNewlines)) {
                    DispatchQueue.main.async {
                        UIApplication.shared.open(url, options: [:], completionHandler: nil)
                    }
                } else if action == "downloadFile",
                          let filename = body["filename"] as? String,
                          let b64 = body["base64"] as? String,
                          let data = Data(base64Encoded: b64) {
                    DispatchQueue.main.async { [weak self] in
                        guard let self = self else { return }
                        let tmpUrl = FileManager.default.temporaryDirectory.appendingPathComponent(filename)
                        do {
                            try data.write(to: tmpUrl)
                            let ac = UIActivityViewController(activityItems: [tmpUrl], applicationActivities: nil)
                            if let popover = ac.popoverPresentationController {
                                popover.sourceView = self.view
                                popover.sourceRect = CGRect(x: self.view.bounds.midX, y: self.view.bounds.midY, width: 1, height: 1)
                            }
                            self.present(ac, animated: true)
                        } catch {}
                    }
                }
            }

        case "iosBack":
            if let enabled = body["enabled"] as? Bool {
                isInAppBackEnabled = enabled
                DispatchQueue.main.async { [weak self] in
                    self?.edgeBackGesture?.isEnabled = enabled
                }
            }

        case "iosStorage":
            handleStorageMessage(body)

        case "iosBiometric":
            handleBiometricMessage(body)

        default:
            break
        }
    }

    private func handleStorageMessage(_ body: [String: Any]) {
        guard let op = body["op"] as? String,
              let origin = body["origin"] as? String,
              !origin.isEmpty else { return }

        var all = (UserDefaults.standard.dictionary(forKey: storageDefaultsKey) as? [String: [String: String]]) ?? [:]
        var originMap = all[origin] ?? [:]

        switch op {
        case "set":
            if let key = body["key"] as? String, let value = body["value"] as? String {
                originMap[key] = value
                all[origin] = originMap
            }
        case "remove":
            if let key = body["key"] as? String {
                originMap.removeValue(forKey: key)
                all[origin] = originMap
            }
        case "clear":
            all.removeValue(forKey: origin)
        default:
            return
        }

        UserDefaults.standard.set(all, forKey: storageDefaultsKey)
    }

    private func handleBiometricMessage(_ body: [String: Any]) {
        guard let action = body["action"] as? String,
              let key = body["key"] as? String else { return }

        if action == "delete" {
            keychainDelete(key: key)
            return
        }

        let requestId = (body["requestId"] as? String) ?? ""
        if action == "save",
           let email = body["email"] as? String,
           let password = body["password"] as? String {
            let reason = (body["reason"] as? String) ?? "Enable Face ID / Touch ID login"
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
        } else if action == "get" {
            guard let creds = keychainGet(key: key) else {
                dispatchBiometricResult(["requestId": requestId, "success": false, "error": "No saved credentials"])
                return
            }
            let reason = (body["reason"] as? String) ?? "Unlock with Face ID / Touch ID"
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

    // MARK: - Apple Taptic Engine
    private func triggerHaptic(_ type: String) {
        let fire = { [weak self] in
            guard let self = self else { return }
            switch type {
            case "scroll_tick_subtle":
                self.lightImpact.impactOccurred(intensity: 0.42)
                self.lightImpact.prepare()
            case "scroll_end_subtle":
                self.heavyImpact.impactOccurred(intensity: 0.95)
                self.heavyImpact.prepare()
            case "scroll_tick":
                self.rigidImpact.impactOccurred(intensity: 0.65)
                self.rigidImpact.prepare()
            case "scroll_end":
                self.heavyImpact.impactOccurred(intensity: 1.0)
                self.heavyImpact.prepare()
            case "tick", "selection":
                self.rigidImpact.impactOccurred(intensity: 0.55)
                self.rigidImpact.prepare()
            case "zoom_step":
                self.lightImpact.impactOccurred(intensity: 0.75)
                self.lightImpact.prepare()
            case "zoom_end", "heavy":
                self.heavyImpact.impactOccurred(intensity: 1.0)
                self.heavyImpact.prepare()
            default:
                self.rigidImpact.impactOccurred(intensity: 0.90)
                self.rigidImpact.prepare()
            }
        }
        if Thread.isMainThread {
            fire()
        } else {
            DispatchQueue.main.async(execute: fire)
        }
    }

    // MARK: - AVSpeechSynthesizer (Siri / iOS TTS)
    private func speakText(_ rawText: String) {
        let cleaned = rawText.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !cleaned.isEmpty else { return }

        do {
            try AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio, options: [.duckOthers])
            try AVAudioSession.sharedInstance().setActive(true)
        } catch {}

        synthesizer.stopSpeaking(at: .immediate)
        let utterance = AVSpeechUtterance(string: cleaned)
        utterance.voice = AVSpeechSynthesisVoice(language: "en-US")
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate
        synthesizer.speak(utterance)
        notifyTTSState("started")
    }

    private func stopSpeaking() {
        synthesizer.stopSpeaking(at: .immediate)
        notifyTTSState("stopped")
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        notifyTTSState("stopped")
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        notifyTTSState("stopped")
    }

    private func notifyTTSState(_ state: String) {
        let js = """
        window.dispatchEvent(new CustomEvent('NATIVE_TTS_STATE', { detail: { state: '\(state)' } }));
        window.postMessage({ type: 'NATIVE_TTS_STATE', state: '\(state)' }, '*');
        var iframes = document.querySelectorAll('iframe');
        for (var i = 0; i < iframes.length; i++) {
            try { iframes[i].contentWindow.postMessage({ type: 'NATIVE_TTS_STATE', state: '\(state)' }, '*'); } catch(e) {}
        }
        """
        DispatchQueue.main.async { [weak self] in
            self?.webView?.evaluateJavaScript(js, completionHandler: nil)
        }
    }
}
