# Platform Compatibility

`@noobot/platform-compatibility` is the authoritative boundary for operating-system facts and host primitives shared by Noobot.

It owns platform identity, host shell selection, transient file-system error classification, restricted child-process environments, process-group behavior, executable lookup, localized command output decoding, host dependency executable resolution, and process-tree termination.

Domain packages retain their own semantics:

- `path-resolver` owns path views, normalization, containment, and authorization.
- `execution-isolation-protocol` owns execution classes and execution views.
- Native Script owns capability and task-local resource protocols.
- Desktop dependency management owns installation and discovery; it publishes resolved executable paths through the declared environment contract.

Callers must pass explicit platform context in tests. They must not reproduce platform aliases, error-code tables, executable defaults, or process termination branches.

`terminateProcessTree(pid, { graceMs, settleMs, controlTimeoutMs })` owns termination and exit confirmation. All three budgets are explicit: `graceMs` allows graceful POSIX exit, `settleMs` bounds waiting after forced termination, and `controlTimeoutMs` bounds each control command independently. POSIX callers launch detached process groups; completion requires no live group members, including descendants whose leader has exited. An `EPERM` signal or probe requires a fresh `ps` group/state snapshot: only an absent group or exclusively zombie members confirms exit. Live members preserve the permission error; query and parsing errors propagate. Zombies have already exited and must be reaped by their parent. Windows enumerates `Win32_Process` ancestry, validates PID and creation time before terminating each member, and confirms removal with a fresh snapshot. The exit-confirmation deadline starts after the first termination command completes and is never renewed. A snapshot already started may complete after that deadline; its command budget is never shortened by the exit-wait budget. A failed termination is successful only if a fresh identity query proves that the target exited or its PID was reused. Failed Windows cleanup retains discovered identities for retry. Snapshot and termination errors propagate. `createProcessTreeTerminator` shares concurrent calls, retains the latest operation for `wait()`, and permits an explicit retry after failure. A failed spawn without a PID has no process tree to terminate.

`resolveLocalSocketPath(name, { platform })` owns local IPC addresses. Names contain at most 90 ASCII letters, digits or hyphens. Windows uses named pipes; POSIX uses `/tmp` so variable temporary directory depth cannot exceed the Unix socket address limit. Callers own unique endpoint names and listener lifecycle; listen failures propagate without deleting an existing endpoint.

`syncDirectory({ directory, open, platform })` owns directory durability barriers and handle cleanup. Callers use the same operation on every platform and inject their file-open primitive. It returns `true` after synchronizing and closing a directory, or `false` on Windows where Node.js directory fsync is unavailable. Open, sync, and close failures propagate; simultaneous sync and close failures are aggregated. File contents must still be flushed by callers on every platform. Linux and macOS retain directory synchronization; Windows does not provide the same directory-entry durability guarantee across power loss.
