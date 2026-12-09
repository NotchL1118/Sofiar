---
status: superseded by ADR-0012
---

# Let the desktop app launch the Daemon and open the workbench in the browser

Opening Sofia.app should be enough to start a conversation. The app ships the Daemon and its runtime, checks `daemon.lock` in the selected data directory, and attaches if the recorded process is alive. Otherwise it starts a child and stops that child on Cmd+Q, leaving a separately started Daemon running for its other Channels. Requiring a CLI startup would add a manual step, while registering a launchd service would give the Daemon a lifetime independent of the app even for Owners who only use the desktop.

The desktop window owns the conversation and avatar. Its management shortcuts open the local admin-web workbench in the system browser, where desktop and headless installations share the same configuration screens and Extension Panels. Duplicating those screens would require keeping two interfaces in sync, and embedding them in Electron would add navigation and window handling for pages the workbench already serves.
