import { BrowserWindow, dialog, shell } from 'electron'
import { configureJavaRuntime, findJava, installJava, chooseLocalJava, resetJavaSelection, selectManagedJava, temurinPlatform, type JavaImage, type JavaRuntime, type JavaProgress } from './java-runtime'
import { validateConnection } from './validation'
import type { ConnectionConfig } from '../../shared/types'
import { confirmationCancelledCode } from '../../shared/confirmation-cancel'

type Translate = (key: string, values?: readonly unknown[]) => string
let runtimeDirectory = ''
let pending: Promise<JavaRuntime | undefined> | undefined
let activeDownload: AbortController | undefined

export function initJavaRuntime(directory: string): void {
  runtimeDirectory = directory
  configureJavaRuntime(directory)
}
export function abortJavaDownload(): void { activeDownload?.abort() }
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
const mib = (n: number) => (n / (1024 * 1024)).toFixed(1)
function statusText(progress: JavaProgress, tr: Translate): string {
  switch (progress.phase) {
    case 'metadata': return tr('正在获取 OpenJDK 下载信息…')
    case 'download': return tr('已下载 {0} / {1} MB · {2} MB/s', [mib(progress.bytes || 0), mib(progress.total || 0), mib(progress.speed || 0)])
    case 'verify': return tr('正在校验 SHA-256…')
    case 'extract': return tr('正在解压运行环境…')
    case 'validate': return tr('正在验证 Java 版本…')
  }
}
async function downloadDialog(parent: BrowserWindow, image: JavaImage, tr: Translate): Promise<JavaRuntime> {
  if (activeDownload) throw new Error('JAVA_RUNTIME: An installation is already in progress')
  temurinPlatform()
  const controller = new AbortController()
  let finished = false
  const window = new BrowserWindow({
    parent, modal: true, show: false, width: 460, height: 224, resizable: false, minimizable: false, maximizable: false,
    title: 'EX DB · OpenJDK', autoHideMenuBar: true,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true }
  })
  activeDownload = controller
  const abort = () => { if (!finished) controller.abort() }
  parent.once('closed', abort)
  window.once('closed', abort)
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('will-navigate', event => event.preventDefault())
  window.on('close', () => { if (!finished) controller.abort() })
  const html = '<!doctype html><html><head><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'"><style>:root{color-scheme:light dark}body{font:14px system-ui,sans-serif;margin:26px;color:CanvasText;background:Canvas}h2{font-size:17px;margin:0 0 17px}progress{width:100%;height:12px;accent-color:#4787e8}p{margin:13px 0;color:GrayText;font-size:12px}button{float:right;border:1px solid GrayText;border-radius:6px;background:Canvas;color:CanvasText;padding:7px 18px;cursor:pointer}</style></head><body><h2>' +
    escapeHtml(tr('正在安装 OpenJDK 21') + ' · ' + image.toUpperCase()) + '</h2><progress id="progress" aria-label="Download"></progress><p id="status" role="status">' +
    escapeHtml(tr('正在获取 OpenJDK 下载信息…')) + '</p><button id="cancel" type="button" onclick="window.close()">' + escapeHtml(tr('取消')) + '</button></body></html>'
  try {
    await window.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    if (!window.isDestroyed()) window.show()
    if (parent.isDestroyed()) controller.abort()
    return await installJava(image, controller.signal, progress => {
      if (window.isDestroyed()) return
      const fraction = progress.phase === 'download' && progress.total ? Math.min(1, (progress.bytes || 0) / progress.total) : null
      const label = statusText(progress, tr)
      const script = '(function(){const p=document.getElementById("progress");const v=' + JSON.stringify(fraction) + ';if(v===null){p.removeAttribute("value")}else{p.max=1;p.value=v}document.getElementById("status").textContent=' + JSON.stringify(label) + '})()'
      void window.webContents.executeJavaScript(script).catch(() => {})
    })
  } catch (error) {
    if (controller.signal.aborted) throw new Error(confirmationCancelledCode)
    throw error
  } finally {
    finished = true
    activeDownload = undefined
    parent.removeListener('closed', abort)
    if (!window.isDestroyed()) window.destroy()
  }
}
async function selectLocal(parent: BrowserWindow, tr: Translate): Promise<JavaRuntime | undefined> {
  const pick = await dialog.showOpenDialog(parent, { title: tr('选择 Java 可执行文件'), properties: ['openFile'], ...(process.platform === 'win32' ? { filters: [{ name: 'Java', extensions: ['exe'] }] } : {}) })
  if (pick.canceled || !pick.filePaths[0]) return
  return chooseLocalJava(pick.filePaths[0])
}
async function chooseForConnection(win: BrowserWindow, explicit: boolean, tr: Translate): Promise<JavaRuntime | undefined> {
  const answer = await dialog.showMessageBox(win, {
    type: 'question', title: 'EX DB · OpenJDK',
    message: tr('连接此数据库需要 Java 运行环境'),
    detail: tr('未检测到可用的 Java 8 或更新版本。可从 Eclipse Temurin 官方下载 OpenJDK 21 LTS，安装到 EX DB 私有目录，不需要管理员权限，也不会修改系统环境变量。') +
      (explicit ? '\n\n' + tr('连接中指定的 Java 路径不可用；本次使用新选择的运行环境，不修改原连接配置。') : ''),
    buttons: [tr('下载 JRE（推荐）'), tr('下载完整 JDK'), tr('选择本地 Java'), tr('取消')],
    defaultId: 0, cancelId: 3, noLink: true
  })
  if (win.isDestroyed()) return
  switch (answer.response) {
    case 0: return downloadDialog(win, 'jre', tr)
    case 1: return downloadDialog(win, 'jdk', tr)
    case 2: return selectLocal(win, tr)
    default: return
  }
}
/** Only called from the interactive saved/temporary/test connection IPCs.
 * Background work resolves an already-installed runtime, never opens a download prompt. */
