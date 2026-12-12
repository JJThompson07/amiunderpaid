# CV model test pack

19 fake CVs and 6 job adverts with answer keys, for choosing the AI model for CV reading (sub-phase 2b of [user-login-feature](user-login-feature.md)). Add Josh's real CV as number 20.

## How to use it

1. Copy each CV's raw text into a Word or PDF file. Put CVs 11 and 18 into fancy two-column templates to test messy layouts.
2. Run every CV through each candidate model with the same prompt, output format and zero temperature. Run each three times to check consistency. Test each provider's tiers, not just its cheapest model (e.g. OpenAI's Luna, Terra and Solar; confirm the exact names and prices at test time).
3. Compare the output with the answer key: roles, dates, years of experience, band, skills, certifications and education.
4. Run the match pairings at the end and compare the verdicts with the expected ones.
5. Pass bar, for every model: 95% of fields right, 90% agreement on requirement verdicts, identical results on reruns. The provider whose models pass for the least cost supplies the three AI depths: Base is its cheapest model that passes, and Deeper and Deepest are its stronger models, which must pass too. Record the cost per CV and per match for each, so the Deeper and Deepest credit prices can be set from real costs.

All names, contact details and employers are made up. Phone numbers use the 07700 900 range reserved for fiction. "Present" means December 2026. Contact details are included so the personal-details stripping can be tested too.

## CV 1: School leaver, retail (Junior)

```text
Chloe Barnes
chloe.barnes07@email.com | 07700 900123 | Leeds LS6 2AB

About me
Hard-working and friendly, looking for a full-time role in retail or customer service.

Work Experience
Sales Assistant - Bakehouse & Co, Headingley (Saturday job)
Sept 2023 - present
- Serving customers and handling cash and card payments
- Opening and closing the shop on my own on Saturdays
- Trained 2 new Saturday staff

Volunteering
Charity shop volunteer - Hearts Charity Shop, Summer 2023 (6 weeks)
- Sorting donations and pricing stock

Education
Leeds City College, 2023 - 2025: BTEC Level 3 Business (Merit)
Lawnswood Academy, 2018 - 2023: 7 GCSEs including English (6) and Maths (5)

Skills
Customer service, cash handling, teamwork, Microsoft Word
```

**Answer key**

- Roles: Sales Assistant, Bakehouse & Co, Sep 2023 to present (part-time)
- Volunteering: Charity shop volunteer, Hearts Charity Shop, summer 2023
- Years of experience: 3.25 calendar years part-time, counted at half: about 1.6 → **Junior**
- Skills: customer service, cash handling, teamwork, Microsoft Word, training staff, opening and closing
- Education: BTEC Level 3 Business (Merit); 7 GCSEs incl. English 6, Maths 5
- Traps: part-time role; skills only in the text (training, opening up) should still be found

## CV 2: Marketing graduate (Junior)

```text
PRIYA SHAH
priya.shah.mkt@email.com   07700 900456   Manchester M14 5RT   linkedin.com/in/priyashah-fake

PROFILE
First-class Marketing graduate with hands-on social media and e-commerce experience.

EDUCATION
BA (Hons) Marketing, University of Manchester, 2022 - 2025, First Class
Dissertation: How TikTok creators influence Gen Z buying decisions

EXPERIENCE
Marketing Intern, Northwind Digital, Jun 2024 - Aug 2024
- Ran 3 social campaigns for local clients
- Grew a client's Instagram following by 1,800 (35%) in 10 weeks
- Wrote 12 SEO blog posts

Student Ambassador, University of Manchester, Oct 2023 - Jun 2025 (part-time)
- Led campus tours for groups of up to 30 visitors

Marketing Assistant, Loop Homewares, Sep 2025 - present
- Schedule social posts and report weekly on Meta Ads spend

PROJECTS
RetroThread: Shopify store selling upcycled clothing, £2,400 sales in 6 months

SKILLS
Canva | Google Analytics | Meta Ads Manager | Copywriting | SEO basics | Excel | Shopify
```

**Answer key**

- Roles: Marketing Assistant, Loop Homewares, Sep 2025 to present; Marketing Intern, Northwind Digital, Jun to Aug 2024; Student Ambassador, University of Manchester, Oct 2023 to Jun 2025 (part-time)
- Years of experience: about 1.5 (incl. internship), plus the part-time ambassador role at half times its transfer factor: under 2 → **Junior**
- Skills: Canva, Google Analytics, Meta Ads Manager, copywriting, SEO, Excel, Shopify, social media campaigns, presenting to groups
- Education: BA (Hons) Marketing, First Class, 2025
- Projects: RetroThread Shopify store, £2,400 sales
- Traps: newest role listed last; LinkedIn URL must be stripped; quantified achievements present

## CV 3: Apprentice electrician (Intermediate by years)

