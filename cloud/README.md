# SweetDream 1.0 · Cloud Record Service

This record service is based on the Sites v1 record service. It stores an account's studies, notes, links, and checkpoints. It neither calls a model nor schedules research. The local Codex runtime can run without it. The [ChatGPT integration template](plugin/README.md) connects a conversation to this service once configured. No live database, account identifier, or site binding is included.

## Test offline

Run `npm test` with Node.js 24 for its SQLite module. No third-party runtime dependencies are needed. The suite uses in-memory SQLite, synthetic records, and a mock D1 interface. It does not connect to a model, a private site, or a live database. Validate D1 and the host separately before deployment.

## Before deploying it yourself

- Use a new private D1 project for testing. Apply the two SQL migrations in order. **Do not replay 0000 blindly in production.** For an existing 0.4.0 D1 database, back up and rehearse before applying only 0001. The offline migration test checks that existing rows remain intact. This repository does not deploy anything automatically.
- Import `createWorker` from `worker/index.mjs`. Supply your implementation of `authenticate(request, env)`. Return a stable, opaque user or account identity after verification, or `null` otherwise. Bind D1 as `DB`.
- **Without a trusted verifier, all data tools deny access.** The original host used a Sites gateway to supply identity. An arbitrary header from an Internet client is not evidence of identity. Configure and verify the real authentication and ingress boundary before accepting requests to private data.
- Keep the database apart from the source distribution. Questions, note bodies, checkpoints, and replay receipts are private data. A receipt can contain response metadata, a question, or a checkpoint. The operator sets backup and retention policy. Do not retain user secrets or log note bodies or run identifiers.

## Compatibility

- The six `dream_*` tools keep their original purposes and fields. Taking over a study invalidates the prior `run`. Cross-study notes keep the original list of `refs`. If the schema supports it, request `includeLinks: true` to also receive readable `{study, note}` links. The service returns links only within the same owner.
- Legacy clients keep an integer `cursor` and integer-or-null `next`. This preserves OFFSET behavior, which can repeat or miss records between pages if there are concurrent writes. New clients must first check for both `cursorVersion` and `pageToken`. Send `cursorVersion: 1` with every page and pass `next` unchanged as `pageToken` on later pages. Do not mix the two modes. Notes page along immutable sequence numbers. A change to the study list invalidates the older list token and requires starting on page one.
- A client that retries a write should supply a unique `operation` ID (a UUID or an equivalent stable identifier). Retry only with the same ID and arguments. Give every intentional new operation a new ID, even when the content is identical. Leaving it out preserves the original single-write semantics. No new application-level length limits were added for questions, notes, checkpoints, or references; platform limits still apply. Only the owner can replay a receipt. Replaying an old run's receipt does not grant renewed write access.
- Both the existing `server/discover` and legacy `initialize` handshakes are covered offline. Other live MCP hosts are not verified.

## Provenance and terms

The technical base is Sites v1, service version 0.4.0. This version preserves the first migration and includes a separate migration and Worker entry point. It excludes the generic Vinext template, unused UI, sample apps, private binding identifiers, and deployment scripts. See [provenance](provenance/) and [third-party notices](THIRD_PARTY_NOTICES.md).

The source is publicly viewable. No first-party license has been selected; public visibility does not grant additional permissions to use, modify, or redistribute it. Third-party materials follow their included terms. This service is not published to npm and does not claim production acceptance.
