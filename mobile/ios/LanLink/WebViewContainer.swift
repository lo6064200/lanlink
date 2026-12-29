import SwiftUI
import WebKit
import UIKit
import UserNotifications

// 在页面脚本之前注入：网页的浏览器通知 API 改走本机 Local Notification。
// 自签名版本没有 APNs 推送；应用被系统挂起时不会收到新消息通知。
private let notificationShim = """
(function () {
  if (window.__lanlinkIosNotificationShim) return;
  window.__lanlinkIosNotificationShim = true;
  function LanLinkNotification(title, options) {
    this.title = String(title || '');
    this.body = String((options && options.body) || '');
    this.tag = String((options && options.tag) || '');
    try {
      window.webkit.messageHandlers.lanlinkIOS.postMessage({ type: 'notify', title: this.title, body: this.body });
    } catch (e) {}
  }
  LanLinkNotification.permission = 'granted';
  LanLinkNotification.requestPermission = function (callback) { if (typeof callback === 'function') callback('granted'); return Promise.resolve('granted'); };
  LanLinkNotification.prototype.close = function () {};
  LanLinkNotification.prototype.addEventListener = function () {};
  LanLinkNotification.prototype.removeEventListener = function () {};
  window.Notification = LanLinkNotification;
})();
"""

struct WebViewContainer: UIViewRepresentable {
    let url: URL
    @ObservedObject var model: AppModel

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeUIView(context: Context) -> WKWebView {
        let config = WKWebViewConfiguration()
        let controller = WKUserContentController()
        controller.addUserScript(WKUserScript(source: notificationShim, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        controller.add(context.coordinator, name: "lanlinkIOS")
        config.userContentController = controller
        config.websiteDataStore = .default()
        config.allowsInlineMediaPlayback = true
        config.mediaTypesRequiringUserActionForPlayback = []
        config.applicationNameForUserAgent = "LANLinkMobile/1.8.0"
        let webView = WKWebView(frame: .zero, configuration: config)
        webView.navigationDelegate = context.coordinator
        webView.uiDelegate = context.coordinator
        webView.allowsBackForwardNavigationGestures = true
        webView.scrollView.keyboardDismissMode = .interactive
        model.webView = webView
        webView.load(URLRequest(url: url))
        return webView
    }

    func updateUIView(_ webView: WKWebView, context: Context) {}

    static func dismantleUIView(_ uiView: WKWebView, coordinator: Coordinator) {
        uiView.configuration.userContentController.removeScriptMessageHandler(forName: "lanlinkIOS")
        uiView.stopLoading()
    }

    final class Coordinator: NSObject, WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler {
        var parent: WebViewContainer

        init(_ parent: WebViewContainer) {
            self.parent = parent
        }

        private var allowedHost: String { parent.url.host ?? "" }

        func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
            guard let u = navigationAction.request.url, let scheme = u.scheme?.lowercased() else {
                decisionHandler(.allow)
                return
            }
            if scheme == "http" || scheme == "https" {
                if let host = u.host, host != allowedHost {
                    UIApplication.shared.open(u)
                    decisionHandler(.cancel)
                    return
                }
                decisionHandler(.allow)
                return
            }
            if scheme == "about" || scheme == "data" || scheme == "blob" {
                decisionHandler(.allow)
                return
            }
            UIApplication.shared.open(u)
            decisionHandler(.cancel)
        }

        func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
            parent.model.webError = ""
        }

        private func handleFailure(_ error: Error) {
            let ns = error as NSError
            if ns.code == NSURLErrorCancelled { return }
            parent.model.webError = "无法加载服务器页面：\(ns.localizedDescription)\n请确认服务器在线、手机网络可访问该地址。"
        }

        func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
            handleFailure(error)
        }

        func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
            handleFailure(error)
        }

        func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
            decisionHandler(.grant)
        }

        func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
            if let u = navigationAction.request.url, let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https" {
                UIApplication.shared.open(u)
            }
            return nil
        }

        func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
            guard message.name == "lanlinkIOS", let body = message.body as? [String: Any], (body["type"] as? String) == "notify" else { return }
            let title = String((body["title"] as? String ?? "LANLink").prefix(80))
            let text = String((body["body"] as? String ?? "").prefix(500))
            let content = UNMutableNotificationContent()
            content.title = title.isEmpty ? "LANLink" : title
            content.body = text
            content.sound = .default
            let request = UNNotificationRequest(identifier: UUID().uuidString, content: content, trigger: nil)
            UNUserNotificationCenter.current().add(request) { _ in }
        }

        private func topViewController() -> UIViewController? {
            let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
            let windows = scenes.flatMap { $0.windows }
            var top = (windows.first { $0.isKeyWindow } ?? windows.first)?.rootViewController
            while let presented = top?.presentedViewController { top = presented }
            return top
        }

        func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "好", style: .default) { _ in completionHandler() })
            topViewController()?.present(alert, animated: true)
        }

        func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
            let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
            alert.addAction(UIAlertAction(title: "取消", style: .cancel) { _ in completionHandler(false) })
            alert.addAction(UIAlertAction(title: "确定", style: .default) { _ in completionHandler(true) })
            topViewController()?.present(alert, animated: true)
        }
    }
}
