// cspell:ignore Minh ACCA arjunpatel behance CSCS elliemorgan Hons janedoe Mensah Okoro PGCE priyashah SMSTS tomfletcher
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CANDIDATE_TOKEN,
  proposeCandidateName,
  replaceCandidateName,
  stripContactDetails
} from '../stripPersonalDetails';

// Every fake CV in the test pack, by number, exactly as written there.
const PACK = readFileSync(
  join(process.cwd(), 'docs/user-login-feature/cv-model-test-pack.md'),
  'utf8'
);
const CVS = new Map<number, string>(
  [...PACK.matchAll(/^## CV (\d+):[^\n]*\n[\s\S]*?```text\n([\s\S]*?)```/gm)].map((match) => [
    Number(match[1]),
    match[2]!
  ])
);
const cv = (number: number): string => {
  const text = CVS.get(number);
  if (!text) {
    throw new Error(`CV ${number} is missing from the test pack`);
  }
  return text;
};

describe('stripContactDetails on the test pack', () => {
  it('finds all 19 fake CVs', () => {
    expect([...CVS.keys()].sort((a, b) => a - b)).toEqual(
      Array.from({ length: 19 }, (_, index) => index + 1)
    );
  });

  it.each([...Array(19).keys()].map((index) => index + 1))(
    'CV %i keeps no email, phone number or postcode',
    (number) => {
      const stripped = stripContactDetails(cv(number));
      expect(stripped).not.toMatch(/@/);
      expect(stripped).not.toMatch(/07700\s?9\d{5}/);
      expect(stripped).not.toMatch(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/);
      // every CV's contact line has an outward code from this list
      expect(stripped).not.toMatch(
        /\b(?:LS6|M14|BS5|B23|BN1|LE2|CF14|SE15|DN4|G41|NG7|BT9|EH6|RG1|CB4|RG4|MK9|BA1|PL2)\b/
      );
    }
  );

  it('keeps the town and tidies the separators left on contact lines', () => {
    expect(stripContactDetails(cv(3)).split('\n')[2]).toBe('Bristol');
    expect(stripContactDetails(cv(14)).split('\n')[1]).toBe('People & Culture | Reading');
    expect(stripContactDetails(cv(9)).split('\n')[1]).toBe('Doncaster');
    expect(stripContactDetails(cv(17)).split('\n')[1]).toBe('Milton Keynes');
    // the LinkedIn link leaves its marker, never the URL (openspec cv-score)
    expect(stripContactDetails(cv(2)).split('\n')[1]).toBe('Manchester · [Link]');
  });

  it('removes the street address (CV 4) but not a business named like a street (CV 5)', () => {
    expect(stripContactDetails(cv(4)).split('\n')[1]).toBe('Birmingham');
    expect(stripContactDetails(cv(5))).toContain('The Lanes Bistro');
  });

  it('removes links with and without a protocol (CVs 2, 5, 15, 18)', () => {
    const all = [2, 5, 15, 18].map((number) => stripContactDetails(cv(number))).join('\n');
    for (const link of [
      'linkedin.com/in/priyashah-fake',
      'github.com/tomfletcher-fake',
      'arjunpatel-fake.dev',
      'behance.net/elliemorgan-fake'
    ]) {
      expect(all).not.toContain(link);
    }
    expect(stripContactDetails(cv(18)).split('\n')[1]).toBe('Bath · [Link]');
    expect(all.match(/\[Link\]/g)?.length).toBeGreaterThanOrEqual(4);
  });

  it('keeps technical names and standards that look like contact details', () => {
    expect(stripContactDetails(cv(5))).toContain('Node.js');
    expect(stripContactDetails(cv(3))).toContain('BS 7671');
    expect(stripContactDetails(cv(11))).toContain('PL-300');
  });

  it('removes the outward postcode from a sidebar once CV 11 is read column by column', () => {
    const sidebar = 'CONTACT\nmei.lin.data@email.com\n07700 900223\nNottingham NG7\nSKILLS\nSQL';
    expect(stripContactDetails(sidebar)).toBe('CONTACT\n\n\nNottingham\nSKILLS\nSQL');
  });
});

