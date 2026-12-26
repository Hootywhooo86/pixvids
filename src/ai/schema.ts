/** The part of JSON Schema that strict structured output uses, and a checker for models that don't enforce it. */
export type Schema = Record<string, any>;
export const obj = (properties: Record<string, Schema>): Schema => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
export const list = (items: Schema): Schema => ({ type: 'array', items });
export const oneOf = (values: readonly string[]): Schema => ({ type: 'string', enum: [...values] });
export const text: Schema = { type: 'string' };
export const maybeText: Schema = { type: ['string', 'null'] };
export const int: Schema = { type: 'integer' };
export const maybeInt: Schema = { type: ['integer', 'null'] };
export const bool: Schema = { type: 'boolean' };

/** The first thing wrong with `value`, or null. */
export function problem(schema: Schema, value: unknown, at = 'answer'): string | null {
  const types = [schema.type].flat();
  const actual = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value === 'number' && Number.isInteger(value) ? 'integer' : typeof value;
  if (!types.includes(actual)) return `${at} is ${actual}, not ${types.join(' or ')}`;
  if (schema.enum && !schema.enum.includes(value)) return `${at} is not one of ${schema.enum.join(', ')}`;
  if (actual === 'array') {
    for (const [i, v] of (value as unknown[]).entries()) {
      const p = problem(schema.items, v, `${at}[${i}]`);
      if (p) return p;
    }
  }
  if (actual === 'object') {
    for (const key of schema.required ?? []) if (!(key in (value as object))) return `${at}.${key} is missing`;
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      const p = problem(sub as Schema, (value as Record<string, unknown>)[key], `${at}.${key}`);
      if (p) return p;
    }
  }
  return null;
}
