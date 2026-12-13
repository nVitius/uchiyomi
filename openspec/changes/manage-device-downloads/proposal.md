## Why

Long saves need a way to stop or resume work without losing finished chapters. Readers also need to see what takes up space and free it without scrolling through every chapter.

## What Changes

- Give active batches pause, resume, cancel and retry controls on Offline.
- Sort saved series and select chapters, series or finished copies for confirmed removal.
- Offer optional automatic removal only after checking availability and progress. Keep it off by default.

## Capabilities

### New Capabilities

- `device-download-management` — Control pending transfers and manage completed copies for the active account on this device.

## Impact

Builds on the offline reading and saving changes. The existing Offline page and Profile settings are sufficient. No Library experiment, new backend API or IndexedDB schema migration is needed.
