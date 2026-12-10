# Glance screenshots go into the Timeline as images for the main model to see

A Glance (the companion looking at the Owner's screen) has three sources: an automatic one from the desktop client every 10 minutes (a low-priority internal Signal targeted at `desktop:direct:main`), one the Owner asks for (an Owner room Signal with the screenshot), and one the companion takes herself through `desktop_glance` (a tool result). In every case the screenshot travels as an ordinary image block and is persisted in the Timeline like any other image, and the main model looks at the pixels itself. We chose this because companionship depends on her seeing what the Owner sees, and a text description from a separate model loses most of that. A main model that cannot see images is treated as a configuration problem, not something this feature works around.

## Considered Options

- **A separate, cheaper vision model turns each screenshot into text, and only the text enters the Timeline.** Rejected: the description model becomes the ceiling on what she can notice, and the result reads like a report, not like her having looked.
- **Store raw screenshots outside the Timeline (with a retention setting) and attach them only to the Run that sees them, through the `context` hook.** Rejected: it adds a second store and a cleanup policy for little gain once the first option is ruled out.
- **Gate automatic Glances on whether the screen changed (pixel diff, app or title change).** Rejected for now: a fixed interval is simpler. Glances are skipped only while the screen is locked, the system has been idle for longer than one interval, Do Not Disturb is on, or the frontmost app is on the Owner's block list.

## Consequences

- Each automatic Glance wakes a full Run, and because Runs are not preemptible, it can briefly delay a message from another Room.
- Screenshots are never deleted: they stay in the Timeline, and in her context until Compaction, and they count toward the context window (§14 already defers image downgrading). Older screens in the Timeline cannot be cleaned up separately from the Timeline itself.
- What was on the Owner's screen becomes part of her permanent memory. The Owner turns the feature on (off by default), and the block list is the privacy boundary. Apps on the block list that are visible but not frontmost are still captured.
