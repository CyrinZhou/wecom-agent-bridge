import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import {
  computeAssistantWatermarks, detectAsyncFollowUp, parseTranscriptEntries,
  pickTurnAssistantText, runBotTurn,
} from '../src/orca-bridge.mjs';
import { WeComBotService, STORE_KEYS, normalizeChannelConfig, buildChannelSnapshotView } from '../src/worker.mjs';
import { FakeWebSocket, createFakeOrcaHost, flushAsync, setupIsolatedTempHome } from './helpers.mjs';

const sandbox = setupIsolatedTempHome('wecom-final-result-');
after(() => sandbox.cleanup());
const ok = (value) => ({ ok: true, code: 0, stdout: JSON.stringify(value), stderr: '' });
const history = [
  { id: 'u1', kind: 'message', role: 'user', text: 'request' },
  { id: 'a1', kind: 'message', role: 'assistant', text: 'public progress', channel: 'commentary' },
  { id: 'a2', role: 'assistant', channel: 'analysis', content: 'PRIVATE_CHANNEL' },
  { id: 'a3', role: 'assistant', content: [{ type: 'reasoning', text: 'PRIVATE_BLOCK' }] },
  { id: 't', kind: 'tool', name: 'Read', text: 'RAW_TOOL_LOG' },
  { id: 'a4', kind: 'message', role: 'assistant', text: 'final answer', channel: 'final' },
];

test('only public messages participate, final selection does not concatenate commentary or private reasoning', () => {
  const entries = parseTranscriptEntries({ entries: history });
  assert.equal(pickTurnAssistantText(entries), 'final answer');
  assert.equal(pickTurnAssistantText(entries, { includeProgress: true }), 'public progress\n\nfinal answer');
  assert.equal(JSON.stringify(entries).includes('PRIVATE'), false);
  assert.equal(JSON.stringify(entries).includes('RAW_TOOL_LOG'), false);
  assert.deepEqual(parseTranscriptEntries({ channel: 'analysis', text: 'PRIVATE_ROOT' }), []);
  const legacy = parseTranscriptEntries({ entries: history.filter((r) => r.id === 'u1' || r.id === 'a1' || r.id === 'a4').map(({ channel, ...r }) => r) });
  assert.equal(pickTurnAssistantText(legacy), 'final answer', 'phase-less fallback chooses last public assistant message');
});

test('completed turn returns final once, preserves questions, and reports failure outcome', async () => {
  let sent = false;
  let waits = 0;
  const questions = [];
  const turn = await runBotTurn({
    sessionId: 'fixture', text: 'request', streamPollMs: 0,
    onUserQuestion: async (text) => { questions.push(text); return true; },
    runCli: async (args) => {
      if (args[1] === 'send') { sent = true; return ok({ requestId: 'fixture-request' }); }
      if (args[1] === 'wait') {
        waits++;
        return { ok: false, code: 2, stdout: JSON.stringify({ status: 'timed_out', blockedOn: 'question' }), stderr: '' };
      }
      return ok({ state: 'working', entries: sent ? [...history.slice(0, 4), { id: 'q1', kind: 'question', pending: true, text: 'Choose a format' }] : [] });
    },
  });
  assert.equal(turn.ok, true);
  assert.equal(turn.waitingForInput, true);
  assert.equal(turn.answer, '');
  assert.deepEqual(questions, ['Choose a format']);
  assert.equal(waits, 1, 'waiting question releases task without waiting for timeout');
  let reads = 0;
  const final = await runBotTurn({
    sessionId: 'fixture', text: 'request', streamPollMs: 0,
    runCli: async (args) => args[1] === 'send' ? ok({ requestId: 'r' })
      : args[1] === 'wait' ? ok({ status: 'done', outcome: 'success' })
        : ok({ state: 'done', entries: reads++ ? history : [] }),
  });
  assert.equal(final.answer, 'final answer');
  const failed = await runBotTurn({
    sessionId: 'fixture', text: 'request', streamPollMs: 0,
    runCli: async (args) => args[1] === 'send' ? ok({ requestId: 'r' })
      : args[1] === 'wait' ? ok({ status: 'done', outcome: 'error' }) : ok({ entries: [] }),
  });
  assert.equal(failed.ok, false);
  assert.ok(failed.error.includes('error'));
});

