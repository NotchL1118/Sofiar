# Let Extensions contribute Panels to the admin workbench

The kernel records opaque contributions during setup and exposes them in load order for Extensions that loaded successfully. This lets headless Daemons load the same Extensions and gives the workbench a consistent view of what is available. The consumers define the contract in `@sofia/panel`. An Extension owns its HTTP handlers and optional browser module, while `ext-admin` serves them and the workbench mounts the page.

The workbench is the only consumer that needs this mechanism. A general service registry would require rules for dependency order, absent providers and version compatibility. Panel pages share the workbench document and access its services through a framework-independent context. Extension authors already have access to the Daemon process, so an iframe sandbox would add theme, layout and dialog coordination for little isolation.
