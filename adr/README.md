# Architecture Decision Records (ADR)

An Architecture Decision Record (ADR) captures an important architecture decision along with its context and consequences.

## Conventions

- Directory: `adr`
- Naming:
  - Use date-prefixed files: `YYYY-MM-DD-choose-database.md`
  - If the repo already uses slug-only names, keep that: `choose-database.md`
- Status values: `proposed`, `accepted`, `rejected`, `deprecated`, `superseded`

## Workflow

- Create a new ADR as `proposed`.
- Discuss and iterate.
- When the team commits: mark it `accepted` (or `rejected`).
- If replaced later: create a new ADR and mark the old one `superseded` with a link.

## ADRs

- [Adopt architecture decision records](2026-10-19-adopt-architecture-decision-records.md) (accepted, 2026-10-19)
- [Split the system into a Client Adapter Daemon and a Main Server](2026-10-19-split-system-into-client-adapter-daemon-and-main-server.md) (accepted, 2026-10-19)
- [Read Session Log Files incrementally from an Ack-confirmed offset](2026-10-19-read-session-log-files-incrementally-from-acked-offset.md) (superseded, 2026-10-19)
- [Bundle Plugins into the Client Adapter Daemon executable](2026-10-22-bundle-plugins-into-daemon-executable.md) (superseded, 2026-10-22)
- [Implement the Client Adapter Daemon and Plugins in TypeScript](2026-10-22-implement-daemon-and-plugins-in-typescript.md) (accepted, 2026-10-22)
- [Let each Plugin define its read trigger and reading method](2026-10-22-let-plugins-define-read-trigger-and-method.md) (accepted, 2026-10-22)
- [Merge Wire Event and Canonical Event into Session Log Event](2026-10-24-merge-wire-event-and-canonical-event-into-session-log-event.md) (accepted, 2026-10-24)
- [Keep Session Log Events as the source data and derive the activity model](2026-10-28-keep-session-log-events-as-source-and-derive-activity-model.md) (proposed, 2026-10-28)
- [Store Main Server data in SQLite](2026-10-28-store-main-server-data-in-sqlite.md) (proposed, 2026-10-28)
- [Load built Plugins into the Daemon at runtime](2026-10-29-load-built-plugins-into-daemon-at-runtime.md) (proposed, 2026-10-29)
- [Run the Client Adapter Daemon and the Main Server in one Bun process](2026-10-29-run-daemon-and-main-server-in-one-bun-process.md) (accepted, 2026-10-29)
- [Send Session Log Events one record per Transport Unit](2026-10-29-send-session-log-events-one-record-per-transport-unit.md) (accepted, 2026-10-29)
- [Choose the implementation tooling and Visualization stack](2026-10-30-choose-the-implementation-tooling-and-visualization-stack.md) (accepted, 2026-10-30)
- [Advance the Plugin collection position only after the Daemon settles each Transport Unit](2026-12-18-advance-plugin-position-only-after-daemon-settles-units.md) (proposed, 2026-12-18)
- [Send each user text part of a Turn as its own user_message](2026-12-18-send-each-user-text-part-as-user-message.md) (proposed, 2026-12-18)
- [Close an unfinished step on the next record as an assistant_message without turn_interrupted](2026-12-18-close-unfinished-step-on-next-record.md) (proposed, 2026-12-18)
- [Defer a step that ends with reason error until its message error arrives](2026-12-18-defer-error-step-until-message-error.md) (proposed, 2026-12-18)
- [Mark a step closed without an end marker as unfinished so it is not a final response](2026-12-18-mark-unfinished-step-as-not-final.md) (proposed, 2026-12-18)
- [Keep the usage of an error step and count Token Usage in the reconciliation](2026-12-18-keep-usage-of-error-step-and-count-token-usage.md) (proposed, 2026-12-18)
