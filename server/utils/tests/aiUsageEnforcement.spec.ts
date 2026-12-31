import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CREDIT_TOOL_IDS, TOOL_CREDIT_COSTS } from '../../../shared/utils/credits';

// openspec ai-usage-tracking: every AI call and every charged action is recorded, so the admin
// page's costs are complete. A new AI step that calls the model itself, or a new paid step that
// spends credits without recording, fails here instead of going missing from the figures.
const SERVER_DIR = join(process.cwd(), 'server');

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'tests' ? [] : sources(path);
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.spec.ts') ? [path] : [];
  });

const files = sources(SERVER_DIR).map((path) => ({
  name: relative(SERVER_DIR, path),
  source: readFileSync(path, 'utf8')
}));

describe('AI usage enforcement', () => {
  it('finds the server files', () => {
    expect(files.length).toBeGreaterThan(100);
  });

  it('calls the model only through callTrackedAi', () => {
    const callers = files
      .filter((file) => /\.messages\s*\.\s*create\(/.test(file.source))
      .map((file) => file.name);
    expect(callers).toEqual(['utils/aiUsage.ts']);
  });

  it('records the usage of every step that calls the AI', () => {
    const missing = files
      .filter((file) => /\bcallTrackedAi\(/.test(file.source) && file.name !== 'utils/aiUsage.ts')
      .filter((file) => !/toolId: '[a-z_]+'/.test(file.source))
      .map((file) => file.name);
    expect(missing).toEqual([]);
  });

  it('records every credit spend, under a tool the one list knows', () => {
    const spenders = files.filter(
      (file) =>
        /\bwriteCreditSpend\(/.test(file.source) && file.name !== 'utils/consumer/credits.ts'
    );
    expect(spenders.length).toBeGreaterThan(0);
    for (const file of spenders) {
      // a spend is recorded beside it, or by the AI call it commits inside
      const records =
        /\brecordActionUsage\(|\brecordToolUsageQuietly\(/.test(file.source) ||
        files.some(
          (caller) =>
            /\bcallTrackedAi\(|\breadCvWithAi\(/.test(caller.source) &&
            [...file.source.matchAll(/export const (\w+)/g)].some(([, name]) =>
              new RegExp(`\\b${name}\\(`).test(caller.source)
            )
        );
      expect(records, `${file.name} spends credits without recording the use`).toBe(true);
      for (const [, toolId] of file.source.matchAll(/toolId: '([a-z_]+)'/g)) {
        expect(CREDIT_TOOL_IDS, `${file.name}: ${toolId}`).toContain(toolId);
      }
    }
  });

  it('records the use of every tool that is live, not coming soon', () => {
    const recorded = new Set(
      files.flatMap((file) => [...file.source.matchAll(/toolId: '([a-z_]+)'/g)].map(([, id]) => id))
    );
    const live = TOOL_CREDIT_COSTS.filter((tool) => !tool.comingSoon).map((tool) => tool.id);
    expect(live.length).toBeGreaterThan(0);
    expect(live.filter((id) => !recorded.has(id))).toEqual([]);
  });

  it('keeps the tool ids and the tool list in step', () => {
    expect(TOOL_CREDIT_COSTS.map((tool) => tool.id).sort()).toEqual([...CREDIT_TOOL_IDS].sort());
  });
});
