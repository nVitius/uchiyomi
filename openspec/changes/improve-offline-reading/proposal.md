## Why

Saved chapters currently follow download time. To resume, a reader can have to scan hundreds of rows in a different order from the series page. Missing server size estimates can make a full chapter appear empty. Browser storage estimates include unrelated data and can obscure the space used by saved copies.

## What Changes

- Keep the existing Offline page. Give each series a reading shortcut and an independently expandable chapter list that starts collapsed.
- Follow the account's chapter order even on a cold offline launch. Show the last page or completion beside each chapter.
- Include the chapter sort key and the requesting account's reading position in the download manifest when available.
- Show the chapter count and measured image sizes, including for earlier downloads. Remove the storage estimate and link to server downloads from Offline.

## Capabilities

### New Capabilities

- `offline-reading` — Reading and understanding the space occupied by saved chapters on the existing Offline page.

## Impact

The web client, download manifest, API documentation and tests change together. Existing local records remain readable. No new database schema, network calls during offline browsing, native app update, download queue or Library redesign is required.
