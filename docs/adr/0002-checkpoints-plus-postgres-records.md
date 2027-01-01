# 0002: LangGraph checkpoints for graph position, Postgres records as the audit truth

**Status:** Accepted

## Context

LangGraph keeps its own checkpoints, and we keep relational records (executions, agent runs, findings, events, decisions, approvals). Two stores can disagree.

## Decision

Each store owns a different thing:

- **Postgres records own what happened.** The UI, the API, restart detection, and the audit trail read only these tables. Status, agent attempts, findings, events, decisions, and approvals live here.
- **The LangGraph Postgres checkpointer (`@langchain/langgraph-checkpoint-postgres`) owns where the graph is.** It exists to resume a graph paused at human review. The thread ID is the `executionId`.

Rules:

1. Checkpoint state stays small: statuses and IDs. Agent outputs and findings live in Postgres and are referenced by ID.
2. A node writes its result and matching event to Postgres in one transaction before returning its state update.
3. Before invoking an agent, a node checks Postgres for an existing valid result for that execution and agent, and reuses it. This makes re-run nodes idempotent.
4. If the stores disagree, Postgres wins.
5. The checkpointer's `setup()` runs as part of migrations, using the unpooled connection.

## Consequences

- A re-run node never duplicates an agent result or event.
- We accept at-least-once model calls: a crash between the model returning and the transaction committing can repeat a call.
