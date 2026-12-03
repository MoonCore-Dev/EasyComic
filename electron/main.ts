import { app, BrowserWindow, ipcMain, dialog, shell } from 'electron'
import * as fs from 'fs'
import * as path from 'path'
import { readImageAsDataUrl, scanFolder, openComic, getPage, setPdfRenderer, setTiffRenderer, type OpenComicResult, type ScannedComicFile, type ComicPage } from './comic-loader'
import { readStore, writeStore, deleteStore, deleteAllStore } from './store'

let mainWindow: BrowserWindow | null = null

const isDev = process.env.NODE_ENV === 'development'

// ── 启动分段计时（仅开发模式输出，用于定位启动慢的环节）──
const bootT0 = Date.now()
function bootLog(label: string): void {
  if (isDev) console.log(`[EasyComic][boot] +${Date.now() - bootT0}ms ${label}`)
}
bootLog('main module loaded')

// ── 便携版数据目录：将用户数据保存在可执行文件旁的 EasyComicData 中 ──
const portableExecutableDir = process.env.PORTABLE_EXECUTABLE_DIR?.trim()
if (portableExecutableDir) {
  const portableUserData = path.join(portableExecutableDir, 'EasyComicData')
  try {
    fs.mkdirSync(portableUserData, { recursive: true })
    app.setPath('userData', portableUserData)
    bootLog(`portable userData: ${portableUserData}`)
  } catch (err: any) {
    console.warn('[EasyComic] portable data directory unavailable, using default userData:', err?.message ?? err)
  }
}

// ═══════════════════════════════════════════
// 崩溃 / 异常日志（FB1 加固：用户偶发启动失败时用于定位）
// 位置：%APPDATA%/EasyComic/logs/crash-YYYY-MM-DD.log
// ═══════════════════════════════════════════
function getLogDir(): string {
  return path.join(app.getPath('userData'), 'logs')
}

/** 追加一条崩溃 / 异常日志；日志写入本身也做兜底，避免二次异常 */
function writeCrashLog(kind: string, detail: unknown): void {
  try {
    const dir = getLogDir()
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    const d = new Date()
    const pad = (n: number) => String(n).padStart(2, '0')
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
    const ts = `${day} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, '0')}`
    let text: string
    if (detail instanceof Error) text = detail.stack ?? `${detail.name}: ${detail.message}`
    else if (typeof detail === 'string') text = detail
    else {
      try { text = JSON.stringify(detail) } catch { text = String(detail) }
    }
    const header = `[${ts}] [${kind}] app=${app.getVersion()} electron=${process.versions.electron} chrome=${process.versions.chrome} node=${process.versions.node} platform=${process.platform}-${process.arch}`
    fs.appendFileSync(path.join(dir, `crash-${day}.log`), `${header}\n${text}\n\n`, 'utf-8')
  } catch {
    /* 日志写入失败时静默忽略 */
  }
}

// 全局兜底：任何未捕获异常 / 未处理 Promise 都落盘，避免"闪退无痕迹"
process.on('uncaughtException', (err) => {
  writeCrashLog('uncaughtException', err)
})
process.on('unhandledRejection', (reason) => {
  writeCrashLog('unhandledRejection', reason)
})

/** 首屏加速：主进程同步预读各 store 文件，打包成 base64 JSON 通过命令行参数传给 preload。
 *  不能放在 preload 里读 fs——preload 默认运行在 sandbox 中，直接 import fs/path/os 会导致
 *  脚本崩溃，electronAPI 无法暴露，应用退化成 demo 模式（数据"消失"）。 */
function buildBootstrap(): Record<string, unknown> {
  const STORE_DIR = path.join(app.getPath('userData'), 'user-data')
  const FILE_MAP: Record<string, string> = {
    'easycomic:comics': 'comics.json',
    'easycomic:progress': 'reading-progress.json',
    'easycomic:removed-sources': 'removed-sources.json',
    'easycomic:reader-settings': 'reader-settings.json',
    'easycomic:sidebar-order': 'sidebar-order.json',
    'easycomic:sort-type': 'sort-type.json',
    'easycomic:dismissed': 'dismissed-dialogs.json',
    'easycomic:language': 'easycomic_language.json',
    'easycomic:manual-order': 'easycomic_manual-order.json',
    'easycomic:cover-fix-v1': 'easycomic_cover-fix-v1.json'
  }
  const out: Record<string, unknown> = {}
  if (!fs.existsSync(STORE_DIR)) return out
  for (const [key, file] of Object.entries(FILE_MAP)) {
    try {
      const p = path.join(STORE_DIR, file)
      if (!fs.existsSync(p)) continue
      const raw = fs.readFileSync(p, 'utf-8')
      if (!raw.trim()) continue
      out[key] = JSON.parse(raw)
    } catch {
      /* 解析失败则忽略，渲染进程会走 IPC 兜底 */
    }
  }
  return out
}

// 注意：不要用 --lang / LANG 强制英文——那会把 navigator.language 与系统语言检测一起改掉。
// DevTools 的“中文可用”横幅已通过下方 disable-features + CSS 注入隐藏，无需改语言。

// 全局：禁用 Windows/Linux 的 Fluent / 系统原生（overlay）滚动条，
// 让 Chromium 回退到经典滚动条，从而 ::-webkit-scrollbar 自定义样式（胶囊形）能够生效。
// 注意：绝不能 enable "OverlayScrollbar" —— 否则 Chromium 会自己绘制 Fluent 浮层滚动条，
// 完全忽略 webkit 自定义 CSS（这正是之前“滚动条改不成胶囊 + 隐藏按钮失效”的根因）。
// 关键：必须同时禁用 OverlayScrollbar，否则 Chromium 在 Windows 11 上会继续使用
// Fluent overlay 滚动条并完全忽略 ::-webkit-scrollbar CSS。
const disableFeatures = ['FluentScrollbar', 'FluentOverlayScrollbar', 'OverlayScrollbar']
if (isDev) disableFeatures.push('DevToolsLanguageDetection')
app.commandLine.appendSwitch('disable-features', disableFeatures.join(','))

