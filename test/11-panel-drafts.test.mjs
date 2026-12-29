import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { test } from 'node:test';

function panelHarness() {
  const html = fs.readFileSync(new URL('../ui/panel.html', import.meta.url), 'utf8');
  const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const exposed = script.replace(/  refreshAll\(\);\s*\}\)\(\);\s*$/, `
    renderAll = function () {};
    globalThis.panel = { ui, capture: captureSettingsDraft, mark: markSettingsDirty,
      discard: discardSettings, save: saveChannelSettings, build: buildChannelCardHtml };
  })();`);
  const elements = new Map();
  const element = (id) => {
    if (!elements.has(id)) elements.set(id, {
      value: '', checked: false, disabled: false, textContent: '',
      classList: { add() {}, remove() {} }, addEventListener() {},
    });
    return elements.get(id);
  };
  const channel = { id: 'demo', name: 'Original', sessionMode: 'shared',
    state: 'offline', strictAllowlist: true, outboundAllowedRoots: [], progressMode: 'final_only' };
  let respond = async () => ({ ok: true });
  let confirm = true;
  const requests = [];
  const context = vm.createContext({
    window: { confirm: () => confirm, addEventListener() {}, orca: { plugin: {
      on() {}, async request(method, payload) {
        if (method.endsWith('.snapshot')) return { channels: [channel], focus: { kind: 'bot' } };
        requests.push(payload);
        const res = await respond(payload);
        if (res?.ok) Object.assign(channel, payload);
        return res;
      },
    } } },
    document: { getElementById: element, addEventListener() {}, hidden: false },
    navigator: { platform: 'Win32' }, setTimeout() {}, clearTimeout() {}, setInterval() {}, clearInterval() {},
  });
  vm.runInContext(exposed, context);
  const panel = context.panel;
  panel.ui.openSettingsId = 'demo';
  element('set-name-demo').value = 'Edited';
  element('set-mode-demo').value = 'shared';
  element('set-progress-mode-demo').value = 'replace';
  element('set-outbound-roots-demo').value = '';
  return { panel, element, requests, channel, response: (fn) => { respond = fn; }, confirmation: (value) => { confirm = value; } };
}

test('panel preserves draft on refresh/failure, protects discard, and clears credential draft after confirmed save', async () => {
  const h = panelHarness();
  h.element('set-secret-demo').value = 'fixture-only';
  h.panel.mark('demo');
  assert.match(h.panel.build(h.channel, false), /value="Edited"/);
  assert.match(h.panel.build(h.channel, false), /value="replace" selected/);
  h.confirmation(false);
  assert.equal(h.panel.discard('demo'), false);
  assert.ok(h.panel.ui.settingsDrafts.demo);
  h.response(async () => { throw new Error('offline fixture'); });
  await h.panel.save('demo');
  assert.equal(h.panel.ui.settingsDrafts.demo.draftSecret, 'fixture-only');
  assert.match(h.panel.ui.settingsErrors.demo, /offline fixture/);
  assert.equal(h.element('set-save-demo').disabled, false);
  h.response(async () => ({ ok: true }));
  await h.panel.save('demo');
  assert.equal(h.panel.ui.settingsDrafts.demo, undefined);
  assert.equal(h.panel.ui.settingsErrors.demo, undefined);
  assert.match(h.panel.ui.saveNotes.demo, /已保存/);
  assert.doesNotMatch(h.panel.build(h.channel, false), /value="fixture-only"/);
});

test('panel prevents duplicate saves and closing a pending save; client errors do not silently mutate permissions', async () => {
  const h = panelHarness();
  h.panel.mark('demo');
  let finish;
  h.response(() => new Promise((resolve) => { finish = resolve; }));
  const pending = h.panel.save('demo');
  assert.equal(h.panel.ui.saving.demo, true);
  assert.equal(h.panel.discard('demo'), false);
  await h.panel.save('demo');
  assert.equal(h.requests.length, 1);
  finish({ ok: true });
  await pending;
  h.element('set-outbound-roots-demo').value = '../outside';
  h.panel.mark('demo');
  await h.panel.save('demo');
  assert.equal(h.requests.length, 1);
  assert.match(h.panel.ui.settingsErrors.demo, /原配置未改变/);
  assert.equal(h.panel.ui.saving.demo, false);
});