test('async final mode waits for authoritative completion, forwards pending questions once and skips progress', async () => {
  const seed = parseTranscriptEntries({ entries: history.slice(0, 1).concat({ id: 'seed', role: 'assistant', text: 'seed' }) });
  const watermarkSigs = computeAssistantWatermarks(seed);
  const all = [{ id: 'seed', role: 'assistant', text: 'seed' }, ...history];
  const check = (state, includeProgress = false) => detectAsyncFollowUp({
    sessionId: 'fixture', watermarkSigs, includeDesktopTurns: true, includeProgress,
    minStableMs: 0, runCli: async () => ok({ state, entries: all }),
  });
  assert.equal((await check('unknown')).status, 'working', 'stable unknown transcript must not be treated as final');
  assert.equal((await check('working')).status, 'working');
  const final = await check('done');
  assert.equal(final.status, 'ready');
  assert.ok(final.text.endsWith('final answer'));
  assert.equal(final.text.includes('public progress'), false);
  const progress = await check('done', true);
  assert.ok(progress.text.includes('public progress'));
  const questionRows = all.concat({ id: 'q2', kind: 'permission', pending: true, text: 'Approve action' });
  const q = await detectAsyncFollowUp({ sessionId: 'fixture', watermarkSigs, runCli: async () => ok({ state: 'working', entries: questionRows }) });
  assert.equal(q.status, 'question');
  assert.equal(q.questions[0].text, 'Approve action');
  const questionSigs = q.questions.map((item) => item.sig);
  const again = await detectAsyncFollowUp({ sessionId: 'fixture', watermarkSigs, questionSigs, runCli: async () => ok({ state: 'working', entries: questionRows }) });
  assert.equal(again.status, 'working');
  const finalAfterQuestion = await detectAsyncFollowUp({ sessionId: 'fixture', watermarkSigs, questionSigs, includeDesktopTurns: true, runCli: async () => ok({ state: 'done', entries: questionRows }) });
  assert.ok(finalAfterQuestion.text.endsWith('final answer'), 'sending a question does not consume undelivered final results');
});

test('all three channel modes persist; same-id final replaces progress and preserves authorized attachments', async () => {
  const cfg = normalizeChannelConfig({ botName: 'Example', botId: 'fixture' }).config;
  assert.equal(cfg.sendProgressMessages, false);
  assert.equal(cfg.progressMode, 'final_only');
  assert.equal(normalizeChannelConfig({ ...cfg, progressMode: undefined, sendProgressMessages: true }).config.progressMode, 'progress');
  assert.equal(normalizeChannelConfig({ ...cfg, progressMode: 'invalid' }).ok, false);
  const exportRoot = path.join(sandbox.tmpHome, 'exports');
  fs.mkdirSync(exportRoot);
  const file = path.join(exportRoot, 'final.csv');
  fs.writeFileSync(file, 'col,value\nfixture,1');
  for (const mode of ['final_only', 'progress', 'replace']) {
    const enabled = mode !== 'final_only';
    FakeWebSocket.instances = [];
    const host = createFakeOrcaHost();
    let rows = [];
    let resolveWait;
    const svc = new WeComBotService({
      orca: host, WebSocketImpl: FakeWebSocket, followUpIntervalMs: 0,
      streamPollMs: 5, streamPushGapMs: 0,
      runCli: async (args) => {
        if (args[1] === 'read') return ok({ state: 'working', entries: rows });
        if (args[1] === 'send') { rows = history.slice(0, 4); return ok({ requestId: 'fixture-request' }); }
        if (args[1] === 'wait') return new Promise((resolve) => { resolveWait = resolve; });
        return ok({});
      },
    });
    try {
      const created = await svc.createChannel({ botName: 'Example', botId: 'fixture', secret: 'test-fixture', allowedUsers: ['owner'], ownerUserId: 'owner', outboundAllowedRoots: [exportRoot] });
      await flushAsync();
      const ch = svc.channels.get(created.id);
      await svc.updateChannel({ id: created.id, progressMode: mode });
      let releaseProgress;
      if (mode === 'replace') {
        const original = ch.gateway.replyStream.bind(ch.gateway);
        ch.gateway.replyStream = async (...args) => {
          if (!args[2]?.finish) await new Promise((resolve) => { releaseProgress = resolve; });
          return original(...args);
        };
      }
      assert.equal(buildChannelSnapshotView(ch).sendProgressMessages, enabled);
      assert.equal(buildChannelSnapshotView(ch).progressMode, mode);
      assert.equal(host._state.storageMap.get(STORE_KEYS.CHANNELS)[0].sendProgressMessages, enabled);
      assert.equal(normalizeChannelConfig(host._state.storageMap.get(STORE_KEYS.CHANNELS)[0]).config.sendProgressMessages, enabled);
      assert.equal(normalizeChannelConfig(host._state.storageMap.get(STORE_KEYS.CHANNELS)[0]).config.progressMode, mode);
      ch.sessions.set('single:owner', { sessionId: 'fixture', watermarkSigs: [], resetNext: false });
      const { task } = ch.queue.enqueue({ text: 'request', chatTarget: 'single:owner', senderId: 'owner', callbackReqId: 'fixture-callback' });
      const executing = svc.executeTask(ch, task.id);
      await flushAsync(50);
      rows.push({ id: 'final', kind: 'message', role: 'assistant', text: `final answer\n[[wecom:file:${file}]]` });
      resolveWait(ok({ status: 'done', outcome: 'success' }));
      if (mode === 'replace') {
        await flushAsync(10);
        assert.equal(task.finalizing, true);
        assert.equal(typeof releaseProgress, 'function');
        releaseProgress();
      }
      await executing;
      const sock = FakeWebSocket.instances[0];
      const contents = sock.sentFrames.map((f) => f.body?.stream?.content || f.body?.markdown?.content || '').join('\n');
      assert.equal(contents.includes('public progress'), enabled);
      assert.equal(contents.includes('PRIVATE'), false);
      assert.equal(contents.split('final answer').length - 1, 1);
      assert.equal(sock.uploadedMedia.length, 1);
      assert.equal(ch.queue.tasks.length, 0);
      const streams = sock.sentFrames.filter((f) => f.body?.stream && f.headers?.req_id === 'fixture-callback');
      assert.ok(streams.length >= (enabled ? 2 : 1));
      assert.equal(new Set(streams.map((f) => f.body.stream.id)).size, 1, 'same bubble id throughout');
      assert.equal(streams.at(-1).body.stream.finish, true);
      assert.equal(streams.at(-1).body.stream.content, 'final answer', 'final is complete replacement without progress');
      const bubbles = new Map();
      for (const frame of streams) bubbles.set(frame.body.stream.id, frame.body.stream.content);
      assert.deepEqual([...bubbles.values()], ['final answer'], 'protocol replacement leaves only result text');
    } finally { await svc.stop(); }
  }
});