/** 加载前端内容（开发走 Vite，生产读本地 dist） */
function loadAppContent(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  if (isDev) {
    mainWindow.loadURL('http://localhost:5173').catch((err) => writeCrashLog('loadURL', err))
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html')).catch((err) => writeCrashLog('loadFile', err))
  }
}

// ═══ 主进程可见文案（错误页 / 系统对话框）═══
type MainLocale = 'zh-CN' | 'zh-TW' | 'en-US' | 'ja-JP' | 'ko-KR' | 'es-ES' | 'fr-FR' | 'de-DE' | 'it-IT' | 'pt-BR' | 'ru-RU'

function normalizeMainLocale(raw: string | null | undefined): MainLocale {
  const v = (raw ?? '').toLowerCase()
  if (v.startsWith('zh')) return v.includes('tw') || v.includes('hk') || v.includes('hant') ? 'zh-TW' : 'zh-CN'
  if (v.startsWith('ja')) return 'ja-JP'
  if (v.startsWith('ko')) return 'ko-KR'
  if (v.startsWith('es')) return 'es-ES'
  if (v.startsWith('fr')) return 'fr-FR'
  if (v.startsWith('de')) return 'de-DE'
  if (v.startsWith('it')) return 'it-IT'
  if (v.startsWith('pt')) return 'pt-BR'
  if (v.startsWith('ru')) return 'ru-RU'
  return 'en-US'
}

function getMainLocale(): MainLocale {
  try {
    const saved = readStore<string>('easycomic:language')
    return normalizeMainLocale(saved && saved !== 'system' ? saved : app.getSystemLocale())
  } catch {
    return normalizeMainLocale(app.getSystemLocale())
  }
}

const MAIN_TEXT: Record<MainLocale, Record<string, string>> = {
  'zh-CN': {
    loadFailedTitle: '页面加载失败', loadFailedBody: 'EasyComic 未能加载界面资源，请重新启动应用后再试。', errorCode: '错误代码', logDir: '日志目录', startupFailed: 'EasyComic 启动失败', windowFailed: '窗口创建失败，请查看日志目录：', initFailed: '初始化失败，请查看日志目录：', importFolder: '导入漫画文件夹', openComic: '打开漫画文件', comicArchive: '漫画/压缩包', images: '图片', allFiles: '所有文件', chooseCover: '选择封面图片'
  },
  'zh-TW': {
    loadFailedTitle: '頁面載入失敗', loadFailedBody: 'EasyComic 無法載入介面資源，請重新啟動應用程式後再試。', errorCode: '錯誤代碼', logDir: '日誌目錄', startupFailed: 'EasyComic 啟動失敗', windowFailed: '視窗建立失敗，請查看日誌目錄：', initFailed: '初始化失敗，請查看日誌目錄：', importFolder: '匯入漫畫資料夾', openComic: '開啟漫畫檔案', comicArchive: '漫畫/壓縮檔', images: '圖片', allFiles: '所有檔案', chooseCover: '選擇封面圖片'
  },
  'en-US': {
    loadFailedTitle: 'Failed to load page', loadFailedBody: 'EasyComic could not load its interface resources. Please restart the application.', errorCode: 'Error code', logDir: 'Log directory', startupFailed: 'EasyComic failed to start', windowFailed: 'Could not create the window. Check the log directory:', initFailed: 'Initialization failed. Check the log directory:', importFolder: 'Import comics folder', openComic: 'Open comic file', comicArchive: 'Comics / archives', images: 'Images', allFiles: 'All files', chooseCover: 'Choose cover image'
  },
  'ja-JP': { loadFailedTitle: 'ページの読み込みに失敗しました', loadFailedBody: 'EasyComic は画面リソースを読み込めませんでした。アプリを再起動してください。', errorCode: 'エラーコード', logDir: 'ログフォルダー', startupFailed: 'EasyComic の起動に失敗しました', windowFailed: 'ウィンドウを作成できませんでした。ログを確認してください：', initFailed: '初期化に失敗しました。ログを確認してください：', importFolder: '漫画フォルダーを読み込む', openComic: '漫画ファイルを開く', comicArchive: '漫画/アーカイブ', images: '画像', allFiles: 'すべてのファイル', chooseCover: '表紙画像を選択' },
  'ko-KR': { loadFailedTitle: '페이지를 불러오지 못했습니다', loadFailedBody: 'EasyComic이 인터페이스 리소스를 불러오지 못했습니다. 앱을 다시 시작하세요.', errorCode: '오류 코드', logDir: '로그 폴더', startupFailed: 'EasyComic 시작 실패', windowFailed: '창을 만들지 못했습니다. 로그를 확인하세요:', initFailed: '초기화하지 못했습니다. 로그를 확인하세요:', importFolder: '만화 폴더 가져오기', openComic: '만화 파일 열기', comicArchive: '만화/압축 파일', images: '이미지', allFiles: '모든 파일', chooseCover: '표지 이미지 선택' },
  'es-ES': { loadFailedTitle: 'No se pudo cargar la página', loadFailedBody: 'EasyComic no pudo cargar los recursos de la interfaz. Reinicia la aplicación.', errorCode: 'Código de error', logDir: 'Carpeta de registros', startupFailed: 'EasyComic no pudo iniciarse', windowFailed: 'No se pudo crear la ventana. Revisa los registros:', initFailed: 'Error de inicialización. Revisa los registros:', importFolder: 'Importar carpeta de cómics', openComic: 'Abrir archivo de cómic', comicArchive: 'Cómics/archivos', images: 'Imágenes', allFiles: 'Todos los archivos', chooseCover: 'Elegir imagen de portada' },
  'fr-FR': { loadFailedTitle: 'Échec du chargement', loadFailedBody: 'EasyComic n’a pas pu charger les ressources de l’interface. Redémarrez l’application.', errorCode: 'Code d’erreur', logDir: 'Dossier des journaux', startupFailed: 'Échec du démarrage d’EasyComic', windowFailed: 'Impossible de créer la fenêtre. Consultez les journaux :', initFailed: 'Échec de l’initialisation. Consultez les journaux :', importFolder: 'Importer un dossier de BD', openComic: 'Ouvrir un fichier de BD', comicArchive: 'BD/archives', images: 'Images', allFiles: 'Tous les fichiers', chooseCover: 'Choisir l’image de couverture' },
  'de-DE': { loadFailedTitle: 'Seite konnte nicht geladen werden', loadFailedBody: 'EasyComic konnte die Oberflächenressourcen nicht laden. Bitte starte die App neu.', errorCode: 'Fehlercode', logDir: 'Protokollordner', startupFailed: 'EasyComic konnte nicht gestartet werden', windowFailed: 'Fenster konnte nicht erstellt werden. Prüfe den Protokollordner:', initFailed: 'Initialisierung fehlgeschlagen. Prüfe den Protokollordner:', importFolder: 'Comic-Ordner importieren', openComic: 'Comic-Datei öffnen', comicArchive: 'Comics/Archive', images: 'Bilder', allFiles: 'Alle Dateien', chooseCover: 'Titelbild auswählen' },
  'it-IT': { loadFailedTitle: 'Impossibile caricare la pagina', loadFailedBody: 'EasyComic non ha potuto caricare le risorse dell’interfaccia. Riavvia l’app.', errorCode: 'Codice errore', logDir: 'Cartella log', startupFailed: 'Avvio di EasyComic non riuscito', windowFailed: 'Impossibile creare la finestra. Controlla i log:', initFailed: 'Inizializzazione non riuscita. Controlla i log:', importFolder: 'Importa cartella fumetti', openComic: 'Apri file fumetto', comicArchive: 'Fumetti/archivi', images: 'Immagini', allFiles: 'Tutti i file', chooseCover: 'Scegli immagine di copertina' },
  'pt-BR': { loadFailedTitle: 'Falha ao carregar a página', loadFailedBody: 'O EasyComic não conseguiu carregar os recursos da interface. Reinicie o aplicativo.', errorCode: 'Código do erro', logDir: 'Pasta de logs', startupFailed: 'Falha ao iniciar o EasyComic', windowFailed: 'Não foi possível criar a janela. Verifique os logs:', initFailed: 'Falha na inicialização. Verifique os logs:', importFolder: 'Importar pasta de quadrinhos', openComic: 'Abrir arquivo de quadrinho', comicArchive: 'Quadrinhos/arquivos', images: 'Imagens', allFiles: 'Todos os arquivos', chooseCover: 'Escolher imagem de capa' },
  'ru-RU': { loadFailedTitle: 'Не удалось загрузить страницу', loadFailedBody: 'EasyComic не смог загрузить ресурсы интерфейса. Перезапустите приложение.', errorCode: 'Код ошибки', logDir: 'Папка журналов', startupFailed: 'Не удалось запустить EasyComic', windowFailed: 'Не удалось создать окно. Проверьте журналы:', initFailed: 'Ошибка инициализации. Проверьте журналы:', importFolder: 'Импорт папки с комиксами', openComic: 'Открыть файл комикса', comicArchive: 'Комиксы/архивы', images: 'Изображения', allFiles: 'Все файлы', chooseCover: 'Выбрать обложку' }
}