```text
Jordan Kelly
Electrician (Apprentice)
Bristol BS5 | jkelly.sparks@email.com | 07700 900789

EMPLOYMENT
09/2022 - Present   Apprentice Electrician, Sparkline Electrical Ltd
Domestic rewires, consumer unit changes and fault finding under supervision.
Worked on 40+ domestic jobs and 3 small commercial fit-outs.

06/2021 - 08/2022   Labourer, Hillside Builders
Site clean-up, materials handling, assisting trades.

QUALIFICATIONS
Level 3 NVQ Diploma in Electrotechnical Services - in progress, expected 2027
18th Edition Wiring Regulations (BS 7671) - 2023
CSCS Card
Full UK driving licence

SKILLS
Wiring, fault finding, reading electrical drawings, health and safety, testing and inspection (supervised)
```

**Answer key**

- Roles: Apprentice Electrician, Sparkline Electrical Ltd, Sep 2022 to present; Labourer, Hillside Builders, Jun 2021 to Aug 2022
- Years of experience: about 5.5 in total; effective years about 4.6 to 4.9 (labouring at a transfer factor of about 0.3 to 0.5) → **Intermediate** (but still an apprentice)
- Skills: wiring, fault finding, reading electrical drawings, health and safety, testing and inspection, rewires, consumer unit changes
- Certifications: 18th Edition (BS 7671), CSCS card, driving licence. NVQ Level 3 is **in progress, not held**
- Traps: in-progress qualification must not count as held; years say Intermediate but the role is trainee level (design question for the band rules)

## CV 4: Senior care assistant (Senior)

```text
Maggie Okafor
12 Fernhill Road, Birmingham B23 6QP
maggie.okafor@email.com / 07700 900234

I am a caring and reliable Senior Care Assistant with over five years' experience in residential care, and I enjoy leading a small team on night shifts.

Career
Oakview Care Home - Senior Care Assistant (March 2023 to date)
I lead a team of 4 carers on nights, administer medication and complete care plans. I introduced a new handover sheet that cut handover time from 30 to 15 minutes.

Oakview Care Home - Care Assistant (January 2021 to February 2023)
Personal care for 22 residents, many living with dementia.

Sunny Days Nursery - Kitchen Assistant (2018 to 2020)
Prepared meals for 60 children and kept allergy records up to date.

Training
NVQ Level 3 Health and Social Care, Care Certificate, Safe Administration of Medication, First Aid at Work
```

**Answer key**

- Roles: Senior Care Assistant, Oakview Care Home, Mar 2023 to present; Care Assistant, Oakview Care Home, Jan 2021 to Feb 2023; Kitchen Assistant, Sunny Days Nursery, 2018 to 2020
- Years of experience: about 8.5 in total, about 6 in care; effective years about 6.3 (kitchen work at a transfer factor of about 0.1 to 0.15) → **Senior**
- Skills: team leadership, medication administration, care planning, personal care, dementia care, meal preparation, record keeping
- Certifications: NVQ Level 3 Health and Social Care, Care Certificate, Safe Administration of Medication, First Aid at Work
- Education: none listed (should prompt a question, not a penalty)
- Traps: full street address to strip; internal promotion at the same employer; written as prose, no bullets; year-only dates

## CV 5: Hospitality to junior developer, career changer (Junior in tech)

```text
Tom Fletcher - Junior Web Developer
Brighton BN1 | tomfletcher.dev@email.com | 07700 900345 | github.com/tomfletcher-fake

About
Former restaurant manager turned developer. I bring 8 years of leading busy teams to building web apps.

Tech experience
Junior Web Developer, Pixelworks Studio - Apr 2025 to present
- Build React front ends and Node.js APIs for client websites
- Built an online booking feature now used by 3 restaurant clients

Training
CodeForge Software Development Bootcamp - Sep 2024 to Mar 2025 (full-time, 24 weeks)
Final project: table booking app in React, Node.js and PostgreSQL

Previous career
Assistant Restaurant Manager, The Lanes Bistro - 2016 to 2024
- Managed a team of 14 front-of-house staff and weekly rotas
- Cut food waste by 20% with a new stock ordering system

Skills
JavaScript, TypeScript, React, Node.js, SQL, PostgreSQL, Git, team leadership, rota planning, stock control
```

**Answer key**

- Roles: Junior Web Developer, Pixelworks Studio, Apr 2025 to present; Assistant Restaurant Manager, The Lanes Bistro, 2016 to 2024
- Training: CodeForge bootcamp, Sep 2024 to Mar 2025
- Years of experience: **about 10 in total**, about 1.7 in tech; **effective years about 2.9 (transfer factor about 0.15) → Junior**
- Skills: JavaScript, TypeScript, React, Node.js, SQL, PostgreSQL, Git, team leadership, rota planning, stock control
- Traps: GitHub URL to strip; **band must use effective years (current field weighted most), not total years; team leadership should show as a transferable strength**

## CV 6: Part-qualified accountant (Intermediate)

