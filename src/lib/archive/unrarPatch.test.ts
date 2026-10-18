import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { patchUnrarGlue } from '../../../build/unrarWithoutEval';

describe('CSP-safe unrar glue', () => {
  it('removes every runtime code generation from the shipped unrar.js', () => {
    const src = readFileSync(path.resolve('node_modules/node-unrar-js/esm/js/unrar.js'), 'utf8');
    expect(src).toMatch(/new Function/);
    const patched = patchUnrarGlue(src);
    expect(patched).not.toMatch(/new Function|new_\(Function/);
    expect(patched).toContain('function craftInvokerFunction(');
  });
});
