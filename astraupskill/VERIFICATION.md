# Verification and limits

Executed command from the staged `ww1` project:

```text
node --experimental-vm-modules --test tests/runtime-review-cycle.test.mjs
```

The initial run passed three tests; the accepted expanded run passes six. The original cases cover successful conditional revocation with one revoke and audit, zero-row conflict with no entitlement or audit writes, and closed-cycle refusal with no repository decision call. The log is [evidence/crud-b05-astra-runtime.log](evidence/crud-b05-astra-runtime.log), and the machine-readable result is [evidence/results.json](evidence/results.json). The test executes the staged production service and repository contract through explicit doubles; it does not connect to Prisma, run Next routes, compile the complete application, or start a real database.

The change therefore verifies service ordering and the intended `updateMany` result contract. It does not verify generated SQL, provider row counts under concurrent transactions, transaction rollback after a real revocation failure, authorization middleware, or client retry behavior. Those are follow-up checks. The repository snapshot in [snapshots/src/repositories/reviewCycleRepository.ts](snapshots/src/repositories/reviewCycleRepository.ts) is the exact canonical pre-change file; the service snapshot records the corresponding baseline. The staged source and test are the reviewable improvement. Any deployment should run the project's normal typecheck and provider-backed tests before release.
The expanded cases execute the actual repository predicate builder, successful certification without revocation and identity-preserving write failure. The real error class executes. The conditional write does not atomically guard the related review cycle remaining OPEN; that pre-read can still become stale. A later transaction failure can roll back an earlier matched update, so update count is not a commit receipt.

## Astra execution evidence

The captured focused production-source suite executed 6 tests: all passed, zero failed and zero skipped. Read the [captured output](evidence/crud-b05-astra-runtime.log) and [exact command and limits](evidence/results.json). Earlier check records remain preserved in the workspace.
