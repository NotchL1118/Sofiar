# A Session is a linear fresh start on the one Timeline, not a branch

Long working contexts carry inertia: dozens of the companion's own past replies outweigh a rewritten persona, and Compaction keeps recent verbatim history plus a summary, so it cannot clear that inertia. We added the Session: the Owner explicitly starts afresh (`/new` on any Channel, or `sofia.newSession()` from an Extension), the kernel appends a `session` entry and a full system checkpoint, and context rebuild starts from whichever is later, the latest `session` or the latest `compaction`. The new Session carries nothing from before: no summary, no recent tail, no hook to flush memory first. Continuity across Sessions (memory, handoff notes, search over past Sessions) is left to Extensions, which can still read the whole Timeline. This keeps the kernel minimal.

## Considered Options

- **Multiple coexisting sessions (a list to switch between, or one per Room).** Rejected: it breaks ADR-0001 (one mind, one Timeline). It cannot place heartbeat and group Signals into a branch, and it means scoping the Queue, Run and storage per session.
- **A "hard" manual Compaction that keeps no recent tail.** Rejected: it still carries a summary forward, and it overloads Compaction, whose job is fitting the window, not forgetting.

## Consequences

- A Session is global: `/new` from the desktop also clears what she was following in Telegram groups. Only the Owner can start one, and the kernel never starts one on its own.
- The kernel does not tell the companion that a Session began (no Notice). Extensions may add that later.
- A requested Session waits for the current Run to end, like a requested Compaction, and supersedes a pending Compaction. While it is pending, new Signals are queued instead of being steered into the old Run, so they land after the boundary.
