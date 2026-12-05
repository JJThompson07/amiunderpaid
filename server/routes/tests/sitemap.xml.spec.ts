import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { H3Event } from 'h3';

const getRequestURLMock = vi.fn();
const setHeaderMock = vi.fn();
vi.mock('h3', () => ({
  defineEventHandler: <T>(fn: T): T => fn,
  getRequestURL: getRequestURLMock,
  setHeader: setHeaderMock
}));

const useAdminFirestoreMock = vi.fn();
vi.mock('../../utils/firebase', () => ({ useAdminFirestore: useAdminFirestoreMock }));

type MockDocs<T> = { data: () => T }[];

// A minimal chainable Firestore query stub: every method but `get` returns
// itself, so `.select(...).where(...).limit(...).get()` (or any subset/order
// of those calls) all resolve to the same configured snapshot.
const makeChainableQuery = <T>(docs: MockDocs<T>): Record<string, ReturnType<typeof vi.fn>> => {
  const query: Record<string, ReturnType<typeof vi.fn>> = {};
  for (const method of ['select', 'where', 'limit']) {
    query[method] = vi.fn(() => query);
  }
  query.get = vi.fn().mockResolvedValue({ docs });
  return query;
};

let sitemapHandler: (event: H3Event) => Promise<string>;

