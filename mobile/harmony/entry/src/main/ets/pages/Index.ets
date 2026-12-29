import { abilityAccessCtrl, common, Permissions } from '@kit.AbilityKit';
import { preferences } from '@kit.ArkData';
import { http } from '@kit.NetworkKit';
import { webview } from '@kit.ArkWeb';
import { picker } from '@kit.CoreFileKit';
import { notificationManager } from '@kit.NotificationKit';
import { BusinessError } from '@kit.BasicServicesKit';

interface HealthResponse {
  ok?: boolean;
  name?: string;
  version?: string;
}

const NOTIFICATION_SHIM: string = [
  '(function () {',
  '  if (window.__lanlinkHarmonyShim) return;',
  '  window.__lanlinkHarmonyShim = true;',
  '  function LanLinkNotification(title, options) {',
  '    var opts = options || {};',
  '    var body = opts.body ? String(opts.body) : "";',
  '    var text = String(title || "LANLink");',
  '    this.title = text;',
  '    this.body = body;',
  '    this.tag = opts.tag ? String(opts.tag) : "";',
  '    this.onclick = null;',
  '    this.onclose = null;',
  '    this.close = function () {};',
  '    try {',
  '      if (window.lanlinkHarmony) window.lanlinkHarmony.notify(text, body);',
  '    } catch (e) {}',
  '  }',
  '  LanLinkNotification.permission = "granted";',
  '  LanLinkNotification.requestPermission = function () {',
  '    try { if (window.lanlinkHarmony) window.lanlinkHarmony.requestPermission(); } catch (e) {}',
  '    return Promise.resolve("granted");',
  '  };',
  '  window.Notification = LanLinkNotification;',
  '})();'
].join('\n');

class LanLinkNotificationBridge {
  private context: common.UIAbilityContext | null = null;

  setContext(context: common.UIAbilityContext): void {
    this.context = context;
  }

  notify(title: string, body: string): void {
    const trimmedTitle: string = title.trim();
    const trimmedBody: string = body.trim();
    const safeTitle: string = trimmedTitle.length > 0 ? trimmedTitle.slice(0, 80) : 'LANLink';
    const safeBody: string = trimmedBody.length > 0 ? trimmedBody.slice(0, 500) : '收到一条新消息';
    const request: notificationManager.NotificationRequest = {
      id: Math.floor(Date.now() / 1000) % 1000000,
      content: {
        notificationContentType: notificationManager.ContentType.NOTIFICATION_CONTENT_BASIC_TEXT,
        normal: {
          title: safeTitle,
          text: safeBody
        }
      }
    };
    notificationManager.publish(request).catch((_err: BusinessError) => {});
  }

  requestPermission(): void {
    if (this.context === null) return;
    notificationManager.requestEnableNotification(this.context).catch((_err: BusinessError) => {});
  }
}

@Entry
@Component
struct Index {
  @State serverUrl: string = '';
  @State inputUrl: string = '';
  @State connecting: boolean = false;
  @State initializing: boolean = true;
  @State errorMessage: string = '';
  @State loadError: string = '';
  @State menuOpen: boolean = false;
  private prefs: preferences.Preferences | null = null;
  private webController: webview.WebviewController = new webview.WebviewController();
  private notificationBridge: LanLinkNotificationBridge = new LanLinkNotificationBridge();

  aboutToAppear(): void {
    webview.WebviewController.enablePrivateNetworkAccess(false);
    this.initialize();
  }

  private async initialize(): Promise<void> {
    const context = getContext(this) as common.UIAbilityContext;
    this.notificationBridge.setContext(context);
    notificationManager.requestEnableNotification(context).catch((_err: BusinessError) => {});
    try {
      this.prefs = await preferences.getPreferences(context, { name: 'lanlink_mobile' });
      const saved: preferences.ValueType = await this.prefs.get('server_url', '');
      if (typeof saved === 'string' && saved.length > 0) {
        this.serverUrl = saved;
        this.inputUrl = saved;
      }
    } catch (err) {
      const e = err as Error;
      this.errorMessage = '读取本地设置失败：' + (e.message ? e.message : '未知错误');
    }
    this.initializing = false;
  }

  private normalizeServerUrl(raw: string): string {
    let value: string = raw.trim();
    if (value.length === 0) return '';
    const lower: string = value.toLowerCase();
    if (!lower.startsWith('http://') && !lower.startsWith('https://')) {
      value = 'http://' + value;
    }
    while (value.endsWith('/')) {
      value = value.slice(0, value.length - 1);
    }
    if (value.indexOf(' ') >= 0 || value.indexOf('\t') >= 0 || value.indexOf('\n') >= 0) return '';
    const schemeEnd: number = value.indexOf('://');
    if (schemeEnd < 0) return '';
    const hostPart: string = value.substring(schemeEnd + 3);
    if (hostPart.length === 0) return '';
    if (hostPart.indexOf('/') >= 0 || hostPart.indexOf('?') >= 0 || hostPart.indexOf('#') >= 0 ||
      hostPart.indexOf('@') >= 0) return '';
    return value;
  }

