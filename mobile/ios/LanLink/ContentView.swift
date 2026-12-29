import SwiftUI
import WebKit
import UserNotifications
import UIKit

@MainActor
final class AppModel: ObservableObject {
    @Published var savedServer = ""
    @Published var input = ""
    @Published var connecting = false
    @Published var errorMessage = ""
    @Published var connectedURL: URL?
    @Published var webError = ""
    weak var webView: WKWebView?
    private var didStart = false
    private let storageKey = "server_url"

    init() {
        let s = UserDefaults.standard.string(forKey: storageKey) ?? ""
        savedServer = s
        input = s
    }

    func start() {
        guard !didStart else { return }
        didStart = true
        if !savedServer.isEmpty { Task { await connect(savedServer) } }
    }

    private func normalize(_ raw: String) -> URL? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if !text.contains("://") { text = "http://" + text }
        guard var c = URLComponents(string: text), let scheme = c.scheme?.lowercased(),
              scheme == "http" || scheme == "https", let host = c.host, !host.isEmpty,
              c.user == nil, c.password == nil else { return nil }
        if !(c.path.isEmpty || c.path == "/") { return nil }
        c.path = ""; c.query = nil; c.fragment = nil
        return c.url
    }

    func connect(_ raw: String) async {
        guard let base = normalize(raw) else {
            errorMessage = "请输入正确的服务器地址，例如 http://192.168.1.20:3210"
            return
        }
        connecting = true
        errorMessage = ""
        webError = ""
        defer { connecting = false }
        guard let healthURL = URL(string: base.absoluteString + "/api/health") else {
            errorMessage = "服务器地址格式不正确"
            return
        }
        var req = URLRequest(url: healthURL)
        req.timeoutInterval = 6
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        do {
            let (data, response) = try await URLSession.shared.data(for: req)
            guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                  let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  (obj["ok"] as? Bool) == true, (obj["name"] as? String) == "LANLink" else {
                errorMessage = "该地址不是 LANLink 服务器，请检查地址和端口"
                return
            }
        } catch {
            errorMessage = "无法连接到服务器，请确认服务端已启动、网络可达且地址正确"
            return
        }
        savedServer = base.absoluteString
        input = savedServer
        UserDefaults.standard.set(savedServer, forKey: storageKey)
        connectedURL = URL(string: savedServer + "/")
    }

    func reload() { webError = ""; if let url = connectedURL { webView?.load(URLRequest(url: url)) } }
    func disconnect() { connectedURL = nil; webView = nil; webError = ""; errorMessage = "" }
    func retry() { reload() }
}

struct ContentView: View {
    @StateObject private var model = AppModel()

    var body: some View {
        Group {
            if let url = model.connectedURL {
                ConnectedView(url: url, model: model)
            } else {
                ConnectView(model: model)
            }
        }
        .onAppear {
            model.start()
            UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { _, _ in }
        }
    }
}

struct ConnectView: View {
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack {
            LinearGradient(colors: [Color(red: 0.04, green: 0.16, blue: 0.14), Color(red: 0.08, green: 0.30, blue: 0.25)], startPoint: .top, endPoint: .bottom).ignoresSafeArea()
            VStack(alignment: .leading, spacing: 16) {
                Image(systemName: "bubble.left.and.bubble.right.fill")
                    .font(.system(size: 48))
                    .foregroundColor(Color(red: 0.45, green: 0.90, blue: 0.76))
                Text("邻语 LANLink").font(.largeTitle).bold().foregroundColor(.white)
                Text("连接你的 LANLink 服务器 · iOS 客户端").foregroundColor(.white.opacity(0.72))
                TextField("http://192.168.1.20:3210", text: $model.input)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .keyboardType(.URL)
                    .padding(12)
                    .background(Color.white)
                    .cornerRadius(10)
                    .foregroundColor(.black)
                if !model.errorMessage.isEmpty {
                    Text(model.errorMessage).font(.footnote).foregroundColor(Color(red: 1.0, green: 0.72, blue: 0.62))
                }
                Button {
                    Task { await model.connect(model.input) }
                } label: {
                    HStack {
                        if model.connecting { ProgressView().tint(.white) }
                        Text(model.connecting ? "正在检查服务器…" : "连接服务器").bold()
                    }.frame(maxWidth: .infinity).padding(.vertical, 12)
                }
                .background(Color(red: 0.18, green: 0.66, blue: 0.53))
                .foregroundColor(.white)
                .cornerRadius(10)
                .disabled(model.connecting)
                Text("支持局域网地址与公网 IPv4 / 域名。请向管理员获取服务器地址。")
                    .font(.footnote).foregroundColor(.white.opacity(0.6))
            }.padding(28)
        }
    }
}

struct ConnectedView: View {
    let url: URL
    @ObservedObject var model: AppModel

    var body: some View {
        ZStack(alignment: .topTrailing) {
            WebViewContainer(url: url, model: model).ignoresSafeArea(.container, edges: .bottom)
            if !model.webError.isEmpty {
                VStack(spacing: 14) {
                    Image(systemName: "wifi.exclamationmark").font(.system(size: 42)).foregroundColor(.orange)
                    Text(model.webError).multilineTextAlignment(.center)
                    HStack(spacing: 12) {
                        Button("重试") { model.retry() }
                        Button("更换服务器") { model.disconnect() }
                    }
                }
                .padding(24)
                .background(RoundedRectangle(cornerRadius: 16).fill(Color(.systemBackground)))
                .shadow(radius: 12)
                .padding(24)
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .background(Color.black.opacity(0.3))
            }
            Menu {
                Button("刷新页面") { model.reload() }
                Button("后退") { model.webView?.goBack() }
                Button("在浏览器中打开") { UIApplication.shared.open(url) }
                Divider()
                Button("更换服务器", role: .destructive) { model.disconnect() }
            } label: {
                Image(systemName: "ellipsis.circle.fill")
                    .font(.title2)
                    .padding(10)
                    .background(.ultraThinMaterial)
                    .clipShape(Circle())
            }
            .padding(.top, 6)
            .padding(.trailing, 12)
        }
    }
}
