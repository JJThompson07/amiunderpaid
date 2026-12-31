import type { Route } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { fullCvScore } from '../../shared/utils/cvScore';
import type { CvScoreResult, CvScoreSummary } from '../../shared/utils/cvScore';
import {
  CV_SCORE_REPORT_ID,
  isReportStyle,
  pathsReportId,
  sharingShowsPay,
  toPublicPathView,
  toPublicReportView
} from '../../shared/utils/reports';
import type {
  DefineYourPathReportDetail,
  ReportListItem,
  ReportSharing,
  ReportSharingPatch,
  ReportVersion
} from '../../shared/utils/reports';

// A stand-in for the reports server (openspec report-framework) behind the mocked
// /api/account/reports** and /api/reports/public/** routes: the CV score report follows the
// latest scored career profile version (so a public link always shows the newest score), paid
// reports come from the test's fixtures, and the PDF is a real two-page file whose metadata says
// which style, name and past scores it was made with. A Define Your Path report (openspec
// paths-gaps-and-report) is read live from the paths mock, as the server reads its tree.
// Playwright runs only *.spec.ts files.

type MockScoreVersion = {
  version: number;
  score: CvScoreResult | CvScoreSummary | null;
  experience: { band: string };
};

export type MockPaidReport = {
  item: ReportListItem;
  versions: ReportVersion[];
  regenerationsLeft: number;
};

/** The Define Your Path report as the paths mock holds it: null while there's none. */
export type MockPathsReport = {
  read: () =>
    | (Omit<DefineYourPathReportDetail, 'kind' | 'report' | 'sharing'> & { updatedAt: string })
    | null;
  delete: () => void;
};

export type ReportMockOptions = {
  paid?: MockPaidReport[];
  /** The PDF endpoint answers 429, as the per-user limit would. */
  pdfLimited?: boolean;
};

export type ReportsState = {
  cv: { sharing: ReportSharing; createdAt: string; deletedAfter: number | null };
  paid: MockPaidReport[];
  /** Public link id to report id: the `public_report_links` collection. */
  links: Map<string, string>;
  pdfs: { style: string; name: string | null; includePast: boolean; tool?: string }[];
  /** The Define Your Path report's sharing, kept across deletes as the link's own doc is not. */
  pathSharing: ReportSharing;
};

const offSharing = (): ReportSharing => ({
  enabled: false,
  publicId: null,
  showName: false,
  enabledAt: null,
  version: null
});

const fail = (route: Route, status: number, reason?: string): Promise<void> =>
  route.fulfill({
    status,
    json: { statusCode: status, statusMessage: 'Refused.', ...(reason ? { data: { reason } } : {}) }
  });

/** A paid report fixture: versions 1..n, the favourite marked, none of it from a real tool yet. */
export const paidReport = (
  id: string,
  title: string,
  versions: { depth: 'base' | 'deeper' | 'deepest'; total: number; createdAt: string }[],
  favouriteVersion: number,
  regenerationsLeft = 0
): MockPaidReport => ({
  item: {
    id,
    toolId: 'climb_job_title',
    title,
    isPaid: true,
    paidCredits: 4,
    paidDepth: versions[0]!.depth,
    versionCount: versions.length,
    favouriteVersion,
    total: versions[favouriteVersion - 1]!.total,
    shared: false,
    createdAt: versions[0]!.createdAt,
    updatedAt: versions.at(-1)!.createdAt
  },
  versions: versions.map((entry, index) => ({
    version: index + 1,
    depth: entry.depth,
    creditsSpent: 4,
    tone: null,
    headline: { total: entry.total, areas: [] },
    payload: {},
    createdAt: entry.createdAt
  })),
  regenerationsLeft
});

