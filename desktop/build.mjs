import {execFileSync} from 'node:child_process';
import {packager} from '@electron/packager';
import {cp, mkdtemp, mkdir, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {deflateSync} from 'node:zlib';
import {fileURLToPath} from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const metadata = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const electronChecksums = JSON.parse(await readFile(path.join(root, 'node_modules', 'electron', 'checksums.json'), 'utf8'));
const stage = await mkdtemp(path.join(tmpdir(), 'prompt-studio-desktop-'));

function pngChunk(type, data) {
  const contents = Buffer.concat([Buffer.from(type), data]);
  let crc = 0xffffffff;
  for (const byte of contents) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const chunk = Buffer.alloc(data.length + 12);
  chunk.writeUInt32BE(data.length);
  contents.copy(chunk, 4);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return chunk;
}

function appIcon() {
  const size = 256;
  const image = Buffer.alloc(size * (4 * size + 1));
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = Math.abs(x - 127.5), dy = Math.abs(y - 127.5);
      const inset = Math.hypot(Math.max(0, dx - 77), Math.max(0, dy - 77));
      if (inset > 44) continue;
      const star = Math.sqrt(dx / 70) + Math.sqrt(dy / 70) < 1;
      const row = y * (4 * size + 1) + x * 4 + 1;
      image[row] = star ? 41 : 204 - Math.round(34 * y / size);
      image[row + 1] = star ? 29 : 188 - Math.round(42 * y / size);
      image[row + 2] = star ? 68 : 255 - Math.round(11 * y / size);
      image[row + 3] = 255;
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(image)), pngChunk('IEND', Buffer.alloc(0))
  ]);
  const directory = Buffer.alloc(22);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(1, 4);
  directory.writeUInt16LE(1, 10);
  directory.writeUInt16LE(32, 12);
  directory.writeUInt32LE(png.length, 14);
  directory.writeUInt32LE(directory.length, 18);
  return Buffer.concat([directory, png]);
}

try {
  await mkdir(path.join(stage, 'desktop'));
  await cp(path.join(root,'workflow-features.mjs'),path.join(stage,'workflow-features.mjs'));
  for (const file of ['anima-api.json','qwen21-inpaint.json','qwen21.json','qwen21.mjs','archive.mjs','book.mjs','story.mjs','web-search.mjs','paint.mjs']) await cp(path.join(root,file),path.join(stage,file));
  for (const file of ['server.mjs', 'comfy.mjs', 'comfy-catalog.mjs', 'comfy-progress.mjs', 'ai.mjs', 'api-providers.mjs','vision.mjs', 'skill-folders.mjs', 'role-formats.mjs', 'role-text.mjs', 'role-worker.mjs', 'role-work.mjs', 'instruction-versions.mjs', 'public', 'desktop/main.cjs','desktop/edit-menu.cjs','desktop/power.cjs', 'desktop/preload.cjs','desktop/comfy-launch.cjs','desktop/comfy-install.cjs','desktop/model-install.cjs']) {
    await cp(path.join(root, file), path.join(stage, file), {recursive: true});
  }
  await cp(path.join(root,'node_modules/pngjs'),path.join(stage,'node_modules/pngjs'),{recursive:true});
  await cp(path.join(root,'paint-pipeline.mjs'),path.join(stage,'paint-pipeline.mjs'));
  await writeFile(path.join(stage, 'desktop', 'app.ico'), appIcon());
  const {name, productName, version, description, author, main, type} = metadata;
  await writeFile(path.join(stage, 'package.json'), JSON.stringify({name,productName,version,description,author,main,type}));
  const detector=path.join(stage,'foreground.exe');
  execFileSync(path.join(process.env.SystemRoot,'Microsoft.NET','Framework64','v4.0.30319','csc.exe'),['/nologo','/target:exe','/optimize+','/out:'+detector,path.join(root,'desktop','foreground.cs')],{windowsHide:true});
  const out = await packager({
    extraResource:[detector],
    dir: stage, out: path.join(root, process.argv.includes('--stage')?'desktop-next':'desktop-dist'), name: productName, executableName: productName,
    platform: 'win32', arch: 'x64', electronVersion: metadata.devDependencies.electron,
    download: {checksums:electronChecksums},
    asar: true, prune: false, overwrite: true, icon: path.join(stage,'desktop','app.ico'),
    win32metadata: {CompanyName: productName, FileDescription: productName, ProductName: productName}
  });
  process.stdout.write(out.map(folder=>path.join(folder, productName+'.exe')).join('\n')+'\n');
} finally {
  await rm(stage, {recursive: true});
}
