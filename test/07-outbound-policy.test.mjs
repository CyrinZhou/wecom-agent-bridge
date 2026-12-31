// Modified for WeCom Agent Bridge by cyrin.zhou; upstream attribution and license: ../NOTICE and ../LICENSE.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';

import {
  prepareOutboundLocalMedia, validateOutboundAllowedRoots, WECOM_FILE_MAX_BYTES,
} from '../src/wecom-media.mjs';
import { WeComBotService, STORE_KEYS, normalizeChannelConfig, buildChannelSnapshotView } from '../src/worker.mjs';
import { FakeWebSocket, createFakeOrcaHost, flushAsync, setupIsolatedTempHome } from './helpers.mjs';

const sandbox = setupIsolatedTempHome('orca-outbound-policy-');
after(() => sandbox.cleanup());
const exportDir = path.join(sandbox.tmpHome, 'exports');
const otherDir = path.join(sandbox.tmpHome, 'exports-other');
fs.mkdirSync(exportDir);
fs.mkdirSync(otherDir);
const report = path.join(exportDir, 'report.csv');
const picture = path.join(exportDir, 'chart.png');
const outside = path.join(otherDir, 'report.csv');
fs.writeFileSync(report, 'name,value\nexample,1\n');
fs.writeFileSync(picture, Buffer.from('89504e470d0a1a0a00000000', 'hex'));
fs.writeFileSync(outside, 'outside report');

test('empty/missing/null policy denies; explicit folders allow CSV and image without a default grant', async () => {
  for (const options of [{}, { allowedRoots: [] }, { allowedRoots: null }]) {
    const result = await prepareOutboundLocalMedia(report, options);
    assert.equal(result.ok, false);
    assert.equal(result.blocked, true);
  }
  for (const file of [report, picture, pathToFileURL(report).href]) {
    assert.equal((await prepareOutboundLocalMedia(file, { allowedRoots: [exportDir] })).ok, true);
  }
  assert.equal((await prepareOutboundLocalMedia(picture, { allowedRoots: [exportDir] })).mediaType, 'image');
  const config = normalizeChannelConfig({ botName: 'Example', botId: 'example' }).config;
  assert.deepEqual(config.outboundAllowedRoots, []);
});

test('all configured folders must exist and be safe; no invalid-root fallback or prefix/traversal escape', async () => {
  for (const roots of [['relative'], [path.join(exportDir, 'missing')], [report],
    [path.parse(exportDir).root], [exportDir, path.join(exportDir, 'missing')]]) {
    assert.equal((await validateOutboundAllowedRoots(roots)).ok, false);
    assert.equal((await prepareOutboundLocalMedia(report, { allowedRoots: roots })).ok, false);
  }
  assert.equal((await prepareOutboundLocalMedia(outside, { allowedRoots: [exportDir] })).blocked, true);
  const traversal = `${exportDir}${path.sep}..${path.sep}exports-other${path.sep}report.csv`;
  assert.equal((await prepareOutboundLocalMedia(traversal, { allowedRoots: [exportDir] })).blocked, true);
  assert.equal((await prepareOutboundLocalMedia(`${exportDir}${path.sep}..${path.sep}exports${path.sep}report.csv`, {
    allowedRoots: [exportDir],
  })).blocked, true, 'even traversal back inside the root is rejected');
  assert.equal((await prepareOutboundLocalMedia(outside, { allowedRoots: [exportDir, otherDir] })).ok, true);
});