function mt(key: string): string {
  return MAIN_TEXT[getMainLocale()][key] ?? MAIN_TEXT['en-US'][key] ?? key
}

/** 前端加载失败时显示内置错误页（避免白屏 / 静默失败） */
function showLoadErrorPage(code: number, desc: string, url: string): void {
  if (!mainWindow || mainWindow.isDestroyed()) return
  const locale = getMainLocale()
  const html = `<!DOCTYPE html><html lang="${locale}"><head><meta charset="UTF-8"><title>EasyComic</title>
<style>
  html,body{height:100%;margin:0;background:#1E2020;color:#E9E8EF;font-family:system-ui,"Segoe UI","Microsoft YaHei",sans-serif}
  .wrap{height:100%;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;padding:32px;box-sizing:border-box;text-align:center}
  h1{font-size:20px;margin:0}
  p{margin:0;color:rgba(233,232,239,.62);font-size:13px;line-height:1.7;word-break:break-all}
  .meta{color:rgba(233,232,239,.4);font-size:12px}
</style></head>
<body><div class="wrap">
  <h1>${mt('loadFailedTitle')}</h1>
  <p>${mt('loadFailedBody')}</p>
  <p class="meta">${mt('errorCode')}: ${code}　${desc}</p>
  <p class="meta">${mt('logDir')}: ${getLogDir()}</p>
</div></body></html>`
  void url
  mainWindow.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html)).catch(() => {})
}

