# Label workflow and print verification

- Label Content is one button opening one React-owned dialog. Person fields, product inclusion/formatting, independent quantity fields and literal text are configured there. Each product has one inclusion checkbox.
- Canvas gestures own element size and position. Numeric geometry/font inspectors and printer offsets have been removed. Packing preview and print reuse the same SVG renderer and physical coordinates on 50 × 25 mm labels.
- Save Label Set saves a reusable batch. Print requires a user name and saves a separate `recordKind: print` snapshot before invoking printing. Saved Label Sets and Print Records are separate Label Center views; records without a kind remain saved sets. Reprinting creates another snapshot rather than overwriting the saved set or earlier print record.
- Local durable saves clear the change guard even while shared synchronization is pending. Failed volatile-only saves retain the guard. Printing remains available during a shared-storage outage. Actual edits trigger the shared centered Seiko confirmation; saving/reopening does not generate an unconditional close warning.
- App-owned confirmation, notice and text-input dialogs use the same centered ivory/navy/gold shell. Browser/OS-owned UI, including browser print and tab-close prompts, cannot be restyled by the application.

## Printer connection check — 8 December 2026

Windows exposed the USB printer as `LABEL`, driver `LABEL`, port `USB001`, USB device `LABEL -9X20`. A Pixra P30 Pro Bluetooth device was also present. With user authorization, `EnableBIDI` was changed from false to true and read back successfully.

Opening the lid while idle did not change Windows' queue status; the detailed error state remained Unknown. One authorized diagnostic job was submitted once. Windows reported `JOB_STATUS_PRINTED`, one printed page, and subsequently No Error. The user confirmed the physical label printed. The temporary KeepPrintedJobs setting was restored to false and only the completed diagnostic job was removed. Bidi remains enabled.

This confirms a successful USB print and driver-reported completion on that PC. It does **not** establish reliable jam/paper-out detection, continuous status reporting, Bluetooth printing, or automatic app-to-spooler integration. The app currently records Print Requested. A separately installed local/native connector is still required for the website/PWA to read OS/printer feedback; browser `afterprint` is not evidence of completed output. Never infer successful physical printing merely from a closed print dialog or a disappeared queue item.

### Subsequent Bluetooth and phone checks

An initial manually configured COM3 queue printed while USB was attached, but failed with Error/zero pages after USB was removed. That first output was not accepted as proof of Bluetooth. The failed diagnostic job was cancelled.

The user then installed/configured the vendor driver as `LABEL Blutooth` on `COM3:`. With Windows confirming the USB printer was absent, a single test through that new queue reported Printed/one page, and the user confirmed physical Bluetooth output. The working user queue remains the default; the agent-created temporary duplicate was removed and diagnostic jobs were cleaned up. The new queue's bidi flag was false during the successful test: Bluetooth bidi/error feedback remains unverified and must not be claimed enabled or working.

The iPhone discovered Pixra P30 Pro inside Zlabel. This only verified discovery, not printing from SEIKO. The user requires printing entirely inside SEIKO, without a third-party app workflow. Safari/PWA Web Bluetooth support is insufficient for direct iPhone printing; a native SEIKO bridge needs implementation and a Mac/Xcode build with real-device testing. Mac and Android printing/status support have not been verified. No native connector is included in this web-label change.

## Verification

`tests/message-alignment-browser.cjs` exercises desktop/mobile themed confirmations and prompts, named print snapshots separate from saved sets, save/reopen/close, independent quantity styling and captions, free-text persistence, and exact preview/printed SVG geometry with legacy offsets present. Shared-label and integrated Home/order tests cover storage conflicts/recovery, selection and existing workflows.
