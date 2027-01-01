import { describe, expect, it } from 'vitest';
import { isValidSocCode } from '../consumerAccount';
import {
  focusMoveIndexFor,
  joinedRoutePath,
  parsePathDiveId,
  parsePathDivePlan,
  parsePathDiveRequest,
  PATH_DIVE_MAX_STEPS,
  PATH_DIVE_SCHEMA,
  pathDiveId,
  pathDiveSegments
} from '../pathDive';
import { KEEP_GOING_MAX_DEPTH, PATH_MAX_MOVES, treeRoutePath } from '../skills';
import type { StoredTreeRoute, TreeJobMeta } from '../skills';

const ukSoc = (value: unknown): value is string => isValidSocCode(value, 'uk');
const usSoc = (value: unknown): value is string => isValidSocCode(value, 'usa');

const action = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  type: 'learn',
  summary: 'Take a short course in project planning',
  detail: 'Pick a short course. It shows you can plan work end to end.',
  time: '4 to 8 weeks',
  effort: 'medium',
  skillGapsClosed: ['project management'],
  ...overrides
});

const move = (soc: string, overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  soc,
  roughTime: '6 to 12 months',
  actions: [
    action(),
    action({ type: 'practise' }),
    action({ type: 'get_seen', skillGapsClosed: [] })
  ],
  watchOuts: [{ title: 'A pay dip', detail: 'The first move pays a little less.' }],
  ...overrides
});

const plan = (socs: string[]): Record<string, unknown> => ({
  totalTime: '2 to 4 years',
  totalTimeNote: 'Times vary with your experience and the hours you have.',
  moves: socs.map((soc) => move(soc))
});

describe('PATH_DIVE_SCHEMA', () => {
  it('requires every property and allows no others, as structured outputs need', () => {
    const walk = (schema: Record<string, unknown>): void => {
      if (schema.type === 'object') {
        const properties = schema.properties as Record<string, Record<string, unknown>>;
        expect(schema.required).toEqual(Object.keys(properties));
        expect(schema.additionalProperties).toBe(false);
        Object.values(properties).forEach(walk);
      }
      if (schema.type === 'array') {
        walk(schema.items as Record<string, unknown>);
      }
    };
    walk(PATH_DIVE_SCHEMA);
  });
});

