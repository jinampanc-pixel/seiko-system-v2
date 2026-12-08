# SEIKO native printing handoff — 8 December 2026

## User's required outcome

Continue on a Mac with its local build tools. Printing must happen entirely inside **SEIKO TAILORS**, on iPhone, Mac, Android and Windows, using supported USB/Bluetooth printers. The user explicitly rejected Zlabel or another printing app as the operational workflow. Avoid repeated setup where feasible, but never claim untested hardware/platform support or guaranteed fault reporting. No paid services, developer memberships or subscriptions may be activated without explicit authorization.

This is a handoff of unfinished native integration, not a completed native app. The Windows chat could not be found in the Mac's Codex history. Do not assume viewing a Windows-hosted chat provides Mac/Xcode access.

## Repository and release state

- Canonical remote: `https://github.com/jinampanc-pixel/seiko-system-v2`.
- Read `AGENTS.md` and parent instructions. Its Windows checkout paths are host-specific; use the Mac checkout of this same remote for the authorized Mac work.
- Web app: `https://seiko-system-v2-app.jinampanc.workers.dev/?business=seiko`.
- The web label changes accompanying this document have **not been deployed**. Production deployment is `deploy-cloudflare.yml`, manually dispatched and guarded; pushing main starts CI but does not deploy the app.
- Do not disturb unrelated user work. Use a dedicated native-printing branch/worktree, following the Mac's applicable instructions.
- Cloudflare Access protects the live app. Preserve its authentication and all existing business-record authorization. Do not expose business APIs or embed service tokens to make native access easier.

## Completed web-label work

See `docs/label-printing.md`: centered Seiko confirmation/notice/prompt dialogs; actual label dirty-state tracking; independently movable/styled quantity fields with optional captions; free-text elements; canvas-only element geometry/font sizing; removed printer offsets and Print Alignment; Print naming and separate immutable print-record snapshots; Saved Label Sets and Print Records separate in Label Center; one Label Content button opening one dialog with product inclusion/formatting in the same card.

Local checks passed: full `npm test` (contracts/build/render); tracked-source ESLint with no errors; shared label storage browser tests; desktop/mobile `message-alignment-browser.cjs`; integrated `--home-workspace`; integrated `--order-workflows` including protected deletion, stale-save handling, pagination/production and billing navigation. Test output and screenshots are ignored local Windows `work/` artifacts, not portable evidence files. Re-run checks appropriate to subsequent changes. The user asked to verify all today's requests before publishing.

## Actual printer evidence

- Printer: **Pixra P30 Pro**, confirmed by Windows classic/LE Bluetooth device names and user. Installed Windows printer driver manufacturer: **Zijiang**, driver name `LABEL`.
- Original USB queue `LABEL` on `USB001`: bidi was enabled, a single diagnostic job reported Printed/one page, and the user confirmed physical output. An idle lid-open check did not report a fault. Do not claim paper-out/jam detection was verified.
- A manually created Bluetooth queue on COM3 initially printed only while USB was attached; an isolated attempt with USB absent failed (Error, zero pages). That job was cancelled. The temporary queue `PIXRA P30 Pro Bluetooth` was subsequently removed.
- The user then installed/configured the vendor driver as **`LABEL Blutooth`** (exact spelling), on **`COM3:`**, and made it the default.
- With Windows verifying the USB device was absent, one job through `LABEL Blutooth` reported Printed/one page; the user explicitly confirmed it physically printed over Bluetooth. That queue remains working/default. It had **EnableBIDI false** during the successful test; Bluetooth bidi feedback has not yet been enabled and validated on this new queue.
- All agent diagnostic jobs were cleaned up; KeepPrintedJobs was restored to false. The user left USB disconnected with the printer powered on during the last isolated test. Re-check current state rather than assuming it is unchanged.
- The user installed Zlabel on iPhone and confirmed **Pixra P30 Pro appears in its discovery screen**. This verifies discovery only. No iPhone print through SEIKO has been implemented or verified. Stop treating Zlabel as the target workflow.
- No Mac or Android print has been tested. There is no native printer connector or iOS/Android project in the current app source.

## Required next work on the Mac

1. Inspect the actual Mac/Xcode/toolchain and iPhone availability first. Native iOS builds require macOS/Xcode. The user said the Mac is available. Keep Apple ID credentials and signing consent with the user; do not silently enroll in a paid program. Free personal signing is not a permanent distribution solution.
2. Choose and implement a native SEIKO bridge while preserving the existing Cloudflare web app and its update path. iPhone Safari/Home Screen PWA does not supply the Web Bluetooth API needed for direct BLE printing. A mere permission toggle or website-only change does not solve direct iPhone printer access.
3. Discover and verify this exact printer's BLE services/write/notification characteristics and its protocol through trusted manufacturer evidence or read-only device discovery. Do not guess a writable characteristic or send arbitrary printer commands/configuration.
4. Integrate the existing Print flow and exact canvas output with native submission and truthful job/error events. Preserve sizing, quantities, user naming, separate saved/print lists and shared-save outage recovery. Printing must never become dependent on a successful database save.
5. Distinguish browser Print Requested, OS/driver-reported completion, and actual printer-reported completion. A BLE write acknowledgement, closed print dialog, missing queue job, or idle Ready status does not prove physical output. Record unsupported feedback honestly. Test real faults where safe and authorized; never auto-mark success from insufficient evidence.
6. Keep printer setup/status within SEIKO's Settings and existing workflows. Do not add redundant main-menu modules, extra print stages, numeric alignment panels or a required third-party printing app.
7. Test on actual iPhone/Mac, then supported Android/Windows adapters. Document device-specific limits; do not assert universal compatibility for future printers.

## Authoritative/reference sources already checked

- Pixra Pro specifications and mobile support claim: `https://pixra.in/product/pixra-p30-pro-wirelessbluetoothusbthermal-label-printer/`.
- Official desktop drivers: `https://pixra.in/product-drivers/`. It exposes a Windows driver and a macOS download, but no explicit iPhone setup instructions.
- iPhone candidate used only for discovery: `https://apps.apple.com/in/app/zlabel/id1604499580`, linked by a Zijiang ZJ-9250 manual. Exact Pixra compatibility was not assumed.
- Web Bluetooth support: `https://caniuse.com/web-bluetooth`.
- iOS native build requirements: `https://capacitorjs.com/docs/getting-started/environment-setup` (verify selected framework/toolchain versions before implementation).

Do not say native printing, automatic printer confirmation, Mac support, or all today's tasks are completed until those parts are actually implemented and verified. The user wants the app's real behavior fixed, not another untested configuration button.

## Mac discovery diagnostic

With the Pixra P30 Pro powered on and advertising nearby, run
`scripts/native-print/discover-pixra.sh` from an interactive macOS Terminal.
It builds a temporary Core Bluetooth diagnostic using the Swift command-line
tools. Allow Bluetooth access if macOS prompts. It lists the services and
characteristic properties exposed by the matching printer, then disconnects.
It sends no print commands, reads no characteristic values and makes no
printer configuration changes.

Record the discovered UUIDs and properties alongside the exact model.
Use these to confirm the transport with Pixra's protocol or SDK documentation
before sending a job. A characteristic's write or notify flag alone does not
identify its purpose or establish the print command format.

The initial Mac check found no configured print queue and only the Xcode
Command Line Tools. Use the Pixra macOS driver with the USB printer present to
verify a Mac queue, and use full Xcode and authorized device signing for iPhone
builds. Verify 50 × 25 mm output at actual size on each device. Pixra's published
minimum label size of 1.06 inches does not specify the feed dimension, so
physical media compatibility still needs a test with the actual stock.
