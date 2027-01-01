# 01: Decide the orchestration foundations

**What to build:** Three recorded architecture decisions (ADRs) that every later workflow ticket depends on. The brief leaves these open until architecture review:

1. **Orchestration engine:** LangGraph.js (graph state, parallel branches, conditional edges, Postgres checkpointer, interrupts) versus a small custom TypeScript state machine for four bounded agents.
2. **Source of truth:** LangGraph checkpoint, Postgres execution records, or a defined combination. State which transitions must be transactional and which large outputs live in Postgres and are referenced by ID.
3. **Interrupted-execution recovery policy:** With no job queue, workflows run in the API process. Define what happens to executions left in `running` after a restart (mark `interrupted`, resume from checkpoint, or mark `blocked`), and whether a workflow paused for human review must survive a restart.

**Blocked by:** None (can start immediately)

**Status:** resolved

- [x] One ADR per decision, each naming the option chosen, the alternatives, and the consequences
- [x] The recovery policy names the exact terminal or recoverable status an interrupted execution receives
- [x] Any decision that changes later tickets is noted on those tickets under `## Comments`

## Answer

- Orchestration engine: LangGraph.js (`docs/adr/0001-langgraph-orchestration.md`)
- Source of truth: LangGraph checkpoints own graph position; Postgres records own what happened and win on disagreement (`docs/adr/0002-checkpoints-plus-postgres-records.md`)
- Recovery: running executions become `interrupted` on startup; `waiting_for_review` executions stay resumable (`docs/adr/0003-interrupted-execution-recovery.md`)
