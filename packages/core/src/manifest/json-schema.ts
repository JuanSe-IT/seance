/**
 * The JSON Schema (draft 2020-12) of the manifest file itself, emitted from the
 * Zod schema with Zod's built-in converter.
 *
 * It describes structure only. Rules that need several fields at once (see
 * `rules.ts`), and local refinements such as "minLength is not greater than
 * maxLength", are enforced by `validateManifest` and are not part of this schema.
 */

import { z } from 'zod';
import { SpiritManifestSchema } from './schema.js';

export function spiritManifestJsonSchema(): Record<string, unknown> {
  const schema = z.toJSONSchema(SpiritManifestSchema, { target: 'draft-2020-12' });
  return {
    ...schema,
    title: 'Spirit Manifest',
    description: 'Typed contract that describes the tools of a legacy web application (version 1).'
  };
}