export const createReportsServer = (
  versions: MockScoreVersion[],
  account: () => { displayName: string | null; pdfName: string | null; jobTitle: string | null },
  options: ReportMockOptions = {},
  paths: MockPathsReport | null = null
): {
  state: ReportsState;
  handle: (route: Route, path: string, method: string, body: unknown) => Promise<boolean>;
  handlePublic: (route: Route) => Promise<void>;
  forgetAll: () => void;
} => {
  const state: ReportsState = {
    cv: { sharing: offSharing(), createdAt: new Date().toISOString(), deletedAfter: null },
    paid: (options.paid ?? []).map((report) => structuredClone(report)),
    links: new Map(),
    pdfs: [],
    pathSharing: offSharing()
  };
  let nextLink = 1;
  const mint = (): string => `e2eLink${String(nextLink++).padStart(2, '0')}${'x'.repeat(10)}`;

  const latest = (): (MockScoreVersion & { score: CvScoreResult }) | null => {
    const found = versions.find((entry) => fullCvScore(entry.score));
    return found ? (found as MockScoreVersion & { score: CvScoreResult }) : null;
  };
  const cvLive = (): boolean => {
    const current = latest();
    return !!current && (state.cv.deletedAfter === null || current.version > state.cv.deletedAfter);
  };
  const cvItem = (): ReportListItem => {
    const current = latest()!;
    return {
      id: CV_SCORE_REPORT_ID,
      toolId: 'cv_score',
      title: 'CV score',
      isPaid: false,
      paidCredits: 0,
      paidDepth: null,
      versionCount: 1,
      favouriteVersion: 1,
      total: current.score.total,
      shared: state.cv.sharing.enabled,
      createdAt: state.cv.createdAt,
      updatedAt: current.score.scoredAt
    };
  };
  const pastScores = (): { version: number; total: number; scoredAt: string }[] => {
    const current = latest()!;
    return versions
      .filter((entry) => entry.version <= current.version && entry.score)
      .map((entry) => ({
        version: entry.version,
        total: entry.score!.total,
        scoredAt: entry.score!.scoredAt
      }))
      .reverse();
  };
  const cvDetail = (): Record<string, unknown> => {
    const current = latest()!;
    return {
      kind: 'cv_score',
      report: cvItem(),
      sharing: state.cv.sharing,
      version: current.version,
      score: current.score,
      band: current.experience.band,
      jobTitle: account().jobTitle,
      pastScores: pastScores()
    };
  };
  const pathItem = (): ReportListItem | null => {
    const live = paths?.read();
    return live
      ? {
          id: pathsReportId(live.socCode),
          toolId: 'define_your_path',
          title: live.jobGroupTitle,
          isPaid: false,
          paidCredits: 0,
          paidDepth: null,
          versionCount: 1,
          favouriteVersion: 1,
          total: null,
          shared: state.pathSharing.enabled,
          keptCount: live.keptPaths.length,
          createdAt: '2026-12-29T10:00:00.000Z',
          updatedAt: live.updatedAt
        }
      : null;
  };
  const pathDetail = (): DefineYourPathReportDetail | null => {
    const live = paths?.read();
    const item = pathItem();
    if (!live || !item) {
      return null;
    }
    const { updatedAt: _, ...rest } = live;
    return { kind: 'define_your_path', report: item, sharing: state.pathSharing, ...rest };
  };
  const list = (): ReportListItem[] =>
    [
      ...(cvLive() ? [cvItem()] : []),
      ...state.paid.map((report) => report.item),
      ...(pathItem() ? [pathItem()!] : [])
    ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

  const sharingOf = (
    id: string
  ): {
    sharing: ReportSharing;
    set: (next: ReportSharing) => void;
    paid?: MockPaidReport;
    path?: true;
  } | null => {
    if (pathItem()?.id === id) {
      return {
        sharing: state.pathSharing,
        set: (next): void => {
          state.pathSharing = next;
        },
        path: true
      };
    }
    if (id === CV_SCORE_REPORT_ID) {
      return cvLive()
        ? { sharing: state.cv.sharing, set: (next) => (state.cv.sharing = next) }
        : null;
    }
    const paid = state.paid.find((report) => report.item.id === id);
    return paid
      ? {
          sharing: (paid as MockPaidReport & { sharing?: ReportSharing }).sharing ?? offSharing(),
          set: (next): void => {
            (paid as MockPaidReport & { sharing?: ReportSharing }).sharing = next;
            paid.item.shared = next.enabled;
          },
          paid
        }
      : null;
  };

  const pdf = async (style: string, includePast: boolean): Promise<Buffer> => {
    const name = account().pdfName ?? account().displayName;
    state.pdfs.push({ style, name, includePast });
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    doc.setTitle(`CV scored ${latest()!.score.total} out of 100`);
    doc.setSubject(JSON.stringify({ style, name, includePast }));
    for (const label of ['Page 1', 'Page 2']) {
      doc.addPage([595.28, 841.89]).drawText(label, { x: 40, y: 800, size: 12, font });
    }
    return Buffer.from(await doc.save());
  };

  const handle = async (
    route: Route,
    path: string,
    method: string,
    body: unknown
  ): Promise<boolean> => {
    if (path === '/api/account/reports') {
      await route.fulfill({ json: { reports: list() } });
      return true;
    }
    const pdfPath = /^\/api\/account\/reports\/([^/]+)\/pdf$/.exec(path);
    if (pdfPath) {
      if (options.pdfLimited) {
        await route.fulfill({
          status: 429,
          headers: { 'Retry-After': '60' },
          json: { statusCode: 429, statusMessage: 'Too many requests. Try again shortly.' }
        });
        return true;
      }
      const id = decodeURIComponent(pdfPath[1]!);
      const pathPdf = pathDetail();
      if (pathPdf && pathPdf.report.id === id) {
        const style = new URL(route.request().url()).searchParams.get('style') ?? 'bold';
        const name = account().pdfName ?? account().displayName;
        state.pdfs.push({ style, name, includePast: false, tool: 'define_your_path' });
        const doc = await PDFDocument.create();
        const font = await doc.embedFont(StandardFonts.Helvetica);
        doc.setTitle('Define Your Path');
        doc.setSubject(JSON.stringify({ style, name }));
        for (const label of ['Page 1', 'Page 2']) {
          doc.addPage([595.28, 841.89]).drawText(label, { x: 40, y: 800, size: 12, font });
        }
        await route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': `attachment; filename="define-your-path-report-${new Date().toISOString().slice(0, 10)}.pdf"`,
            'Cache-Control': 'private, no-store'
          },
          body: Buffer.from(await doc.save())
        });
        return true;
      }
      if (id !== CV_SCORE_REPORT_ID) {
        await fail(route, sharingOf(id) ? 409 : 404, 'pdf-not-available');
        return true;
      }
      if (!cvLive()) {
        await fail(route, 404);
        return true;
      }
      const query = new URL(route.request().url()).searchParams;
      const style = query.get('style') ?? 'bold';
      if (!isReportStyle(style)) {
        await fail(route, 400, 'invalid-report-style');
        return true;
      }
      await route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'application/pdf',
          'Content-Disposition': `attachment; filename="cv-score-report-${new Date().toISOString().slice(0, 10)}.pdf"`,
          'Cache-Control': 'private, no-store'
        },
        body: await pdf(style, query.get('includePast') === '1')
      });
      return true;
    }
    const one = /^\/api\/account\/reports\/([^/]+)$/.exec(path);
    if (!one) {
      return false;
    }
    const id = decodeURIComponent(one[1]!);
    const found = sharingOf(id);
    if (!found) {
      await fail(route, 404);
      return true;
    }
    if (method === 'GET') {
      await route.fulfill({
        json: found.path
          ? pathDetail()
          : id === CV_SCORE_REPORT_ID
            ? cvDetail()
            : {
                kind: 'paid',
                report: found.paid!.item,
                sharing: found.sharing,
                versions: found.paid!.versions,
                regenerationsLeft: found.paid!.regenerationsLeft
              }
      });
      return true;
    }
    if (method === 'DELETE') {
      if (found.sharing.publicId) {
        state.links.delete(found.sharing.publicId);
      }
      if (found.path) {
        // the tree stays unlocked; only the report and its link go
        state.pathSharing = offSharing();
        paths!.delete();
      } else if (id === CV_SCORE_REPORT_ID) {
        state.cv = {
          sharing: offSharing(),
          createdAt: state.cv.createdAt,
          deletedAfter: latest()!.version
        };
      } else {
        state.paid = state.paid.filter((report) => report.item.id !== id);
      }
      await route.fulfill({ json: { deleted: true } });
      return true;
    }
    // PATCH: sharing and the favourite, in the order the server applies them
    // (updateConsumerReportSharing in server/utils/reports/store.ts)
    const patch = (body ?? {}) as ReportSharingPatch;
    if (patch.showPay !== undefined && !found.path) {
      await fail(route, 400, 'no-pay');
      return true;
    }
    const versionsOf = found.paid?.versions.map((entry) => entry.version) ?? [];
    for (const key of ['favouriteVersion', 'sharedVersion'] as const) {
      const wanted = patch[key];
      if (wanted !== undefined) {
        if (!found.paid) {
          await fail(route, 400, 'no-versions');
          return true;
        }
        if (!versionsOf.includes(wanted)) {
          await fail(route, 400, 'invalid-version');
          return true;
        }
      }
    }
    if (found.paid && patch.favouriteVersion !== undefined) {
      found.paid.item.favouriteVersion = patch.favouriteVersion;
      found.paid.item.total = found.paid.versions[patch.favouriteVersion - 1]!.headline.total;
    }
    const next = { ...found.sharing };
    if (patch.showName !== undefined) {
      next.showName = patch.showName;
    }
    if (patch.showPay !== undefined) {
      next.showPay = patch.showPay;
    }
    // kept while the link is off too, so the version can be picked first
    if (patch.sharedVersion !== undefined) {
      next.version = patch.sharedVersion;
    }
    if (patch.publicEnabled === true && !next.enabled) {
      if (next.publicId) {
        state.links.delete(next.publicId);
      }
      next.enabled = true;
      next.publicId = mint();
      next.enabledAt = new Date().toISOString();
      next.version = found.paid ? (next.version ?? found.paid.item.favouriteVersion) : null;
      state.links.set(next.publicId, id);
    } else if (patch.publicEnabled === false && next.publicId) {
      state.links.delete(next.publicId);
      next.enabled = false;
      next.publicId = null;
      next.enabledAt = null;
      next.version = null;
    } else if (patch.publicEnabled === false) {
      next.enabled = false;
      next.version = null;
    }
    found.set(next);
    await route.fulfill({
      json: { ...next, favouriteVersion: found.paid?.item.favouriteVersion ?? 1 }
    });
    return true;
  };

  const handlePublic = async (route: Route): Promise<void> => {
    const publicId = decodeURIComponent(
      new URL(route.request().url()).pathname.split('/').pop() ?? ''
    );
    const reportId = state.links.get(publicId);
    const found = reportId ? sharingOf(reportId) : null;
    if (!found || !found.sharing.enabled || found.sharing.publicId !== publicId) {
      return fail(route, 404);
    }
    const who = { showName: found.sharing.showName, displayName: account().displayName };
    const pathView = found.path ? pathDetail() : null;
    if (pathView) {
      const chosen = pathView.chosenPath;
      return route.fulfill({
        headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' },
        json: toPublicPathView({
          scoredAt: pathView.report.updatedAt,
          ...who,
          showPay: sharingShowsPay(found.sharing),
          country: pathView.country,
          currency: pathView.currency,
          start: { title: pathView.jobGroupTitle, groupTitle: pathView.jobGroupTitle },
          path: chosen ? { steps: chosen.steps, label: chosen.label } : null,
          endNationalPay: pathView.chosenEndNationalPay
        })
      });
    }
    if (reportId === CV_SCORE_REPORT_ID) {
      const current = latest()!;
      return route.fulfill({
        headers: { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' },
        json: toPublicReportView({
          toolId: 'cv_score',
          scoredAt: current.score.scoredAt,
          ...who,
          total: current.score.total,
          areas: current.score.areas
        })
      });
    }
    const shown =
      found.paid!.versions.find(
        (entry) => entry.version === (found.sharing.version ?? found.paid!.item.favouriteVersion)
      ) ?? found.paid!.versions[0]!;
    return route.fulfill({
      json: toPublicReportView({
        toolId: found.paid!.item.toolId,
        scoredAt: shown.createdAt,
        ...who,
        total: shown.headline.total,
        areas: shown.headline.areas
      })
    });
  };

  const forgetAll = (): void => {
    state.links.clear();
    state.cv.sharing = offSharing();
    state.pathSharing = offSharing();
    state.paid = [];
  };

  return { state, handle, handlePublic, forgetAll };
};
