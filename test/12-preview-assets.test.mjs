import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const root = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'orca-plugin.json'), 'utf8'));
test('official manifest preview resources exist, are static PNGs within size/dimension limits, and have meaningful captions', () => {
  const items = [
    [manifest.icon, 128, 128, 256 * 1024, true],
    [manifest.cover.path, 800, 500, 1024 * 1024],
    ...manifest.screenshots.map(s => [s.path, 1280, 800, 1536 * 1024]),
  ];
  assert.equal(manifest.author.name, 'cyrin.zhou');
  assert.match(manifest.description, /企业微信/);
  assert.doesNotMatch(manifest.description, /\?{3}/);
  assert.ok(manifest.cover.alt.length > 10);
  assert.ok(manifest.screenshots.length <= 6);
  let total = 0;
  for (const [relative, minWidth, minHeight, maxBytes, square] of items) {
    assert.match(relative, /^assets\/[a-z-]+\.png$/);
    const data = fs.readFileSync(path.join(root, relative));
    assert.equal(data.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.ok(data.readUInt32BE(16) >= minWidth);
    assert.ok(data.readUInt32BE(20) >= minHeight);
    assert.ok(data.length <= maxBytes);
    if (square) assert.equal(data.readUInt32BE(16), data.readUInt32BE(20));
    let offset = 8;
    while (offset < data.length) {
      const length = data.readUInt32BE(offset), type = data.toString('ascii', offset + 4, offset + 8);
      assert.ok(!['acTL', 'eXIf', 'tEXt', 'zTXt', 'iTXt'].includes(type), 'No animation or embedded private metadata');
      offset += length + 12;
    }
    total += data.length;
  }
  assert.ok(total <= 8 * 1024 * 1024);
  for (const shot of manifest.screenshots) { assert.match(shot.caption, /演示|示例/); assert.ok(shot.alt.length > 10); }
  const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
  for (const match of readme.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)) assert.ok(fs.existsSync(path.join(root, match[1])));
  const panel = fs.readFileSync(path.join(root, 'ui/panel.html'), 'utf8');
  assert.match(panel, /全部为演示数据，不连接企业微信/);
  assert.ok(!('longDescription' in manifest) && !('previewImage' in manifest));
});
