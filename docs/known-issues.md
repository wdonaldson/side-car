# Known issues

Gaps we know about and have chosen to ship with for now. Each has an issue that closes it; remove the entry when that issue closes.

| Issue | Since | What | Impact | Closed by |
|---|---|---|---|---|
| Chromium on Linux only in CI | 2026-12-17 | The build is standardised on Chromium on Linux (owner decision: GitHub's runner queue held approved PRs for hours). Pull requests and main run the gate on Linux and the browser tests in Chromium. Windows, macOS, Firefox and WebKit run only when `cross-browser.yml` is started by hand. WebKit on Linux is not Safari on macOS. | A defect that only another browser or operating system shows is not caught on a pull request. It is filed as a `cross-browser` issue and fixed in the cross-browser pass. Development happens on macOS in Chrome, so local runs cover the common cases. | The [`cross-browser` milestone](https://github.com/wdonaldson/side-car/milestones?q=cross-browser): run `cross-browser.yml`, file what fails, fix it once the features are about 90% built, including the full pass on a real Mac ([#260](https://github.com/wdonaldson/side-car/issues/260)) |
| Windows is best effort | ADR-0020 | PM2-driven suites skip on Windows, and Task Scheduler autostart is not proven on a real machine. | Windows users may hit service start or autostart failures. | [ADR-0020](adr/0020-packaging-upgrades-and-versioning.md) |