test('sensitive directories/files remain denied even when explicitly configured', async () => {
  for (const name of ['.ssh', '.orca', '.git', '.aws']) {
    const dir = path.join(exportDir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'business.csv'), 'sensitive fixture');
    assert.equal((await validateOutboundAllowedRoots([dir])).ok, false, name);
    assert.equal((await prepareOutboundLocalMedia(path.join(dir, 'business.csv'), {
      allowedRoots: [exportDir],
    })).blocked, true, name);
  }
  for (const name of ['.env', 'secrets.json', 'private.key', 'id_ed25519']) {
    const file = path.join(exportDir, name);
    fs.writeFileSync(file, 'fixture only');
    assert.equal((await prepareOutboundLocalMedia(file, { allowedRoots: [exportDir] })).blocked, true, name);
  }
  assert.equal((await validateOutboundAllowedRoots([exportDir], { env: { ORCA_HOME: exportDir } })).ok, false);
  for (const systemDir of process.platform === 'win32' ? ['C:/Windows', 'E:/Windows'] : ['/etc', '/usr', '/proc']) {
    assert.equal((await validateOutboundAllowedRoots([systemDir])).ok, false, 'system roots cannot be authorized');
  }
});

test('junctions/symlinks and hardlinks cannot grant a file or root; Windows ADS are denied', async (t) => {
  const linkDir = path.join(exportDir, 'junction');
  fs.symlinkSync(otherDir, linkDir, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await validateOutboundAllowedRoots([linkDir])).ok, false);
  assert.equal((await prepareOutboundLocalMedia(path.join(linkDir, 'report.csv'), {
    allowedRoots: [exportDir],
  })).blocked, true);
  const innerLink = path.join(exportDir, 'inner-link');
  const inner = path.join(exportDir, 'inner');
  fs.mkdirSync(inner);
  fs.writeFileSync(path.join(inner, 'data.csv'), 'data file');
  fs.symlinkSync(inner, innerLink, process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await prepareOutboundLocalMedia(path.join(innerLink, 'data.csv'), {
    allowedRoots: [exportDir],
  })).blocked, true, 'links within the authorized root are denied too');
  const hard = path.join(exportDir, 'hardlink.csv');
  fs.linkSync(outside, hard);
  assert.equal((await prepareOutboundLocalMedia(hard, { allowedRoots: [exportDir] })).blocked, true);
  if (process.platform === 'win32') {
    assert.equal((await prepareOutboundLocalMedia(`${report}:alternate`, { allowedRoots: [exportDir] })).blocked, true);
  }
  await t.test('file symlink where platform permits creation', async (st) => {
    const link = path.join(exportDir, 'file-symlink.csv');
    try { fs.symlinkSync(report, link, 'file'); } catch (e) {
      if (e.code === 'EPERM') { st.skip('Windows file symlink creation requires Developer Mode'); return; }
      throw e;
    }
    assert.equal((await prepareOutboundLocalMedia(link, { allowedRoots: [exportDir] })).blocked, true);
  });
});

test('20 MiB boundary is inclusive and oversized/empty files are rejected', async () => {
  const edge = path.join(exportDir, 'edge.bin');
  const over = path.join(exportDir, 'over.bin');
  const empty = path.join(exportDir, 'empty.bin');
  fs.writeFileSync(edge, Buffer.alloc(WECOM_FILE_MAX_BYTES, 1));
  fs.writeFileSync(over, Buffer.alloc(WECOM_FILE_MAX_BYTES + 1, 1));
  fs.writeFileSync(empty, '');
  assert.equal((await prepareOutboundLocalMedia(edge, { allowedRoots: [exportDir] })).size, WECOM_FILE_MAX_BYTES);
  assert.equal((await prepareOutboundLocalMedia(over, { allowedRoots: [exportDir] })).ok, false);
  assert.equal((await prepareOutboundLocalMedia(empty, { allowedRoots: [exportDir] })).ok, false);
});