describe('stripContactDetails on other input', () => {
  it('leaves ASP.NET, Socket.io and Node.js alone in body text', () => {
    const text = 'Skills\nC#, ASP.NET, Socket.io, Node.js, Vue.js';
    expect(stripContactDetails(text)).toBe(text);
  });

  it('replaces URLs anywhere, and bare domains only in the contact block, with [Link]', () => {
    expect(stripContactDetails('Portfolio: https://jane.example/work and www.jane.dev')).toBe(
      'Portfolio: [Link] and [Link]'
    );
    expect(stripContactDetails('jane@mail.test | janedoe.design')).toBe('[Link]');
    expect(stripContactDetails('janedoe.design | jane@mail.test')).toBe('[Link]');
    expect(stripContactDetails('Stock app (https://github.com/jane/app)')).toBe(
      'Stock app ([Link])'
    );
    expect(stripContactDetails('Sam Jones\nlinkedin.com/in/sam-jones\nLeeds LS6')).toBe(
      'Sam Jones\n[Link]\nLeeds'
    );
    expect(stripContactDetails('Built janedoe.design for a client')).toBe(
      'Built janedoe.design for a client'
    );
  });

  it('removes UK and international phone formats but not dates, salaries or long numbers', () => {
    for (const phone of [
      '+44 7700 900123',
      '+44 (0)20 7946 0958',
      '0044 7700900123',
      '020 7946 0958',
      '(020) 7946 0958',
      '(0113) 496 0000',
      '(01632) 960001',
      '(020)79460958',
      '+1 415 555 0134',
      '+353-1-555-0199'
    ]) {
      expect(stripContactDetails(`Call ${phone} today`)).toBe('Call · today');
    }
    for (const text of [
      '2018 - 2023',
      '£45,000 to £52,000',
      'Order 123456789012',
      'Reduced costs by 0.8 1234',
      'Analyst (2018 - 2023)',
      'Contract (01/2019 - 03/2021)',
      'Team (01) 2019'
    ]) {
      expect(stripContactDetails(text)).toBe(text);
    }
  });

  it('removes a full postcode in any case, but not a lowercase ordinal', () => {
    for (const postcode of ['LS6 2AB', 'ls6 2ab', 'Sw1a 1aa', 'M145RT']) {
      expect(stripContactDetails(`Lives at ${postcode} now`)).toBe('Lives at · now');
    }
    expect(stripContactDetails('Grew B2B 2nd quarter revenue')).toBe(
      'Grew B2B 2nd quarter revenue'
    );
  });

  it('does not treat a non-UK area as a postcode in the contact block', () => {
    expect(stripContactDetails('jane@mail.test\nRole: QA3 tester')).toBe('\nRole: QA3 tester');
  });
});

describe('proposeCandidateName', () => {
  it.each([
    [5, 'Tom Fletcher'],
    [7, 'Daniel Hughes'],
    [8, 'Grace Mensah'],
    [10, 'RICHARD ALLEN'],
    [11, 'MEI LIN'],
    [16, 'Elizabeth Ward'],
    [18, 'Ellie Morgan'],
    [1, 'Chloe Barnes'],
    [19, 'MARK DAVIES']
  ])('proposes the name on CV %i as %s', (number, name) => {
    expect(proposeCandidateName(cv(number))).toBe(name);
  });

  it('keeps a hyphenated first name whole', () => {
    expect(proposeCandidateName('Anne-Marie Clarke - Senior Analyst')).toBe('Anne-Marie Clarke');
  });

  it('skips a generic title and handles a pipe separator', () => {
    expect(proposeCandidateName('\nCURRICULUM VITAE\nSam Lee | Nurse')).toBe('Sam Lee');
  });

  it('strips bracketed and comma-led credentials', () => {
    expect(proposeCandidateName('Jo Brook, BA (Hons) ACCA')).toBe('Jo Brook');
  });

  it('proposes nothing when the top line is not a name', () => {
    expect(proposeCandidateName('')).toBeNull();
    expect(proposeCandidateName('jane@mail.test')).toBeNull();
    expect(proposeCandidateName('Experienced 2019 graduate')).toBeNull();
    expect(proposeCandidateName(cv(17).split('\n').slice(3).join('\n'))).toBeNull();
    expect(proposeCandidateName('BSc PGCE')).toBeNull();
  });

  it('proposes nothing when the CV opens with a section heading', () => {
    expect(
      proposeCandidateName('Professional Profile\n\nSenior Data Analyst with 13 years of success.')
    ).toBeNull();
    expect(proposeCandidateName('Curriculum Vitae\nPersonal Statement\nI am a nurse.')).toBeNull();
    expect(proposeCandidateName('Contact Details\nLeeds')).toBeNull();
    expect(proposeCandidateName('ABOUT ME:\nSam Lee')).toBeNull();
    expect(proposeCandidateName('Profile - Financial Services\nI am an analyst.')).toBeNull();
    expect(proposeCandidateName('Summary    Available immediately\nI am a nurse.')).toBeNull();
  });
});

