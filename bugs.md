# Bugs & Issues Log

| Date | Severity | Module | Description | Resolution | Status |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 2026-11-29 | Low | Build | Initial `go get` blocked in network-isolated sandbox | Ran `go get` outside sandbox with `BypassSandbox: true` | Resolved |
| 2026-12-02 | Medium | UI/Window Manager | Applications menu, top panel, and dock dropped behind windows once `nextZ` exceeded `50` | Elevated shell chrome (`z-[9000]`) and `KaliApplicationsMenu`/Spotlight (`z-[9500]`) above window layer and added `zIndex` compaction in `focusWin` | Resolved |