test('allowAllUsers records a first-time inbound sender in the channel snapshot and storage', async () => {
  FakeWebSocket.instances = [];
  const host = createFakeOrcaHost();
  const svc = new WeComBotService({ orca: host, WebSocketImpl: FakeWebSocket, followUpIntervalMs: 0 });
  const created = await svc.createChannel({
    botName: 'AutoAllow Bot', botId: 'auto-allow-bot', secret: 'fixture-secret', allowAllUsers: true,
  });
  assert.equal(created.ok, true);
  const ch = svc.channels.get(created.id);
  try {
    await svc.onGatewayInbound(ch, 'callback', {
      msgid: 'auto-allow-msg-1',
      chattype: 'single',
      from: { userid: 'first-time-user', name: 'First Time User' },
      msgtype: 'text',
      text: { content: '/help' },
    }, { req_id: 'auto-allow-req-1' });
    await flushAsync(650);
    const snapshot = await svc.dispatchPanelRpc('wecom-agent-bridge.snapshot', {});
    const view = snapshot.channels.find((item) => item.id === created.id);
    assert.deepEqual(view.allowedUsers, ['first-time-user']);
    assert.deepEqual(view.blockedSenders, []);
    const stored = host._state.storageMap.get(STORE_KEYS.CHANNELS);
    assert.ok(stored?.[0]?.allowedUsers?.includes('first-time-user'));
  } finally {
    await svc.stop();
  }
});

test('panel saves/reads persist roots, bad saves revoke old grants, and owner/MCP/multi-file all fail closed', async () => {
  const host = createFakeOrcaHost();
  const svc = new WeComBotService({ orca: host, WebSocketImpl: FakeWebSocket, followUpIntervalMs: 0 });
  const created = await svc.createChannel({
    botName: 'Example', botId: 'example-policy', secret: 'fixture-not-a-credential',
    allowedUsers: ['owner', 'member'], ownerUserId: 'owner', sessionMode: 'personal',
  });
  assert.equal(created.ok, true);
  await flushAsync();
  const ch = svc.channels.get(created.id);
  ch.gateway.stop();
  let uploads = 0;
  let pushes = 0;
  ch.gateway = {
    isOnline: true,
    snapshot() { return { state: 'online', isOnline: true }; },
    configure() {}, stop() {},
    async uploadMedia() { uploads++; return { ok: true, mediaId: 'fixture', type: 'file', chunks: 1 }; },
    async pushMedia() { pushes++; return { ok: true }; },
    async pushMarkdown() { pushes++; return { ok: true }; },
  };
  const notify = (file, target = 'single:owner') => svc.handleProactiveNotify({
    bot_name: 'Example', chat_target: target, file_path: file,
  });
  try {
    assert.equal((await notify(report)).status, 403, 'owner has no default root grant');
    assert.equal(uploads, 0);
    assert.deepEqual(buildChannelSnapshotView(ch).outboundAllowedRoots, []);
    const saved = await svc.dispatchPanelRpc('wecom-agent-bridge.channel.update', {
      id: created.id, outboundAllowedRoots: `${exportDir}\n${otherDir}`,
    });
    assert.equal(saved.ok, true);
    assert.deepEqual(ch.config.outboundAllowedRoots, [exportDir, otherDir]);
    assert.deepEqual(buildChannelSnapshotView(ch).outboundAllowedRoots, [exportDir, otherDir]);
    assert.deepEqual(host._state.storageMap.get(STORE_KEYS.CHANNELS)[0].outboundAllowedRoots, [exportDir, otherDir]);
    assert.equal((await notify(report, 'group:current-test-chat')).ok, true);
    assert.equal((await notify(picture)).ok, true);
    const multi = await svc.handleProactiveNotify({
      bot_name: 'Example', chat_target: 'single:member', file_paths: [report, picture],
    });
    assert.equal(multi.ok, true);
    assert.equal(multi.data.sentFiles.length, 2);
    await svc.updateChannel({ id: created.id, outboundAllowedRoots: [exportDir] });
    const before = uploads;
    const batch = await svc.handleProactiveNotify({
      bot_name: 'Example', chat_target: 'single:member', markdown: 'fixture', file_paths: [report, outside],
    });
    assert.equal(batch.status, 403);
    assert.equal(uploads, before, 'mixed batch denied before uploading any file');
    assert.equal((await notify(outside)).status, 403);
    const bad = await svc.updateChannel({ id: created.id, outboundAllowedRoots: ['relative'] });
    assert.equal(bad.attachmentsDisabled, true);
    assert.deepEqual(ch.config.outboundAllowedRoots, []);
    assert.ok(ch.config.outboundRootsError);
    assert.equal((await notify(report)).status, 403);
    const restored = normalizeChannelConfig(host._state.storageMap.get(STORE_KEYS.CHANNELS)[0]).config;
    assert.deepEqual(restored.outboundAllowedRoots, []);
    assert.ok(restored.outboundRootsError, 'restarting cannot remove an invalid-policy denial');
    assert.equal((await svc.updateChannel({ id: created.id, name: 'Renamed' })).ok, true,
      'invalid attachment config must not block unrelated channel administration');
    assert.ok(ch.config.outboundRootsError);
    assert.equal((await notify(report)).status, 403);
    assert.equal((await svc.updateChannel({ id: created.id, outboundAllowedRoots: [] })).ok, true);
    assert.equal((await notify(report)).status, 403);
    await svc.updateChannel({ id: created.id, outboundAllowedRoots: [exportDir] });
    const normalUpload = ch.gateway.uploadMedia;
    const beforeRevocationPushes = pushes;
    ch.gateway.uploadMedia = async (...args) => {
      const result = await normalUpload(...args);
      await svc.updateChannel({ id: created.id, outboundAllowedRoots: [] });
      return result;
    };
    assert.equal((await notify(report)).status, 403, 'revocation during upload blocks final push');
    assert.equal(pushes, beforeRevocationPushes);
    ch.gateway.uploadMedia = normalUpload;
    await svc.updateChannel({ id: created.id, outboundAllowedRoots: [exportDir] });
    const { task } = ch.queue.enqueue({ text: 'fixture', chatTarget: 'single:owner', senderId: 'owner' });
    const beforeInline = uploads;
    await svc.finalizeTask(ch, task.id, `[[wecom:file:${outside}]]`);
    assert.equal(uploads, beforeInline, 'owner inline attachment cannot escape configured root');
    const normalSet = host.storage.set;
    host.storage.set = async (key, value) => {
      if (key === STORE_KEYS.CHANNELS) throw new Error('fixture storage unavailable');
      return normalSet(key, value);
    };
    const failedSave = await svc.updateChannel({ id: created.id, outboundAllowedRoots: [otherDir] });
    assert.equal(failedSave.ok, false);
    assert.equal(failedSave.attachmentsDisabled, true);
    assert.deepEqual(ch.config.outboundAllowedRoots, []);
    assert.equal((await notify(report)).status, 403);
    host.storage.set = normalSet;
    assert.deepEqual(ch.config.allowedUsers, ['owner', 'member'], 'no incoming member privilege changes');
    assert.ok(pushes > 0);
  } finally {
    await svc.stop();
  }
});