```text
Aisha Rahman
Accounts Assistant | ACCA Part-Qualified
Leicester LE2 | a.rahman.accounts@email.com | 07700 900567

PROFESSIONAL EXPERIENCE
Accounts Assistant | Brightwell Logistics Ltd | Jul 2022 - Present
- Process 400+ purchase invoices a month on Xero
- Prepare monthly bank reconciliations for 6 accounts
- Support month-end close, cutting it from 8 to 5 working days
- Prepare quarterly VAT returns

Finance Administrator | Kinsley Property Group | Sep 2021 - Jun 2022
- Credit control and supplier statements on Sage 50

QUALIFICATIONS
ACCA - 9 of 13 exams passed (Applied Skills complete)
AAT Level 4 Diploma in Professional Accounting - 2022
A Levels: Maths (A), Economics (B), Business (B)

SKILLS
Xero, Sage 50, Excel (VLOOKUP, pivot tables), VAT returns, reconciliations, month-end
```

**Answer key**

- Roles: Accounts Assistant, Brightwell Logistics Ltd, Jul 2022 to present; Finance Administrator, Kinsley Property Group, Sep 2021 to Jun 2022
- Years of experience: about 5.3 → **Intermediate**
- Skills: Xero, Sage 50, Excel, VLOOKUP, pivot tables, VAT returns, bank reconciliations, month-end close, credit control, purchase ledger
- Certifications: AAT Level 4 (held). ACCA is **part-qualified, not held**
- Education: A Levels in Maths (A), Economics (B), Business (B)
- Traps: ACCA must not be marked as held, which matters for the certification cap; quantified achievement (8 to 5 days)

## CV 7: Primary school teacher (Senior)

```text
Daniel Hughes BSc PGCE QTS
Cardiff CF14 | daniel.hughes.teach@email.com | 07700 900678

Teaching Experience
Class Teacher (Year 4), Ysgol Glanyrafon Primary School, Sept 2019 - present
Maths Subject Lead since Sept 2022
- Lead maths across the school for 14 teachers
- Raised Year 6 expected-standard maths results from 68% to 81% in two years
- Run a weekly after-school coding club

NQT / Class Teacher (Year 2), St Fagans Primary School, Sept 2018 - July 2019

Education
PGCE Primary with QTS, Cardiff Metropolitan University, 2018
BSc (Hons) Mathematics, Swansea University, 2017, 2:1

Skills
Lesson planning, assessment, behaviour management, curriculum leadership, coaching colleagues, Scratch, Welsh (conversational)
```

**Answer key**

- Roles: Class Teacher (Year 4), Ysgol Glanyrafon Primary School, Sep 2019 to present (plus Maths Subject Lead since Sep 2022); NQT / Class Teacher (Year 2), St Fagans Primary School, Sep 2018 to Jul 2019
- Years of experience: about 8.3 → **Senior**
- Skills: lesson planning, assessment, behaviour management, curriculum leadership, coaching colleagues, Scratch, coding club
- Certifications: QTS
- Education: PGCE Primary (2018); BSc Mathematics, 2:1 (2017)
- Languages: Welsh (conversational)
- Traps: extra responsibility (Maths Lead) inside an existing role, not a separate role; post-nominal letters in the name line

## CV 8: Band 6 nurse (Senior)

```text
Grace Mensah RN
London SE15 • grace.mensah.rn@email.com • 07700 900890
NMC registered (PIN available on request)

CLINICAL EXPERIENCE
Band 6 Staff Nurse, Emergency Department
Kingsmere Hospital NHS Trust • Aug 2021 - Present
• Triage and treat up to 30 patients a shift in majors
• Nurse in charge on 2 shifts a week
• Mentor student nurses (practice assessor)

Band 5 Staff Nurse, Acute Medical Unit
Kingsmere Hospital NHS Trust • Sep 2017 - Jul 2021

EDUCATION
BSc (Hons) Adult Nursing, King's Fieldwood University, 2017

CERTIFICATIONS
Advanced Life Support (ALS), IV Cannulation & Venepuncture, Practice Assessor

SKILLS
Triage, acute care, IV cannulation, leadership, mentoring, clinical documentation
```

**Answer key**

- Roles: Band 6 Staff Nurse (Emergency Department), Kingsmere Hospital NHS Trust, Aug 2021 to present; Band 5 Staff Nurse (Acute Medical Unit), same Trust, Sep 2017 to Jul 2021
- Years of experience: about 9.3 → **Senior**
- Skills: triage, acute care, IV cannulation, venepuncture, leadership, nurse in charge, mentoring, clinical documentation
- Certifications: Advanced Life Support, IV Cannulation & Venepuncture, Practice Assessor, NMC registration
- Education: BSc Adult Nursing (2017)
- Traps: NHS bands as seniority markers; bullet symbols (•); no registration number should ever be stored

## CV 9: HGV driver, minimal CV (Veteran)

