/**
 * Cross-field rules. They need a structurally valid manifest, so they run after
 * the Zod schema succeeds. Zod's emitted JSON Schema cannot express them.
 */

import type { ManifestIssue, ManifestIssueCode } from './errors.js';
import { extractPlaceholders } from './paths.js';
import type { SpiritManifest, Tool } from './schema.js';

type PathPart = string | number;

/** JSON-pointer-style path (RFC 6901 escaping). */
export function pointer(parts: readonly PathPart[]): string {
  return parts.length === 0
    ? ''
    : '/' + parts.map((part) => String(part).replace(/~/g, '~0').replace(/\//g, '~1')).join('/');
}

class IssueList {
  readonly issues: ManifestIssue[] = [];

  add(code: ManifestIssueCode, path: readonly PathPart[], message: string): void {
    this.issues.push({ path: pointer(path), code, message });
  }
}

function checkTool(tool: Tool, toolIndex: number, out: IssueList): void {
  const base: PathPart[] = ['tools', toolIndex];
  const inputs = new Set(Object.keys(tool.inputSchema.properties));
  const requiredInputs = new Set(tool.inputSchema.required ?? []);
  const outputs = tool.outputSchema.properties;
  const produced = new Set<string>();

  const claimOutput = (into: string, path: PathPart[], wants: 'scalar' | 'list'): void => {
    const property = outputs[into];
    if (!property) {
      out.add('UNKNOWN_OUTPUT', path, `"${into}" is not a declared output property`);
      return;
    }
    const isList = property.type === 'array';
    if ((wants === 'list') !== isList) {
      out.add('TYPE_MISMATCH', path, `"${into}" is ${isList ? 'a list' : 'a scalar'} but the step needs ${wants === 'list' ? 'a list' : 'a scalar'}`);
    }
    if (produced.has(into)) {
      out.add('OUTPUT_PRODUCED_TWICE', path, `"${into}" is written by more than one step`);
    }
    produced.add(into);
  };

  const lastClick = tool.steps.map((step) => step.action).lastIndexOf('click');

  tool.steps.forEach((step, stepIndex) => {
    const at: PathPart[] = [...base, 'steps', stepIndex];

    switch (step.action) {
      case 'goto':
      case 'waitForUrl':
        for (const name of extractPlaceholders(step.path)) {
          if (!inputs.has(name)) {
            out.add('UNKNOWN_PLACEHOLDER', [...at, 'path'], `"${name}" is not a declared input property`);
          } else if (!requiredInputs.has(name)) {
            out.add('UNKNOWN_PLACEHOLDER', [...at, 'path'], `"${name}" must be a required input to be used in a path`);
          }
        }
        break;

      case 'fill':
      case 'select':
        if (!inputs.has(step.param)) {
          out.add('UNKNOWN_PARAM', [...at, 'param'], `"${step.param}" is not a declared input property`);
        }
        break;

      case 'extractFields':
        step.fields.forEach((field, fieldIndex) => {
          claimOutput(field.into, [...at, 'fields', fieldIndex, 'into'], 'scalar');
        });
        break;

      case 'extractTable': {
        claimOutput(step.into, [...at, 'into'], 'list');
        const property = outputs[step.into];
        if (property && property.type === 'array') {
          const rowProperties = property.items.properties;
          const seenColumns = new Set<string>();
          step.columns.forEach((column, columnIndex) => {
            const columnPath = [...at, 'columns', columnIndex, 'into'];
            if (!Object.prototype.hasOwnProperty.call(rowProperties, column.into)) {
              out.add('UNKNOWN_OUTPUT', columnPath, `"${column.into}" is not a property of the rows of "${step.into}"`);
            } else if (seenColumns.has(column.into)) {
              out.add('OUTPUT_PRODUCED_TWICE', columnPath, `"${column.into}" is written by more than one column`);
            }
            seenColumns.add(column.into);
          });
          property.items.required.forEach((name) => {
            if (!seenColumns.has(name)) {
              out.add('OUTPUT_NOT_PRODUCED', [...at, 'columns'], `required row property "${name}" has no column`);
            }
          });
        }
        break;
      }

      default:
        break;
    }

    const isExtract = step.action === 'extractFields' || step.action === 'extractTable';
    if (isExtract && stepIndex < lastClick) {
      out.add('STEP_ORDER', at, 'an extract step must come after the last click');
    }
  });

  tool.outputSchema.required.forEach((name, requiredIndex) => {
    if (!produced.has(name)) {
      out.add('OUTPUT_NOT_PRODUCED', [...base, 'outputSchema', 'required', requiredIndex], `required output "${name}" is not produced by any extract step`);
    }
  });

  if (tool.steps[0].action !== 'goto') {
    out.add('STEP_ORDER', [...base, 'steps', 0], 'the first step must be goto');
  }

  if (tool.mutating && lastClick === -1) {
    out.add('MUTATING_WITHOUT_STEPS', [...base, 'mutating'], 'a mutating tool needs at least one click that submits the change');
  }
}

/** Checks every cross-field rule of a structurally valid manifest. */
export function checkRules(manifest: SpiritManifest): ManifestIssue[] {
  const out = new IssueList();
  const seenNames = new Set<string>();

  manifest.tools.forEach((tool, index) => {
    if (seenNames.has(tool.name)) {
      out.add('DUPLICATE_TOOL_NAME', ['tools', index, 'name'], `tool name "${tool.name}" is used more than once`);
    }
    seenNames.add(tool.name);
    checkTool(tool, index, out);
  });

  return out.issues;
}
