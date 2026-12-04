/**
 * Compiles an Observation into a validated Spirit Manifest. Pure.
 */

import { parseManifest, validateManifest } from '../../manifest/parse.js';
import type { SpiritManifest, Tool } from '../../manifest/schema.js';
import { serializeManifest } from '../../manifest/serialize.js';
import { ScanError } from '../errors.js';
import type { ScanWarning } from '../errors.js';
import type { Observation } from '../observation.js';
import { normalizeText, redactPath } from '../text.js';
import { basePropertyName, labelKey, uniqueToolName } from './naming.js';
import { compileTool, isFillable } from './tool.js';

export const SCANNER_NAME = 'seance-scanner';
export const SCANNER_VERSION = '0.1.0';

export interface CompileOptions {
  generatedAt: string;
  targetName?: string;
}

export interface CompileResult {
  manifest: SpiritManifest;
  json: string;
  warnings: ScanWarning[];
}

/** Title up to the first separator (" - ", " | ", " — ", ": "). */
export function siteName(title: string): string {
  return normalizeText(title.split(/\s+[-|—–]\s+|:\s+/u)[0] ?? '');
}

function targetNameOf(observation: Observation, explicit: string | undefined): string {
  const needle = observation.probeId.toLowerCase();
  for (const candidate of [explicit ?? '', siteName(observation.startTitle)]) {
    const text = normalizeText(candidate);
    if (text !== '' && !text.toLowerCase().includes(needle)) return text;
  }
  return new URL(observation.origin).host;
}

/** Normalized label -> input property name, first form wins. */
function inputsByLabel(observation: Observation): Map<string, string> {
  const map = new Map<string, string>();
  for (const form of observation.forms) {
    form.fields.forEach((field, index) => {
      if (!isFillable(field) || field.label === '') return;
      const key = labelKey(field.label);
      if (key !== '' && !map.has(key)) map.set(key, basePropertyName(field.name, field.label, index));
    });
  }
  return map;
}

/** Wraps one tool in a minimal manifest to check it on its own. */
function toolIsValid(tool: Tool, origin: string, generatedAt: string): boolean {
  return validateManifest({
    manifestVersion: '1',
    generatedAt,
    scanner: { name: SCANNER_NAME, version: SCANNER_VERSION },
    target: { name: 'check', baseUrl: origin },
    tools: [tool]
  }).ok;
}

export function compile(observation: Observation, options: CompileOptions): CompileResult {
  const warnings: ScanWarning[] = [];
  const labels = inputsByLabel(observation);
  const tools: Tool[] = [];
  const names = new Set<string>();

  // The last successful Submission of each form is the one that taught us its result.
  const submissionOf = new Map<number, (typeof observation.submissions)[number]>();
  for (const submission of observation.submissions) {
    const previous = submissionOf.get(submission.formIndex);
    if (!previous || submission.ok || !previous.ok) submissionOf.set(submission.formIndex, submission);
  }

  observation.forms.forEach((form, formIndex) => {
    if (!form.fields.some(isFillable)) return;
    const submission = submissionOf.get(formIndex);
    if (!submission) return;
    const outcome = compileTool(formIndex, submission, { observation, inputsByLabel: labels });
    if (!outcome.ok) {
      warnings.push(outcome.warning);
      return;
    }
    const tool = { ...outcome.tool, name: uniqueToolName(outcome.tool.name, names) };
    if (!toolIsValid(tool, observation.origin, options.generatedAt)) {
      warnings.push({ code: 'TOOL_INVALID', message: 'the compiled tool did not pass validation', path: redactPath(form.pagePath, observation.probeId) });
      return;
    }
    names.add(tool.name);
    tools.push(tool);
    warnings.push(...outcome.warnings);
  });

  if (tools.length === 0) {
    throw new ScanError('NO_TOOLS_FOUND', 'the scan found no form that could become a tool', warnings);
  }

  const manifest = {
    manifestVersion: '1' as const,
    generatedAt: options.generatedAt,
    scanner: { name: SCANNER_NAME, version: SCANNER_VERSION },
    target: { name: targetNameOf(observation, options.targetName), baseUrl: observation.origin },
    tools
  };
  const parsed = parseManifest(JSON.stringify(manifest));
  const json = serializeManifest(parsed);
  return { manifest: parseManifest(json), json, warnings };
}
