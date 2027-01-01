# 11: Case management

**What to build:** The user can create a synthetic case manually, add supporting document metadata and extracted text, edit case information before starting a review, and view a case's previous executions with their outcomes. Full OCR is out of scope; documents are synthetic metadata and extracted text.

**Blocked by:** 02

**Status:** resolved

- [x] `POST /api/cases` and `PATCH /api/cases/:caseId` validate input with the shared Zod schemas and reject invalid payloads (tested)
- [x] The UI has forms to create and edit a case and its document metadata
- [x] A case page lists its previous executions with status and outcome
- [x] Editing a case never changes the snapshot used by an existing execution (tested)

## Comments

Notes from ticket 11 (implemented):

- **Contracts** (`case.schema.ts`): `DocumentInputSchema` (`DocumentSchema` without `id` and `caseId`), `CreateCaseRequestSchema`, and `UpdateCaseRequestSchema`. Both requests reuse the existing section schemas, so a case created or edited through the API has every field the three analysis agents' input builders read. Both are `strictObject`s at the top level, so a misspelt section name (for example `customerprofile`) gets a 400 instead of being dropped. Nested objects keep Zod's default of stripping unknown keys. `workflow.schema.ts` gained `CaseExecutionSchema` and `CaseExecutionListResponseSchema`.
- **`POST /api/cases`**: the body has every section plus `documents` (which may be `[]`). The server assigns the ID and a reference `SYN-M-<8 hex>` (random; `cases.reference` is UNIQUE, so a collision would be a 500, which is very unlikely). The case and its documents are inserted in one transaction. Returns 201 with the `CaseDetail`. An invalid body gets 400 with `z.prettifyError` text that names each failing path (for example `→ at customerProfile.dateOfBirth`).
- **`PATCH /api/cases/:caseId` semantics: section replace, not deep merge.** Each top-level section present replaces that section whole and is validated by its full schema; absent sections are untouched. An empty body gets 400 (`Provide at least one section to update`). `reference` cannot be changed. `documents`, when present, replaces the document list: an entry with an `id` updates that document in place (so its ID stays stable), an entry without one is inserted, and the case's documents left out are deleted. An `id` that does not belong to this case gets 400 (`Every document id must belong to this case…`) and nothing is written. The whole update, including `updated_at = now()`, runs in one transaction after `SELECT … FOR UPDATE` on the case. Returns 200 with the updated `CaseDetail`; 404 for an unknown case.
- **Editing is allowed at any time**, including while a review is running or waiting, because each execution reads only its own `case_snapshot`. The edit form says reviews already started keep the case as it was.
- **Documents are metadata only:** type, `fileReference` (free text such as `synthetic://…`; no file is stored or uploaded), extraction status, optional issue and expiry dates, and `extractedFields`. I treated `extractedFields` as the "extracted text", because that is what the agents read. I did not add a free-text field that no agent would use. In the form, extracted fields are a textarea with one `name: value` per line.
- **`GET /api/cases/:caseId/executions`**: the case's executions, newest first, as `{ id, autonomyMode, status, recommendation, reviewAction, startedAt, completedAt }`. `recommendation` is the accepted `decisions.recommendation` (null when none was accepted), and `reviewAction` is the `approval_events.action` (null without a human decision). It returns 404 for an unknown case and 400 for a malformed ID.
- **Tests** (`test/cases.test.ts`, 8 new tests):
  - Create: the stored case round-trips and appears in the list.
  - Invalid creates (7 payloads: a missing section, a bad date, a bad email, a negative income, an unknown document type, a non-string extracted field, a misspelt section) each get 400 naming the field, and nothing is stored.
  - PATCH replaces only the sections sent, and `updatedAt` advances.
  - PATCH edits, removes, and adds documents by replacing the list.
  - Invalid PATCHes (an empty body, a bad date, an incomplete section, `reference`, a malformed document ID, another case's document ID) each get 400, and the case is unchanged.
  - 404 and 400 cases for PATCH and for the execution list.
  - A manually created clean case reviewed end to end. Via HTTP in `human_review_on_exception` it reaches `completed`, with all four runs completed. A second review, in approval mode and rejected by the reviewer, gives a list with both executions, newest first, with their outcomes.
  - The existing list test now compares only the seeded cases, because tests in this file create cases in the shared schema.
  - The ticket-03 immutability test in `executions.test.ts` now edits SYN-0002 through `PATCH`: it changes the name, edits the existing document's file reference in place, and adds a document. It then checks that the running execution's snapshot and findings are unchanged.
- **Web:** a "New case" button on the case list opens `CaseForm` (`features/cases/CaseForm.tsx`), and an "Edit case" button on the case page opens the same form pre-filled. It sends every section with PATCH, which is valid under section-replace semantics. The form adds, edits, and removes documents. It shows a yellow "Enter synthetic data only…" warning and shows the API's error text when the API rejects a save. Empty optional inputs are sent as absent, not `""`. The case page has a "Previous reviews" table; the start time links to the execution view. Navigation is still component state in `App.tsx`, which gained a `creatingCase` flag. Typechecked and built, but not opened in a browser.
- **Live run (real DB, 2027-01-01, stub recommendation, API started and stopped):** no migration. An invalid `POST` got 400 listing the missing sections. `POST` created `SYN-M-0DB23976` with one `national_id` document. A `PATCH` changed `address.line1` and added a `proof_of_address` document, keeping the first document by ID. A `human_review_on_exception` review then completed: four runs completed, no findings, `approve`, and `eligible_for_automatic_progression`. A second `PATCH` renamed the applicant. An approval-mode review then found `NAME_MISMATCH` (against both documents) and paused; it was closed with `request_more_information`. The first execution's findings were still `[]`. `GET /api/cases/:id/executions` listed both, newest first, with status, recommendation, and reviewer action. `SYN-M-0DB23976` stays on the real DB as a manually created demo case.
- **Ticket 12:**
  - Seeding is unchanged. The `SYN-M-` prefix marks manually created cases, so `SYN-NNNN` seed references never collide with them.
  - For a "manually created case" demo, reuse `newCaseRequest` in `test/cases.test.ts`.
  - Manually created cases sort after the seeds in the list (`ORDER BY reference`).
  - Any new test that asserts the whole `/api/cases` list must filter to known IDs, because tests create cases in the shared schema.
- **Not done here:**
  - No delete-case endpoint.
  - No case `status` column.
  - No optimistic concurrency on edits: the last write wins, which the row lock makes safe but does not detect.
  - No file upload or OCR.
  - Documents inserted in one transaction share `created_at`, so their display order among themselves follows their IDs.