describe('parsePathDivePlan', () => {
  it('accepts a plan with one move per job, in order, and trims its text', () => {
    const raw = plan(['2134', '2135']);
    (raw.moves as Record<string, unknown>[])[0]!.roughTime = '  6 months  ';
    const parsed = parsePathDivePlan(raw, ['2134', '2135']);
    expect(parsed?.moves.map((entry) => entry.soc)).toEqual(['2134', '2135']);
    expect(parsed?.moves[0]!.roughTime).toBe('6 months');
    expect(parsed?.moves[0]!.actions).toHaveLength(3);
  });

  it('accepts the longest Keep going route', () => {
    const socs = Array.from({ length: PATH_DIVE_MAX_STEPS }, (_, index) => `${2100 + index}`);
    expect(parsePathDivePlan(plan(socs), socs)?.moves).toHaveLength(15);
  });

  it('drops repeated skill gaps on an action', () => {
    const raw = plan(['2134']);
    (raw.moves as Record<string, unknown>[])[0]!.actions = [
      action({ skillGapsClosed: ['budgeting', 'budgeting'] }),
      action(),
      action()
    ];
    expect(parsePathDivePlan(raw, ['2134'])?.moves[0]!.actions[0]!.skillGapsClosed).toEqual([
      'budgeting'
    ]);
  });

  it.each([
    ['a missing move', plan(['2134']), ['2134', '2135']],
    ['an extra move', plan(['2134', '2135']), ['2134']],
    ['the moves in the wrong order', plan(['2135', '2134']), ['2134', '2135']],
    ['no route', plan([]), []]
  ])('refuses %s', (_, raw, socs) => {
    expect(parsePathDivePlan(raw, socs)).toBeNull();
  });

  it.each([
    ['fewer than 3 actions', { actions: [action(), action()] }],
    ['more than 5 actions', { actions: Array.from({ length: 6 }, () => action()) }],
    ['an unknown action type', { actions: [action({ type: 'network' }), action(), action()] }],
    ['an unknown effort', { actions: [action({ effort: 'huge' }), action(), action()] }],
    ['an empty summary', { actions: [action({ summary: '   ' }), action(), action()] }],
    [
      'a skill gap that is not a string',
      { actions: [action({ skillGapsClosed: [3] }), action(), action()] }
    ],
    [
      'too many skill gaps',
      {
        actions: [
          action({ skillGapsClosed: Array.from({ length: 13 }, (_, i) => `s${i}`) }),
          action(),
          action()
        ]
      }
    ],
    [
      'an over-long detail',
      { actions: [action({ detail: 'x'.repeat(1501) }), action(), action()] }
    ],
    ['an extra key on an action', { actions: [action({ extra: 1 }), action(), action()] }],
    ['an empty watch-out', { watchOuts: [{ title: '', detail: 'x' }] }],
    ['a watch-out with an extra key', { watchOuts: [{ title: 'x', detail: 'y', z: 1 }] }],
    ['an empty rough time', { roughTime: '' }],
    ['watch-outs that are not a list', { watchOuts: 'none' }]
  ])('refuses a move with %s', (_, overrides) => {
    const raw = { ...plan(['2134']), moves: [move('2134', overrides)] };
    expect(parsePathDivePlan(raw, ['2134'])).toBeNull();
  });

  it('refuses a plan with no watch-out anywhere', () => {
    const raw = { ...plan(['2134']), moves: [move('2134', { watchOuts: [] })] };
    expect(parsePathDivePlan(raw, ['2134'])).toBeNull();
  });

  it('accepts a move without watch-outs when another move has one', () => {
    const raw = {
      ...plan(['2134', '2135']),
      moves: [move('2134', { watchOuts: [] }), move('2135')]
    };
    expect(parsePathDivePlan(raw, ['2134', '2135'])?.moves[0]!.watchOuts).toEqual([]);
  });

  it.each([
    ['null', null],
    ['a list', []],
    ['a missing total time', { totalTimeNote: 'x', moves: [] }],
    ['an empty total time', { ...plan(['2134']), totalTime: ' ' }],
    ['moves that are not a list', { ...plan(['2134']), moves: {} }],
    ['an extra top-level key', { ...plan(['2134']), title: 'x' }]
  ])('refuses %s', (_, raw) => {
    expect(parsePathDivePlan(raw, ['2134'])).toBeNull();
  });
});

