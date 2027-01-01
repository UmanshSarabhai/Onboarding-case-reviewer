# 0001: Use LangGraph.js for workflow orchestration

**Status:** Accepted

## Context

The review workflow has three independent analysis agents, a dependent Recommendation Agent, a deterministic policy gate, and a human-review pause. We considered LangGraph.js against a small custom TypeScript state machine.

## Decision

Use LangGraph.js. The workflow is a `StateGraph` with:

- one node per agent; the Document, Identity, and Risk nodes fan out from a prepare node and join at an aggregate node
- a separate state key per agent so parallel branches never replace a shared object
- conditional edges for routing after aggregation and after the policy gate
- `interrupt()` for the human-review pause, resumed with `Command({ resume })`

Agents stay plain modules behind the `Agent<Input, Output>` interface. Only graph nodes call them; agents never import LangGraph.

## Consequences

- We get parallel branches, joins, and durable interrupts without writing them ourselves.
- We must keep LangGraph's checkpoint consistent with our Postgres records (see 0002).
- A resumed graph can re-run a node, so nodes must be idempotent (see 0002).
- Graph topology changes can break resuming old checkpoints; paused executions from an older graph version must be handled explicitly.

## Alternatives

A custom state machine would give one source of truth and less library surface, but we would build and test parallel joins and durable pause/resume ourselves.
