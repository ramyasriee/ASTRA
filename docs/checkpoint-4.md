# Checkpoint 4: Exception Resolution

## Status and scope

Checkpoint 3 is present in local `main` at `10e9fdc` (`feat: add evidence-based supplier scorecards`). The separate `main` worktree contains unrelated unresolved merge work and is not included or modified. This branch, `cp4/exception-resolution`, starts directly from that commit.

No Checkpoint 4 brief exists in the repository, its branches, or its GitHub issues. The following is therefore an explicitly chosen product scope, not a recovered challenge requirement: close the operational loop after detection and supplier analysis by giving operators a persistent exception-resolution workflow.

## Decisions

- **One case per operational subject:** a shipment, supplier, or hub-SKU inventory lane. A silent shipment does not also create a second delayed-shipment case.
- **Evidence remains live:** cases are derived from existing shipments, supplier disruption state, and inventory forecasts. Reading cases records only additive first-seen, evidence-change, and signal-clear observations. It never dispatches restocks, changes supplier choices, or alters inventory.
- **Decisions persist:** an additive `exception_cases` table stores workflow state, owner, and version. An append-only `exception_activities` table records decisions and notes. Case IDs are deterministic so revisiting a live issue preserves its workflow.
- **Operator workflow:** `open -> in_progress -> resolved`; resolved cases can reopen. Resolution and reopening require a note. Starting work can assign an owner. No user authentication or invented person identities are added.
- **Concurrent edits are protected:** updates require the current case version. A stale update returns `409` rather than overwriting another operator's decision.
- **Resolution is distinct from signal health:** the response exposes both workflow status and whether the underlying signal remains active. Manually resolving a case never marks a shipment delivered, a supplier available, or stock healthy.
- **History remains available:** resolved cases and notes remain queryable after the live signal clears. Default views prioritize active, unresolved work.
- **Actions reuse existing workflows:** shipment cases link to the existing dispatch drawer; stock cases link to existing inventory/restock controls. CP4 does not duplicate those mutations.
- **Polling stays off the frequent WebSocket path:** the exception workspace refreshes on entry and every 30 seconds, like the supplier scorecards.

## API

- `GET /api/exceptions?include_resolved=false&status=&severity=&kind=`
- `PATCH /api/exceptions/{exception_id}` with `expected_version`, optional `status`, `assignee`, and `note`

Response cases include current evidence, source links, workflow state, and chronological activity. Validation failures return `422`; unknown cases return `404`; stale versions return `409`.

## Implementation checklist

1. Add the additive persistence models and typed API contracts.
2. Build the read-only exception evidence aggregation and deterministic priority ordering.
3. Add validated, versioned case updates and append-only activity.
4. Add backend HTTP tests for derivation, deduplication, persistence, validation, history, and concurrency.
5. Add the lazy-loaded exception workspace, API client types, and navigation.
6. Add frontend interaction tests and run backend tests, frontend tests, typecheck, and production build.

## Design

Retain the established PaperTrail palette, typography, spacing, and control styles. Use a two-pane triage layout: a filterable, severity-ordered queue on the left and a readable evidence/decision record on the right. On narrow screens, the queue and selected case stack. Status is conveyed with both text and color. Forms have visible labels and keyboard focus; activity uses chronological text rather than decorative visualization.
