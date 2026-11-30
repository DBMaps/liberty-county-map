#if canImport(UIKit)
import UIKit
import WebKit

// Construct only for the isolated owner trial, using the registered session plugins.
// The owner calls disable() on entitlement loss or closure of the trial window.
@MainActor
public final class OneTileHarnessSession: NSObject, WKNavigationDelegate {
    public let view: WKWebView
    private let authorization: GridlyLabelsAuthorizationAdapter
    private let handler: LabelsSchemeHandler
    private static let home = URL(string: "capacitor://localhost/index.html")!

    public init(origin: String, store: GridlyStoreKitPlugin, attest: GridlyAppAttestPlugin,
         attribution: String) throws {
        guard !attribution.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw LabelsAuthorizationError.unavailable
        }
        let http = PilotURLSession()
        let adapter = try GridlyLabelsAuthorizationAdapter(origin: origin, http: http,
                                                           store: store, attest: attest)
        guard let config = LabelsPilotConfiguration(origin: origin, appID: "com.gridlygo.gridly",
                                                     evidence: adapter.evidence) else {
            throw LabelsAuthorizationError.unavailable
        }
        authorization = adapter
        let labels = LabelsSchemeHandler(configuration: config, http: http)
        handler = labels
        let wk = WKWebViewConfiguration()
        wk.websiteDataStore = .nonPersistent()
        labels.install(on: wk)
        wk.setURLSchemeHandler(OneTileAssets(attribution), forURLScheme: "capacitor")
        view = WKWebView(frame: .zero, configuration: wk)
        super.init()
        view.navigationDelegate = self
        NotificationCenter.default.addObserver(self, selector: #selector(disable),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
        view.load(URLRequest(url: Self.home))
    }

    public func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.targetFrame?.isMainFrame == true && action.request.url == Self.home ? .allow : .cancel)
    }

    @objc public func disable() {
        authorization.invalidate()
        handler.setSuspended(true)
        view.evaluateJavaScript("window.disableTrial?.()", completionHandler: nil)
    }
}

@MainActor
private final class OneTileAssets: NSObject, WKURLSchemeHandler {
    let attribution: String
    init(_ attribution: String) { self.attribution = attribution }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, task.request.httpMethod == "GET",
              ["index.html","one-tile.js"].contains(url.lastPathComponent),
              url.absoluteString == "capacitor://localhost/" + url.lastPathComponent,
              let asset = Bundle.module.url(forResource: url.lastPathComponent, withExtension: nil,
                                            subdirectory: "OneTileAssets"),
              var bytes = try? Data(contentsOf: asset) else {
            task.didFailWithError(URLError(.resourceUnavailable)); return
        }
        let html = url.pathExtension == "html"
        if html {
            let escaped = attribution.replacingOccurrences(of: "&", with: "&amp;")
                .replacingOccurrences(of: "<", with: "&lt;").replacingOccurrences(of: ">", with: "&gt;")
            bytes = Data(String(decoding: bytes, as: UTF8.self)
                .replacingOccurrences(of: "ATTRIBUTION_TEXT", with: escaped).utf8)
        }
        task.didReceive(URLResponse(url: url, mimeType: html ? "text/html" : "application/javascript",
                                    expectedContentLength: bytes.count, textEncodingName: "utf-8"))
        task.didReceive(bytes)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
#endif
