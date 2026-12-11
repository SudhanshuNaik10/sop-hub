# Decisions

Each entry: options, choice, why, and what would change it.

## Requirements that pull against each other

### 1. "Delete SOPs" vs "keep acknowledgements for 7 years"
- **Options:** hard delete; hard delete but copy evidence elsewhere; soft delete.
- **Chose:** soft delete. The SOP leaves every list and search. Versions, acknowledgements and audit stay, and
  admins can download the evidence from the "Deleted" tab. The database refuses a real delete.
- **Why:** an acknowledgement is worthless without the text that was acknowledged.
- **Change if:** legal requires destruction after 7 years. Then add a separate, privileged purge job.

### 2. "Versions never change" vs "fixing a typo should not need re-acknowledgement"
- **Options:** edit the version in place; every publish resets; let the admin choose at publish time.
- **Chose:** every edit is a new version. When publishing, the admin picks "acknowledge again" or "minor
  correction". A minor correction needs a written reason, which goes to the audit trail. The first publication
  always requires acknowledgement.
- **How:** `sops.required_version_no` is the oldest version whose acknowledgement still counts.
- **Why:** only a person can judge whether a change alters meaning. Choosing at publish time covers all drafts
  since the last publication, so a large change cannot hide behind a later typo fix.
- **Risk:** an admin could mislabel a real change. The reason, name and both texts are recorded.
- **Change if:** HR wants a second admin to approve minor corrections.

### 3. "Exactly one reminder" vs unreliable email
- **Options:** send then record (can send twice); record then send (can lose one).
- **Chose:** claim a row (unique per user, SOP and required version), send, mark sent. If the mail server
  rejects it, the claim is released and retried.
- **Limit:** if the process dies between claiming and sending, that reminder is not sent. SMTP cannot give true
  exactly-once, and a missed reminder is better than repeated ones. Such rows have `sent_at IS NULL`.
- **Change if:** the email provider supports idempotency keys; then unsent claims can be retried safely.

### 4. "Available for 7 years" vs "deploy to a free host"
- A free tier gives no retention guarantee. The app never deletes evidence, but production needs a paid database
  with point-in-time recovery, monthly exports to write-once storage, and a tested restore.

### 5. Permanent evidence vs privacy requests (UK staff, UK GDPR)
- Acknowledgements keep name and email as signed. Retention for legal claims is normally a valid ground to
  refuse erasure, but legal must confirm this. **Change if:** they say otherwise; then pseudonymise after leaving.

## The open questions

### Compliance % denominator
- **Options:** employees at publish time; everyone ever employed; current employees.
- **Chose:** people with an active Employee role in that company now. Joiners count at once, leavers drop out,
  and admins are not counted.
- **Why:** the report answers "who do we still need to chase today?". Past evidence is still exportable.
- **Effect:** the percentage can fall when people join.
- **Change if:** auditors need "compliance as of a date". The data (joined_at, left_at) already allows it.

### What "7 days" means
- **Options:** calendar days in the employee's time zone; working days; exactly 168 hours.
- **Chose:** 168 hours from the later of publication or joining. The reminder is delivered on a weekday within
  the shift's working window (India 09:00–19:00 Asia/Kolkata, UK 09:00–18:00 Europe/London).
- **Why:** both shifts get the same time to act, and summer time cannot change the deadline.
- **Assumption:** "UK shift" is modelled on London clock time. Public holidays are ignored.
- **Change if:** policy is written in working days, or UK-shift staff in India need IST-based windows.

## Architecture

### PostgreSQL, plain SQL
- **Options:** MongoDB; PostgreSQL with an ORM; PostgreSQL with SQL.
- **Chose:** SQL through `pg`. Foreign keys, triggers, row locks, full-text search and the report query are
  the core of this app, and an ORM would hide them. **Change if:** the schema grows enough that typed
  queries are worth more than that control.

### Company isolation
- **Options:** checks in each route; PostgreSQL row-level security; one gate in the service layer.
- **Chose:** every service starts with `requireRole`, and every query also filters by `company_id`. Foreign keys
  stop a version pointing at another company's SOP. Another company's ID gives 404, not 403.
  A test runs every company route as an outsider.
- **Change if:** more code starts querying the database directly; then add row-level security as a second wall.

### Concurrent edits
- **Options:** last write wins; edit locks; optimistic version check.
- **Chose:** the editor sends the version it started from; the SOP row is locked and compared. A stale save
  gets 409 naming who saved. Publishing checks the same, so nobody publishes text they have not seen.
- **Why:** locks get stuck when a browser is closed.

### Immutability and audit
- The app connects as `sop_app`, which has no UPDATE or DELETE on versions, publications, files,
  acknowledgements or audit events. Triggers also reject changes by the owner.
- Audit rows are written in the same transaction as the action.
- **Limit:** a database superuser can disable triggers. **Change if:** disputes need tamper evidence; then
  chain row hashes and publish the head hash outside the system.

### Files in the database
- **Options:** local disk; object storage with signed URLs; `bytea`.
- **Chose:** `bytea`. There is no public URL to leak, free hosts have no durable disk, and one backup covers all.
- **Change if:** total size reaches tens of GB; move to private object storage.
- PDFs are checked by content (header, end marker, parse) and served as downloads. This is not a virus scan.

### Sessions
- **Options:** JWT; database sessions; a third-party provider.
- **Chose:** random token in an HttpOnly cookie, only its hash stored. Removing a person takes effect on the
  next request. **Change if:** the companies want single sign-on.

### Report paging
- **Options:** OFFSET; keyset on `(first_published_at, id)`.
- **Chose:** keyset. SOPs published while paging go to the end, so nothing repeats or is skipped.
- **Limit:** percentages are live, so page 2 reflects newer data than page 1.

## Not built
- Screens for adding users or ending memberships (done in the database). Needed before real use.
- Password reset and change.
- Rate limiting that works across several instances.

## What breaks first at 100x (5 million employees)
1. **The report:** counting millions of rows per page. Fix: maintained counters, or a summary table refreshed
   in the background, then a read replica.
2. **Reminders:** 500 sequential emails per run. Fix: a job queue, several workers, a bulk email provider.
3. **Acknowledgement table size:** partition by `sop_id` and move old partitions to cheaper storage.
4. **PDFs in the database:** move to object storage.
5. **Connections:** add PgBouncer in front of several app instances.
