import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { test } from 'node:test';
import { resolveBridgeHome, runtimeDescriptorPath } from '../src/notify-server.mjs';
import { runtimeFilePath, TOOL_SPEC } from '../mcp/notify-mcp.mjs';
import { resolveMediaInboxRoot, checkOutboundPathSafety } from '../src/wecom-media.mjs';
import { STORE_KEYS, PLUGIN_VERSION } from '../src/worker-helpers.mjs';

test('new identity is consistent while stable tool and stored protocol keys remain compatible', () => {
  const manifest = JSON.parse(fs.readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'));
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(manifest.id, 'wecom-agent-bridge');
  assert.equal(manifest.publisher, 'local');
  assert.equal(pkg.name, manifest.id);
  assert.equal(pkg.author, 'cyrin.zhou');
  assert.equal(pkg.version, PLUGIN_VERSION);
  assert.equal(manifest.version, PLUGIN_VERSION);
  assert.ok(manifest.contributes.commands.every((c) => c.id.startsWith('wecom-agent-bridge.')));
  assert.equal(TOOL_SPEC.name, 'wecom_notify');
  assert.equal(STORE_KEYS.CHANNELS, 'wecomBot.channels');
});

test('new runtime namespace is isolated by default; explicit legacy aliases still resolve and are protected', () => {
  const home = path.join(os.tmpdir(), 'bridge-test-home');
  const defaults = { HOME: home, USERPROFILE: home };
  const root = path.join(home, '.wecom-agent-bridge');
  assert.equal(resolveBridgeHome(defaults), root);
  assert.equal(runtimeFilePath(defaults), path.join(root, 'runtime.json'));
  assert.equal(resolveMediaInboxRoot(defaults), path.join(root, 'inbox'));
  const oldRoot = path.join(home, 'legacy-custom');
  const newRoot = path.join(home, 'current-custom');
  const both = { ...defaults, ORCA_WECOM_BOT_HOME: oldRoot, WECOM_AGENT_BRIDGE_HOME: newRoot };
  assert.equal(resolveBridgeHome(both), newRoot);
  assert.equal(runtimeDescriptorPath(both), runtimeFilePath(both));
  assert.equal(resolveBridgeHome({ ...defaults, ORCA_WECOM_BOT_HOME: oldRoot }), oldRoot);
  for (const file of [path.join(oldRoot, 'runtime.json'), path.join(newRoot, 'runtime.json'),
    path.join(home, '.orca-wecom-bot', 'runtime.json')]) {
    assert.ok(checkOutboundPathSafety(file, both));
  }
  const legacyRuntime = path.join(home, 'legacy-auth.json');
  const currentRuntime = path.join(home, 'current-auth.json');
  const env = { ...both, ORCA_WECOM_BOT_RUNTIME: legacyRuntime, WECOM_AGENT_BRIDGE_RUNTIME: currentRuntime };
  assert.equal(runtimeFilePath(env), currentRuntime);
  assert.equal(runtimeDescriptorPath(env), currentRuntime);
  assert.ok(checkOutboundPathSafety(legacyRuntime, env));
  assert.ok(checkOutboundPathSafety(currentRuntime, env));
});