describe('sitemap.xml', () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    if (!sitemapHandler) {
      sitemapHandler = (await import('../sitemap.xml')).default;
    }
  });

  const mockDb = (jobsDocs: MockDocs<unknown>, industryDocs: MockDocs<unknown>): void => {
    const jobsQuery = makeChainableQuery(jobsDocs);
    const industryQuery = makeChainableQuery(industryDocs);
    useAdminFirestoreMock.mockReturnValue({
      collection: vi.fn((name: string) => (name === 'industry_trends' ? industryQuery : jobsQuery))
    });
  };

  it('delegates caching to Vercel Edge via a Host-aware Cache-Control header', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb([], []);

    await sitemapHandler({} as unknown as H3Event);

    expect(setHeaderMock).toHaveBeenCalledWith(
      expect.anything(),
      'Cache-Control',
      's-maxage=86400, stale-while-revalidate'
    );
  });

  type TrendDoc = { categoryTag: string; country?: string };
  const trendDoc = (categoryTag: string, country?: string): { data: () => TrendDoc } => ({
    data: (): TrendDoc => ({ categoryTag, country })
  });

  it.each([
    ['https://www.amiunderpaid.co.uk', true],
    ['https://www.amiunderpaid.com', false],
    ['http://localhost:3000', false]
  ])('lists the UK-only /explorer on %s: %s', async (origin, listed) => {
    getRequestURLMock.mockReturnValue({ origin });
    mockDb([], []);

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml.includes(`<loc>${origin}/explorer</loc>`)).toBe(listed);
  });

  it('scopes industry trend routes to gb on the UK amiunderpaid domain and dedupes tags', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb([], [trendDoc('it-jobs', 'gb'), trendDoc('it-jobs', 'gb')]);

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain(
      '<loc>https://www.amiunderpaid.co.uk/insights/industry-trends/it-jobs</loc>'
    );
    expect(xml.match(/it-jobs/g)).toHaveLength(1);
  });

  it('scopes industry trend routes to us on the US amiunderpaid domain', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.com' });
    mockDb([], [trendDoc('retail-jobs', 'us')]);

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain(
      '<loc>https://www.amiunderpaid.com/insights/industry-trends/retail-jobs</loc>'
    );
  });

  it('lists only industries in the country taxonomy', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.com' });
    // a dropped Adzuna tag, a UK-only industry on a US doc, a doc with no tag or country
    mockDb(
      [],
      [
        trendDoc('sales-jobs', 'us'),
        trendDoc('property-jobs', 'us'),
        trendDoc('', 'us'),
        trendDoc('it-jobs')
      ]
    );

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).not.toMatch(/industry-trends\/(sales-jobs|property-jobs|it-jobs|undefined)/);
    expect(xml).not.toContain('/insights/industry-trends/</loc>');
    expect(xml).toContain('/insights/industry-trends</loc>');
  });

  it('builds a dynamic salary route from a job doc, slugifying the title and defaulting the country to UK', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb([{ data: (): { title: string } => ({ title: 'Senior UI/UX Designer' }) }], []);

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain(
      '<loc>https://www.amiunderpaid.co.uk/salary/senior-ui-ux-designer/UK</loc>'
    );
  });

  it('appends a slugified location segment when the job doc has one', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb(
      [
        {
          data: (): { title: string; country: string; location: string } => ({
            title: 'Software Engineer',
            country: 'UK',
            location: 'Greater London'
          })
        }
      ],
      []
    );

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain(
      '<loc>https://www.amiunderpaid.co.uk/salary/software-engineer/UK/greater-london</loc>'
    );
  });

  it('scopes jobs to USA and uses /salary on the US amiunderpaid domain', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.com' });
    const jobsDocs = [
      { data: (): { title: string; country: string } => ({ title: 'Nurse', country: 'USA' }) }
    ];
    const jobsQuery = makeChainableQuery(jobsDocs);
    const industryQuery = makeChainableQuery([]);
    useAdminFirestoreMock.mockReturnValue({
      collection: vi.fn((name: string) => (name === 'industry_trends' ? industryQuery : jobsQuery))
    });

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(jobsQuery.where).toHaveBeenCalledWith('country', '==', 'USA');
    expect(xml).toContain('<loc>https://www.amiunderpaid.com/salary/nurse/USA</loc>');
  });

  it('does not scope jobs by country on an unrecognized domain', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://localhost:3000' });
    const jobsQuery = makeChainableQuery([]);
    const industryQuery = makeChainableQuery([]);
    useAdminFirestoreMock.mockReturnValue({
      collection: vi.fn((name: string) => (name === 'industry_trends' ? industryQuery : jobsQuery))
    });

    await sitemapHandler({} as unknown as H3Event);

    expect(jobsQuery.where).not.toHaveBeenCalled();
  });

  it('includes the /jobs landing page as a static route', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb([], []);

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain('<loc>https://www.amiunderpaid.co.uk/jobs</loc>');
  });

  it('builds a dynamic /jobs/... route alongside the /salary route from the same job doc', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb(
      [
        {
          data: (): { title: string; country: string; location: string } => ({
            title: 'Software Engineer',
            country: 'UK',
            location: 'Greater London'
          })
        }
      ],
      []
    );

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain(
      '<loc>https://www.amiunderpaid.co.uk/salary/software-engineer/UK/greater-london</loc>'
    );
    expect(xml).toContain(
      '<loc>https://www.amiunderpaid.co.uk/jobs/software-engineer/UK/greater-london</loc>'
    );
  });

  it('builds a /jobs/... route without a location segment when the job doc has none', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb([{ data: (): { title: string } => ({ title: 'Nurse' }) }], []);

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).toContain('<loc>https://www.amiunderpaid.co.uk/jobs/nurse/UK</loc>');
  });

  it('lists the public developer pages on benchmarkmyrole, without reading Firestore', async () => {
    getRequestURLMock.mockReturnValue({
      origin: 'https://www.benchmarkmyrole.com',
      host: 'www.benchmarkmyrole.com'
    });
    mockDb(
      [{ data: (): { title: string; country: string } => ({ title: 'Nurse', country: 'USA' }) }],
      [{ data: (): { categoryTag: string } => ({ categoryTag: 'it-jobs' }) }]
    );

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml.match(/<loc>/g)).toHaveLength(3);
    for (const path of ['/', '/docs', '/pricing']) {
      expect(xml).toContain(`<loc>https://www.benchmarkmyrole.com${path}</loc>`);
    }
    expect(xml).not.toContain('/playground');
    expect(useAdminFirestoreMock).not.toHaveBeenCalled();
  });

  it('never lists /benchmark URLs on amiunderpaid', async () => {
    getRequestURLMock.mockReturnValue({ origin: 'https://www.amiunderpaid.co.uk' });
    mockDb(
      [{ data: (): { title: string; country: string } => ({ title: 'Nurse', country: 'UK' }) }],
      []
    );

    const xml = await sitemapHandler({} as unknown as H3Event);

    expect(xml).not.toContain('/benchmark');
  });
});
