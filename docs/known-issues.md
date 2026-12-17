# Known issues

Gaps we know about and have chosen to ship with for now. Each has an issue that closes it; remove the entry when that issue closes.

| Issue | Since | What | Impact | Closed by |
|---|---|---|---|---|
| No macOS in CI | 2026-12-16 | Pull request CI runs the gate on Linux and Windows only. The macOS gate was removed because GitHub's macOS runners queued for 15 minutes or more on every PR (owner decision). WebKit e2e runs on Linux, which is not Safari on macOS. | A macOS-only failure (launchd autostart, battery and metered pause, file paths, real Safari) is not caught by CI. Development happens on macOS, so local `npm run ci` still covers the common cases. | [#260](https://github.com/wdonaldson/side-car/issues/260): a full pass on a real Mac before v0.1 (milestone M1) |
| Windows is best effort | ADR-0020 | PM2-driven suites skip on Windows, and Task Scheduler autostart is not proven on a real machine. | Windows users may hit service start or autostart failures. | [ADR-0020](adr/0020-packaging-upgrades-and-versioning.md) |