test('startup restores each channel policy independently, keeping missing and invalid lists denied', async () => {
  const host = createFakeOrcaHost();
  const common = { botName: 'Example', botId: 'restore-fixture', allowedUsers: ['owner'], hasSecret: false };
  host._state.storageMap.set(STORE_KEYS.CHANNELS, [
    { ...common, id: 'saved', outboundAllowedRoots: [exportDir] },
    { ...common, id: 'legacy' },
    { ...common, id: 'invalid', outboundAllowedRoots: ['relative'] },
    { ...common, id: 'disabled', outboundAllowedRoots: [], outboundRootsError: 'saved error fixture' },
  ]);
  const svc = new WeComBotService({
    orca: host, WebSocketImpl: FakeWebSocket, followUpIntervalMs: 0,
    startNotifyServer: async () => { throw new Error('fixture notify disabled'); },
    mcpSourcePath: path.join(sandbox.tmpHome, 'fixture-no-mcp-script'),
  });
  try {
    await svc.start();
    assert.deepEqual(buildChannelSnapshotView(svc.channels.get('saved')).outboundAllowedRoots, [exportDir]);
    for (const id of ['legacy', 'invalid', 'disabled']) {
      assert.deepEqual(buildChannelSnapshotView(svc.channels.get(id)).outboundAllowedRoots, []);
    }
    assert.ok(svc.channels.get('invalid').config.outboundRootsError);
    assert.equal(svc.channels.get('disabled').config.outboundRootsError, 'saved error fixture');
  } finally {
    await svc.stop();
  }
});