function createWindow(): void {
  try {
    mainWindow = new BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 800,
      minHeight: 600,
      frame: false,
      backgroundColor: '#1E2020',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        // 强制使用经典滚动条，确保 ::-webkit-scrollbar CSS 生效。
        // 命令行 disable-features 负责全局开关，disableBlinkFeatures 负责 Blink 层特性。
        disableBlinkFeatures: 'FluentScrollbar,FluentOverlayScrollbar,OverlayScrollbar'
      }
    })
  } catch (err) {
    writeCrashLog('createWindow', err)
    try {
      dialog.showErrorBox(mt('startupFailed'), `${mt('windowFailed')}\n${getLogDir()}`)
    } catch { /* ignore */ }
    app.quit()
    return
  }

  // 页面加载失败兜底：先自动重试，仍失败则显示内置错误页
  let loadRetry = 0
  mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    if (code === -3) return // ERR_ABORTED：正常导航取消，忽略
    writeCrashLog('did-fail-load', `code=${code} desc=${desc} url=${url}`)
    if (loadRetry < 2) {
      loadRetry++
      setTimeout(() => loadAppContent(), 600)
    } else {
      showLoadErrorPage(code, desc, url)
    }
  })

  bootLog('main window created')
  mainWindow.webContents.on('did-finish-load', () => bootLog('main did-finish-load'))

  loadAppContent()

  if (isDev) {
    // 不再自动打开 DevTools，避免每次启动都弹出窗口。
    // 保留手动打开时关闭中文提示横幅的逻辑（F12 / Ctrl+Shift+I 仍可打开）。
    const hideDevToolsBanner = () => {
      const devTools = mainWindow?.webContents.devToolsWebContents
      if (!devTools || devTools.isDestroyed()) return
      const script = `
        (function(){
          const style = document.createElement('style');
          style.textContent = '.system-banner,.system-banner-container,.banner,.infobar,.locale-banner,.dev-toolbar,.suggested-lang-banner{display:none!important}';
          document.head.appendChild(style);
          document.querySelectorAll('.system-banner,.system-banner-container,.banner,.infobar,.locale-banner,.dev-toolbar,.suggested-lang-banner').forEach(el => el.remove());
        })();
      `
      devTools.executeJavaScript(script).catch(() => {})
    }
    mainWindow.webContents.on('devtools-opened', () => {
      hideDevToolsBanner()
      const devTools = mainWindow?.webContents.devToolsWebContents
      if (devTools && !devTools.isDestroyed()) {
        devTools.on('did-finish-load', hideDevToolsBanner)
      }
      // DevTools DOM 可能延迟加载，多次尝试
      setTimeout(hideDevToolsBanner, 500)
      setTimeout(hideDevToolsBanner, 1500)
      setTimeout(hideDevToolsBanner, 3000)
    })
  }

  mainWindow.on('closed', () => {
    mainWindow = null
    // 销毁隐藏的 PDF 渲染窗口，否则它会阻止 window-all-closed 触发，
    // 导致主进程在后台残留（多次开关后出现多个 EasyComic 后台进程）。
    if (pdfRendererWindow && !pdfRendererWindow.isDestroyed()) {
      pdfRendererWindow.destroy()
      pdfRendererWindow = null
    }
  })
}

// ═══════════════════════════════════════════
// 隐藏 PDF 渲染窗口
// ═══════════════════════════════════════════
// PDF.js 依赖浏览器 DOM/canvas；若在 Electron 主进程（Node 环境）中加载
// 原生图形模块，会触发 STATUS_HEAP_CORRUPTION (0xC0000374)。
// 因此创建一个不可见的 BrowserWindow，在里面用 Chromium 原生 canvas 按需渲染
// 单页 PDF，再通过 IPC 把结果传回主进程（懒加载，避免一次性渲染全部页）。

let pdfRendererWindow: BrowserWindow | null = null
/** 懒创建后的就绪状态：必须等隐藏窗口注册完 IPC 监听器（pdf:ready 握手）才能发请求 */
let pdfReadyState: 'idle' | 'loading' | 'ready' = 'idle'
let pdfReadyPromise: Promise<boolean> | null = null
let pdfReadyResolve: ((ok: boolean) => void) | null = null
let pdfReadyTimer: NodeJS.Timeout | null = null

function settlePdfReady(ok: boolean): void {
  if (pdfReadyTimer) {
    clearTimeout(pdfReadyTimer)
    pdfReadyTimer = null
  }
  if (ok) pdfReadyState = 'ready'
  else if (pdfReadyState !== 'ready') pdfReadyState = 'idle'
  const resolve = pdfReadyResolve
  pdfReadyResolve = null
  if (resolve) resolve(ok)
}

