/**
 * Test support: the structural outline of a manifest, used to compare a
 * scanned manifest with the reference one and to check that page text does
 * not change a manifest's structure.
 */

import type { SpiritManifest } from '../../manifest/schema.js';

export interface ToolOutline {
  steps: string[];
  paths: string[];
  extract: string;
}

/**
 * Structure of each tool: step actions, paths and extract kinds. Placeholder
 * names are masked (`{}`), because a field without a `name` attribute takes
 * its input name from its label, so page text may rename a placeholder
 * without changing the structure.
 */
export function outline(manifest: SpiritManifest): ToolOutline[] {
  return manifest.tools.map((tool) => ({
    steps: tool.steps.map((step) => step.action),
    paths: tool.steps.flatMap((step) => ('path' in step ? [step.path.replace(/\{[^}]*\}/g, '{}')] : [])),
    extract: tool.steps.map((step) => step.action).filter((action) => action.startsWith('extract')).join(',')
  }));
}

/** Names, flags and references: everything except locators, descriptions and constraints. */
export function contract(manifest: SpiritManifest) {
  return manifest.tools.map((tool) => ({
    name: tool.name,
    mutating: tool.mutating,
    inputs: Object.keys(tool.inputSchema.properties).sort(),
    required: [...(tool.inputSchema.required ?? [])].sort(),
    steps: tool.steps.map((step) => {
      switch (step.action) {
        case 'goto':
        case 'waitForUrl':
          return `${step.action} ${step.path}`;
        case 'fill':
        case 'select':
          return `${step.action} ${step.param}`;
        case 'extractFields':
          return `${step.action}`;
        case 'extractTable':
          return `${step.action} ${step.into}`;
        default:
          return step.action;
      }
    })
  }));
}
