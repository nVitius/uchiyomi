## Why

A reader with a large collection of downloads currently has to browse a storage management screen to find the next chapter. Library already offers a familiar way to find a series and continue reading.

## What Changes

- Offer **On this device** as a filter on Library → Series and the chapter list. Preserve the server Downloads tab for permitted users.
- Open this collection automatically on an offline launch with a valid saved identity.
- Keep Library controls in place, disable server filters and apply Show 18+ to the saved collection locally.
- Show local series, chapter lists, reading progress and Continue using the copies owned by that reader.
- Retain the Offline tab and the existing downloads page for management and legacy links.

## Capabilities

### New Capabilities

- `offline-library` brings Library browsing to chapters saved on this device.

### Modified Capabilities

None.

## Impact

This experiment builds on local reading order and progress helpers. It can be reviewed independently of the download queue and management features. It touches the web Library, reader, offline navigation, PWA cache and the optional iOS navigation bridge. It adds optional download metadata and an authenticated endpoint to refresh series details for existing saves. No database migration is required.
