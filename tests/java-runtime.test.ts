import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { create } from 'tar'
import { configureJavaRuntime, findJava, installJava, parseJavaVersion, resetJavaSelection, temurinPlatform, unpackJavaArchive, validateTemurinAsset } from '../src/main/connections/java-runtime'

const linux = { os: 'linux', arch: 'x64' }
function metadata(overrides: Record<string,unknown> = {}) {
  return [{ vendor: 'eclipse', version: {major:21,semver:'21.0.13+2'}, binary: { os: 'linux', architecture: 'x64', image_type: 'jre', jvm_impl: 'hotspot', heap_size:'normal', package: { link:'https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13%2B2/OpenJDK21U-jre_x64_linux_hotspot_21.0.13_2.tar.gz', checksum:'a'.repeat(64), size:2048, ...overrides } } }]
}
test('Java version and platform detection do not assume the host architecture', () => {
  assert.deepEqual(parseJavaVersion('java version "1.8.0_402"'),{version:'1.8.0_402',major:8})
  assert.deepEqual(parseJavaVersion('openjdk version "21.0.13.1" 2026-11-17'),{version:'21.0.13.1',major:21})
  assert.equal(parseJavaVersion('java version "1.7.0_80"'),undefined)
  assert.equal(parseJavaVersion('unexpected'),undefined)
  assert.deepEqual(temurinPlatform('darwin','arm64'),{os:'mac',arch:'aarch64'})
  assert.deepEqual(temurinPlatform('darwin','x64'),{os:'mac',arch:'x64'})
  assert.deepEqual(temurinPlatform('win32','x64'),{os:'windows',arch:'x64'})
  assert.deepEqual(temurinPlatform('linux','arm64'),{os:'linux',arch:'aarch64'})
  assert.throws(()=>temurinPlatform('freebsd','x64'),/JAVA_PLATFORM/)
})
test('Temurin metadata requires matching vendor, release, image, archive, size and official HTTPS origin', () => {
  assert.equal(validateTemurinAsset(metadata(), 'jre', linux).bytes,2048)
  assert.throws(()=>validateTemurinAsset(metadata({link:'https://evil.example/temurin.tar.gz'}),'jre',linux),/Untrusted/)
  assert.throws(()=>validateTemurinAsset(metadata({link:'https://github.com/other/project/releases/download/file.tar.gz'}),'jre',linux),/Untrusted/)
  assert.throws(()=>validateTemurinAsset(metadata({checksum:'bogus'}),'jre',linux),/No matching/)
  assert.throws(()=>validateTemurinAsset(metadata({size:900000000}),'jre',linux),/No matching/)
  assert.throws(()=>validateTemurinAsset(metadata(),'jdk',linux),/No matching/)
  assert.throws(()=>validateTemurinAsset(metadata(),'jre',{os:'linux',arch:'aarch64'}),/No matching/)
})
test('download checksum failure, blocked redirect and cancelled installation leave no published runtime', async () => {
  const directory=await mkdtemp(join(tmpdir(),'ex-db-java-test-'))
  try {
    const fake = (mode:'checksum'|'redirect'|'cancel'):typeof fetch => async (input,init) => {
      const url=new URL(String(input))
      if(url.hostname==='api.adoptium.net') {
        const platform=temurinPlatform()
        const value=metadata()
        value[0]!.binary.os=platform.os;value[0]!.binary.architecture=platform.arch
        if(platform.os==='windows')value[0]!.binary.package.link=value[0]!.binary.package.link.replace('.tar.gz','.zip')
        return new Response(JSON.stringify(value),{status:200})
      }
      if(mode==='redirect')return new Response(null,{status:302,headers:{location:'file:///etc/passwd'}})
      if(mode==='cancel') {
        return new Promise<Response>((_resolve,reject)=> {
          init?.signal?.addEventListener('abort',()=>reject(init.signal?.reason),{once:true})
        })
      }
      return new Response(Buffer.alloc(2048),{status:200})
    }
    configureJavaRuntime(directory,fake('checksum'))
    await assert.rejects(installJava('jre',new AbortController().signal),/JAVA_CHECKSUM/)
    assert.deepEqual(await readdir(directory),[])
    configureJavaRuntime(directory,fake('redirect'))
    await assert.rejects(installJava('jre',new AbortController().signal),/Untrusted download/)
    assert.deepEqual(await readdir(directory),[])
    configureJavaRuntime(directory,fake('cancel'))
    const cancel=new AbortController()
    const job=installJava('jre',cancel.signal)
    setTimeout(()=>cancel.abort(),50)
    await assert.rejects(job,/CANCELLED/)
    assert.deepEqual(await readdir(directory),[])
  } finally {await rm(directory,{recursive:true,force:true})}
})
test('tar extraction rejects a symlink leaving its verified runtime directory', {skip:process.platform==='win32'}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'ex-db-java-archive-'))
  try {
    const source=join(directory,'source')
    await mkdir(join(source,'runtime'),{recursive:true})
    await symlink('../../outside',join(source,'runtime','escape'))
    const archive=join(directory,'bad.tar.gz')
    await create({file:archive,cwd:source,gzip:true},['runtime'])
    await assert.rejects(unpackJavaArchive(archive,join(directory,'unpacked'),false,new AbortController().signal),/Archive link escapes runtime/)
    assert.deepEqual(await readdir(join(directory,'unpacked')),[])
  } finally {await rm(directory,{recursive:true,force:true})}
})
test('official Temurin download, version check, reuse, and fallback after selection reset', {skip:process.env.EXDB_REAL_JAVA_DOWNLOAD!=='1',timeout:180000}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'ex-db-java-real-'))
  try {
    configureJavaRuntime(directory)
    const phases=new Set<string>()
    const installed=await installJava('jre',new AbortController().signal,p=>phases.add(p.phase))
    assert.equal(installed.major,21)
    assert.equal(installed.source,'managed')
    assert.equal((await findJava())?.executable,installed.executable)
    assert(phases.has('download')&&phases.has('verify')&&phases.has('extract')&&phases.has('validate'))
    await resetJavaSelection()
    assert((await findJava())?.major!>=8)
    console.log('Verified real Temurin JRE:',process.platform,process.arch,installed.version)
  } finally {await rm(directory,{recursive:true,force:true})}
})
