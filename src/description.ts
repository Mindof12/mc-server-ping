import { stripFormatting } from './util';

/**
 * Flatten a chat component (string, object with `text`/`extra`, or array) to
 * plain text. Translation components render their `translate` key. Formatting
 * codes are removed unless `keepFormatting` is set.
 */
export function flattenDescription(component: unknown, keepFormatting = false): string {
  const out = flatten(component, 0);
  return keepFormatting ? out : stripFormatting(out);
}

function flatten(node: unknown, depth: number): string {
  if (depth > 32 || node === null || node === undefined) return '';
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'boolean') return String(node);
  if (Array.isArray(node)) return node.map((n) => flatten(n, depth + 1)).join('');
  if (typeof node === 'object') {
    const o = node as Record<string, unknown>;
    let text = '';
    if (typeof o.text === 'string') text += o.text;
    else if (typeof o.translate === 'string') text += o.translate;
    if (Array.isArray(o.extra)) text += o.extra.map((n) => flatten(n, depth + 1)).join('');
    return text;
  }
  return '';
}
