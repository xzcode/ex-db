import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import { basename, delimiter, isAbsolute, join, relative, resolve, posix } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { promisify } from 'node:util'
import { extract, list } from 'tar'
import yauzl from 'yauzl'

const exec = promisify(execFile)
const MAX_DOWNLOAD = 512 * 1024 * 1024, MAX_EXPANDED = 1024 * 1024 * 1024
const JAVA_VERSION = 21
export type JavaImage = 'jre' | 'jdk'
export type JavaProgress = { phase: 'metadata' | 'download' | 'verify' | 'extract' | 'validate'; bytes?: number; total?: number; speed?: number }
export type JavaRuntime = { executable: string; version: string; major: number; source: 'explicit' | 'local' | 'managed' | 'system' }
type Fetcher = typeof fetch
type Selection = { kind: 'managed'; directory: string; executable: string; image: JavaImage; version: string; sha256: string } | { kind: 'local'; executable: string }
type Asset = { url: string; sha256: string; bytes: number; version: string; image: JavaImage }
let root: string | undefined
let fetcher: Fetcher = fetch
let installing = false
const javaName = process.platform === 'win32' ? 'java.exe' : 'java'

export function configureJavaRuntime(directory: string, request: Fetcher = fetch): void {
  if (!isAbsolute(directory)) throw new Error('JAVA_RUNTIME: Invalid storage directory')
  root = directory
  fetcher = request
}
export function javaEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env }
  for (const key of ['JAVA_TOOL_OPTIONS', '_JAVA_OPTIONS', 'JDK_JAVA_OPTIONS', 'CLASSPATH']) delete env[key]
  return env
}
export function parseJavaVersion(output: string): { version: string; major: number } | undefined {
  const version = output.match(/\b(?:openjdk|java) version "([0-9][0-9A-Za-z.+_-]{0,63})"/i)?.[1]
  if (!version) return
  const major = Number(version.startsWith('1.') ? version.split('.')[1] : version.split(/[.+_-]/)[0])
  if (Number.isInteger(major) && major >= 8) return { version, major }
}
export async function probeJava(executable: string, source: JavaRuntime['source'] = 'system'): Promise<JavaRuntime | undefined> {
  if (!isAbsolute(executable)) return
  try {
    if (!(await stat(executable)).isFile()) return
    const { stdout, stderr } = await exec(executable, ['-version'], { env: javaEnvironment(), timeout: 5000, maxBuffer: 64 * 1024, windowsHide: true })
    const version = parseJavaVersion(stdout + '\n' + stderr)
    if (version) return { executable, ...version, source }
  } catch { /* absent, incompatible or broken runtime */ }
}
function contained(directory: string, file: string): boolean {
  const rel = relative(directory, file)
  return Boolean(rel && !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')))
}
function safeArchiveName(value: string): string {
  const name = value.replace(/\/+$/, '')
  if (!name || name.length > 1024 || /[\x00-\x1f\x7f\\:]/.test(name) || name.startsWith('/') || name.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('JAVA_ARCHIVE: Invalid archive path')
  return name
}
// Temurin's Windows/macOS archives preserve the build system's setgid
// directory flag. Directory metadata is safe only when the extractor does not
// restore it. Reject setuid/sticky and all special bits on non-directories.
function safeArchiveMode(mode: number, directory: boolean): boolean {
  const special = mode & 0o7000
  return special === 0 || (directory && special === 0o2000)
}
async function readSelection(name = 'selection.json'): Promise<Selection | undefined> {
  if (!root) return
  try {
    const file = join(root, name)
    if ((await stat(file)).size > 16384) return
    const item = JSON.parse(await readFile(file, 'utf8')) as Selection
    if (item.kind === 'local' && typeof item.executable === 'string' && isAbsolute(item.executable)) return item
    if (item.kind === 'managed' && /^runtime-[0-9a-f-]{36}$/.test(item.directory) && ['jdk','jre'].includes(item.image) &&
      typeof item.executable === 'string' && typeof item.version === 'string' && /^[0-9a-f]{64}$/.test(item.sha256)) {
      safeArchiveName(item.executable)
      if (basename(item.executable) === javaName) return item
    }
  } catch { /* no usable selection */ }
}
async function saveSelection(selection: Selection, name = 'selection.json'): Promise<void> {
  if (!root) throw new Error('JAVA_RUNTIME: Runtime storage unavailable')
  await mkdir(root, { recursive: true, mode: 0o700 })
  const temporary = join(root, 'selection-' + randomUUID() + '.tmp')
  try {
    await writeFile(temporary, JSON.stringify(selection), { flag: 'wx', mode: 0o600 })
    await rename(temporary, join(root, name))
  } finally { await rm(temporary, { force: true }).catch(() => {}) }
}
export async function findJava(explicit?: string): Promise<JavaRuntime | undefined> {
  if (explicit && explicit !== 'java') return probeJava(explicit, 'explicit')
  const selected = await readSelection()
  if (selected?.kind === 'local') {
    const runtime = await probeJava(selected.executable, 'local')
    if (runtime) return runtime
  }
  const managed = await probeManaged(selected)
  if (managed) return managed
  const candidates: string[] = []
  if (process.env.JAVA_HOME && isAbsolute(process.env.JAVA_HOME)) candidates.push(join(process.env.JAVA_HOME, 'bin', javaName))
  if (process.platform === 'darwin') {
    try {
      const home = (await exec('/usr/libexec/java_home', ['-F', '-v', '1.8+'], { timeout: 3000, env: javaEnvironment(), maxBuffer: 8192 })).stdout.trim()
      if (isAbsolute(home)) candidates.push(join(home, 'bin', javaName))
    } catch { /* skip Apple's installation launcher */ }
  }
  for (const entry of (process.env.PATH || '').split(delimiter)) {
    const directory = entry.replace(/^"(.*)"$/, '$1')
    if (isAbsolute(directory) && !(process.platform === 'darwin' && directory === '/usr/bin')) candidates.push(join(directory, javaName))
  }
  for (const candidate of new Set(candidates)) {
    const runtime = await probeJava(candidate)
    if (runtime) return runtime
  }
  return probeManaged(await readSelection('managed.json'))
}
async function probeManaged(selected: Selection | undefined): Promise<JavaRuntime | undefined> {
  if (selected?.kind !== 'managed' || !root) return
  const directory = join(root, selected.directory), executable = join(directory, selected.executable)
  try {
    const canonicalDirectory = await realpath(directory)
    if (contained(await realpath(root), canonicalDirectory) && contained(canonicalDirectory, await realpath(executable))) {
      const runtime = await probeJava(executable, 'managed')
      if (runtime?.major === JAVA_VERSION) return runtime
    }
  } catch { /* invalid or removed installation */ }
}
export async function selectManagedJava(): Promise<JavaRuntime> {
  if (installing) throw new Error('JAVA_RUNTIME: An installation is in progress')
  const selected = await readSelection('managed.json')
  const runtime = await probeManaged(selected)
  if (!selected || !runtime) throw new Error('JAVA_RUNTIME: No downloaded runtime is available')
  await saveSelection(selected)
  return runtime
}
export async function chooseLocalJava(path: string): Promise<JavaRuntime> {
  if (installing) throw new Error('JAVA_RUNTIME: An installation is in progress')
  const runtime = await probeJava(path, 'local')
  if (!runtime) throw new Error('JAVA_MISSING: Select a working Java 8 or newer executable')
  await saveSelection({ kind: 'local', executable: runtime.executable })
  return runtime
}
export async function resetJavaSelection(): Promise<void> {
  if (installing) throw new Error('JAVA_RUNTIME: An installation is in progress')
  if (root) await rm(join(root, 'selection.json'), { force: true })
}
export function temurinPlatform(platform: string = process.platform, architecture: string = process.arch) {
  const os = ({ win32: 'windows', darwin: 'mac', linux: 'linux' } as Record<string,string>)[platform]
  const arch = ({ x64: 'x64', arm64: 'aarch64' } as Record<string,string>)[architecture]
  if (!os || !arch) throw new Error('JAVA_PLATFORM: Automatic installation is not available for this platform; select local Java')
  return { os, arch }
}
const allowedHosts = new Set(['api.adoptium.net','github.com','release-assets.githubusercontent.com','objects.githubusercontent.com','github-releases.githubusercontent.com'])
function checkedUrl(value: string, packageLink = false): URL {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !allowedHosts.has(url.hostname) ||
    (packageLink && (url.hostname !== 'github.com' || !url.pathname.startsWith('/adoptium/temurin21-binaries/releases/download/')))) {
    throw new Error('JAVA_DOWNLOAD: Untrusted download address')
  }
  return url
}
async function request(url: URL, signal: AbortSignal): Promise<Response> {
  for (let hop = 0; hop < 6; hop++) {
    checkedUrl(url.href)
    const response = await fetcher(url, { signal, redirect: 'manual', credentials: 'omit', headers: { Accept: '*/*' } })
    if ([301,302,303,307,308].includes(response.status)) {
      const location = response.headers.get('location')
      await response.body?.cancel()
      if (!location) throw new Error('JAVA_DOWNLOAD: Invalid redirect')
      url = checkedUrl(new URL(location, url).href)
      continue
    }
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      throw new Error('JAVA_DOWNLOAD: Official download service is unavailable')
    }
    return response
  }
  throw new Error('JAVA_DOWNLOAD: Too many redirects')
}
export function validateTemurinAsset(value: unknown, image: JavaImage, platform: {os:string;arch:string}): Asset {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw new Error('JAVA_DOWNLOAD: Invalid Temurin metadata')
  for (const item of value) {
    const b = item?.binary, p = b?.package, version = item?.version?.semver
    if (item?.vendor !== 'eclipse' || item?.version?.major !== JAVA_VERSION || b?.os !== platform.os || b?.architecture !== platform.arch || b?.image_type !== image || b?.jvm_impl !== 'hotspot' || b?.heap_size !== 'normal') continue
    if (typeof version !== 'string' || !/^21\.[0-9A-Za-z.+_-]{1,63}$/.test(version) || typeof p?.checksum !== 'string' || !/^[0-9a-f]{64}$/i.test(p.checksum) ||
      typeof p?.size !== 'number' || !Number.isSafeInteger(p.size) || p.size < 1024 || p.size > MAX_DOWNLOAD || typeof p?.link !== 'string') continue
    const url = checkedUrl(p.link, true)
    if (!(platform.os === 'windows' ? url.pathname.endsWith('.zip') : url.pathname.endsWith('.tar.gz'))) continue
    return { url: url.href, sha256: p.checksum.toLowerCase(), bytes: p.size, version, image }
  }
  throw new Error('JAVA_DOWNLOAD: No matching OpenJDK 21 archive')
}
async function assetMetadata(image: JavaImage, signal: AbortSignal): Promise<Asset> {
  const platform = temurinPlatform()
  const url = new URL('https://api.adoptium.net/v3/assets/latest/' + JAVA_VERSION + '/hotspot')
  url.search = new URLSearchParams({ architecture: platform.arch, os: platform.os, image_type: image, vendor: 'eclipse' }).toString()
  const response = await request(url, signal)
  const reader = response.body!.getReader()
  const parts: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > 1024 * 1024) throw new Error('JAVA_DOWNLOAD: Metadata too large')
      parts.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  return validateTemurinAsset(JSON.parse(Buffer.concat(parts).toString('utf8')), image, platform)
}
async function download(asset: Asset, file: string, signal: AbortSignal, progress: (value: JavaProgress) => void): Promise<void> {
  const response = await request(checkedUrl(asset.url, true), signal)
  const hash = createHash('sha256')
  let bytes = 0
  const start = Date.now()
  let last = 0
  const meter = new Transform({ transform(chunk: Buffer, _enc, cb) {
    bytes += chunk.length
    if (bytes > asset.bytes || bytes > MAX_DOWNLOAD) return cb(new Error('JAVA_DOWNLOAD: Unexpected archive size'))
    hash.update(chunk)
    const now = Date.now()
    if (now - last >= 200 || bytes === asset.bytes) {
      last = now
      progress({ phase: 'download', bytes, total: asset.bytes, speed: bytes / Math.max(0.1, (now-start)/1000) })
    }
    cb(null, chunk)
  } })
  await pipeline(Readable.fromWeb(response.body as any), meter, createWriteStream(file, { flags: 'wx', mode: 0o600 }), { signal })
  progress({ phase: 'verify' })
  if (bytes !== asset.bytes || hash.digest('hex') !== asset.sha256) throw new Error('JAVA_CHECKSUM: Archive size or SHA-256 mismatch')
}
export async function unpackJavaArchive(file: string, directory: string, zip: boolean, signal: AbortSignal): Promise<void> {
  await mkdir(directory, { mode: 0o700 })
  let count = 0, expanded = 0, top = ''
  const names = new Set<string>()
  const add = (raw: string, size: number, unique = false): string => {
    signal.throwIfAborted()
    const name = safeArchiveName(raw), key = name.split('/')[0]!
    if (!top) top = key
    if (top !== key || ++count > 100000 || !Number.isSafeInteger(size) || size < 0 || (expanded += size) > MAX_EXPANDED) throw new Error('JAVA_ARCHIVE: Invalid archive layout or size')
    if (unique) {
      const folded = name.toLowerCase()
      if (names.has(folded)) throw new Error('JAVA_ARCHIVE: Duplicate archive entry')
      names.add(folded)
    }
    return name
  }
  if (!zip) {
    let invalid: Error | undefined
    await list({ file, strict: true, onReadEntry(entry) {
      try {
        const name = add(entry.path, entry.size)
        if (!['Directory','File','OldFile','SymbolicLink','Link'].includes(entry.type) || !safeArchiveMode(entry.mode || 0, entry.type === 'Directory')) throw new Error('JAVA_ARCHIVE: Unsupported archive entry')
        if (entry.type === 'SymbolicLink' || entry.type === 'Link') {
          const target = entry.linkpath
          if (!target || /[\\:\x00-\x1f]/.test(target) || target.startsWith('/')) throw new Error('JAVA_ARCHIVE: Unsafe archive link')
          const resolved = posix.normalize(entry.type === 'Link' ? target : posix.join(posix.dirname(name), target))
          if (resolved !== top && !resolved.startsWith(top + '/')) throw new Error('JAVA_ARCHIVE: Archive link escapes runtime')
        }
      } catch (error) { invalid = error as Error }
    } })
    if (invalid || !top) throw invalid || new Error('JAVA_ARCHIVE: Empty archive')
    signal.throwIfAborted()
    // tar 8 explicitly masks entry.mode to 0777 before creating files and
    // directories. Apply the mask here as well; archive ownership is ignored.
    await extract({ file, cwd: directory, strict: true, preservePaths: false, preserveOwner: false, noMtime: true,
      onReadEntry(entry) { if (typeof entry.mode === 'number') entry.mode &= 0o777 } })
    signal.throwIfAborted()
    return
  }
  const archive = await new Promise<yauzl.ZipFile>((res, rej) => yauzl.open(file, { lazyEntries: true, autoClose: false, validateEntrySizes: true }, (error, value) => error || !value ? rej(error || Error('JAVA_ARCHIVE: Invalid ZIP')) : res(value)))
  try {
    await new Promise<void>((res, rej) => {
      let processing = false
      const abort = () => { if (!processing) rej(signal.reason) }
      signal.addEventListener('abort', abort, { once: true })
      archive.once('error', rej)
      archive.once('end', () => { signal.removeEventListener('abort', abort); res() })
      archive.on('entry', (entry: yauzl.Entry) => {
        processing = true
        void (async () => {
          const name = add(entry.fileName, entry.uncompressedSize, true)
          // ZIP does not restore archive permissions: directories and files
          // are created with our own modes. Reject mismatched types, special
          // files and dangerous names even when a directory has setgid.
          const mode = entry.externalFileAttributes >>> 16, type = mode & 0o170000
          const isDirectory = entry.fileName.endsWith('/')
          if ((type && type !== (isDirectory ? 0o040000 : 0o100000)) || !safeArchiveMode(mode, isDirectory) ||
              (isDirectory && entry.uncompressedSize !== 0) ||
              name.split('/').some(p => /[. ]$/.test(p) || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(p))) throw new Error('JAVA_ARCHIVE: Unsupported ZIP entry')
          const target = join(directory, ...name.split('/'))
          if (!contained(directory, target)) throw new Error('JAVA_ARCHIVE: Unsafe ZIP path')
          if (isDirectory) await mkdir(target, { recursive: true, mode: 0o700 })
          else {
            await mkdir(resolve(target, '..'), { recursive: true, mode: 0o700 })
            const stream = await new Promise<NodeJS.ReadableStream>((yes,no)=>archive.openReadStream(entry,(error,value)=>error||!value?no(error||Error('JAVA_ARCHIVE: Invalid ZIP entry')):yes(value)))
            await pipeline(stream, createWriteStream(target, { flags: 'wx', mode: 0o600 }), { signal })
          }
          signal.throwIfAborted()
          processing = false
          archive.readEntry()
        })().catch(rej)
      })
      if (signal.aborted) abort()
      else archive.readEntry()
    })
  } finally { archive.close() }
}
export async function installJava(image: JavaImage, userSignal: AbortSignal, progress: (value: JavaProgress) => void = () => {}): Promise<JavaRuntime> {
  if (!root) throw new Error('JAVA_RUNTIME: Runtime storage unavailable')
  if (installing) throw new Error('JAVA_RUNTIME: An installation is already in progress')
  if (image !== 'jre' && image !== 'jdk') throw new Error('JAVA_RUNTIME: Invalid Java image')
  installing = true
  const signal = AbortSignal.any([userSignal, AbortSignal.timeout(20*60*1000)])
  let staging: string | undefined, published: string | undefined
  try {
    signal.throwIfAborted()
    progress({ phase: 'metadata' })
    const asset = await assetMetadata(image, signal)
    await mkdir(root, { recursive: true, mode: 0o700 })
    staging = await mkdtemp(join(root, '.install-'))
    const file = join(staging, 'archive'), unpacked = join(staging, 'unpacked')
    await download(asset, file, signal, progress)
    progress({ phase: 'extract' })
    await unpackJavaArchive(file, unpacked, process.platform === 'win32', signal)
    await rm(file)
    const entries = await readdir(unpacked, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0]!.isDirectory()) throw new Error('JAVA_ARCHIVE: Unexpected runtime layout')
    const executable = join(entries[0]!.name, ...(process.platform === 'darwin' ? ['Contents','Home'] : []), 'bin', javaName)
    const stagedJava = join(unpacked, executable)
    if (!contained(await realpath(unpacked), await realpath(stagedJava))) throw new Error('JAVA_ARCHIVE: Invalid Java executable')
    progress({ phase: 'validate' })
    const runtime = await probeJava(stagedJava, 'managed')
    if (!runtime || runtime.major !== JAVA_VERSION) throw new Error('JAVA_RUNTIME: Downloaded OpenJDK failed its version check')
    signal.throwIfAborted()
    const directory = 'runtime-' + randomUUID()
    published = join(root, directory)
    await rename(unpacked, published)
    signal.throwIfAborted()
    const record: Selection = { kind: 'managed', directory, executable: executable.split(process.platform === 'win32' ? '\\' : '/').join('/'), image, version: runtime.version, sha256: asset.sha256 }
    await saveSelection(record, 'managed.json')
    const result = { ...runtime, executable: join(published, executable) }
    // Keep the verified cached runtime even if a later selection write fails.
    published = undefined
    await saveSelection(record)
    return result
  } catch (error) {
    if (userSignal.aborted) throw new Error('CANCELLED: Java installation cancelled')
    if (error instanceof Error && /^[A-Z_]+:/.test(error.message)) throw error
    throw new Error('JAVA_DOWNLOAD: Unable to download, extract or validate OpenJDK; check network, disk space or select local Java')
  } finally {
    if (published) await rm(published, { recursive: true, force: true }).catch(() => {})
    if (staging) await rm(staging, { recursive: true, force: true }).catch(() => {})
    installing = false
  }
}