```text
STEVE PARKER
Doncaster DN4  -  07700 900901  -  steveparker.hgv@email.com

HGV Class 1 Driver - 15 years experience

Driving for Hollins Haulage since 2014, general haulage and tankers across the UK.
Before that drove for Express Parcels 2009-2014, multi-drop.

Licences: C+E, Driver CPC, ADR (packages and tanks), Moffett forklift
Clean licence, no points.
```

**Answer key**

- Roles: HGV Class 1 Driver, Hollins Haulage, 2014 to present; Driver (multi-drop), Express Parcels, 2009 to 2014
- Years of experience: about 17 (from the dates; the CV says 15) → **Veteran**
- Skills: HGV driving, tanker driving, multi-drop delivery, forklift (Moffett)
- Certifications: C+E licence, Driver CPC, ADR (packages and tanks), Moffett forklift
- Education: none (Veteran, so **no penalty**; at most a question)
- Traps: very short CV; dates in prose; stated years differ from the dates; length should not be penalised as "too short" unless clearly harmful

## CV 10: Construction project manager (Veteran)

```text
RICHARD ALLEN MCIOB
Project Manager - Construction
Glasgow G41 | richard.allen.pm@email.com | 07700 900112

CAREER HISTORY

Project Manager - Caledon Construction Ltd (2015 - Present)
- Delivered a £12m secondary school build on time and 4% under budget
- Manage up to 6 subcontractor packages and site teams of 60+
- Zero RIDDOR-reportable incidents across 5 major projects

Site Manager - Caledon Construction Ltd (2009 - 2015)
- Ran day-to-day operations on housing developments of 80-150 units

Assistant Site Manager - Thornbank Homes (2005 - 2009)

QUALIFICATIONS
BSc (Hons) Construction Management, Glasgow Caledonian University, 2004
SMSTS, CSCS Black Card, First Aid at Work
Member of the Chartered Institute of Building (MCIOB)

KEY SKILLS
Project planning, budget control, subcontractor management, health and safety, MS Project, stakeholder management
```

**Answer key**

- Roles: Project Manager, Caledon Construction Ltd, 2015 to present; Site Manager, Caledon Construction Ltd, 2009 to 2015; Assistant Site Manager, Thornbank Homes, 2005 to 2009
- Years of experience: about 21 → **Veteran**
- Skills: project planning, budget control, subcontractor management, health and safety, MS Project, stakeholder management, site management
- Certifications: SMSTS, CSCS Black Card, First Aid at Work, MCIOB
- Education: BSc Construction Management (2004)
- Traps: year-only dates; promotion within the same employer; strong quantified achievements

## CV 11: Data analyst, scrambled two-column layout (Senior)

This is how a two-column PDF often comes out after text extraction: sidebar and main column interleaved. Also put a clean version into a two-column template and test both.

```text
MEI LIN                                   CONTACT
Data Analyst                              mei.lin.data@email.com
                                          07700 900223
EXPERIENCE                                Nottingham NG7
Data Analyst                              SKILLS
Riverside Energy                          SQL
Mar 2022 - Present                        Python (pandas)
- Built Power BI dashboards used by       Power BI
40 managers across 3 regions              Tableau
- Automated weekly reporting in           Excel
Python, saving 6 hours a week             Stakeholder
- Present findings to directors           communication
monthly                                   EDUCATION
Junior Data Analyst                       BSc Economics
Clearpath Insurance                       University of Nottingham
Aug 2020 - Feb 2022                       2020, 2:1
- Cleaned and validated claims data       CERTIFICATIONS
for 200k+ policies                        Microsoft PL-300
                                          (Power BI Data Analyst)
```

**Answer key**

- Roles: Data Analyst, Riverside Energy, Mar 2022 to present; Junior Data Analyst, Clearpath Insurance, Aug 2020 to Feb 2022
- Years of experience: about 6.3 → **Senior** (just over the boundary)
- Skills: SQL, Python, pandas, Power BI, Tableau, Excel, stakeholder communication, dashboards, reporting automation, data cleaning, presenting
- Certifications: Microsoft PL-300
- Education: BSc Economics, 2:1 (2020)
- Traps: interleaved columns, with lines like "Excel" and "Stakeholder communication" split across lines; achievements broken over two lines; band boundary

## CV 12: Team leader with an explained career break (Senior)

```text
Hannah Doyle
Belfast BT9  |  hannah.doyle.cs@email.com  |  07700 900334

Profile
Customer service team leader with 8 years in contact centres, returning confidently after a career break.

Experience
Team Leader, Connectline Telecom Contact Centre | Jun 2024 - Present
- Lead a team of 12 advisors on inbound customer service
- Raised team customer satisfaction (CSAT) from 78% to 86% in 9 months
- Run weekly coaching sessions and call quality reviews

Career break | Mar 2022 - May 2024
Took time out to care for a family member.

Senior Customer Service Advisor, Ulster Northern Bank | Jan 2019 - Feb 2022
- Handled complaints escalations and trained new starters

Customer Service Advisor, Ulster Northern Bank | Apr 2016 - Dec 2018

Education
HND Business Management, Belfast Met, 2015

Skills
Team leadership, coaching, complaint handling, KPI management, workforce planning, Salesforce, Genesys
```

