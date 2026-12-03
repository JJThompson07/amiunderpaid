## ADDED Requirements

### Requirement: Admin login has no client-side access key

The admin login MUST NOT ask for or check an access key, and no admin secret MAY be part of the public runtime config or any page sent to the browser. Admin access rests on Firebase sign-in plus the server-checked `admin: true` claim.

#### Scenario: Admin signs in

- **WHEN** an admin enters their email and password on `/admin/login`
- **THEN** they are signed in with no access-key field, and admin endpoints accept them because of the admin claim

#### Scenario: Page source holds no admin secret

- **WHEN** any page's HTML or public runtime config is inspected
- **THEN** it contains no admin access key