function createPdfRendererWindow() {
  if (pdfRendererWindow && !pdfRendererWindow.isDestroyed()) return

  pdfReadyState = 'loading'
  pdfReadyPromise = new Promise<boolean>((resolve) => {
    pdfReadyResolve = resolve
  })
  if (pdfReadyTimer) clearTimeout(pdfReadyTimer)
  pdfReadyTimer = setTimeout(() => {
    if (pdfReadyState !== 'ready') {
      writeCrashLog('pdf-window-ready-timeout', 'PDF 隐藏窗口 15s 内未就绪')
      settlePdfReady(false)
    }
  }, 15000)

  pdfRendererWindow = new BrowserWindow({
    show: false,
    width: 1,
    height: 1,
    webPreferences: {
      nodeIntegration: true,
      contextIsolation: false,
      webSecurity: false,
      allowRunningInsecureContent: true
    }
  })

  pdfRendererWindow.on('closed', () => {
    onPdfWindowGone()
  })
  // 'crashed' 在运行时有效（隐藏渲染窗口崩溃时触发），但当前 @types/electron
  // 未将该事件收录进 webContents.on 的重载联合类型，故对 webContents 做局部转换。
  ;(pdfRendererWindow.webContents as any).on('crashed', () => {
    onPdfWindowGone()
  })
  pdfRendererWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
    writeCrashLog('pdf-window-did-fail-load', `code=${code} desc=${desc} url=${url}`)
    settlePdfReady(false)
  })

  // 构造内嵌 HTML，通过 data URL 加载，避免额外的静态文件分发。
  // 隐藏窗口的 origin 是 data: URL，需要 webSecurity:false 才能加载 file:// 的 pdfjs。
  const pdfjsPath = path.resolve(__dirname, '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.mjs')
  const workerPath = path.resolve(__dirname, '..', 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.mjs')
  const utifPath = path.resolve(__dirname, '..', 'node_modules', 'utif', 'UTIF.js')

  const html = `<!DOCTYPE html>
<html>
<head><meta charset="UTF-8"></head>
<body>
<script type="module">
  const dynamicImport = new Function('specifier', 'return import(specifier)');
  const pdfjsLib = await dynamicImport('file:///${pdfjsPath.replace(/\\/g, '/')}');
  pdfjsLib.GlobalWorkerOptions.workerSrc = 'file:///${workerPath.replace(/\\/g, '/')}';

  const { ipcRenderer } = require('electron');
  const UTIF = require(${JSON.stringify(utifPath)});

  const MAX_OUTPUT_PX = 1920;
  const docCache = new Map(); // filePath -> { pdf, lastUsed }
  const MAX_DOCS = 2;

  async function getDoc(filePath) {
    let entry = docCache.get(filePath);
    if (entry) { entry.lastUsed = Date.now(); return entry.pdf; }
    const pdf = await pdfjsLib.getDocument(filePath).promise;
    entry = { pdf, lastUsed: Date.now() };
    docCache.set(filePath, entry);
    if (docCache.size > MAX_DOCS) {
      let oldestKey = null, oldest = Infinity;
      for (const [k, v] of docCache) { if (v.lastUsed < oldest) { oldest = v.lastUsed; oldestKey = k; } }
      if (oldestKey) docCache.delete(oldestKey);
    }
    return pdf;
  }

  async function renderPage(filePath, index) {
    const pdf = await getDoc(filePath);
    const page = await pdf.getPage(index + 1);
    const rawViewport = page.getViewport({ scale: 1 });
    const scale = Math.min(2, MAX_OUTPUT_PX / Math.max(rawViewport.width, rawViewport.height));
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;
    return { index, name: 'page-' + (index + 1) + '.jpg', dataUrl: canvas.toDataURL('image/jpeg', 0.92) };
  }

  // TIFF：用 UTIF 解码为 RGBA，再经 canvas 缩放编码为 JPEG（Chromium <img> 不支持 TIFF）
  // JPEG-in-TIFF（compression 6/7）UTIF 不支持，改为提取内嵌 JPEG 交给浏览器原生解码
  async function renderJpegTiffPage(ab, ifd, index) {
    const offsets = ifd.t273 || [];
    const counts = ifd.t279 || [];
    const width = Number(ifd.t256 ? ifd.t256[0] : ifd.width);
    const height = Number(ifd.t257 ? ifd.t257[0] : ifd.height);
    const rowsPerStrip = Number(ifd.t278 ? ifd.t278[0] : height);
    if (!offsets.length) throw new Error('TIFF 内嵌 JPEG 数据为空');
    // JPEGTables(t347)：压缩方式 7 时，除首条外的 strip 通常缺少 DQT/DHT，需要把表插到 SOI 之后
    const tables = ifd.t347 ? new Uint8Array(Object.values(ifd.t347).map(Number)) : null;
    const hasTables = (u8) => {
      for (let k = 0; k < u8.length - 1; k++) if (u8[k] === 0xFF && u8[k + 1] === 0xDB) return true;
      return false;
    };

    // JPEG-in-TIFF 每页由多条独立 JPEG（按 rowsPerStrip 分条）组成，逐条解码并纵向拼接
    const full = document.createElement('canvas');
    full.width = width;
    full.height = height;
    const ctx = full.getContext('2d');
    for (let i = 0; i < offsets.length; i++) {
      const off = Number(offsets[i]);
      const len = counts.length > i ? Number(counts[i]) : (i + 1 < offsets.length ? Number(offsets[i + 1]) - off : ab.byteLength - off);
      if (len <= 0) continue;
      let jpeg = new Uint8Array(ab, off, len);
      if (tables && tables.length > 4 && !hasTables(jpeg)) {
        const merged = new Uint8Array(2 + (tables.length - 4) + (jpeg.length - 2));
        merged[0] = 0xFF; merged[1] = 0xD8;
        merged.set(tables.subarray(2, tables.length - 2), 2);
        merged.set(jpeg.subarray(2), 2 + tables.length - 4);
        jpeg = merged;
      }
      const bmp = await createImageBitmap(new Blob([jpeg], { type: 'image/jpeg' }));
      ctx.drawImage(bmp, 0, i * rowsPerStrip);
      if (bmp.close) bmp.close();
    }

    const scale = Math.min(1, MAX_OUTPUT_PX / Math.max(width, height));
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(full, 0, 0, w, h);
    return { index, name: 'page-' + (index + 1) + '.jpg', dataUrl: out.toDataURL('image/jpeg', 0.92) };
  }

  const tiffPageCache = new Map();
  const MAX_TIFF_PAGES = 6;

  async function renderTiffPage(filePath, index) {
    const cacheKey = filePath + '#' + index;
    const cachedPage = tiffPageCache.get(cacheKey);
    if (cachedPage) return cachedPage;
    const page = await renderTiffPageUncached(filePath, index);
    tiffPageCache.set(cacheKey, page);
    if (tiffPageCache.size > MAX_TIFF_PAGES) {
      const firstKey = tiffPageCache.keys().next().value;
      if (firstKey !== undefined) tiffPageCache.delete(firstKey);
    }
    return page;
  }

  async function renderTiffPageUncached(filePath, index) {
    const fs = require('fs');
    const buf = fs.readFileSync(filePath);
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
    const ifds = UTIF.decode(ab);
    const ifd = ifds[index] || ifds[0];
    if (!ifd) throw new Error('TIFF 无可解码页面');
    const compression = ifd.t259 ? Number(ifd.t259[0]) : 1;
    if (compression === 6 || compression === 7) {
      return await renderJpegTiffPage(ab, ifd, index);
    }
    UTIF.decodeImage(ab, ifd);
    const rgba = UTIF.toRGBA8(ifd);
    const sw = ifd.width, sh = ifd.height;
    const src = document.createElement('canvas');
    src.width = sw; src.height = sh;
    const sctx = src.getContext('2d');
    const imgData = sctx.createImageData(sw, sh);
    imgData.data.set(rgba);
    sctx.putImageData(imgData, 0, 0);
    const scale = Math.min(1, MAX_OUTPUT_PX / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const out = document.createElement('canvas');
    out.width = w; out.height = h;
    out.getContext('2d').drawImage(src, 0, 0, w, h);
    return { index, name: 'page-' + (index + 1) + '.jpg', dataUrl: out.toDataURL('image/jpeg', 0.92) };
  }

  ipcRenderer.on('pdf:open', async (event, { reqId, filePath }) => {
    try {
      const pdf = await getDoc(filePath);
      ipcRenderer.send('pdf:open-result', { reqId, success: true, pageCount: pdf.numPages });
    } catch (err) {
      ipcRenderer.send('pdf:open-result', { reqId, success: false, error: err?.message || String(err) });
    }
  });

  ipcRenderer.on('pdf:renderPage', async (event, { reqId, filePath, index }) => {
    try {
      const page = await renderPage(filePath, index);
      ipcRenderer.send('pdf:page-result', { reqId, success: true, page });
    } catch (err) {
      ipcRenderer.send('pdf:page-result', { reqId, success: false, error: err?.message || String(err) });
    }
  });

  ipcRenderer.on('tiff:open', async (event, { reqId, filePath }) => {
    try {
      const fs = require('fs');
      const buf = fs.readFileSync(filePath);
      const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
      const ifds = UTIF.decode(ab);
      ipcRenderer.send('tiff:open-result', { reqId, success: true, pageCount: ifds.length });
    } catch (err) {
      ipcRenderer.send('tiff:open-result', { reqId, success: false, error: err?.message || String(err) });
    }
  });

  ipcRenderer.on('tiff:renderPage', async (event, { reqId, filePath, index }) => {
    try {
      const page = await renderTiffPage(filePath, index);
      ipcRenderer.send('tiff:page-result', { reqId, success: true, page });
    } catch (err) {
      ipcRenderer.send('tiff:page-result', { reqId, success: false, error: err?.message || String(err) });
    }
  });

  // 监听器已全部注册 → 通知主进程可安全发请求（懒创建时避免首包丢失）
  ipcRenderer.send('pdf:ready');
</script>
</body>
</html>`

  pdfRendererWindow.loadURL('data:text/html;base64,' + Buffer.from(html, 'utf-8').toString('base64'))
}

