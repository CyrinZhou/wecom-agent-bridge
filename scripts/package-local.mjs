#!/usr/bin/env node
// Modified for WeCom Agent Bridge by cyrin.zhou; upstream attribution and license: ../NOTICE and ../LICENSE.
// Build source-only import folders and ZIPs. Does not contact a running Orca host.
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const allowFiles = new Set(['orca-plugin.json', 'package.json', 'jsconfig.json', 'LICENSE', 'NOTICE', 'README.md', 'RESULT-DELIVERY.md', '.github/workflows/ci.yml']);
const allowDirs = new Set(['src', 'mcp', 'test', 'ui', 'docs', 'scripts', 'assets']);
const allowedExtensions = new Set(['.mjs', '.html', '.md', '.json', '.css', '.svg', '.txt', '.png', '.jpg', '.jpeg', '.webp']);
const forbiddenNames = /^(?:\.env(?:\..*)?|runtime\.json|credentials?(?:\..*)?|secrets?(?:\..*)?|.*\.(?:pem|key|p8|p12|pfx|kdbx))$/i;
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'orca-plugin.json'), 'utf8'));
const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const output = path.join(root, 'dist', `wecom-agent-bridge-${manifest.version}-${stamp}`);
assert.ok(!fs.existsSync(output), 'Refusing to overwrite an existing package');
fs.mkdirSync(output, { recursive: true });

function permitted(rel) {
  const parts = rel.replace(/\\/g, '/').split('/');
  if (parts.some((p) => !p || p === '.' || p === '..' || (p.startsWith('.') && !allowFiles.has(rel)) || p === 'node_modules' || forbiddenNames.test(p))) return false;
  return allowFiles.has(rel) || (allowDirs.has(parts[0]) && allowedExtensions.has(path.extname(rel).toLowerCase()));
}

