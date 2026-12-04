# base-button Specification

## Purpose

The shared `AmIButton` component must behave as a native button or link, so forms submit and keyboard and screen-reader users can operate it.

## Requirements

### Requirement: AmIButton is a native control

`AmIButton` MUST render a native `<button>` element with the given `type` (default `button`), or a link when given a destination. When disabled, it MUST be disabled natively so it can't be clicked or focused into an action.

#### Scenario: Submit button submits its form

- **WHEN** an `AmIButton` with `type="submit"` inside a form is clicked
- **THEN** the form's submit handler runs exactly once

#### Scenario: Keyboard activation

- **WHEN** a keyboard user tabs to an `AmIButton` and presses Enter or Space
- **THEN** its click action runs

#### Scenario: Link mode

- **WHEN** an `AmIButton` is given a destination
- **THEN** it renders a single link to that destination, with no button nested in a link

### Requirement: Password reset works and refuses bad links

The password-reset page MUST reset the password when Save is clicked. It MUST NOT show the password form when the reset link has no code or the code fails verification.

#### Scenario: Save with a valid link

- **WHEN** a user with a valid reset link enters a new password and clicks Save
- **THEN** the password is reset and the success state shows

#### Scenario: Invalid link

- **WHEN** the reset link is missing its code or the code is expired or invalid
- **THEN** only the error message shows, with no password form
