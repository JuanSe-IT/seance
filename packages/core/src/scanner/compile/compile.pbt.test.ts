/**
 * Feature: scanner, Property 10: Every compiled manifest is valid.
 * Feature: scanner, Property 11: Page text cannot change the structure.
 * Feature: scanner, Property 12: Compilation is deterministic and independent of the Probe ID.
 * Feature: scanner, Property 13: No Probe value leaks.
 */

import { describe, expect, it } from 'vitest';
import { fc, test } from '@fast-check/vitest';
import { parseManifest } from '../../manifest/parse.js';
import { ScanError } from '../errors.js';
import type { Observation } from '../observation.js';
import { observationArb, pageText, withTexts } from '../test-support/observation-arbitrary.js';
import { outline } from '../test-support/skeleton.js';
import { compile } from './compile.js';

const generatedAt = '2026-01-01T00:00:00.000Z';

type Outcome = { ok: true; json: string; warnings: string } | { ok: false; code: string; warnings: string };

function run(observation: Observation): Outcome {
  try {
    const result = compile(observation, { generatedAt });
    return { ok: true, json: result.json, warnings: JSON.stringify(result.warnings) };
  } catch (error) {
    expect(error).toBeInstanceOf(ScanError);
    const failure = error as ScanError;
    return { ok: false, code: failure.code, warnings: JSON.stringify(failure.warnings) };
  }
}

/** Rewrites every Probe value of an Observation for another Probe ID. */
function withProbeId(observation: Observation, probeId: string): Observation {
  const text = JSON.stringify(observation).split(observation.probeId).join(probeId);
  return JSON.parse(text) as Observation;
}

describe('observation generator', () => {
  it('is not vacuous: it often yields tools, including confirmations, address inputs and row tables', () => {
    const counts = { observations: 0, withTools: 0, confirm: 0, address: 0, rows: 0, waitForUrl: 0, waitForVisible: 0 };
    for (const observation of fc.sample(observationArb(), { numRuns: 400, seed: 42 })) {
      counts.observations++;
      const outcome = run(observation);
      if (!outcome.ok) continue;
      counts.withTools++;
      for (const tool of parseManifest(outcome.json).tools) {
        const actions = tool.steps.map((step) => step.action);
        if (actions.filter((action) => action === 'click').length > 1) counts.confirm++;
        if (tool.steps[0].action === 'goto' && tool.steps[0].path.includes('{')) counts.address++;
        if (actions.includes('extractTable')) counts.rows++;
        if (actions.includes('waitForUrl')) counts.waitForUrl++;
        if (actions.includes('waitForVisible')) counts.waitForVisible++;
      }
    }
    expect(counts.withTools / counts.observations).toBeGreaterThan(0.2);
    for (const key of ['confirm', 'address', 'rows', 'waitForUrl', 'waitForVisible'] as const) {
      expect(counts[key], key).toBeGreaterThan(5);
    }
  });
});

describe('pbt compile', () => {
  test.prop([observationArb()], { numRuns: 400 })('pbt 10: a compiled manifest is always valid, or the scan reports NO_TOOLS_FOUND', (observation) => {
    const outcome = run(observation);
    if (!outcome.ok) {
      expect(outcome.code).toBe('NO_TOOLS_FOUND');
      return;
    }
    const manifest = parseManifest(outcome.json);
    const names = manifest.tools.map((tool) => tool.name);
    expect(new Set(names).size).toBe(names.length);
    for (const tool of manifest.tools) {
      expect(tool.name).toMatch(/^[a-z][a-z0-9]*(_[a-z0-9]+)*$/);
      expect(tool.inputSchema.anyOf).toBeUndefined();
    }
  });

  test.prop([observationArb(), fc.array(pageText(false), { minLength: 1, maxLength: 8 }), fc.array(pageText(true), { minLength: 1, maxLength: 8 })], { numRuns: 300 })(
    'pbt 11: replacing page text, even with hostile text, does not change the structure',
    (observation, benign, hostile) => {
      const a = run(withTexts(observation, benign));
      const b = run(withTexts(observation, hostile));
      expect(a.ok).toBe(b.ok);
      if (!a.ok || !b.ok) return;
      expect(outline(parseManifest(b.json))).toEqual(outline(parseManifest(a.json)));
    }
  );

  test.prop([observationArb({ hostile: true }), fc.stringOf(fc.constantFrom(...'BCDFGHJKLMNPQRSTVWXZ'), { minLength: 6, maxLength: 10 })], { numRuns: 300 })(
    'pbt 12: compiling is deterministic and does not depend on the Probe ID',
    (observation, otherId) => {
      fc.pre(otherId !== observation.probeId && !JSON.stringify(observation).includes(otherId));
      const first = run(observation);
      expect(run(observation)).toEqual(first);
      const other = run(withProbeId(observation, otherId));
      expect(other.ok).toBe(first.ok);
      if (first.ok && other.ok) expect(other.json).toBe(first.json);
    }
  );

  test.prop([observationArb({ hostile: true })], { numRuns: 400 })('pbt 13: no output ever contains the Probe ID', (observation) => {
    const outcome = run(observation);
    const needle = observation.probeId.toLowerCase();
    expect(outcome.warnings.toLowerCase()).not.toContain(needle);
    if (outcome.ok) expect(outcome.json.toLowerCase()).not.toContain(needle);
  });
});
