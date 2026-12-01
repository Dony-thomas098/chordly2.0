import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

describe('GitHub Actions CI workflow (Step 16)', () => {
  it('defines PR checks for install, typecheck, lint, and vitest', () => {
    const ciPath = path.resolve(__dirname, '../.github/workflows/ci.yml');
    expect(fs.existsSync(ciPath)).toBe(true);
    const yaml = fs.readFileSync(ciPath, 'utf8');

    expect(yaml).toContain('pull_request:');
    expect(yaml).toContain('npm ci');
    expect(yaml).toContain('npm run typecheck');
    expect(yaml).toContain('npm run lint');
    expect(yaml).toContain('npx vitest run --fileParallelism=false');
  });
});
