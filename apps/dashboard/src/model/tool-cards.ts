import type { SpiritManifest } from '@seance/core';
import { DISPLAY_LIMITS } from '../limits.js';
import { clip, formatInstant } from './text.js';

export interface FieldRow {
  name: string;
  /** "string", "integer", "number", "boolean", or "list of {a, b, c}" for array outputs. */
  type: string;
  required: boolean;
}

export interface ToolCard {
  name: string;
  description: string;
  mutating: boolean;
  inputs: FieldRow[];
  /** Present when inputSchema.anyOf exists: "At least one of: documentNumber, nameSubstring". */
  inputNote?: string;
  outputs: FieldRow[];
  /** JSON.stringify({ inputSchema, outputSchema }, null, 2) */
  rawSchema: string;
}

export interface TargetView {
  name: string;
  baseUrl: string;
  toolCount: number;
  /** generatedAt formatted as "YYYY-MM-DD HH:mm UTC"; raw ISO kept for the <time> element. */
  scannedAt: { display: string; iso: string };
}

type Schema = SpiritManifest['tools'][number]['inputSchema'] | SpiritManifest['tools'][number]['outputSchema'];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** "list of {a, b}" for arrays, otherwise the property's own type. */
function typeLabel(property: unknown): string {
  if (!isRecord(property)) return 'unknown';
  if (property.type === 'array') {
    const items = property.items;
    const keys = isRecord(items) && isRecord(items.properties) ? Object.keys(items.properties) : [];
    return `list of {${keys.join(', ')}}`;
  }
  return typeof property.type === 'string' ? property.type : 'unknown';
}

function fieldRows(schema: Schema): FieldRow[] {
  const required = new Set<string>(schema.required ?? []);
  return Object.entries(schema.properties).map(([name, property]) => ({
    name,
    type: typeLabel(property),
    required: required.has(name),
  }));
}

function anyOfNote(schema: Schema): string | undefined {
  const anyOf = (schema as { anyOf?: unknown }).anyOf;
  if (!Array.isArray(anyOf)) return undefined;
  const names = new Set<string>();
  for (const alternative of anyOf) {
    if (isRecord(alternative) && Array.isArray(alternative.required)) {
      for (const name of alternative.required) if (typeof name === 'string') names.add(name);
    }
  }
  return `At least one of: ${[...names].join(', ')}`;
}

/** One card per manifest tool, same order. Names and descriptions are clipped to the display limits. */
export function buildToolCards(manifest: SpiritManifest): ToolCard[] {
  return manifest.tools.map((tool) => {
    const card: ToolCard = {
      name: clip(tool.name, DISPLAY_LIMITS.maxToolNameLength),
      description: clip(tool.description, DISPLAY_LIMITS.maxDescriptionLength),
      mutating: tool.mutating,
      inputs: fieldRows(tool.inputSchema),
      outputs: fieldRows(tool.outputSchema),
      rawSchema: JSON.stringify({ inputSchema: tool.inputSchema, outputSchema: tool.outputSchema }, null, 2),
    };
    const note = anyOfNote(tool.inputSchema);
    if (note !== undefined) card.inputNote = note;
    return card;
  });
}

export function buildTargetView(manifest: SpiritManifest): TargetView {
  return {
    name: manifest.target.name,
    baseUrl: manifest.target.baseUrl,
    toolCount: manifest.tools.length,
    scannedAt: { display: formatInstant(manifest.generatedAt), iso: manifest.generatedAt },
  };
}
