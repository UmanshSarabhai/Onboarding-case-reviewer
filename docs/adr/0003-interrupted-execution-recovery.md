# 0003: Mark executions interrupted by a restart; keep paused reviews resumable

**Status:** Accepted

## Context

Workflows run inside the API process with no job queue. A restart stops any workflow that is mid-flight.

## Decision

On API startup, before accepting requests:

- Executions in `initialising` or `running` move to a new terminal status, `interrupted`. Their agent runs still in `pending` or `running` are marked `failed` with error code `INTERRUPTED_BY_RESTART`. An `execution_interrupted` event is appended. Nothing is deleted.
- Executions in `waiting_for_review` are left alone. Their checkpoint is in Postgres, so a later review decision resumes the graph normally.
- There is no automatic resume of interrupted executions. The user starts a fresh review, which takes a new case snapshot.

## Consequences

- This is not production-grade crash recovery, and the README says so.
- `interrupted` is added to the workflow status list.
- The history of an interrupted execution stays inspectable.