// ─── PDF 渲染请求管理（reqId 匹配 + 超时 + 窗口崩溃自愈）───
const pdfPending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; timer?: NodeJS.Timeout }>()
let pdfReqId = 0

function onPdfWindowGone() {
  for (const [, p] of pdfPending) {
    if (p.timer) clearTimeout(p.timer)
    p.reject(new Error('PDF 渲染窗口已关闭'))
  }
  pdfPending.clear()
  pdfRendererWindow = null
  pdfReadyPromise = null
  settlePdfReady(false)
}

function ensurePdfWindow(): BrowserWindow | null {
  if (!pdfRendererWindow || pdfRendererWindow.isDestroyed()) {
    try { createPdfRendererWindow() } catch { return null }
  }
  return pdfRendererWindow
}

/** 懒创建并等待就绪握手；超时 / 失败返回 null（不影响应用启动） */
async function ensurePdfWindowReady(): Promise<BrowserWindow | null> {
  const win = ensurePdfWindow()
  if (!win) return null
  if (pdfReadyState === 'ready') return win
  const ok = await (pdfReadyPromise ?? Promise.resolve(false))
  if (!ok || !pdfRendererWindow || pdfRendererWindow.isDestroyed()) return null
  return pdfRendererWindow
}

function pdfRequest<T>(send: (reqId: number) => void, timeoutMs = 30000): Promise<T> {
  const reqId = ++pdfReqId
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pdfPending.delete(reqId)
      reject(new Error('PDF 渲染超时'))
    }, timeoutMs)
    pdfPending.set(reqId, { resolve, reject, timer })
    send(reqId)
  })
}

// 把隐藏窗口的渲染能力注入 comic-loader。
setPdfRenderer({
  async openPdf(filePath: string) {
    const win = await ensurePdfWindowReady()
    if (!win) throw new Error('PDF 渲染窗口未就绪')
    return pdfRequest<{ pageCount: number }>((reqId) =>
      win.webContents.send('pdf:open', { reqId, filePath })
    )
  },
  async renderPdfPage(filePath: string, index: number) {
    const win = await ensurePdfWindowReady()
    if (!win) throw new Error('PDF 渲染窗口未就绪')
    return pdfRequest<ComicPage>((reqId) =>
      win.webContents.send('pdf:renderPage', { reqId, filePath, index })
    )
  }
})

// TIFF 复用同一个隐藏渲染窗口（UTIF 解码 + canvas 编码）
setTiffRenderer({
  async openTiff(filePath: string) {
    const win = await ensurePdfWindowReady()
    if (!win) throw new Error('文档渲染窗口未就绪')
    return pdfRequest<{ pageCount: number }>((reqId) =>
      win.webContents.send('tiff:open', { reqId, filePath })
    )
  },
  async renderTiffPage(filePath: string, index: number) {
    const win = await ensurePdfWindowReady()
    if (!win) throw new Error('文档渲染窗口未就绪')
    return pdfRequest<ComicPage>((reqId) =>
      win.webContents.send('tiff:renderPage', { reqId, filePath, index })
    )
  }
})

ipcMain.on('pdf:ready', (event) => {
  if (!pdfRendererWindow || event.sender !== pdfRendererWindow.webContents) return
  settlePdfReady(true)
})

ipcMain.on('pdf:open-result', (event, msg: { reqId: number; success: boolean; pageCount?: number; error?: string }) => {
  if (!pdfRendererWindow || event.sender !== pdfRendererWindow.webContents) return
  const p = pdfPending.get(msg.reqId)
  if (!p) return
  pdfPending.delete(msg.reqId)
  if (p.timer) clearTimeout(p.timer)
  if (msg.success && msg.pageCount != null) p.resolve({ pageCount: msg.pageCount })
  else p.reject(new Error(msg.error ?? 'PDF 打开失败'))
})

ipcMain.on('pdf:page-result', (event, msg: { reqId: number; success: boolean; page?: ComicPage; error?: string }) => {
  if (!pdfRendererWindow || event.sender !== pdfRendererWindow.webContents) return
  const p = pdfPending.get(msg.reqId)
  if (!p) return
  pdfPending.delete(msg.reqId)
  if (p.timer) clearTimeout(p.timer)
  if (msg.success && msg.page) p.resolve(msg.page)
  else p.reject(new Error(msg.error ?? 'PDF 渲染失败'))
})

