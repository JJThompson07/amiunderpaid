## ADDED Requirements

### Requirement: Branded billing emails from BenchmarkMyRole

Every billing email to an API customer MUST be sent through Resend from `billing@benchmarkmyrole.com`, rendered with the shared branded email template's `benchmarkmyrole` brand, and include a plaintext part with the same content. It MUST go to the email address of the account's Firebase user (`metadata.uid`), or to the Stripe invoice's `customer_email` when that user has no email address. With neither, nothing SHALL be sent and the event SHALL still be acknowledged. Emails MUST NOT contain API keys, internal identifiers other than the Stripe invoice number, or provider names other than Stripe's hosted invoice link.

#### Scenario: Recipient

- **WHEN** a receipt is sent for an invoice whose subscription metadata has `uid` `u1`
- **THEN** it goes to `u1`'s Firebase email address from `billing@benchmarkmyrole.com`, with the BenchmarkMyRole logo and orange accent

### Requirement: A receipt for each paid API invoice

When Stripe reports `invoice.paid` for an invoice whose subscription metadata has `product: bmr_api`, the customer SHALL get a receipt if the amount paid is above zero and the invoice wasn't made by a plan level change (`billing_reason` `subscription_update`). The receipt MUST state the amount paid, the date paid, the invoice number, and each line of the invoice that isn't £0, and MUST link to Stripe's hosted invoice.

#### Scenario: Renewal with a deferred minimum and overage

- **WHEN** the invoice on 1 January charges £5 for January on Hobby 5k, £1 for December's minimum and £1.20 for December's 1,200 overage requests
- **THEN** the receipt lists those three lines and a total of £7.20, and links to the hosted invoice

#### Scenario: Unused overage line

- **WHEN** a renewal invoice has a "0 × BenchmarkMyRole API overage" line of £0
- **THEN** the receipt leaves that line out

#### Scenario: Final invoice after cancelling

- **WHEN** a cancelled plan's final invoice bills only the last month's overage
- **THEN** the customer gets a receipt for it

#### Scenario: Nothing to pay

- **WHEN** an API invoice is paid with an amount of £0
- **THEN** no receipt is sent

### Requirement: An email when an API payment fails

When Stripe reports `invoice.payment_failed` for an API invoice that wasn't made by a plan level change, the customer SHALL get an email stating the amount due and either the date of the next payment attempt or, when Stripe won't try again, that this was the last automatic attempt and paying the invoice keeps the plan. What Stripe then does to the subscription is its dunning setting, so the email MUST NOT promise either outcome. It MUST link to Stripe's hosted invoice, where the payment can be made.

#### Scenario: Renewal declined

- **WHEN** the renewal on 1 February for £5 is declined and Stripe will retry on 2 February
- **THEN** the email says £5 is due, that payment will be tried again on 2 February, and links to the hosted invoice to pay

#### Scenario: Declined upgrade

- **WHEN** an upgrade's payment is declined, so the level change is refused and the dashboard already says so
- **THEN** no payment-failed email is sent

### Requirement: A confirmation for each plan level change

When an API subscription's level changes (a `customer.subscription.updated` event whose base item moved from `fromPlan` to `plan`), the customer SHALL get one email naming the old and new levels, this month's included requests after the change, and what was charged or credited:

- an upgrade charged at once: the amount and a link to its invoice;
- an upgrade under the £1 minimum: that £1 will be added to the invoice on the 1st;
- a downgrade: the credit, taken off the next invoice.

An upgrade charged at once MUST NOT also get a receipt.

#### Scenario: Upgrade charged at once

- **WHEN** a `hobby_5k` account moves to `hobby_15k` at 00:00 UTC on 16 December and is charged £2.58
- **THEN** one email confirms Hobby 15k, says £2.58 was charged with a link to that invoice, and says December now includes 10,160 requests, and no receipt is sent for that invoice

#### Scenario: Upgrade under the minimum

- **WHEN** a `hobby_15k` account moves to `hobby_30k` on 30 December, when the difference would be 32p
- **THEN** the email says £1 will be added to the invoice on 1 January

#### Scenario: Downgrade

- **WHEN** a `hobby_15k` account moves to `hobby_5k` at 00:00 UTC on 16 December
- **THEN** the email says £2.58 will be taken off the next invoice and December now includes 9,840 requests

#### Scenario: Renewal

- **WHEN** a subscription renews on the 1st without changing level
- **THEN** no plan change email is sent

### Requirement: Each billing email is sent exactly once

Each email MUST be identified by its kind and the Stripe object it's about (the invoice, or the level change's event), recorded in the `api_billing_emails` collection once sent, and sent with that identity as Resend's idempotency key. A redelivered event MUST NOT send it again. When sending fails, the webhook MUST answer with an opaque 503, so that Stripe redelivers the event and the email is retried; the billing state the event already applied MUST NOT be applied twice. The `api_billing_emails` collection MUST NOT be readable or writable by clients.

#### Scenario: Stripe redelivers an event

- **WHEN** Stripe sends the same `invoice.paid` event twice
- **THEN** the customer gets one receipt

#### Scenario: Resend is unavailable

- **WHEN** sending a receipt fails
- **THEN** the webhook answers 503, and the receipt is sent when Stripe redelivers the event
