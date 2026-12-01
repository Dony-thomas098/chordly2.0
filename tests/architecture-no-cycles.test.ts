import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve(__dirname, '../src');
const exts = ['.ts', '.tsx', '/index.ts', '/index.tsx'];

function collectFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...collectFiles(full));
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full.replace(/\\/g, '/'));
    }
  }
  return results;
}

function resolveImport(importer: string, spec: string): string | null {
  if (!spec.startsWith('.')) return null;
  const base = path.posix.normalize(path.posix.join(path.posix.dirname(importer), spec));
  if (fs.existsSync(base) && fs.statSync(base).isFile()) return base;
  for (const ext of exts) {
    const candidate = base + ext;
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return null;
}

describe('Feature folder architecture (Step 14)', () => {
  it('has zero circular imports across src/', () => {
    const files = collectFiles(srcDir);
    const graph = new Map<string, string[]>();

    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      const deps: string[] = [];
      const importRegex = /(?:import|export)\s+(?:type\s+)?[\s\S]*?\sfrom\s+['"]([^'"]+)['"]/g;
      let match;
      while ((match = importRegex.exec(content)) !== null) {
        const resolved = resolveImport(file, match[1]);
        if (resolved) deps.push(resolved);
      }
      graph.set(file, deps);
    }

    const visiting = new Set<string>();
    const visited = new Set<string>();
    const cycles: string[] = [];

    function dfs(node: string, stack: string[]) {
      if (visiting.has(node)) {
        const idx = stack.indexOf(node);
        cycles.push(stack.slice(idx).concat(node).map((p) => path.relative(srcDir, p)).join(' -> '));
        return;
      }
      if (visited.has(node)) return;
      visiting.add(node);
      for (const dep of graph.get(node) || []) {
        dfs(dep, [...stack, node]);
      }
      visiting.delete(node);
      visited.add(node);
    }

    for (const file of files) {
      dfs(file, []);
    }

    expect(cycles).toEqual([]);
  }, 20000);
});