ipcMain.on('tiff:open-result', (event, msg: { reqId: number; success: boolean; pageCount?: number; error?: string }) => {
  if (!pdfRendererWindow || event.sender !== pdfRendererWindow.webContents) return
  const p = pdfPending.get(msg.reqId)
  if (!p) return
  pdfPending.delete(msg.reqId)
  if (p.timer) clearTimeout(p.timer)
  if (msg.success && msg.pageCount != null) p.resolve({ pageCount: msg.pageCount })
  else p.reject(new Error(msg.error ?? 'TIFF 打开失败'))
})

ipcMain.on('tiff:page-result', (event, msg: { reqId: number; success: boolean; page?: ComicPage; error?: string }) => {
  if (!pdfRendererWindow || event.sender !== pdfRendererWindow.webContents) return
  const p = pdfPending.get(msg.reqId)
  if (!p) return
  pdfPending.delete(msg.reqId)
  if (p.timer) clearTimeout(p.timer)
  if (msg.success && msg.page) p.resolve(msg.page)
  else p.reject(new Error(msg.error ?? 'TIFF 渲染失败'))
})

// 渲染进程 / 子进程（GPU、utility 等）崩溃：落盘日志；主窗口渲染崩溃时自动重载一次
let renderCrashReloadAt = 0
app.on('render-process-gone', (_event, webContents, details) => {
  let url = ''
  try { url = webContents.getURL() } catch { /* ignore */ }
  writeCrashLog('render-process-gone', `reason=${details.reason} exitCode=${details.exitCode} url=${url}`)
  if (details.reason === 'clean-exit') return
  if (mainWindow && !mainWindow.isDestroyed() && webContents === mainWindow.webContents) {
    const now = Date.now()
    if (now - renderCrashReloadAt > 60000) {
      renderCrashReloadAt = now
      setTimeout(() => { try { mainWindow?.reload() } catch { /* ignore */ } }, 400)
    }
  }
})

app.on('child-process-gone', (_event, details) => {
  writeCrashLog('child-process-gone', `type=${details.type} reason=${details.reason} exitCode=${details.exitCode}`)
})

app.whenReady().then(() => {
  bootLog('app ready')
  createWindow()
  // PDF 隐藏窗口改为按需创建（见 ensurePdfWindowReady），减少启动期风险

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow()
    }
  })
}).catch((err) => {
  writeCrashLog('whenReady', err)
  try {
    dialog.showErrorBox(mt('startupFailed'), `${mt('initFailed')}\n${getLogDir()}`)
  } catch { /* ignore */ }
  app.quit()
})

