## Purpose

Provide a robust `admin-actions.vue` control panel, featuring modular action cards and a unified visual logging console for monitoring server tasks in real-time.

## Requirements

### Requirement: Unified Admin Actions Layout

The system SHALL provide a dedicated page (`/admin/admin-actions`) to house manual administrative triggers and display per-source synchronization health. For the "Sync Industry Trends" card, the page MUST display the last successful sync timestamp, latest published month, and last error independently for each official data source (`UK — ONS AWE` and `US — BLS CES`).

#### Scenario: Admin views the actions page

- **WHEN** an authenticated admin navigates to `/admin/admin-actions`
- **THEN** they see distinct action cards including "Cache Cleanup" and "Sync Industry Trends"
- **AND** the "Sync Industry Trends" card displays the last successful sync time, latest month, and last error (if any) separately for `UK (ONS AWE)` and `US (BLS CES)`.

### Requirement: Visual Action Logger

The system SHALL provide a visual terminal/console UI that displays sequential logs of actions being executed.

#### Scenario: Admin executes an action

- **WHEN** an admin clicks an action button
- **THEN** the system disables the button to prevent duplicate submissions.
- **AND** the system appends a timestamped informational log message to the visual console (e.g., `[10:00:00] Starting Cache Cleanup...`).
- **AND** upon completion or failure, the system appends the final result/error message to the console.
- **AND** the console automatically scrolls to the bottom to display the latest entry.
