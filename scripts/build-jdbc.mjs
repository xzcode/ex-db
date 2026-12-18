import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, copyFileSync } from 'node:fs'
import { dirname, resolve, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import https from 'node:https'
import { HttpsProxyAgent } from 'https-proxy-agent'

// The official JDBC driver is downloaded only at build time and verified before
// distribution. Runtime database connections never fetch executable code.
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'src/main/connections/jdbc/ExDbJdbc.java')
const resources = join(root, 'resources/jdbc')
const output = join(root, 'dist-electron/jdbc')
const manifestPath = join(resources, 'bridge-classes.json')
const jarSha256 = '0814694886721c050f2c4a3103dd41733a0426f8cbc18f6a46e9b356c639f5c4'
const jarUrl = 'https://repo.maven.apache.org/maven2/com/yashandb/yashandb-jdbc/1.10.7/yashandb-jdbc-1.10.7.jar'
const digest = value => createHash('sha256').update(value).digest('hex')
mkdirSync(output, { recursive: true })

if (process.argv.includes('--refresh')) {
  // Maintainers regenerate this small Java 8 bridge with a JDK. Ordinary users
  // building EX DB do not need a JDK, and YashanDB users only need a local JRE.
  const result = spawnSync(process.env.EX_DB_JAVAC || 'javac', ['--release', '8', '-encoding', 'UTF-8', '-d', output, source], { stdio: 'inherit' })
  if (result.status !== 0) throw new Error('JDBC bridge compilation failed; use a JDK 11 or later')
  const classes = Object.fromEntries(readdirSync(output).filter(name => /^ExDbJdbc(?:\$[A-Za-z0-9_]+)?\.class$/.test(name)).sort().map(name => [name, readFileSync(join(output, name)).toString('base64')]))
  mkdirSync(resources, { recursive: true })
  writeFileSync(manifestPath, JSON.stringify({ sourceSha256: digest(readFileSync(source)), target: 'Java 8', classes }, null, 2) + '\n')
}
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
if (manifest.sourceSha256 !== digest(readFileSync(source))) throw new Error('JDBC source changed: regenerate with npm run build:jdbc -- --refresh')
if (!manifest.classes?.['ExDbJdbc.class']) throw new Error('JDBC bridge class manifest is incomplete')
for (const [name, data] of Object.entries(manifest.classes)) {
  if (!/^ExDbJdbc(?:\$[A-Za-z0-9_]+)?\.class$/.test(name) || typeof data !== 'string') throw new Error('Invalid JDBC class manifest')
  const bytes = Buffer.from(data, 'base64')
  if (bytes.readUInt32BE(0) !== 0xcafebabe || bytes.readUInt16BE(6) !== 52) throw new Error('JDBC bridge must target Java 8')
  writeFileSync(join(output, name), bytes)
}
const jarPath = join(output, 'yashandb-jdbc.jar')
function download(url, redirects = 0) {
  return new Promise((resolveDownload, reject) => {
    const uri = new URL(url)
    if (uri.protocol !== 'https:' || uri.hostname !== 'repo.maven.apache.org' || redirects > 3) return reject(new Error('Unexpected JDBC download endpoint'))
    const bypass = (process.env.NO_PROXY || process.env.no_proxy || '').split(',').some(value => value.trim() === '*' || value.trim() === uri.hostname || value.trim().startsWith('.') && uri.hostname.endsWith(value.trim()))
    const proxy = !bypass && (process.env.HTTPS_PROXY || process.env.https_proxy)
    const request = https.get(uri, { agent: proxy ? new HttpsProxyAgent(proxy) : undefined }, response => {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        response.resume()
        if (!response.headers.location) return reject(new Error('JDBC download redirect is missing a location'))
        return download(new URL(response.headers.location, uri).href, redirects + 1).then(resolveDownload, reject)
      }
      if (response.statusCode !== 200) { response.resume(); return reject(new Error('JDBC download failed: HTTP ' + response.statusCode)) }
      const chunks = []; let size = 0
      response.on('data', chunk => { size += chunk.length; if (size > 32 * 1024 * 1024) { response.destroy(); reject(new Error('JDBC artifact exceeds the expected budget')) } else chunks.push(chunk) })
      response.on('error', reject)
      response.on('end', () => resolveDownload(Buffer.concat(chunks)))
    })
    request.setTimeout(60000, () => request.destroy(new Error('JDBC artifact download timed out')))
    request.on('error', reject)
  })
}
if (!existsSync(jarPath) || digest(readFileSync(jarPath)) !== jarSha256) {
  const bytes = process.env.EX_DB_YASHAN_JDBC_JAR ? readFileSync(resolve(process.env.EX_DB_YASHAN_JDBC_JAR)) : await download(jarUrl)
  if (digest(bytes) !== jarSha256) throw new Error('Official YashanDB JDBC artifact SHA-256 mismatch')
  writeFileSync(jarPath, bytes)
}
copyFileSync(join(resources, 'LICENSE-yashandb.txt'), join(output, 'LICENSE-yashandb.txt'))
writeFileSync(join(output, 'DRIVER-NOTICE.txt'), 'YashanDB JDBC 1.10.7\nSource: ' + jarUrl + '\nSHA-256: ' + jarSha256 + '\nLicense: Apache-2.0; see LICENSE-yashandb.txt and META-INF/LICENSE inside the unmodified JAR.\nEX DB Java bridge source: src/main/connections/jdbc/ExDbJdbc.java\n')
console.log('JDBC bridge and pinned YashanDB driver ready (Java 8+)')