test('panel displays default denial, submits the editable list, and refreshes revoked grants after an invalid save', async () => {
  const html = fs.readFileSync(new URL('../ui/panel.html', import.meta.url), 'utf8');
  const source = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const exposed = source.replace(/  refreshAll\(\);\s*\}\)\(\);\s*$/, `
    renderAll = function () {};
    globalThis.panelTest = { ui: ui, build: buildChannelCardHtml, save: saveChannelSettings };
  })();`);
  assert.notEqual(exposed, source, 'panel test hook attached');
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: '', textContent: '', classList: { add() {}, remove() {} }, addEventListener() {},
    });
    return elements.get(id);
  };
  let roots = [];
  let rootsError = '';
  let progressMode = 'final_only';
  const requests = [];
  let rejectSave = false;
  const channel = () => ({
    id: 'panel', name: 'Panel', botName: 'Example', sessionMode: 'shared', state: 'offline',
    allowedUsers: [], blockedSenders: [], strictAllowlist: true,
    outboundAllowedRoots: roots, outboundRootsError: rootsError,
    progressMode,
  });
  const context = vm.createContext({
    window: { orca: { plugin: {
      on() {},
      async request(method, payload) {
        requests.push({ method, payload });
        if (method === 'wecom-agent-bridge.channel.update') {
          if (rejectSave) {
            roots = []; rootsError = 'invalid directory fixture';
            return { ok: false, attachmentsDisabled: true, errors: [rootsError] };
          }
          roots = payload.outboundAllowedRoots.split(/\r?\n/).filter(Boolean);
          progressMode = payload.progressMode;
          rootsError = '';
          return { ok: true };
        }
        return { channels: [channel()], focus: { kind: 'bot', botName: 'Example' } };
      },
    } } },
    navigator: { platform: 'Win32' },
    document: { getElementById: element, addEventListener() {}, hidden: false },
    setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
  });
  vm.runInContext(exposed, context);
  const panel = context.panelTest;
  panel.ui.openSettingsId = 'panel';
  let rendered = panel.build(channel(), false);
  assert.ok(rendered.includes('本机附件已禁止'));
  assert.match(rendered, /value="final_only" selected/,
    'final-only mode is selected by default');
  assert.match(rendered, /placeholder="例如：E:\/exports">\s*<\/textarea>/,
    'example appears only as placeholder; editable field has no default value');
  element('set-name-panel').value = 'Panel';
  element('set-mode-panel').value = 'shared';
  element('set-outbound-roots-panel').value = `${exportDir}\n${otherDir}`;
  element('set-progress-mode-panel').value = 'replace';
  await panel.save('panel');
  assert.equal(requests[0].payload.outboundAllowedRoots, `${exportDir}\n${otherDir}`);
  assert.equal(requests[0].payload.progressMode, 'replace');
  assert.equal(panel.ui.snap.channels[0].progressMode, 'replace');
  assert.deepEqual(Array.from(panel.ui.snap.channels[0].outboundAllowedRoots), [exportDir, otherDir]);
  panel.ui.openSettingsId = 'panel';
  rendered = panel.build(panel.ui.snap.channels[0], false);
  assert.ok(rendered.includes(exportDir));
  assert.match(rendered, /value="replace" selected/);
  assert.ok(!rendered.includes('本机附件已禁止（包含本人）'));
  rejectSave = true;
  element('set-outbound-roots-panel').value = path.join(exportDir, 'missing');
  await panel.save('panel');
  assert.deepEqual(Array.from(panel.ui.snap.channels[0].outboundAllowedRoots), []);
  assert.equal(requests.at(-1).method, 'wecom-agent-bridge.snapshot');
  rendered = panel.build(panel.ui.snap.channels[0], false);
  assert.ok(rendered.includes('本机附件已禁止'));
  assert.ok(rendered.includes('invalid directory fixture'));
  assert.ok(panel.ui.settingsErrors.panel.includes('原目录授权已撤销'));
});
