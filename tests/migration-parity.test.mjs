import assert from 'node:assert/strict';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';
import * as candidate from '../extension/bridge.mjs';

const baselineRoot = process.env.BRIDGE_PARITY_BASELINE_ROOT;
if (baselineRoot) assert.ok(isAbsolute(baselineRoot), 'The baseline checkout must be absolute.');
const baseline = baselineRoot
  ? await import(pathToFileURL(join(baselineRoot, 'extension', 'bridge.mjs')))
  : null;
const options = { skip: !baseline && 'Set BRIDGE_PARITY_BASELINE_ROOT to an unchanged main checkout.' };
const cwd = dirname(fileURLToPath(import.meta.url));
const start = Date.parse('2026-01-01T10:00:00Z');
const semanticEvents = new Set([
  'startup', 'bridge', 'session.idle', 'session.usage_info', 'bridge.pressure_check',
  'bridge.recovery_check', 'user.message', 'session.compaction_start',
  'session.compaction_complete', 'session.context_cleared', 'session.shutdown',
]);

async function fixture(module, { snapshotError } = {}) {
  let state = module.freshState('parity-session');
  const context = totalTokens => ({ totalTokens, limit: 200000, compactionThreshold: 160000 });
  let info = context(1000);
  let now = start;
  let eventId = 0;
  const sent = [];
  const warnings = [];
  const records = [];
  const statuses = [];
  const calls = {};
  const called = name => { calls[name] = (calls[name] ?? 0) + 1; };
  const session = {
    sessionId: 'parity-session',
    send: async message => {
      called('send');
      sent.push(message);
      return `message-${sent.length}`;
    },
    abort: async () => { called('abort'); },
    log: async (message, settings) => {
      called('log');
      warnings.push({ message, settings });
    },
    rpc: {
      metadata: {
        snapshot: async () => {
          called('snapshot');
          if (snapshotError) throw snapshotError;
          return { workingDirectory: cwd };
        },
        contextInfo: async () => {
          called('contextInfo');
          return { contextInfo: info };
        },
        activity: async () => {
          called('activity');
          return { hasActiveWork: false };
        },
        isProcessing: async () => {
          called('isProcessing');
          return { processing: false };
        },
      },
      queue: {
        pendingItems: async () => {
          called('pendingItems');
          return { items: [], steeringMessages: [] };
        },
        removeAt: async () => {
          called('removeAt');
          return { removed: true };
        },
      },
    },
  };
  const bridge = new module.CaptureBridge({
    session,
    store: {
      transaction: async operation => {
        const next = structuredClone(state);
        const result = await operation(next, false);
        state = next;
        return result;
      },
    },
    config: async () => module.validateConfig({}),
    log: async record => records.push(structuredClone(record)),
    status: async value => statuses.push(structuredClone(value)),
    clock: () => now,
  });
  const event = (type, data = {}, id) => bridge.on({
    type, data, id: id ?? `event-${++eventId}`,
  });
  await bridge.start();
  return {
    bridge, sent, warnings, records, statuses, calls,
    event,
    idle: (aborted = false) => event('session.idle', { aborted }),
    receipt: () => event('user.message', { messageId: `message-${sent.length}` }),
    info: tokens => { info = context(tokens); },
    advance: milliseconds => { now += milliseconds; },
    usage: async tokens => {
      info = context(tokens);
      await event('session.usage_info', { currentTokens: tokens, tokenLimit: 200000 });
    },
    result: () => ({
      ready: bridge.ready,
      state: {
        ...state,
        captureInFlight: state.captureInFlight
          ? { ...state.captureInFlight, id: '<request-id>' } : null,
        uncertainRequest: state.uncertainRequest
          ? { ...state.uncertainRequest, id: '<request-id>' } : null,
      },
      sent: sent.map(({ prompt, source, mode }) => ({ prompt, source, mode })),
      warnings, statuses, calls,
      records: records.filter(row => semanticEvents.has(row.event)).map(row => Object.fromEntries([
        'event', 'gateDecision', 'contextRatio', 'compactionEpoch', 'recoveryPending',
        'phase', 'operation', 'code', 'errorType', 'trackingMode',
      ].filter(key => Object.hasOwn(row, key)).map(key => [key, row[key]]))),
    }),
  };
}

const scenarios = [
  ['ordinary startup', async () => {}],
  ['periodic capture lifecycle', async f => {
    await f.usage(60000);
    await f.idle();
    await f.receipt();
    f.info(62000);
    await f.idle();
  }],
  ['successful 65% allows the idle-only 75% opportunity', async f => {
    await f.usage(130000);
    await f.idle();
    await f.receipt();
    await f.idle();
    f.advance(300000);
    await f.usage(150000);
    await f.idle();
  }],
  ['delivered 70% steering suppresses 75% interruption', async f => {
    await f.usage(140000);
    await f.receipt();
    await f.usage(160000);
  }],
  ['undelivered 70% reaches the emergency path', async f => {
    await f.usage(140000);
    await f.usage(152000);
  }],
  ['runtime error does not select successful pressure completion', async f => {
    await f.usage(130000);
    await f.idle();
    await f.receipt();
    await f.event('session.error', { message: 'synthetic query failure' });
    await f.idle();
  }],
  ['aborted checkpoint retains cancellation semantics', async f => {
    await f.usage(60000);
    await f.idle();
    await f.receipt();
    await f.idle(true);
  }],
  ['compaction recovery and duplicate completion', async f => {
    await f.usage(45000);
    await f.event('session.compaction_start');
    f.info(1500);
    await f.event('session.compaction_complete', { success: true }, 'compaction-1');
    await f.receipt();
    await f.idle();
    await f.event('session.compaction_complete', { success: true }, 'compaction-1');
  }],
];

test('migration preserves main policy, semantic evidence and SDK effects', options, async t => {
  for (const [name, run] of scenarios) {
    await t.test(name, async () => {
      const old = await fixture(baseline);
      const next = await fixture(candidate);
      await run(old);
      await run(next);
      assert.deepEqual(next.result(), old.result());
    });
  }
});

test('comparison keeps the two approved hotfix deltas explicit', options, async t => {
  await t.test('unrelated query errors no longer produce Bridge warnings', async () => {
    const old = await fixture(baseline);
    const next = await fixture(candidate);
    await old.event('session.error', { message: 'synthetic query failure' });
    await next.event('session.error', { message: 'synthetic query failure' });
    assert.equal(old.warnings.length, 1);
    assert.equal(next.warnings.length, 0);
    assert.equal(old.statuses.at(-1), null);
    assert.equal(next.statuses.at(-1).kind, 'hint');
    assert.deepEqual(next.result().state, old.result().state);
  });
  await t.test('optional directory failure no longer disables startup', async t => {
    const stderr = [];
    t.mock.method(console, 'error', value => stderr.push(JSON.parse(value)));
    const old = await fixture(baseline, { snapshotError: new Error('rpc-timeout') });
    const next = await fixture(candidate, { snapshotError: new Error('rpc-timeout') });
    assert.equal(old.bridge.ready, false);
    assert.equal(next.bridge.ready, true);
    assert.equal(next.calls.snapshot, 1);
    assert.equal(next.warnings.length, 0);
    assert.equal(stderr.at(-1).gateDecision, 'startup-context-unavailable');
    await next.usage(60000);
    await next.idle();
    assert.ok(!next.sent[0].prompt.includes('"cwd"'));
    assert.ok(next.sent[0].prompt.includes('"thread_id":"copilot:parity-session"'));
  });
});