export async function prepareJavaConnection(win: BrowserWindow, value: ConnectionConfig, tr: Translate): Promise<ConnectionConfig> {
  if (value.kind !== 'yashandb') return value
  const config = validateConnection(value)
  if (config.tls.enabled) return config // Existing driver policy reports unsupported TLS.
  const explicit = config.sqlOptions?.javaPath
  if (await findJava(explicit)) return config
  if (!pending) {
    pending = chooseForConnection(win, Boolean(explicit && explicit !== 'java'), tr).finally(() => { pending = undefined })
  }
  const runtime = await pending
  if (!runtime || win.isDestroyed()) throw new Error(confirmationCancelledCode)
  // Prefer the explicitly chosen executable for this attempt without rewriting
  // the saved profile or exporting a local executable path to another machine.
  if (explicit && explicit !== 'java') return { ...config, sqlOptions: { ...config.sqlOptions, javaPath: runtime.executable } }
  return config
}
export async function manageJavaRuntime(win: BrowserWindow, tr: Translate): Promise<void> {
  if (pending || activeDownload) throw new Error('JAVA_RUNTIME: An installation is already in progress')
  const runtime = await findJava()
  const detail = (runtime ? runtime.version + ' · ' + tr(runtime.source === 'managed' ? 'EX DB 托管运行环境' : '本机 Java') + '\n' + runtime.executable : tr('未检测到可用的 Java')) +
    '\n\n' + tr('已下载的运行环境保留在 EX DB 私有目录。切换不会中断现有数据库连接；清理文件前请退出所有 EX DB 实例。')
  const answer = await dialog.showMessageBox(win, {
    type: 'info', title: 'EX DB · OpenJDK', message: tr('Java 运行环境管理'), detail,
    buttons: [tr('下载 / 更新 JRE'), tr('下载 / 更新 JDK'), tr('选择本地 Java'), tr('恢复自动检测'), tr('使用已下载的 Java'), tr('打开运行环境目录'), tr('取消')],
    defaultId: 6, cancelId: 6, noLink: true
  })
  if (win.isDestroyed()) return
  switch (answer.response) {
    case 0: await downloadDialog(win, 'jre', tr); break
    case 1: await downloadDialog(win, 'jdk', tr); break
    case 2: await selectLocal(win, tr); break
    case 3: await resetJavaSelection(); break
    case 4: await selectManagedJava(); break
    case 5: {
      const { mkdir } = await import('node:fs/promises')
      await mkdir(runtimeDirectory, { recursive: true, mode: 0o700 })
      const error = await shell.openPath(runtimeDirectory)
      if (error) throw new Error('JAVA_RUNTIME: Unable to open runtime directory')
      break
    }
  }
}