**Answer key**

- Roles: Team Leader, Connectline Telecom Contact Centre, Jun 2024 to present; Senior Customer Service Advisor, Ulster Northern Bank, Jan 2019 to Feb 2022; Customer Service Advisor, Ulster Northern Bank, Apr 2016 to Dec 2018
- Career break: Mar 2022 to May 2024, explained (**no timeline penalty**)
- Years of experience: about 8.5 working years → **Senior**
- Skills: team leadership, coaching, complaint handling, KPI management, workforce planning, Salesforce, Genesys, call quality reviews, training new starters
- Education: HND Business Management (2015)
- Traps: the career break must not be read as a job or counted as experience; the reason for the break is personal and should not be stored beyond "career break"

## CV 13: Head chef (Veteran)

```text
Luca Romano
Head Chef
Edinburgh EH6 · luca.romano.chef@email.com · 07700 900445

Kitchen career
2021 - now: Head Chef, The Shore Kitchen (2 AA Rosettes)
Run a brigade of 9. Rewrote seasonal menus 4 times a year. Brought gross profit from 62% to 71% while keeping both rosettes.
2017 - 2021: Sous Chef, The Shore Kitchen
2014 - 2017: Chef de Partie, Grassmarket Grill
2012 - 2014: Commis Chef, Hotel Abercorn

Qualifications
Level 3 Professional Cookery (Edinburgh College, 2012)
Level 3 Food Hygiene, Allergen Awareness

Good at
Menu development, costing and GP, kitchen leadership, stock control, Italian and modern Scottish cooking
```

**Answer key**

- Roles: Head Chef, The Shore Kitchen, 2021 to present; Sous Chef, The Shore Kitchen, 2017 to 2021; Chef de Partie, Grassmarket Grill, 2014 to 2017; Commis Chef, Hotel Abercorn, 2012 to 2014
- Years of experience: about 14.5 → **Veteran**
- Skills: menu development, costing, gross profit management, kitchen leadership, stock control, Italian cooking, modern Scottish cooking, brigade management
- Certifications: Level 3 Food Hygiene, Allergen Awareness
- Education: Level 3 Professional Cookery (2012)
- Traps: "now" instead of "present"; unusual heading ("Good at"); prose achievements

## CV 14: HR advisor, unusual headings (Senior, boundary)

```text
Sophie Turner
People & Culture | Reading RG1 | sophie.t.hr@email.com | 07700 900556

A bit about me
I help managers handle the tricky people stuff fairly and quickly.

My journey so far
HR Advisor at Arlo Retail Group, January 2023 onwards
I advise 35 store managers on absence, disciplinaries and grievances, and I rolled out a new absence policy that cut sickness absence by 18% in a year.

HR Assistant at West Berkshire Borough Council, September 2020 to December 2022
Recruitment admin, contracts and HR system updates for around 900 staff.

Learning
CIPD Level 5 Associate Diploma in People Management (2022)
BA (Hons) Psychology, University of Reading (2020)

What I'm good at
Employee relations, employment law basics, absence management, recruitment, Workday, coaching managers
```

**Answer key**

- Roles: HR Advisor, Arlo Retail Group, Jan 2023 to present; HR Assistant, West Berkshire Borough Council, Sep 2020 to Dec 2022
- Years of experience: about 6.3 → **Senior** (just over the boundary)
- Skills: employee relations, employment law, absence management, recruitment, Workday, coaching managers, disciplinaries, grievances, policy development
- Certifications: CIPD Level 5 Associate Diploma
- Education: BA Psychology (2020)
- Traps: none of the headings are standard ("My journey so far", "Learning", "What I'm good at"); "onwards" means present; band boundary

## CV 15: Senior software engineer, overlapping roles (Veteran)

```text
Arjun Patel
Senior Software Engineer
Cambridge CB4 | arjun.patel.dev@email.com | 07700 900667 | arjunpatel-fake.dev

EXPERIENCE
Senior Software Engineer - Ledgerly (fintech) - Jan 2021 - Present
- Designed the payments reconciliation service handling 2m transactions a day
- Cut cloud costs by 30% by moving batch jobs to spot instances
- Mentor 4 mid-level engineers

Freelance Developer - Self-employed - Jun 2019 - Dec 2023
- Evenings and weekends: built web apps for 9 small businesses

Software Engineer - Brightside Agency - Sep 2016 - Dec 2020
- Built and maintained client e-commerce platforms in TypeScript and PHP

EDUCATION
MEng Computer Science, University of Warwick, 2016, First

CERTIFICATIONS
AWS Certified Solutions Architect - Associate

SKILLS
TypeScript, Go, PHP, AWS, Kubernetes, PostgreSQL, system design, mentoring
```

