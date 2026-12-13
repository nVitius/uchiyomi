## Why

Tapping Offline on a long series can immediately start saving hundreds of chapters. Readers need to choose an amount, check what will be saved, and see whether an interrupted save is still progressing.

## What Changes

- Let readers start at their reading position, start at the beginning, choose all unread or all chapters, or pick individual chapters.
- Preview the new copies before confirmation and remember the last preset locally.
- Track saves in a persistent, account-specific queue. Show progress from the series and the existing Offline page, with retry for unfinished work.
- Hand supported iOS transfers to the system, show optional Lock Screen progress and resume importing when the reader returns.

## Capabilities

### New Capabilities

- `offline-saving`: Select, queue, transfer and recover offline chapter saves.

## Impact

This affects the web reader, transfer endpoints in the BFF, the iOS wrapper and its widget extension. It leaves server-side acquisition and the desktop app unchanged. The current Offline page works without the proposed offline Library or additional management controls.
