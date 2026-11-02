import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeGateway, createGatewayStatus } from './gateway-status.mjs';

test('gateway status excludes unconfigured and retired routes and never exposes key identifiers or credentials', () => {
  const catalog = [{ modelDbId: 1, platform: 'a', enabled: true, keyCount: 1, supportsVision: true, modelId: 'vision', keyId: 'private-key-id', keyLabel: 'private-key-label', qualifiedModelId: 'private-qualified' },
    { modelDbId: 2, platform: 'a', enabled: true, keyCount: 0 },
    { modelDbId: 3, platform: 'a', enabled: true, keyCount: 1, retiredUpstream: true }];
  const report = summarizeGateway({ providers: [{ platform: 'a', name: 'A', kind: 'chat', enabledKeyCount: 1, configured: true, apiKey: 'private-secret' }] }, catalog,
    { strategy: 'smartest', scores: [{ modelDbId: 1, score: .9 }] });
  assert.equal(report.connectedModels, 1);
  assert.equal(report.visionModels, 1);
  assert.equal(report.configuredChannels, 1);
  assert.equal(report.quotaRemaining, null);
  assert.doesNotMatch(JSON.stringify(report), /private-|keyId|apiKey/);
});

test('a disconnected gateway returns an explicit unavailable state', async () => {
  const read = createGatewayStatus({ fetcher: async () => { throw Error('private detail'); } });
  const result = await read();
  assert.equal(result.connected, false);
  assert.deepEqual(result.models, []);
  assert.doesNotMatch(JSON.stringify(result), /private detail/);
});