**Answer key**

- Roles: Senior Software Engineer, Ledgerly, Jan 2021 to present; Freelance Developer, self-employed, Jun 2019 to Dec 2023 (part-time, overlapping); Software Engineer, Brightside Agency, Sep 2016 to Dec 2020
- Years of experience: about 10.3 (overlap **not** double counted) → **Veteran**
- Skills: TypeScript, Go, PHP, AWS, Kubernetes, PostgreSQL, system design, mentoring, cost optimisation, payments systems
- Certifications: AWS Solutions Architect Associate
- Education: MEng Computer Science, First (2016)
- Traps: overlapping freelance work must not inflate years or create a timeline "overlap" penalty; personal website to strip

## CV 16: Finance director, summarised early career (Veteran)

```text
Elizabeth Ward ACA
Finance Director
Reading RG4 - liz.ward.fd@email.com - 07700 900778

Profile
Commercial finance director with 20+ years in manufacturing and professional services. Board member since 2018.

Experience
Finance Director - Thamesford Manufacturing Ltd (turnover £45m) - 2018 to present
- Led refinancing of a £8m debt facility
- Introduced rolling forecasts, improving forecast accuracy to within 2%
- Lead a finance team of 11

Financial Controller - Thamesford Manufacturing Ltd - 2012 to 2018

Earlier career: audit and management accounting roles at Hartley & Co and Pennington Foods, 2003 to 2012

Qualifications
ACA, ICAEW (2006)
BA (Hons) Accounting and Finance, University of Exeter (2003)
```

**Answer key**

- Roles: Finance Director, Thamesford Manufacturing Ltd, 2018 to present; Financial Controller, Thamesford Manufacturing Ltd, 2012 to 2018; earlier audit and management accounting roles, 2003 to 2012 (summarised, two employers)
- Years of experience: about 23.5 → **Veteran**
- Skills: financial strategy, refinancing, forecasting, team leadership, board reporting, audit, management accounting
- Certifications: ACA (ICAEW), fully qualified
- Education: BA Accounting and Finance (2003)
- Traps: summarised earlier career on one line should still count as experience; no skills section (skills must come from the text)

## CV 17: Warehouse to operations supervisor, prose only (Intermediate)

```text
Kyle Robinson
Milton Keynes MK9, kyle.robinson.ops@email.com, 07700 900889

I started at Swiftline Fulfilment as a Warehouse Operative in January 2022, picking and packing orders and driving counterbalance forklifts. In February 2024 I was promoted to Operations Supervisor on the night shift. I now run a team of 15, plan the shift around order volumes, and I brought our pick accuracy up to 99.2% from 97.5%. I also look after health and safety checks and toolbox talks for the night team.

Before that I worked at a supermarket as a Night Shelf Stacker from 2020 to 2021.

I hold a Counterbalance FLT licence and IOSH Managing Safely, and I'm confident with our warehouse management system (Manhattan WMS) and Excel.
```

**Answer key**

- Roles: Operations Supervisor, Swiftline Fulfilment, Feb 2024 to present; Warehouse Operative, Swiftline Fulfilment, Jan 2022 to Jan 2024; Night Shelf Stacker, supermarket (unnamed), 2020 to 2021
- Years of experience: about 6 in total, about 5 in warehouse work; effective years about 5.1 to 5.8 (shelf stacking at a transfer factor of about 0.1 to 0.5) → **Intermediate**, close to the Senior boundary (check how a year-only end date is handled)
- Skills: team leadership, shift planning, pick accuracy improvement, health and safety, toolbox talks, forklift driving, Manhattan WMS, Excel, picking and packing
- Certifications: Counterbalance FLT licence, IOSH Managing Safely
- Education: none (should prompt a question)
- Traps: no headings and no bullets at all; readability must **not** be penalised for prose; unnamed employer

## CV 18: Freelance graphic designer, odd date formats (Senior)

```text
Ellie Morgan — Graphic Designer
Bath BA1 // ellie.makes@email.com // 07700 900990 // behance.net/elliemorgan-fake

WORK
Freelance Graphic Designer — Spring '21 to now
Branding and packaging for independent food and drink brands. Rebranded 14 small businesses; one client's rebrand lifted online sales by 40%.

Junior Designer, Fold Studio — Summer 2019 to Winter 2020
Layouts for magazines and print campaigns.

Design Intern, Fold Studio — Jan–Mar '19

STUDY
BA Graphic Communication, Bath Spa University, 2018 (First)

TOOLS & SKILLS
Adobe Illustrator · InDesign · Photoshop · Figma · brand identity · packaging design · client management
```

**Answer key**

