import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const destination = join(root, 'dist-electron/native-driver-licenses')
mkdirSync(destination, { recursive: true })
const packages = ['pg', 'pg-cursor', 'oracledb', 'tedious', 'gaussdb-nodejs', 'gaussdb-nodejs-cursor']
for (const name of packages) {
  const directory = join(root, 'node_modules', name)
  const manifest = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8'))
  const filenames = readdirSync(directory).filter(file => /^(?:LICENSE|NOTICE|THIRD_PARTY_LICENSES)(?:\..*)?$/i.test(file))
  const notices = filenames.map(file => file + '\n\n' + readFileSync(join(directory, file), 'utf8'))
  // GaussDB's published packages carry their MIT grant in README, so keep it
  // explicitly even when a packager removes development documentation.
  if (!notices.length) {
    const readme = readFileSync(join(directory, 'README.md'), 'utf8')
    const match = /(?:^|\n)#{1,6}\s+license\s*\n([\s\S]*?)(?=\n#{1,6}\s|$)/i.exec(readme)
    if (!match?.[1]?.includes('Permission is hereby granted')) throw Error('Missing distributable driver notice for ' + name)
    notices.push(match[1].trim())
  }
  writeFileSync(join(destination, name + '.txt'), name + ' ' + manifest.version + '\n' + manifest.license + '\n\n' + notices.join('\n\n') + '\n')
}
writeFileSync(join(destination, 'README.txt'), 'Native SQL drivers: copyright and license notices.\nYashanDB JDBC license and pinned artifact provenance are in ../jdbc/.\nThe proprietary DM driver is NOT included. It must be installed and selected locally under the vendor license.\n')
console.log('Native driver copyright and license notices preserved')
