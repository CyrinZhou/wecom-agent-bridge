#!/usr/bin/env node
// Local visual authoring only. Opens safe offline HTML; never loads an installed plugin.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const executable = process.argv[2] || process.env.ORCA_CLI_COMMAND;
assert.ok(executable, 'Pass the absolute Orca CLI executable path as the first argument.');
fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
function browser(...args) {
  let output;
  try { output = execFileSync(executable, ['browser', ...args, '--json'], { encoding: 'utf8' }); }
  catch (error) { throw new Error(error.stdout || error.message); }
  const result = JSON.parse(output);
  assert.ok(result.ok, JSON.stringify(result.error));
  return result.result;
}
const panelUrl = pathToFileURL(path.join(root, 'ui/panel.html')).href;
const panel = browser('tab', 'create', '--url', panelUrl).browserPageId;
const call = (...args) => browser(...args, '--page', panel,
  ...(['click', 'select', 'fill'].includes(args[0]) ? ['--expect-url', panelUrl] : []));
call('viewport', '--width', '1600', '--height', '1000');
const preview = call('eval', '--expression', 'document.body.textContent.includes("全部为演示数据")');
assert.equal(preview.result, 'true', 'Only capture the offline fixture.');
call('click', '--element', '[data-ch-act="toggle-settings"]');
call('eval', '--expression', 'window.scrollTo(0,0)');
fs.copyFileSync(call('screenshot').path, path.join(root, 'assets/panel-overview.png'));
call('select', '--element', '#set-progress-mode-ch_preview1', '--value', 'replace');
call('fill', '--element', '#set-outbound-roots-ch_preview1', '--value', 'E:/exports');
call('eval', '--expression', 'window.scrollTo(0,560)');
fs.copyFileSync(call('screenshot').path, path.join(root, 'assets/panel-delivery.png'));

const coverUrl = pathToFileURL(path.join(root, 'scripts/preview-artwork.html')).href;
const cover = browser('tab', 'create', '--url', coverUrl).browserPageId;
browser('viewport', '--width', '1600', '--height', '1000', '--page', cover);
const imageData = {
  '../assets/icon.svg': `data:image/svg+xml;base64,${fs.readFileSync(path.join(root, 'assets/icon.svg')).toString('base64')}`,
  '../assets/panel-overview.png': `data:image/png;base64,${fs.readFileSync(path.join(root, 'assets/panel-overview.png')).toString('base64')}`,
};
for (const [source, data] of Object.entries(imageData)) {
  browser('eval', '--expression', `window.previewImageData = '';window.previewImageSource = ${JSON.stringify(source)}`, '--page', cover);
  for (let offset = 0; offset < data.length; offset += 6000) {
    browser('eval', '--expression', `window.previewImageData += ${JSON.stringify(data.slice(offset, offset + 6000))};true`, '--page', cover);
  }
  browser('eval', '--expression', 'Array.from(document.images).filter(i => i.getAttribute("src") === window.previewImageSource).forEach(i => {i.src = window.previewImageData;});true', '--page', cover);
}
browser('wait', '--fn', 'Array.from(document.images).every(i => i.complete && i.naturalWidth > 0)', '--page', cover);
fs.copyFileSync(browser('screenshot', '--page', cover).path, path.join(root, 'assets/cover.png'));

const expression = '(() => {const c = document.createElement("canvas");c.width = c.height = 256;c.getContext("2d").drawImage(document.images[0],0,0,256,256);return c.toDataURL("image/png");})()';
const iconResult = browser('eval', '--expression', expression, '--page', cover).result;
const dataUrl = String(iconResult).replace(/^"|"$/g, '');
assert.ok(dataUrl.startsWith('data:image/png;base64,'));
fs.writeFileSync(path.join(root, 'assets/icon.png'), Buffer.from(dataUrl.split(',')[1], 'base64'));
console.log('Captured offline panel screenshots, cover and original icon into assets/.');