  private async probeAndConnect(): Promise<void> {
    if (this.connecting) return;
    const url: string = this.normalizeServerUrl(this.inputUrl);
    if (url.length === 0) {
      this.errorMessage = '请输入有效的服务器地址，例如 http://192.168.1.10:3210';
      return;
    }
    this.errorMessage = '';
    this.connecting = true;
    const client: http.HttpRequest = http.createHttp();
    try {
      const response: http.HttpResponse = await client.request(url + '/api/health', {
        method: http.RequestMethod.GET,
        expectDataType: http.HttpDataType.STRING,
        connectTimeout: 5000,
        readTimeout: 5000
      });
      if (response.responseCode !== 200) {
        throw new Error('服务器返回 HTTP ' + response.responseCode);
      }
      const data: HealthResponse = JSON.parse(response.result as string) as HealthResponse;
      if (data.ok !== true || data.name !== 'LANLink') {
        throw new Error('该地址不是 LANLink 服务器');
      }
      this.inputUrl = url;
      if (this.prefs !== null) {
        await this.prefs.put('server_url', url);
        await this.prefs.flush();
      }
      this.loadError = '';
      this.menuOpen = false;
      this.webController = new webview.WebviewController();
      this.serverUrl = url;
    } catch (err) {
      const e = err as Error;
      this.errorMessage = '连接失败：' + (e.message ? e.message : '请检查地址和网络');
    } finally {
      client.destroy();
      this.connecting = false;
    }
  }

  private openConnectPage(): void {
    this.menuOpen = false;
    this.inputUrl = this.serverUrl;
    this.errorMessage = '';
    this.loadError = '';
    this.serverUrl = '';
    this.webController = new webview.WebviewController();
  }

  private retryLoad(): void {
    this.loadError = '';
    try {
      this.webController.refresh();
    } catch (err) {
      const e = err as Error;
      this.loadError = '刷新失败：' + (e.message ? e.message : '未知错误');
    }
  }

  private injectNotificationShim(): void {
    this.webController.runJavaScript(NOTIFICATION_SHIM).catch((_err: BusinessError) => {});
  }

  private handleLoadError(event: OnErrorReceiveEvent): void {
    if (!event.request.isMainFrame()) return;
    this.loadError = '无法加载服务器页面（' + event.error.getErrorCode() + '）：' + event.error.getErrorInfo();
  }

  private handlePermissionRequest(event: OnPermissionRequestEvent): void {
    const resources: Array<string> = event.request.getAccessibleResource();
    if (resources.length === 0) {
      event.request.deny();
      return;
    }
    const context = getContext(this) as common.UIAbilityContext;
    const atManager: abilityAccessCtrl.AtManager = abilityAccessCtrl.createAtManager();
    const permissions: Permissions[] = ['ohos.permission.CAMERA', 'ohos.permission.MICROPHONE'];
    atManager.requestPermissionsFromUser(context, permissions).then((result) => {
      let allowed: boolean = true;
      for (let i: number = 0; i < result.authResults.length; i++) {
        if (result.authResults[i] !== 0) allowed = false;
      }
      if (allowed) {
        event.request.grant(resources);
      } else {
        event.request.deny();
      }
    }).catch((_err: BusinessError) => {
      event.request.deny();
    });
  }

  private handleFileSelector(event: OnShowFileSelectorEvent): boolean {
    try {
      const documentPicker: picker.DocumentViewPicker = new picker.DocumentViewPicker(getContext(this));
      const options: picker.DocumentSelectOptions = new picker.DocumentSelectOptions();
      options.maxSelectNumber = 5;
      documentPicker.select(options).then((uris: Array<string>) => {
        event.result.handleFileList(uris);
      }).catch((_err: BusinessError) => {
        event.result.handleFileList([]);
      });
    } catch (err) {
      event.result.handleFileList([]);
    }
    return true;
  }

  onBackPress(): boolean {
    if (this.menuOpen) {
      this.menuOpen = false;
      return true;
    }
    if (this.serverUrl.length > 0 && this.loadError.length === 0) {
      try {
        if (this.webController.accessBackward()) {
          this.webController.backward();
          return true;
        }
      } catch (err) {
      }
    }
    return false;
  }

