import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const srcDir = path.resolve(__dirname, '../src');

function collectTsFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectTsFiles(full));
    } else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) {
      results.push(full);
    }
  }
  return results;
}

describe('No file-based .data store in production code', () => {
  it('does not read or write .data/workspaces or .data/live in src/', () => {
    const files = collectTsFiles(srcDir);
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf8');
      expect(content, `${file} must not reference .data/workspaces`).not.toContain("'.data', 'workspaces'");
      expect(content, `${file} must not reference .data/live`).not.toContain("'.data', 'live'");
      expect(content, `${file} must not import node:fs`).not.toMatch(/from\s+['"]node:fs['"]/);
    }
  });
});
