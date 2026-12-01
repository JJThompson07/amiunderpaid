# local-dev-environment Specification

## Purpose

Keep local development isolated from production data. The default dev server runs against local Firebase emulators seeded with production reference data. Reaching the live database takes an explicit opt-in.

## Requirements

### Requirement: Emulator mode is the default for local development

The default local development command MUST run the app against the Firestore and Auth emulators under a `demo-` project id. Server-side and client-side Firestore and Auth MUST both use the emulators, and production credentials MUST NOT be loaded in this mode.

#### Scenario: Searching locally writes only to the emulator

- **GIVEN** the developer started the app with the default dev command
- **WHEN** they run a salary search
- **THEN** the search log, session and live-cache writes land in the Firestore emulator
- **AND** no document is written to the production project

#### Scenario: Signing in locally uses the Auth emulator

- **WHEN** a developer signs in on the local app with a seeded test account
- **THEN** the sign-in and the session cookie are verified against the Auth emulator, not production Firebase Auth

### Requirement: Live mode is explicit

Running the local app against the production project MUST require a separate, explicitly named command. This mode SHALL behave as local development does today.

#### Scenario: Opting into live data

- **WHEN** the developer runs the live dev command
- **THEN** the app reads and writes the production project, as it did before this change

### Requirement: Emulator mode fails loudly when the emulators are unavailable

When emulator mode was requested but the Firestore or Auth emulator isn't reachable at startup, the dev server MUST refuse to start with a message naming the missing emulator. It MUST NOT fall back to production.

#### Scenario: Emulators not running

- **GIVEN** emulator mode was requested
- **AND** the Firestore emulator is not running
- **WHEN** the dev server starts
- **THEN** startup fails with an error saying the Firestore emulator is unavailable
- **AND** no connection to the production project is made

### Requirement: Shared production services are not written from emulator mode

In emulator mode, local development MUST NOT write to shared production services whose data isn't separated by environment. That covers Algolia index writes, Redis rate-limit and usage counters, and outbound alert email. Those actions MUST fail or be skipped with a clear message. Read-only Algolia search MAY stay live.

#### Scenario: Admin seeding in emulator mode

- **GIVEN** emulator mode
- **WHEN** an admin seeds national or regional benchmarks through Admin → Seed
- **THEN** the records are written to the Firestore emulator
- **AND** the step that clears or syncs the live Algolia index is refused rather than run

#### Scenario: A cron alert in emulator mode

- **GIVEN** emulator mode
- **WHEN** a cron route that emails a summary is triggered locally
- **THEN** the summary is logged and no email is sent

### Requirement: The seed loader writes only to an emulator

The seed loader MUST refuse to write unless its target is a Firestore emulator under a `demo-` project id. When it refuses, it MUST exit non-zero without writing anything.

#### Scenario: Loader pointed at production

- **WHEN** the loader runs without an emulator host, or with a project id that doesn't start with `demo-`
- **THEN** it exits with an error before any write

#### Scenario: Loading a snapshot

- **GIVEN** a local snapshot pulled from production
- **WHEN** the loader runs against the emulator
- **THEN** every snapshot document is written under its original document id
- **AND** the seeded test accounts exist in the Auth emulator, the admin account carrying the `admin` custom claim

### Requirement: The production pull is read-only and excludes personal data

The production pull MUST only read. It MUST copy only the reference collections the app reads (national and regional pay benchmarks, UK and US job groups, coding-index titles). It MUST NOT copy user, session, search-history, API-account or billing collections. The snapshot MUST be stored in a gitignored location.

#### Scenario: Pulling reference data

- **WHEN** the developer runs the pull
- **THEN** the reference collections are written to the local snapshot with their document ids
- **AND** no production document is created, changed or deleted
- **AND** no personal or account collection appears in the snapshot

### Requirement: Local emulator data persists between runs

Emulator data written during local development (seeded data, sync results, uploads) MUST survive a dev-server restart until the developer resets it.

#### Scenario: Restarting the dev server

- **GIVEN** the developer ran the economics sync locally
- **WHEN** they stop and restart the default dev command
- **THEN** the synced economics data is still present