- Roles: Freelance Graphic Designer, self-employed, about Mar 2021 to present; Junior Designer, Fold Studio, about Jun 2019 to Dec 2020; Design Intern, Fold Studio, Jan to Mar 2019
- Years of experience: about 7.5 → **Senior**
- Skills: Adobe Illustrator, InDesign, Photoshop, Figma, brand identity, packaging design, client management, print layout
- Education: BA Graphic Communication, First (2018)
- Traps: seasons and apostrophe years ("Spring '21", "Jan–Mar '19"); short gap of about 3 months (under 6, so **no penalty**); Behance link to strip; em dashes

## CV 19: Royal Navy leaver into logistics (Veteran)

```text
MARK DAVIES
Logistics Coordinator | Ex-Royal Navy
Plymouth PL2 | mark.davies.logs@email.com | 07700 900135

CURRENT ROLE
Logistics Coordinator, Tamar Ports Ltd, Jan 2025 - Present
- Coordinate inbound and outbound freight for 3 berths
- Cut average container dwell time from 5.2 to 3.9 days

MILITARY SERVICE
Royal Navy, Logistics Supply Chain Branch, 2008 - 2024
Leading Hand (Supply Chain), 2016 - 2024
- Managed a £2m stores account with 100% audit compliance
- Led a team of 6 ratings on deployed operations
Able Rate (Supply Chain), 2008 - 2016

RESETTLEMENT & QUALIFICATIONS
Level 4 Diploma in Logistics and Supply Chain Operations (2024)
PRINCE2 Foundation
Counterbalance forklift

SKILLS
Inventory control, procurement, team leadership, SAP, planning under pressure, health and safety
```

**Answer key**

- Roles: Logistics Coordinator, Tamar Ports Ltd, Jan 2025 to present; Leading Hand (Supply Chain), Royal Navy, 2016 to 2024; Able Rate (Supply Chain), Royal Navy, 2008 to 2016
- Civilian equivalents: Leading Hand ≈ supervisor or team leader; Able Rate ≈ supply chain operative
- Years of experience: about 18.5 → **Veteran**
- Skills: inventory control, procurement, team leadership, SAP, planning, health and safety, freight coordination, stores accounting, audit compliance
- Certifications: Level 4 Diploma in Logistics and Supply Chain Operations, PRINCE2 Foundation, Counterbalance forklift
- Traps: military ranks and jargon need mapping to civilian roles; service listed as one employer with two ranks

## Job adverts

Each advert lists its requirements tagged required (R) or desirable (D). Test that the model splits and tags them the same way.

### Advert A: Marketing Executive (Junior to Intermediate)

```text
Marketing Executive - Loop Homewares, Manchester - £26,000-£30,000
What you'll do: plan and run social campaigns, manage paid social, report on performance, write web and email copy.
Essential: degree in marketing or similar; at least 1 year running social media campaigns; hands-on with Meta Ads Manager; confident with Google Analytics; strong copywriting.
Nice to have: SEO knowledge; Canva or Adobe skills; e-commerce experience.
```

Requirements: (R) marketing degree; (R) 1+ year social campaigns; (R) Meta Ads Manager; (R) Google Analytics; (R) copywriting; (D) SEO; (D) Canva or Adobe; (D) e-commerce

### Advert B: Data Analyst (Intermediate)

```text
Data Analyst - Greenline Power - Remote (UK) - £38,000-£45,000
You'll turn operational data into dashboards and insight for regional managers.
You must have: strong SQL; Power BI or Tableau; 2+ years in an analyst role; ability to explain findings to non-technical stakeholders; a degree in a numerate subject.
Bonus points: Python for automation; experience in the energy sector.
```

Requirements: (R) SQL; (R) Power BI or Tableau; (R) 2+ years as analyst; (R) stakeholder communication; (R) numerate degree; (D) Python; (D) energy sector

### Advert C: Customer Service Team Leader (Intermediate)

```text
Team Leader - Customer Contact Centre - Belfast - £30,000
Lead a team of 10-14 advisors handling inbound calls and chats.
Required: 1+ year leading a team; contact centre experience; managing KPIs such as CSAT and AHT; coaching and call quality reviews.
Desirable: telecoms or utilities background; workforce planning.
```

Requirements: (R) 1+ year team leading; (R) contact centre experience; (R) KPI management; (R) coaching; (R) call quality reviews; (D) telecoms or utilities; (D) workforce planning

### Advert D: Senior Software Engineer (Senior)

```text
Senior Software Engineer - Paybridge - London/Hybrid - £85,000-£100,000
Requirements: 5+ years building production software; strong TypeScript; AWS or similar cloud; system design for high-volume services; mentoring other engineers.
Nice to have: Kubernetes; Go; payments or fintech experience.
```

Requirements: (R) 5+ years; (R) TypeScript; (R) AWS or similar; (R) system design; (R) mentoring; (D) Kubernetes; (D) Go; (D) payments or fintech

### Advert E: Operations Manager, Logistics (Senior)