// 双保险：退出前确保隐藏的 PDF 渲染窗口被销毁，避免主进程残留。
app.on('before-quit', () => {
  if (pdfRendererWindow && !pdfRendererWindow.isDestroyed()) {
    pdfRendererWindow.destroy()
    pdfRendererWindow = null
  }
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

ipcMain.handle('window:minimize', () => {
  mainWindow?.minimize()
})

ipcMain.handle('window:maximize', () => {
  if (mainWindow?.isMaximized()) {
    mainWindow.unmaximize()
    return false
  } else {
    mainWindow?.maximize()
    return true
  }
})

ipcMain.handle('window:close', () => {
  mainWindow?.close()
})

ipcMain.handle('window:isMaximized', () => {
  return mainWindow?.isMaximized() ?? false
})

ipcMain.handle('comic:pickFolder', async (): Promise<string | null> => {
  if (!mainWindow) return null
  const res = await dialog.showOpenDialog(mainWindow, {
    title: mt('importFolder'),
    properties: ['openDirectory']
  })
  if (res.canceled || !res.filePaths.length) return null
  console.log(`[EasyComic] pickFolder: "${res.filePaths[0]}"`)
  return res.filePaths[0]
})

ipcMain.handle('comic:pickFile', async (): Promise<string | null> => {
  if (!mainWindow) return null
  const res = await dialog.showOpenDialog(mainWindow, {
    title: mt('openComic'),
    properties: ['openFile'],
    filters: [
      {
        name: mt('comicArchive'),
        extensions: ['cbz', 'zip', 'cbt', 'tar', 'pdf', 'cbr', 'cb7', '7z', 'rar', 'epub', 'fb2']
      },
      { name: mt('images'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp'] },
      { name: mt('allFiles'), extensions: ['*'] }
    ]
  })
  if (res.canceled || !res.filePaths.length) return null
  return res.filePaths[0]
})

// ─── 打开漫画：只解析页结构 + 首图（不加载全部页面）───
ipcMain.handle('comic:load', async (_e, sourcePath: string): Promise<OpenComicResult> => {
  try {
    const result = await openComic(sourcePath)
    console.log(`[EasyComic] openComic("${sourcePath}"): ${result.pageCount} pages`)
    return result
  } catch (err: any) {
    console.error(`[EasyComic] openComic("${sourcePath}") error:`, err?.message)
    throw err
  }
})

// ─── 按需取单页（懒加载核心）：渲染进程只请求当前可见页及缓冲页 ───
ipcMain.handle('comic:loadPage', async (_e, sourcePath: string, index: number): Promise<ComicPage | null> => {
  try {
    return await getPage(sourcePath, index)
  } catch (err: any) {
    console.error(`[EasyComic] getPage("${sourcePath}", ${index}) error:`, err?.message)
    throw err
  }
})

ipcMain.handle('comic:scanFolder', (_e, folderPath: string): ScannedComicFile[] => {
  try {
    const results = scanFolder(folderPath)
    console.log(`[EasyComic] scanFolder("${folderPath}") found ${results.length} files`)
    if (results.length > 0) {
      results.forEach(r => console.log(`  - ${r.path}`))
    }
    return results
  } catch (err: any) {
    console.error(`[EasyComic] scanFolder error: ${err?.message}`)
    return []
  }
})

ipcMain.handle('comic:pickCoverImage', async (): Promise<{ dataUrl: string } | null> => {
  if (!mainWindow) return null
  const res = await dialog.showOpenDialog(mainWindow, {
    title: mt('chooseCover'),
    properties: ['openFile'],
    filters: [
      { name: mt('images'), extensions: ['jpg', 'jpeg', 'png', 'webp', 'avif', 'gif', 'bmp'] }
    ]
  })
  if (res.canceled || !res.filePaths.length) return null
  const dataUrl = readImageAsDataUrl(res.filePaths[0])
  return { dataUrl }
})

// ─── 封面缩略图磁盘缓存 ───
// 书库不再持久化整张大图（base64），改为：导入时把首图缩成小缩略图写入
// user-data/covers/<id>.jpg，comics.json 只存相对路径 coverPath，启动/翻书库时按需读取。
// 这彻底解决 comics.json 随书库膨胀（每本存首图全分辨率 base64）导致的文件变大、启动变慢问题。
const USER_DATA_DIR = path.join(app.getPath('userData'), 'user-data')
const COVERS_DIR = path.join(USER_DATA_DIR, 'covers')

function ensureCoversDir(): void {
  if (!fs.existsSync(COVERS_DIR)) {
    fs.mkdirSync(COVERS_DIR, { recursive: true })
  }
}

/** 把相对/绝对封面路径统一解析为绝对路径 */
function resolveCoverPath(coverPath: string): string {
  if (!coverPath) return ''
  return path.isAbsolute(coverPath) ? coverPath : path.join(USER_DATA_DIR, coverPath)
}

ipcMain.handle('comic:saveCover', (_e, { id, dataUrl }: { id: string; dataUrl: string }): string | null => {
  try {
    if (!id || !dataUrl) return null
    const m = /^data:([^;]+);base64,(.*)$/.exec(dataUrl)
    if (!m) return null
    ensureCoversDir()
    const file = path.join(COVERS_DIR, `${id}.jpg`)
    fs.writeFileSync(file, Buffer.from(m[2], 'base64'))
    // 返回相对路径，便于 userData 迁移/重定位
    return `covers/${id}.jpg`
  } catch (err: any) {
    console.error(`[EasyComic] saveCover("${id}") failed:`, err?.message ?? err)
    return null
  }
})

let coverReqCount = 0
ipcMain.handle('comic:getCover', async (_e, coverPath: string): Promise<string | null> => {
  coverReqCount++
  bootLog(`comic:getCover #${coverReqCount} ${path.basename(coverPath || '')}`)
  try {
    const file = resolveCoverPath(coverPath)
    if (!file || !fs.existsSync(file)) return null
    const buf = fs.readFileSync(file)
    const ext = path.extname(file).toLowerCase()
    const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg'
    return `data:${mime};base64,${buf.toString('base64')}`
  } catch (err: any) {
    console.error(`[EasyComic] getCover("${coverPath}") failed:`, err?.message ?? err)
    return null
  }
})

ipcMain.handle('comic:deleteCover', (_e, coverPath: string): void => {
  try {
    const file = resolveCoverPath(coverPath)
    if (file && fs.existsSync(file)) fs.unlinkSync(file)
  } catch (err: any) {
    console.error(`[EasyComic] deleteCover("${coverPath}") failed:`, err?.message ?? err)
  }
})

// ═══ 用户数据持久化（存储在 userData/user-data/*.json 便于版本升级保留） ═══
ipcMain.handle('store:read', (_e: unknown, key: string) => readStore(key))
ipcMain.handle('store:write', (_e: unknown, key: string, value: unknown): boolean => writeStore(key, value))
ipcMain.handle('store:delete', (_e: unknown, key: string): boolean => deleteStore(key))
ipcMain.handle('store:clear-all', (): boolean => deleteAllStore())
// 首屏加速：preload 通过同步 IPC 获取主进程已读好的 store 快照，避免在 sandbox 中读 fs。
ipcMain.on('store:bootstrap', (event) => {
  bootLog('store:bootstrap (sync from renderer)')
  event.returnValue = buildBootstrap()
})

// ═══ 应用信息 ═══
// 真实系统语言（不受开发模式 --lang=en-US 影响，供 i18n 跟随系统）
function getPreferredSystemLanguageRaw(): string {
  try {
    // Windows 上 getSystemLocale() 可能只返回界面语言；优先语言列表更能反映用户设置。
    const preferred = app.getPreferredSystemLanguages?.() ?? []
    return preferred.find(Boolean) ?? app.getSystemLocale() ?? app.getLocale()
  } catch { return app.getLocale() }
}

ipcMain.handle('app:getSystemLocale', () => getPreferredSystemLanguageRaw())
ipcMain.on('app:getSystemLocaleSync', (event) => {
  event.returnValue = getPreferredSystemLanguageRaw()
})

ipcMain.handle('app:getVersion', () => {
  const pkgPath = path.join(__dirname, '../package.json')
  try {
    const pkg = JSON.parse(require('fs').readFileSync(pkgPath, 'utf-8'))
    return pkg.version || '0.0.0'
  } catch {
    return '2.0.0'
  }
})

ipcMain.handle('app:relaunch', () => {
  // 生产模式：真正重启应用（先隐藏窗口避免闪烁）
  if (mainWindow) mainWindow.hide()
  app.relaunch()
  app.exit(0)
})

// 重启应用（统一入口）：开发/生产均做真正的进程级重启。
// 开发模式之所以能安全重启，是因为 electron:dev 脚本改用 --kill-others-on-fail（而非 -k）：
// Electron 退出重启时不会连带杀掉 Vite dev server，新实例可重连 localhost:5173。
// （若仍用 -k，dev 下 relaunch 会杀掉 Vite 导致断连白屏，那才会退化成仅 reload。）
ipcMain.handle('app:restart', () => {
  console.log('[EasyComic] restart: relaunch app (real process restart)')
  if (mainWindow) mainWindow.hide()
  app.relaunch()
  app.exit(0)
})

// 打开外部链接（如 GitHub Releases 下载页），用系统默认浏览器打开。
// 仅放行 http/https，避免任意协议被唤起。
ipcMain.handle('app:openExternal', (_e, url: string) => {
  if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
    shell.openExternal(url)
  }
})
