import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, readdir, rm, symlink, writeFile, readFile, lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { create, Header } from 'tar'
import { crc32, gzipSync } from 'node:zlib'
import { configureJavaRuntime, findJava, installJava, parseJavaVersion, resetJavaSelection, selectManagedJava, temurinPlatform, unpackJavaArchive, validateTemurinAsset } from '../src/main/connections/java-runtime'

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
// Small stored ZIP fixture with Unix file-type and mode attributes, matching
// the Temurin Windows archives. No external ZIP tooling or OS chmod required.
function modeZip(entries: {name:string;mode:number;data?:string}[]): Buffer {
  const local: Buffer[] = [], central: Buffer[] = []
  let offset = 0
  for (const item of entries) {
    const name = Buffer.from(item.name), data = Buffer.from(item.data || ''), crc = crc32(data)
    const h = Buffer.alloc(30), c = Buffer.alloc(46)
    h.writeUInt32LE(0x04034b50,0); h.writeUInt16LE(20,4)
    h.writeUInt32LE(crc,14); h.writeUInt32LE(data.length,18); h.writeUInt32LE(data.length,22); h.writeUInt16LE(name.length,26)
    c.writeUInt32LE(0x02014b50,0); c.writeUInt16LE(0x0314,4); c.writeUInt16LE(20,6)
    c.writeUInt32LE(crc,16); c.writeUInt32LE(data.length,20); c.writeUInt32LE(data.length,24); c.writeUInt16LE(name.length,28)
    c.writeUInt32LE(((item.mode << 16) | (item.name.endsWith('/') ? 0x10 : 0)) >>> 0,38); c.writeUInt32LE(offset,42)
    local.push(h,name,data); central.push(c,name); offset += h.length+name.length+data.length
  }
  const directory=Buffer.concat(central), end=Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50,0);end.writeUInt16LE(entries.length,8);end.writeUInt16LE(entries.length,10)
  end.writeUInt32LE(directory.length,12);end.writeUInt32LE(offset,16)
  return Buffer.concat([...local,directory,end])
}
function modeTar(directoryMode:number,fileMode:number): Buffer {
  const data=Buffer.from('runtime content'), parts: Buffer[]=[]
  for(const [path,type,mode,body] of [
    ['runtime/','Directory',directoryMode,Buffer.alloc(0)],
    ['runtime/java','File',fileMode,data]
  ] as const) {
    const h=new Header({path,type,mode,size:body.length,uid:1234,gid:1234,mtime:new Date(0)})
    const block=Buffer.alloc(512);h.encode(block);parts.push(block,body,Buffer.alloc((512-body.length%512)%512))
  }
  return gzipSync(Buffer.concat([...parts,Buffer.alloc(1024)]))
}
test('official-style setgid ZIP directories extract without special permissions; dangerous entries still fail',async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ex-db-java-zip-mode-'))
  try {
    const file=join(directory,'fixture.zip')
    await writeFile(file,modeZip([{name:'runtime/',mode:0o42770},{name:'runtime/bin/',mode:0o42770},{name:'runtime/bin/java.exe',mode:0o100640,data:'runtime content'}]))
    const output=join(directory,'good')
    await unpackJavaArchive(file,output,true,new AbortController().signal)
    assert.equal(await readFile(join(output,'runtime','bin','java.exe'),'utf8'),'runtime content')
    for(const p of ['runtime','runtime/bin','runtime/bin/java.exe'])assert.equal((await lstat(join(output,p))).mode&0o7000,0)
    const invalid=[
      {name:'runtime/bad.exe',mode:0o102755,data:'x'}, // setgid file
      {name:'runtime/bad.exe',mode:0o104755,data:'x'}, // setuid file
      {name:'runtime/bad/',mode:0o44755}, // setuid directory
      {name:'runtime/bad/',mode:0o41755}, // sticky directory
      {name:'runtime/link',mode:0o120777,data:'../../outside'}, // symlink
      {name:'runtime/device',mode:0o060660,data:''}, // device
      {name:'runtime/bad.exe',mode:0o40755,data:'x'}, // false directory
      {name:'runtime/bad/',mode:0o100644}, // false regular file
      {name:'runtime/bad/',mode:0o42770,data:'x'}, // directory payload
      {name:'runtime/CON.txt',mode:0o100644,data:'x'}, // Windows device alias
      {name:'runtime/../../outside',mode:0o100644,data:'x'}, // traversal
      {name:'runtime/file:stream',mode:0o100644,data:'x'} // NTFS ADS
    ]
    for(const [i,entry] of invalid.entries()){
      await writeFile(file,modeZip([{name:'runtime/',mode:0o42770},entry]))
      await assert.rejects(unpackJavaArchive(file,join(directory,'bad-'+i),true,new AbortController().signal),/JAVA_ARCHIVE|invalid relative path/i)
    }
  } finally {await rm(directory,{recursive:true,force:true})}
})
test('official-style setgid TAR directories are accepted and stripped, but special regular files remain blocked',{skip:process.platform==='win32'},async()=>{
  const directory=await mkdtemp(join(tmpdir(),'ex-db-java-tar-mode-'))
  try {
    const file=join(directory,'fixture.tar.gz')
    await writeFile(file,modeTar(0o2755,0o755))
    const output=join(directory,'good')
    await unpackJavaArchive(file,output,false,new AbortController().signal)
    assert.equal(await readFile(join(output,'runtime','java'),'utf8'),'runtime content')
    assert.equal((await lstat(join(output,'runtime'))).mode&0o7000,0)
    assert.equal((await lstat(join(output,'runtime','java'))).mode&0o7111,0o111)
    for(const [i,[d,f]] of [[0o4755,0o755],[0o1755,0o755],[0o2755,0o2755],[0o2755,0o4755]].entries()){
      await writeFile(file,modeTar(d!,f!))
      const dest=join(directory,'bad-'+i)
      await assert.rejects(unpackJavaArchive(file,dest,false,new AbortController().signal),/Unsupported archive entry/)
      assert.deepEqual(await readdir(dest),[])
    }
  }finally{await rm(directory,{recursive:true,force:true})}
})
for (const image of ['jre','jdk'] as const) test('official Temurin '+image+' download, version check, reuse, and fallback after selection reset', {skip:process.env.EXDB_REAL_JAVA_DOWNLOAD!=='1',timeout:240000}, async () => {
  const directory=await mkdtemp(join(tmpdir(),'ex-db-java-real-'))
  try {
    configureJavaRuntime(directory)
    const phases=new Set<string>()
    const installed=await installJava(image,new AbortController().signal,p=>phases.add(p.phase))
    assert.equal(installed.major,21)
    assert.equal(installed.source,'managed')
    assert.equal((await findJava())?.executable,installed.executable)
    assert(phases.has('download')&&phases.has('verify')&&phases.has('extract')&&phases.has('validate'))
    await resetJavaSelection()
    assert((await findJava())?.major!>=8)
    assert.equal((await selectManagedJava()).executable,installed.executable)
    assert.equal((await findJava())?.executable,installed.executable)
    console.log('Verified real Temurin '+image.toUpperCase()+':',process.platform,process.arch,installed.version)
  } finally {await rm(directory,{recursive:true,force:true})}
})