describe('parsePathDiveRequest', () => {
  const body = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
    socs: ['2134', '2135', '2136', '3111', '3112'],
    segmentLengths: [3, 2],
    expectedCost: 1,
    ...overrides
  });

  it('reads a tree route with one Keep going hop', () => {
    expect(parsePathDiveRequest(body({ socCode: '1234', rewrite: true }), ukSoc)).toEqual({
      socCode: '1234',
      socs: ['2134', '2135', '2136', '3111', '3112'],
      segmentLengths: [3, 2],
      plannedMoves: 5,
      expectedCost: 1,
      rewrite: true,
      extend: false
    });
  });

  it('defaults the tree to their own job and the dive to a first one of the whole route', () => {
    expect(parsePathDiveRequest(body(), ukSoc)).toMatchObject({
      socCode: null,
      rewrite: false,
      extend: false,
      plannedMoves: 5
    });
  });

  it('plans the first moves the user chose, or extends to them (paths-dive-length)', () => {
    const seven = {
      socs: [...(body().socs as string[]), '3113', '3114'],
      segmentLengths: [3, 3, 1]
    };
    expect(parsePathDiveRequest(body({ ...seven, plannedMoves: 5 }), ukSoc)?.plannedMoves).toBe(5);
    expect(
      parsePathDiveRequest(body({ ...seven, plannedMoves: 7, extend: true }), ukSoc)
    ).toMatchObject({
      plannedMoves: 7,
      extend: true,
      rewrite: false
    });
  });

  it('accepts US SOC codes', () => {
    expect(
      parsePathDiveRequest({ socs: ['15-1252', '11-3021'], segmentLengths: [2] }, usSoc)?.socs
    ).toEqual(['15-1252', '11-3021']);
  });

  it('accepts the longest route: the tree route and every hop at full length', () => {
    const socs = Array.from({ length: 15 }, (_, index) => `${2100 + index}`);
    const segmentLengths = Array.from({ length: 1 + KEEP_GOING_MAX_DEPTH }, () => PATH_MAX_MOVES);
    expect(parsePathDiveRequest({ socs, segmentLengths }, ukSoc)?.socs).toHaveLength(15);
  });

  it.each([
    ['a body that is not an object', null],
    ['no jobs', body({ socs: [], segmentLengths: [] })],
    [
      '16 jobs',
      body({
        socs: Array.from({ length: 16 }, (_, i) => `${2100 + i}`),
        segmentLengths: [3, 3, 3, 3, 3, 1]
      })
    ],
    ['lengths that do not add up', body({ segmentLengths: [3, 1] })],
    [
      'too many segments',
      body({
        socs: Array.from({ length: 6 }, (_, i) => `${2100 + i}`),
        segmentLengths: [1, 1, 1, 1, 1, 1]
      })
    ],
    ['a segment longer than three moves', body({ segmentLengths: [4, 1] })],
    ['a zero-length segment', body({ segmentLengths: [3, 0, 2] })],
    ['a fractional length', body({ segmentLengths: [2.5, 2.5] })],
    ['a job repeated on the route', body({ socs: ['2134', '2135', '2134', '3111', '3112'] })],
    ['an invalid SOC code', body({ socs: ['2134', 'abc', '2136', '3111', '3112'] })],
    ['an invalid tree job', body({ socCode: 'x' })],
    ['a rewrite flag that is not a boolean', body({ rewrite: 'yes' })],
    ['an extend flag that is not a boolean', body({ extend: 1 })],
    ['a rewrite that is also an extension', body({ rewrite: true, extend: true, plannedMoves: 5 })],
    ['an extension that does not say how far', body({ extend: true })],
    ['no moves planned', body({ plannedMoves: 0 })],
    ['more moves than the route', body({ plannedMoves: 6 })],
    ['a fractional number of moves', body({ plannedMoves: 3.5 })],
    ['moves that are not a number', body({ plannedMoves: '3' })],
    // 3 costs what 5 does, so it's never offered: extending 3 to 5 would be free
    ['a length the buttons do not offer', body({ plannedMoves: 3 })],
    ['lengths that are not a list', body({ segmentLengths: 5 })]
  ])('refuses %s', (_, raw) => {
    expect(parsePathDiveRequest(raw, ukSoc)).toBeNull();
  });
});

describe('pathDiveSegments', () => {
  it('splits the route by its lengths', () => {
    expect(pathDiveSegments(['a', 'b', 'c', 'd', 'e'], [3, 2])).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e']
    ]);
  });
});

describe('pathDiveId and parsePathDiveId', () => {
  it('round-trips a UK and a US route', () => {
    expect(parsePathDiveId(pathDiveId('2134', ['2135', '3111']), ukSoc)).toEqual({
      socCode: '2134',
      socs: ['2135', '3111']
    });
    const us = pathDiveId('15-1252', ['15-1253', '11-3021']);
    expect(us).toBe('15-1252__15-1253_11-3021');
    expect(parsePathDiveId(us, usSoc)).toEqual({
      socCode: '15-1252',
      socs: ['15-1253', '11-3021']
    });
  });

  it.each([
    ['a number', 12],
    ['no route', '2134__'],
    ['no separator', '2134'],
    ['a bad tree job', 'x__2135'],
    ['a bad route job', '2134__2135_x'],
    ['two separators', '2134__2135__2136'],
    ['too many jobs', `2134__${Array.from({ length: 16 }, (_, i) => `${2200 + i}`).join('_')}`]
  ])('refuses %s', (_, id) => {
    expect(parsePathDiveId(id, ukSoc)).toBeNull();
  });
});

