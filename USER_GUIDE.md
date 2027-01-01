# User guide

This guide walks through the Onboarding Case Reviewer in the browser: finding a case, creating one, running an agent
review, and recording a human decision. Every screenshot was taken from a real run of the app against the NVIDIA
`nemotron-3.5-lightning-30b-a3b` model.

> Everything in this app is synthetic. No real applicant data is used, and no decision opens or refuses an account.

## Before you start

Start the API and the web app as described in [Setup and run](README.md#setup-and-run), then open
<http://localhost:5173>.

- `npm run dev:api` serves the API on port 3001.
- `npm run dev:web` serves the web app on port 5173.

Without `LLM_*` variables in `.env.local`, the Recommendation Agent uses a deterministic stub instead of a model. Every
step below works the same way; only the recommendation text differs.

## 1. Browse the cases

The **Cases** page lists every onboarding case. The ten `SYN-00xx` cases are seeded demo scenarios; cases you create
get a `SYN-M-…` reference.

![Case list](docs/user-guide/01-case-list.png)

Type in the search box to filter by reference, applicant name, or demo scenario.

![Searching the case list](docs/user-guide/02-case-search.png)

## 2. Open a case

Select a reference to open the case. The **Overview** tab shows the application: customer profile, identity, address,
employment, and risk indicators.

![Case overview](docs/user-guide/03-case-overview.png)

The **Documents** tab shows each supporting document with its dates and the fields extracted from it. The agents
compare these fields with the application.

![Case documents](docs/user-guide/04-case-documents.png)

## 3. Create a new case

Select **New case** in the sidebar or on the Cases page, then fill in the form:

1. **Customer profile, identity, address, and employment:** the application as the applicant submitted it.
2. **Risk indicators:** tick any screening flags that apply.
3. **Supporting documents:** select **Add document** for each one. A clean case needs a passport (or other identity
   document) and a proof of address. Enter extracted fields one per line as `name: value`, for example
   `fullName: Synthetic Applicant Guide`.

In this example the passport's extracted date of birth (`1988-02-03`) deliberately differs from the application
(`1988-02-13`), so the review has something to find.

![New case form](docs/user-guide/05-new-case-form.png)

Select **Create case**. If a field is invalid, the form shows the error next to it; otherwise the new case opens.

![New case created](docs/user-guide/06-new-case-created.png)

To change a case later, select **Edit case**. Reviews that have already started are not affected: each review works
on a snapshot of the case taken when it started.

![Editing a case](docs/user-guide/14-edit-case.png)

## 4. Start a review

At the top right of a case, choose an autonomy mode and select **Start review**:

| Autonomy mode | What happens |
| --- | --- |
| **Human approval required** | Every review stops for a person to decide. |
| **Human review only on exception** | A review continues without a person only when the recommendation is `approve` and the policy finds no exception. Anything else still stops for a person. |

The review page opens straight away and updates live. The pipeline shows each step as it runs: the snapshot is taken,
the three analysis agents run side by side, and then the Recommendation Agent writes its proposal.

![Review running](docs/user-guide/07-review-running.png)

## 5. Read the results

When the agents finish, a review that needs a person shows **Waiting for review**. The page shows:

- **Recommendation:** the proposed outcome (`approve`, `reject`, or `manual_review`), the rationale, unresolved issues,
  and the findings it relied on. It is only a proposal.
- **Policy evaluation:** whether a person must decide, and the reason codes. Here a person is required for three
  reasons: the chosen mode, a high-severity identity mismatch, and a recommendation that is not `approve`.
- **Findings:** what each analysis agent reported, with the evidence it points at.
- **Execution trace:** every recorded event, in order, with times.

![Review waiting for a decision](docs/user-guide/08-review-waiting.png)

Select any step in the pipeline to open its details: status, duration, token usage, versions, the model used, and
every attempt, including failed ones that were retried.

![Step details](docs/user-guide/09-step-drawer.png)

## 6. Record the human decision

In the **Human review** panel:

1. Choose a decision: **Approve**, **Reject**, or **Request more information**.
2. Enter a **Reviewer ID**. There is no sign-in in this prototype, so this is free text.
3. Add comments explaining the decision.
4. Select **Record decision**.

![Recording a decision](docs/user-guide/10-record-decision.png)

The review finishes as **Completed with manual review**, and the panel shows the recorded decision. A decision can be
recorded only once; it is a synthetic record and calls no banking system.

![Decision recorded](docs/user-guide/11-decision-recorded.png)

## 7. See a case's review history

The case's **Reviews** tab lists every review of that case, with its status, mode, recommendation, and decision. Select
a start time to reopen that review.

![Review history](docs/user-guide/12-case-reviews.png)

## 8. Automatic progression for a clean case

Run the clean case **SYN-0001** with **Human review only on exception**. All three agents report no findings, the
model recommends `approve`, and the policy finds no exception, so the review completes without a person. Human review
shows as **Skipped**, and the outcome is **Eligible for automatic progression**, which is a synthetic label only.

![Automatic progression](docs/user-guide/13-automatic-progression.png)

## Review statuses

| Status | Meaning |
| --- | --- |
| Running | The agents are working. |
| Waiting for review | A person must record a decision. |
| Completed | Finished without a person (automatic progression). |
| Completed with manual review | Finished after a person recorded a decision. |
| Interrupted | The API restarted while the review was running. Start a new review. |

If an agent fails or the model times out after its retries, the review does not stop: it goes to a person with the
reason code `REQUIRED_AGENT_FAILED`, and the failed attempts are kept in the step details.

## Try the other demo scenarios

The seeded cases `SYN-0002` to `SYN-0010` cover a missing document, several exceptions at once, identity and address
mismatches, risk indicators, ambiguous evidence, a model timeout, an invalid model reply, and conflicting documents. See
[Demo scenarios](README.md#demo-scenarios) for what each one should produce.