  build() {
    if (this.initializing) {
      Column({ space: 16 }) {
        LoadingProgress().width(44).height(44).color('#2563EB')
        Text('正在准备 LANLink…').fontSize(15).fontColor('#6B7280')
      }
      .width('100%')
      .height('100%')
      .justifyContent(FlexAlign.Center)
      .backgroundColor('#F7F8FA')
    } else if (this.serverUrl.length > 0) {
      Stack({ alignContent: Alignment.TopEnd }) {
        Web({ src: this.serverUrl + '/', controller: this.webController })
          .width('100%')
          .height('100%')
          .domStorageAccess(true)
          .javaScriptAccess(true)
          .fileAccess(false)
          .mixedMode(MixedMode.Compatible)
          .javaScriptProxy({
            object: this.notificationBridge,
            name: 'lanlinkHarmony',
            methodList: ['notify', 'requestPermission'],
            controller: this.webController
          })
          .onPageBegin(() => {
            this.loadError = '';
            this.menuOpen = false;
          })
          .onPageEnd(() => {
            this.injectNotificationShim();
          })
          .onErrorReceive((event: OnErrorReceiveEvent) => {
            this.handleLoadError(event);
          })
          .onPermissionRequest((event: OnPermissionRequestEvent) => {
            this.handlePermissionRequest(event);
          })
          .onShowFileSelector((event: OnShowFileSelectorEvent) => {
            return this.handleFileSelector(event);
          })

        Column({ space: 8 }) {
          Button('⋯')
            .width(42)
            .height(42)
            .fontSize(24)
            .fontColor('#FFFFFF')
            .backgroundColor('#99000000')
            .borderRadius(21)
            .onClick(() => {
              this.menuOpen = !this.menuOpen;
            })
          if (this.menuOpen) {
            Column({ space: 4 }) {
              Button('刷新页面')
                .width('100%')
                .height(38)
                .fontSize(14)
                .onClick(() => {
                  this.menuOpen = false;
                  this.retryLoad();
                })
              Button('后退')
                .width('100%')
                .height(38)
                .fontSize(14)
                .onClick(() => {
                  this.menuOpen = false;
                  try {
                    if (this.webController.accessBackward()) this.webController.backward();
                  } catch (err) {
                  }
                })
              Button('更换服务器')
                .width('100%')
                .height(38)
                .fontSize(14)
                .onClick(() => {
                  this.openConnectPage();
                })
            }
            .width(168)
            .padding(8)
            .backgroundColor('#FFFFFF')
            .borderRadius(12)
          }
        }
        .margin({ top: 10, right: 10 })
        .alignItems(HorizontalAlign.End)

        if (this.loadError.length > 0) {
          Column() {
            Column({ space: 14 }) {
              Text('无法加载页面').fontSize(22).fontWeight(FontWeight.Bold).fontColor('#111827')
              Text(this.loadError).fontSize(14).fontColor('#6B7280').textAlign(TextAlign.Center)
              Button('重试').width('100%').height(44).onClick(() => {
                this.retryLoad();
              })
              Button('更换服务器').width('100%').height(44).backgroundColor('#EEF2FF').fontColor('#1D4ED8').onClick(() => {
                this.openConnectPage();
              })
            }
            .width('88%')
            .padding(24)
            .backgroundColor('#FFFFFF')
            .borderRadius(16)
          }
          .width('100%')
          .height('100%')
          .justifyContent(FlexAlign.Center)
        }
      }
      .width('100%')
      .height('100%')
      .backgroundColor('#F7F8FA')
    } else {
      Scroll() {
        Column({ space: 16 }) {
          Image($r('app.media.icon'))
            .width(88)
            .height(88)
            .borderRadius(22)
            .margin({ top: 48 })
          Text('邻语 LANLink').fontSize(28).fontWeight(FontWeight.Bold).fontColor('#111827')
          Text('HarmonyOS 客户端').fontSize(14).fontColor('#6B7280')
          Text('连接到 LANLink 服务器')
            .fontSize(20)
            .fontWeight(FontWeight.Medium)
            .fontColor('#1F2937')
            .margin({ top: 24 })
          TextInput({ placeholder: 'http://192.168.1.10:3210', text: this.inputUrl })
            .width('100%')
            .height(50)
            .fontSize(16)
            .backgroundColor('#FFFFFF')
            .borderRadius(12)
            .onChange((value: string) => {
              this.inputUrl = value;
            })
          if (this.errorMessage.length > 0) {
            Text(this.errorMessage)
              .width('100%')
              .fontSize(13)
              .fontColor('#D92D20')
          }
          Button(this.connecting ? '正在检查服务器…' : '连接服务器')
            .width('100%')
            .height(48)
            .fontSize(16)
            .enabled(!this.connecting)
            .onClick(() => {
              this.probeAndConnect();
            })
          Text('支持局域网或公网 IPv4 地址。请填写管理员提供的服务器地址，不要带路径、问号或用户信息。')
            .width('100%')
            .fontSize(12)
            .fontColor('#6B7280')
            .lineHeight(19)
          Text('仅连接已安装的官方 LANLink 服务端；不会在手机上自动登记电脑员工 Agent。')
            .width('100%')
            .fontSize(12)
            .fontColor('#9CA3AF')
            .lineHeight(19)
          Text('Android / iOS / Windows 桌面端与本客户端可同时登录同一账号。')
            .width('100%')
            .fontSize(12)
            .fontColor('#9CA3AF')
            .lineHeight(19)
        }
        .width('100%')
        .padding({ left: 24, right: 24, bottom: 32 })
        .alignItems(HorizontalAlign.Center)
      }
      .width('100%')
      .height('100%')
      .backgroundColor('#F7F8FA')
    }
  }
}
