import { describe, expect, it } from 'vitest';
import { AI_DEPTHS } from '../../../../shared/utils/cvRead';
import { CV_PROMPT, TODAY } from '../../../../scripts/model-harness/prompts';
import {
  AI_DEPTH_MODELS,
  AI_EFFORT,
  AI_MAX_TOKENS,
  buildCvPrompt,
  buildPathComparePrompt,
  buildPathDivePrompt,
  formatPromptToday
} from '../prompt';

describe('AI read settings', () => {
  it('maps every depth to the model the test chose', () => {
    expect(Object.keys(AI_DEPTH_MODELS)).toEqual([...AI_DEPTHS]);
    expect(AI_DEPTH_MODELS).toEqual({
      base: 'claude-sonnet-5-5',
      deeper: 'claude-opus-5-5',
      deepest: 'claude-fable-5-2'
    });
    expect(AI_EFFORT).toBe('medium');
    expect(AI_MAX_TOKENS).toBe(16_000);
  });
});

describe('formatPromptToday', () => {
  it('gives the month and year in UTC', () => {
    expect(formatPromptToday(new Date(Date.UTC(2026, 11, 17)))).toBe('December 2026');
    expect(formatPromptToday(new Date(Date.UTC(2027, 0, 1)))).toBe('January 2027');
    // 23:30 on 31 January in UTC is still January, wherever the server runs
    expect(formatPromptToday(new Date(Date.UTC(2027, 0, 31, 23, 30)))).toBe('January 2027');
  });

  it('defaults to now', () => {
    expect(formatPromptToday()).toMatch(/^[A-Z][a-z]+ \d{4}$/);
  });
});

describe('buildCvPrompt', () => {
  it('puts the given month in the prompt', () => {
    const prompt = buildCvPrompt('March 2027');
    expect(prompt).toContain('- Today is March 2027.');
    expect(prompt).not.toContain('${');
  });

  it('defaults to this month', () => {
    expect(buildCvPrompt()).toContain(`- Today is ${formatPromptToday()}.`);
  });

  it('asks for lines copied as written and a link flag on projects (openspec cv-score)', () => {
    const prompt = buildCvPrompt('March 2027');
    expect(prompt).toContain(
      'Copy every responsibility and achievement line exactly as written, spelling and grammar mistakes included.'
    );
    expect(prompt).toContain("A project's description is copied exactly as written");
    expect(prompt).toContain('hasLink is true when "[Link]" appears in a project entry');
  });

  it('is the prompt the model harness tested', () => {
    expect(buildCvPrompt(TODAY)).toBe(CV_PROMPT);
    expect(CV_PROMPT).toContain('- Today is December 2026.');
  });
});

describe('buildPathDivePrompt (openspec paths-dive)', () => {
  it('puts the given month in the prompt and defaults to this month', () => {
    expect(buildPathDivePrompt('March 2027')).toContain('- Today is March 2027.');
    expect(buildPathDivePrompt()).toContain(`- Today is ${formatPromptToday()}.`);
  });

  it('asks for the whole route, the four action types and honest watch-outs', () => {
    const prompt = buildPathDivePrompt('March 2027');
    expect(prompt).toContain('Never merge moves or stop after three moves.');
    for (const type of ['"learn"', '"practise"', '"lead"', '"get_seen"']) {
      expect(prompt).toContain(type);
    }
    expect(prompt).toContain('between 3 and 5 concrete, realistic actions');
    expect(prompt).toContain('Include at least one honest watch-out on the path.');
    expect(prompt).toContain('Do not invent salary figures.');
  });

  it('plans only the moves sent, with the later ones for context (paths-dive-length)', () => {
    const prompt = buildPathDivePrompt('March 2027');
    expect(prompt).toContain('"laterMoves" lists the jobs after them, for context only');
    expect(prompt).toContain('all the planned moves together');
    expect(prompt).not.toContain('Extending a plan');
  });

  it('asks an extension for the new moves only, building on the plan they have', () => {
    const prompt = buildPathDivePrompt('March 2027', { extending: true });
    expect(prompt).toContain('Extending a plan');
    expect(prompt).toContain('"existingMoves"');
    expect(prompt).toContain('never repeat or rewrite an existing move');
    expect(prompt).toContain('totalTime covers the existing moves and the new ones together');
  });

  it("writes in the user's own English and never uses their name", () => {
    const prompt = buildPathDivePrompt('March 2027');
    expect(prompt).toContain('"uk" uses British English');
    expect(prompt).toContain('"usa" uses US English');
    expect(prompt).toContain('Never address the user by name');
  });
});

describe('buildPathComparePrompt (openspec paths-compare)', () => {
  it('puts the given month in the prompt and defaults to this month', () => {
    expect(buildPathComparePrompt('March 2027')).toContain('- Today is March 2027.');
    // the live run (task 4.2) quoted raw fractions ("a 0.52 rise") until this rule
    expect(buildPathComparePrompt('March 2027')).toContain('never as decimals like 0.52');
    // and wrote "No licence is listed" in a US answer until this one
    expect(buildPathComparePrompt('March 2027')).toContain('write "license" every time');
    expect(buildPathComparePrompt()).toContain(`- Today is ${formatPromptToday()}.`);
  });

  it('asks for a verdict, trade-offs and risks, never first steps or "path A"', () => {
    const prompt = buildPathComparePrompt('March 2027');
    for (const field of [
      'betterFit',
      'verdictHeadline',
      'verdictDetail',
      'tradeOffs',
      'risksAndChecks'
    ]) {
      expect(prompt).toContain(field);
    }
    expect(prompt).toContain('Never write first steps or an action plan');
    expect(prompt).toContain('NEVER call them "path A", "path B"');
    expect(prompt).toContain('Do not invent salary figures.');
    expect(prompt).toContain('British English');
  });
});