function currentFiles(dir = root, rel = '') {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const name = rel ? `${rel}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) {
      if (allowDirs.has(name.split('/')[0]) || allowFiles.has(name)) throw new Error(`Refusing link in package input: ${name}`);
      continue;
    }
    if (entry.isDirectory()) {
      if (allowDirs.has(name.split('/')[0]) || [...allowFiles].some((f) => f.startsWith(`${name}/`))) files.push(...currentFiles(path.join(dir, entry.name), name));
    } else if (entry.isFile() && permitted(name)) files.push(name);
  }
  return files.sort();
}

const priorArg = process.argv.indexOf('--baseline-package');
const priorBundle = priorArg >= 0 ? path.resolve(process.argv[priorArg + 1] || '') : '';
const priorInfo = priorBundle ? JSON.parse(fs.readFileSync(path.join(priorBundle, 'PACKAGE-INFO.json'), 'utf8')) : null;
const baseline = priorInfo?.baseline || execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const gitEntries = priorInfo ? [] : execFileSync('git', ['ls-tree', '-rz', 'HEAD'], { cwd: root }).toString('utf8').split('\0').filter(Boolean);
const baselineFiles = priorInfo ? priorInfo.packages.rollback.files.map((f) => f.path) : gitEntries.map((entry) => {
  const split = entry.indexOf('\t');
  const mode = entry.slice(0, split).split(' ')[0];
  const rel = entry.slice(split + 1);
  if (mode === '120000' && permitted(rel)) throw new Error(`Refusing tracked link in rollback package: ${rel}`);
  return rel;
}).filter(permitted).sort();

const packages = {};
for (const [name, files] of [['current', currentFiles()], ['rollback', baselineFiles]]) {
  const target = path.join(output, name, 'plugin');
  fs.mkdirSync(target, { recursive: true });
  const inventory = [];
  for (const rel of files) {
    assert.ok(permitted(rel), `Unexpected baseline file: ${rel}`);
    const body = name === 'current' ? fs.readFileSync(path.join(root, rel))
      : priorInfo ? fs.readFileSync(path.join(priorBundle, 'rollback', 'plugin', rel))
        : execFileSync('git', ['show', `${baseline}:${rel}`], { cwd: root, maxBuffer: 8 * 1024 * 1024 });
    if (name === 'rollback' && priorInfo) {
      const priorFile = priorInfo.packages.rollback.files.find((f) => f.path === rel);
      assert.equal(body.length, priorFile.bytes);
      assert.equal(crypto.createHash('sha256').update(body).digest('hex'), priorFile.sha256, 'Baseline package hash mismatch');
    }
    const dest = path.join(target, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, body);
    inventory.push({ path: rel, bytes: body.length, sha256: crypto.createHash('sha256').update(body).digest('hex') });
  }
  assert.ok(fs.existsSync(path.join(target, 'orca-plugin.json')), `${name} manifest missing`);
  const pkgManifest = JSON.parse(fs.readFileSync(path.join(target, 'orca-plugin.json'), 'utf8'));
  packages[name] = { path: `${name}/plugin`, version: pkgManifest.version, publisher: pkgManifest.publisher ?? 'local', totalBytes: inventory.reduce((sum, f) => sum + f.bytes, 0), files: inventory };
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

// ZIP "store" format keeps this packager dependency-free and reproducible.
function writeZip(name, inventory) {
  const local = [], central = [];
  let offset = 0;
  for (const item of inventory) {
    const fileName = Buffer.from(`plugin/${item.path}`, 'utf8');
    const body = fs.readFileSync(path.join(output, name, 'plugin', item.path));
    const crc = crc32(body);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x0800, 6);
    header.writeUInt32LE(crc, 14); header.writeUInt32LE(body.length, 18); header.writeUInt32LE(body.length, 22); header.writeUInt16LE(fileName.length, 26);
    local.push(header, fileName, body);
    const directory = Buffer.alloc(46);
    directory.writeUInt32LE(0x02014b50, 0); directory.writeUInt16LE(20, 4); directory.writeUInt16LE(20, 6); directory.writeUInt16LE(0x0800, 8);
    directory.writeUInt32LE(crc, 16); directory.writeUInt32LE(body.length, 20); directory.writeUInt32LE(body.length, 24); directory.writeUInt16LE(fileName.length, 28); directory.writeUInt32LE(offset, 42);
    central.push(directory, fileName);
    offset += header.length + fileName.length + body.length;
  }
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(inventory.length, 8); end.writeUInt16LE(inventory.length, 10); end.writeUInt32LE(centralBuffer.length, 12); end.writeUInt32LE(offset, 16);
  fs.writeFileSync(path.join(output, `${name}.zip`), Buffer.concat([...local, centralBuffer, end]));
}

for (const [name, pkg] of Object.entries(packages)) {
  writeZip(name, pkg.files);
  pkg.zipSha256 = crypto.createHash('sha256').update(fs.readFileSync(path.join(output, `${name}.zip`))).digest('hex');
}
fs.writeFileSync(path.join(output, 'PACKAGE-INFO.json'), `${JSON.stringify({ createdAt: new Date().toISOString(), baseline, ...(priorBundle ? { baselinePackage: priorBundle } : {}), deliveryPolicy: { scope: 'channel', key: 'progressMode', default: 'final_only', modes: ['final_only', 'progress', 'replace'] }, attachmentPolicy: { scope: 'channel', key: 'outboundAllowedRoots', default: [], noRoots: 'deny-all-local-attachments', maximumRoots: 16, invalidSave: 'revoke-previous-grants' }, packages }, null, 2)}\n`, 'utf8');
fs.writeFileSync(path.join(output, 'README.txt'), 'Unzip before importing. Install the plugin folder, not the ZIP. See current/plugin/docs/LOCAL-INSTALL.md. No installation or restart was performed by the packager.\n', 'utf8');
console.log(output);
for (const [name, pkg] of Object.entries(packages)) console.log(`${name}: ${pkg.files.length} source files, version ${pkg.version}, publisher ${pkg.publisher}`);
