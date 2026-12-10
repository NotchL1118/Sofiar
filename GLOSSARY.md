# Sofia

A long-lived personal companion agent: one persona that lives across many chat surfaces and talks with its Owner and other people as a single, continuous self.

## Identity

**Owner**:
The one person the companion belongs to. Each Channel decides whether a given sender is the Owner.
_Avoid_: Master, 主人, admin, user

**Contact**:
Anyone other than the Owner whom the companion talks with, identified per Channel (no cross-Channel merging).
_Avoid_: User, member, friend

## Surfaces

**Channel**:
An integration that connects the companion to one kind of surface (e.g. `desktop`, `telegram`), contributing its own tools and prompt fragments.
_Avoid_: Platform, adapter, connector

**Room**:
One specific conversation place inside a Channel (a group chat, a private chat, the desktop window).
_Avoid_: Chat, conversation, thread, session

**Delivery**:
Sending the companion's reply text out to its Focus Room through that Room's Channel.
_Avoid_: Send, dispatch, output

## Embodiment

**Avatar**:
The companion's embodied presence on the Owner's screen, capable of physical expression and perceiving direct touch and gaze.
_Avoid_: Mascot, desktop pet, character, model, portrait, 立绘, 看板娘

**Stage**:
The framed space inside the desktop window where the Avatar appears alongside the conversation.
_Avoid_: Canvas, viewport, sidebar

**Overlay**:
The frameless desktop mode where the Avatar inhabits the Owner's screen directly outside the conversation window. (User-facing Chinese UI label: 桌宠模式.)
_Avoid_: Floating window, widget, pet mode

**Glance**:
One look the companion takes at the Owner's screen to see what they are doing, taken on a schedule, at the Owner's request, or on the companion's own initiative. (User-facing Chinese settings label: 屏幕监控.)
_Avoid_: Screenshot, capture, surveillance

**Cue**:
A physical direction from the companion to its Avatar—expressing emotion, posture, gesture, gaze, or proximity—performed either alongside speech or in silence.
_Avoid_: Emote, animation, action tag, motion command

## Mind

**Signal**:
Anything that asks for the companion's attention: either something said in a Room, or an internal prompt raised by an extension (e.g. "you haven't talked to the Owner today").
_Avoid_: Message, event, input, nudge, trigger

**Queue**:
Where Signals wait until the companion attends to them.
_Avoid_: Inbox, mailbox, buffer

**Timeline**:
The single, never-ending, persisted record of everything the companion has experienced and said, shared by all Rooms.
_Avoid_: History, conversation

**Session**:
The stretch of the Timeline since the Owner last started afresh, which is all the companion's working context can see; earlier stretches remain in the Timeline but are out of mind.
_Avoid_: Epoch, chapter, conversation, reset

**Run**:
One uninterrupted stretch of the companion thinking and acting, from being woken by input until it goes idle; at most one Run exists at a time.
_Avoid_: Loop, job, task

**Turn**:
One model response within a Run, plus the tool calls it made and their results.
_Avoid_: Step, round, iteration

**Notice**:
A narration the kernel writes into the Timeline about something that happened to the companion (a failed or interrupted Run), so it can react later.
_Avoid_: Error message, system event

**Section**:
A named, rarely-changing part of the companion's standing instructions (persona, memory, a Channel's description).
_Avoid_: Prompt fragment, block, segment

**Recall**:
Memories surfaced into the Timeline just before the companion attends to new Signals, so it "remembers" while reading them.
_Avoid_: Retrieval, RAG, context injection

**Compaction**:
Replacing the oldest part of the Timeline's working context with a summary so it fits the model's window; the Timeline itself is never deleted.
_Avoid_: Truncation, summarization, pruning

**Focus Room**:
The one Room a Run is attending to, where its replies go by default; a Run may have none.
_Avoid_: Current chat, active room, source

**Trace**:
The optional observability record of how the companion behaved (scheduling, requests, tool calls, recalls), separate from the Timeline.
_Avoid_: Log, history, audit

**Silence Token**:
A reserved reply (`[[NO_REPLY]]`) that, when it is the whole of the companion's reply, means it chooses not to speak.
_Avoid_: NO_REPLY flag, skip

## Building blocks

**Extension**:
The single plug-in unit of Sofia; Channels, persona, memory, compaction and tooling are all Extensions.
_Avoid_: Plugin, module, addon

**Panel**:
An optional page and its backing routes that an Extension contributes to the desktop client.
_Avoid_: admin page, workbench page, plugin page, widget