describe('replaceCandidateName', () => {
  it('replaces the full name, then its parts, as whole words, in any case', () => {
    const text =
      'Tom Fletcher - Junior Web Developer\nTOM FLETCHER\nAsk Tom. Fletcher’s work. Tomato';
    expect(replaceCandidateName(text, 'Tom Fletcher')).toBe(
      `${CANDIDATE_TOKEN} - Junior Web Developer\n${CANDIDATE_TOKEN}\nAsk ${CANDIDATE_TOKEN}. ${CANDIDATE_TOKEN}’s work. Tomato`
    );
  });

  it('leaves two-letter words and acronyms alone but still replaces a short surname', () => {
    const text = 'Minh Do\nI do the AI work for the HR team. Do led it.';
    expect(replaceCandidateName(text, 'Minh Do')).toBe(
      `${CANDIDATE_TOKEN}\nI do the AI work for the HR team. Do led it.`
    );
    expect(replaceCandidateName('Wei Li\nLi built the service.', 'Wei Li')).toBe(
      `${CANDIDATE_TOKEN}\n${CANDIDATE_TOKEN} built the service.`
    );
    expect(replaceCandidateName('Dr Ai He\nAI tools he used', 'Dr Ai He')).toBe(
      `${CANDIDATE_TOKEN}\nAI tools he used`
    );
  });

  // The test pack has the names but not the ordinary phrases; these lines are added to test them.
  it('guards common words: CV 16 Elizabeth Ward with a synthetic "surgical ward" line', () => {
    const text = `${cv(16)}\nAudited the surgical ward budget. Elizabeth chaired the board.`;
    const replaced = replaceCandidateName(text, 'Elizabeth Ward');
    expect(replaced.split('\n')[0]).toBe(`${CANDIDATE_TOKEN} ACA`);
    expect(replaced).toContain('surgical ward');
    expect(replaced).toContain(`${CANDIDATE_TOKEN} chaired the board`);
  });

  it("guards common words: a synthetic Liam Black with CV 10's real CSCS line", () => {
    const text = 'Liam Black\nSMSTS, CSCS Black Card, First Aid at Work\nLiam led the site.';
    expect(replaceCandidateName(text, 'Liam Black')).toBe(
      `${CANDIDATE_TOKEN}\nSMSTS, CSCS Black Card, First Aid at Work\n${CANDIDATE_TOKEN} led the site.`
    );
  });

  it.each([
    [19, 'MARK DAVIES', 'Scored full marks and mark-ups', 'mark'],
    [8, 'Grace Mensah', 'A grace period', 'grace'],
    [14, 'Sophie Turner', 'Staff turnover fell; a page turner', 'turner'],
    [9, 'STEVE PARKER', 'Parker Logistics depot', 'Parker']
  ])('CV %i (%s) keeps the common word in "%s"', (number, name, line, word) => {
    const replaced = replaceCandidateName(`${cv(number)}\n${line}`, name);
    expect(replaced.split('\n')[0]).toContain(CANDIDATE_TOKEN);
    expect(replaced.split('\n').at(-1)).toContain(word);
  });

  it('replaces a hyphenated name whole and its pieces alone', () => {
    expect(
      replaceCandidateName('Anne-Marie Clarke. Anne said. Marie agreed.', 'Anne-Marie Clarke')
    ).toBe(`${CANDIDATE_TOKEN}. ${CANDIDATE_TOKEN} said. ${CANDIDATE_TOKEN} agreed.`);
  });

  it('escapes the name and skips one-letter parts', () => {
    expect(replaceCandidateName('J (Jay) Okoro, J and Okoro', 'J (Jay) Okoro')).toBe(
      `${CANDIDATE_TOKEN}, J and ${CANDIDATE_TOKEN}`
    );
  });

  it('never wraps a [Candidate] it has already written', () => {
    expect(replaceCandidateName('Candidate\nCandidate Smith led it', 'Candidate')).toBe(
      `${CANDIDATE_TOKEN}\n${CANDIDATE_TOKEN} Smith led it`
    );
    expect(replaceCandidateName('Sam Candidate\nCandidate led it', 'Sam Candidate')).toBe(
      `${CANDIDATE_TOKEN}\n${CANDIDATE_TOKEN} led it`
    );
  });

  it('replaces nothing for an empty or missing name', () => {
    expect(replaceCandidateName('Tom Fletcher', '  ')).toBe('Tom Fletcher');
    expect(replaceCandidateName('Tom Fletcher', null)).toBe('Tom Fletcher');
  });
});