describe('joinedRoutePath', () => {
  const jobs: Record<string, TreeJobMeta> = {
    '2135': { t: 'Analyst', g: 'Analysts', p: 40_000, m: false, h: false },
    '2136': { t: 'Lead analyst', g: 'Lead analysts', p: 50_000, m: false, h: false }
  };
  const route: StoredTreeRoute = { s: ['2135', '2136'], o: [0.6, 0.5], sc: 0.7 };

  it('stores a tree route alone exactly as a kept tree route', () => {
    expect(joinedRoutePath({ route, jobs })).toEqual({
      ...treeRoutePath(route, jobs),
      score: 0.7
    });
  });

  it('joins a hop after the tree route with the lower score, weakest move and its requirements', () => {
    const hopJobs: Record<string, TreeJobMeta> = {
      '1150': {
        t: 'Manager',
        g: 'Managers',
        p: 70_000,
        m: true,
        h: true,
        q: [{ k: 'professional_body', n: 'Chartered status' }]
      },
      '1151': { t: 'Director', g: 'Directors', p: 90_000, m: true, h: false, q: [] }
    };
    const joined = joinedRoutePath({ route, jobs }, [
      {
        path: {
          steps: [
            { soc: '1150', title: 'Manager', groupTitle: 'Managers', overlap: 0.35 },
            { soc: '1151', title: 'Director', groupTitle: 'Directors', overlap: 0.45 }
          ],
          score: 0.45
        },
        jobs: hopJobs
      }
    ]);
    expect(joined.steps.map((step) => step.soc)).toEqual(['2135', '2136', '1150', '1151']);
    expect(joined.score).toBe(0.45);
    expect(joined.label).toBe('good');
    expect(joined.weakestOverlap).toBe(0.35);
    expect(joined.segmentLengths).toEqual([2, 2]);
    expect(joined.requirements).toEqual({
      '1150': [{ k: 'professional_body', n: 'Chartered status' }]
    });
  });

  it('leaves requirements off when no hop job has one', () => {
    const joined = joinedRoutePath({ route, jobs }, [
      {
        path: {
          steps: [{ soc: '1150', title: 'Manager', groupTitle: 'Managers', overlap: 0.2 }],
          score: 0.9
        }
      }
    ]);
    expect(joined.score).toBe(0.7);
    expect(joined).not.toHaveProperty('requirements');
  });
});

describe('focusMoveIndexFor', () => {
  const socs = ['2135', '2136', '1150'];

  it('starts at the first move when their job is not on the path', () => {
    expect(focusMoveIndexFor(socs, '9999')).toEqual({
      index: 0,
      reached: false,
      needsExtension: false
    });
    expect(focusMoveIndexFor(socs, null)).toEqual({
      index: 0,
      reached: false,
      needsExtension: false
    });
  });

  it('promotes the next move once they are in a step’s job', () => {
    expect(focusMoveIndexFor(socs, '2135')).toMatchObject({ index: 1, reached: false });
    expect(focusMoveIndexFor(socs, '2136')).toMatchObject({ index: 2, reached: false });
  });

  it('marks the path reached in the end job', () => {
    expect(focusMoveIndexFor(socs, '1150')).toEqual({
      index: 2,
      reached: true,
      needsExtension: false
    });
  });

  it('asks to extend once the next move is past a part-planned plan (paths-dive-length)', () => {
    const long = ['2135', '2136', '1150', '1151', '1152'];
    // planned 3 of 5: in move 2's job, move 3 is still planned
    expect(focusMoveIndexFor(long, '2136', 3)).toEqual({
      index: 2,
      reached: false,
      needsExtension: false
    });
    // in move 3's job, the next move isn't planned yet
    expect(focusMoveIndexFor(long, '1150', 3)).toEqual({
      index: 3,
      reached: false,
      needsExtension: true
    });
    expect(focusMoveIndexFor(long, '1151', 3)).toMatchObject({ index: 4, needsExtension: true });
    // the end job is reached whatever was planned
    expect(focusMoveIndexFor(long, '1152', 3)).toMatchObject({
      reached: true,
      needsExtension: false
    });
    // a whole plan never asks
    expect(focusMoveIndexFor(long, '1151')).toMatchObject({ needsExtension: false });
  });
});