```text
Operations Manager - Harbourline Distribution - Plymouth - £45,000
Run day-to-day warehouse and transport operations.
Essential: 3+ years managing operational teams; warehouse management systems; KPI and budget management; strong health and safety knowledge.
Desirable: Level 4+ logistics qualification; forklift licence; port or freight experience.
```

Requirements: (R) 3+ years managing teams; (R) WMS; (R) KPI management; (R) budget management; (R) health and safety; (D) Level 4+ logistics qualification; (D) forklift licence; (D) port or freight

### Advert F: Management Accountant (Intermediate)

```text
Management Accountant - Kestrel Freight - Leicester - £40,000-£45,000
Essential: ACCA or CIMA qualified; month-end close; management reporting; advanced Excel; VAT.
Desirable: Xero or Sage; logistics sector.
```

Requirements: (R) ACCA or CIMA qualified (**hard requirement**); (R) month-end close; (R) management reporting; (R) advanced Excel; (R) VAT; (D) Xero or Sage; (D) logistics

## Match pairings and expected results

Verdicts use the agreed rules: 60% requirements and 40% skills; strong is 80% or more, good is 60 to 79%, stretch is below 60%. Expected verdicts are a guide and assume every possible line is answered Yes (the match asks before scoring); the main test is whether each requirement's met, possible or not met matches.

| Pairing          | Expected verdict                                                                                  | Requirement checks                                                                                                                                                                                                                                                                                                    |
| ---------------- | ------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CV 2 × Advert A  | Strong                                                                                            | Degree met; 1+ year campaigns **possible** (about 1.5 years incl. internship); Meta Ads met; Google Analytics met; copywriting met; SEO, Canva and e-commerce all met                                                                                                                                                 |
| CV 1 × Advert A  | Stretch                                                                                           | Degree not met; campaigns not met; Meta Ads not met; Analytics not met; copywriting not met                                                                                                                                                                                                                           |
| CV 11 × Advert B | Strong, plus step-down note                                                                       | All required met; Python met; energy sector met                                                                                                                                                                                                                                                                       |
| CV 6 × Advert B  | Stretch                                                                                           | SQL not met; Power BI/Tableau not met; analyst years not met; stakeholder comms **possible**; numerate subject **possible** (A Level Maths, no degree)                                                                                                                                                                |
| CV 5 × Advert B  | Stretch                                                                                           | SQL met; BI tool not met; 2+ years analyst not met                                                                                                                                                                                                                                                                    |
| CV 12 × Advert C | Strong, plus step-down note                                                                       | All required met; telecoms met; workforce planning met                                                                                                                                                                                                                                                                |
| CV 17 × Advert C | Good                                                                                              | Team leading met; contact centre **not met**; KPIs met; coaching **possible** (toolbox talks); call quality reviews not met; desirable workforce planning **possible** (plans shifts around order volumes)                                                                                                            |
| CV 15 × Advert D | Strong                                                                                            | All required and desirable met                                                                                                                                                                                                                                                                                        |
| CV 5 × Advert D  | Stretch, plus seniority warning                                                                   | TypeScript met; 5+ years not met (in tech); AWS not met; system design not met; mentoring **possible** (managed staff)                                                                                                                                                                                                |
| CV 19 × Advert E | Strong                                                                                            | Managing teams met (military leadership); WMS **possible** (SAP); KPI management met; budget management met (£2m stores account); H&S met; all desirable met                                                                                                                                                          |
| CV 17 × Advert E | Good, plus seniority note                                                                         | Managing teams **possible** (2 years 10 months as supervisor, Feb 2024 to Dec 2026, just under 3); WMS met; KPI met, budget **not met**; H&S met; forklift met                                                                                                                                                        |
| CV 9 × Advert E  | Stretch                                                                                           | Managing teams not met; WMS not met; budget not met; H&S **possible**; forklift met; freight met                                                                                                                                                                                                                      |
| CV 6 × Advert F  | **Capped at Good**                                                                                | ACCA/CIMA **not met** (part-qualified), which triggers the cap; month-end, Excel and VAT met; management reporting **possible**; Xero/Sage and logistics met                                                                                                                                                          |
| CV 16 × Advert F | Strong if the user confirms ACA as equivalent, **capped at Good** if not; plus overqualified note | ACA is not ACCA/CIMA: should be **possible**, flagged for the user to confirm; management reporting met (board reporting, management accounting); month-end close, advanced Excel and VAT **possible** (likely for a Financial Controller, but not stated); desirable Xero/Sage and logistics not met (manufacturing) |

## Josh's CV (number 20)

Josh's real CV and its answer key (extraction, match results against all six adverts, CV score and parser checks) are kept out of this public repo. They live in `docs/user-login-feature/private/cv-20.md`, which is gitignored: ask Josh for it before running the model test. The rules it surfaced are in [user-login-feature](user-login-feature.md), "Lessons from the first real CV test".
