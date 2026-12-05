import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

type SuggestionHandler = (event: H3Event) => Promise<{ success: boolean }>;

vi.stubGlobal('defineEventHandler', <T>(fn: T): T => fn);

const mockReadBody = vi.fn();
vi.stubGlobal('readBody', mockReadBody);

// recordSuggestion has its own tests (server/utils/tests/suggestions.spec.ts): count, label, upsert
const mockRecordSuggestion = vi.fn();
vi.mock('../../../../utils/suggestions', () => ({ recordSuggestion: mockRecordSuggestion }));

const event = {} as unknown as H3Event;

describe('user suggestion endpoint', () => {
  let handler: SuggestionHandler;

  beforeEach(async (): Promise<void> => {
    vi.clearAllMocks();
    handler = (await import('../index.post')).default as unknown as SuggestionHandler;
    mockReadBody.mockResolvedValue({
      search_term: '  Software Engineer  ',
      target_id_code: '2136',
      target_group_name: 'Programmers',
      country: 'uk'
    });
    mockRecordSuggestion.mockResolvedValue(true);
  });

  it("records the pick through recordSuggestion as the user's", async () => {
    expect(await handler(event)).toEqual({ success: true });
    expect(mockRecordSuggestion).toHaveBeenCalledWith({
      term: '  Software Engineer  ',
      code: '2136',
      title: 'Programmers',
      country: 'UK',
      source: 'user'
    });
  });

  it.each(['us', 'US', 'USA'])('maps %s to USA', async (country) => {
    mockReadBody.mockResolvedValue({ search_term: 'engineer', target_id_code: '15-1252', country });
    await handler(event);
    expect(mockRecordSuggestion).toHaveBeenCalledWith(expect.objectContaining({ country: 'USA' }));
  });

  it('passes no title when the group name is omitted', async () => {
    mockReadBody.mockResolvedValue({ search_term: 'engineer', target_id_code: '2136' });
    await handler(event);
    expect(mockRecordSuggestion).toHaveBeenCalledWith(
      expect.objectContaining({ title: undefined, term: 'engineer', country: 'UK' })
    );
  });

  it('returns success: false when there was nothing to record', async () => {
    mockReadBody.mockResolvedValue({});
    mockRecordSuggestion.mockResolvedValue(false);
    expect(await handler(event)).toEqual({ success: false });
    expect(mockRecordSuggestion).toHaveBeenCalledWith(expect.objectContaining({ term: '' }));
  });

  it('returns success: false, and logs, when Firestore throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mockRecordSuggestion.mockRejectedValue(new Error('firestore down'));
    expect(await handler(event)).toEqual({ success: false });
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