test('replace mode keeps late final in the same bubble, but degrades explicitly near the protocol deadline', async () => {
  let now = 1_800_000_000_000;
  const host = createFakeOrcaHost();
  const svc = new WeComBotService({ orca: host, WebSocketImpl: FakeWebSocket, now: () => now, followUpIntervalMs: 0 });
  const created = await svc.createChannel({ botName: 'Replace', botId: 'replace-window', secret: 'fixture', progressMode: 'replace' });
  await flushAsync();
  const ch = svc.channels.get(created.id);
  const sock = FakeWebSocket.instances.at(-1);
  try {
    const { task } = ch.queue.enqueue({ text: 'late task', chatTarget: 'single:owner', callbackReqId: 'six-minute' });
    now += 360_000;
    await svc.finalizeTask(ch, task.id, 'late final');
    const late = sock.sentFrames.filter((f) => f.headers?.req_id === 'six-minute');
    assert.equal(late.at(-1).body.stream.content, 'late final');
    assert.equal(late.at(-1).body.stream.finish, true);
    const { task: oversized } = ch.queue.enqueue({ text: 'long response', chatTarget: 'single:owner', callbackReqId: 'long-response' });
    const longText = `${'result body '.repeat(2100)}END_OF_RESULT`;
    await svc.finalizeTask(ch, oversized.id, longText);
    const firstPart = sock.sentFrames.find((f) => f.headers?.req_id === 'long-response');
    assert.equal(firstPart.body.stream.finish, true);
    assert.ok(firstPart.body.stream.content.startsWith('result body'));
    assert.ok(Buffer.byteLength(firstPart.body.stream.content) <= 20_000);
    assert.ok(sock.sentFrames.some((f) => f.cmd === 'aibot_send_msg' && f.body?.markdown?.content?.includes('END_OF_RESULT')),
      'oversized result is delivered as result continuation without silent truncation');
    const { task: long } = ch.queue.enqueue({ text: 'very long', chatTarget: 'single:owner', callbackReqId: 'nine-minute' });
    ch.queue.markRunning(long.id);
    now += 541_000;
    await svc.housekeep();
    assert.equal(long.streamOpen, false);
    const expired = sock.sentFrames.find((f) => f.headers?.req_id === 'nine-minute');
    assert.equal(expired.body.stream.finish, true);
    assert.ok(expired.body.stream.content.includes('最终结果稍后单独发送'));
    await svc.finalizeTask(ch, long.id, 'long final');
    assert.ok(sock.sentFrames.some((f) => f.cmd === 'aibot_send_msg' && f.body?.markdown?.content === 'long final'));
    assert.equal(sock.sentFrames.filter((f) => f.headers?.req_id === 'nine-minute').length, 1,
      'never update a finished stream again');
    const { task: delayed } = ch.queue.enqueue({ text: 'slow media receipt', chatTarget: 'single:owner', callbackReqId: 'old-receipt', streamStartedAt: now - 545_000 });
    ch.queue.markRunning(delayed.id);
    await svc.housekeep();
    assert.equal(delayed.streamOpen, false, 'deadline counts from receipt rather than later enqueue');
    await svc.finalizeTask(ch, delayed.id, 'receipt final');
    const { task: failed } = ch.queue.enqueue({ text: 'failed update', chatTarget: 'single:owner', callbackReqId: 'failed-update' });
    const replyStream = ch.gateway.replyStream;
    ch.gateway.replyStream = async () => ({ ok: false, error: 'fixture rejected' });
    await svc.finalizeTask(ch, failed.id, 'fallback final');
    ch.gateway.replyStream = replyStream;
    assert.ok(sock.sentFrames.some((f) => f.cmd === 'aibot_send_msg' && f.body?.markdown?.content === 'fallback final'),
      'failed replacement preserves final delivery through explicit fallback');
  } finally { await svc.stop(); }
});
