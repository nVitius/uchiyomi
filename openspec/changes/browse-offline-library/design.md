## Context

The static web client supports both installed PWAs and a native host. The web client already stores chapter metadata, pages and progress by reader. A saved identity expires with the login. Launching offline should use that identity and its local data.

## Goals / Non-Goals

Give reading and managing separate entry points. Preserve the server Library, its permission checks and desktop behavior. The experiment does not replicate the full server catalog, change retention, or rework download controls.

## Decisions

- The Series filter uses ?device=1. Older ?view=device links still open saved copies, including a local series ID and title query. This avoids an additional static export route. Split the entry point before mounting server queries. The server-side Downloads view remains permission-gated.
- Share the Series toolbar, grid and list cards. Sort locally by title, recent reading, chapter count and unread count. Server-only filters stay in the URL until the reader returns to the full catalog. Build cards from owner-indexed copies, grouped by series ID. Continue follows reading order regardless of the list direction. A device reader uses local chapter references and progress and links back to local details.
- Use a readable saved page for artwork immediately. When viewing a tile online, retain a small series thumbnail on one saved chapter. The optional blob field avoids a schema migration. Save it transactionally against the original reader, chapter and timestamp so deletion and newer progress win.
- Precache the Library document, router payload and route-specific scripts and styles for installed PWAs. For a native host include Library in the required export and advertise optional offline Library navigation. A host without this capability keeps its existing Offline destination. Manage downloads opens Offline from the collection. Use the Library destination to return to browsing.
- Opening a filtered series online preserves its normal layout and scopes chapter actions to saved copies. Offline or incomplete server data uses local details. A reconnect restores the server tabs while keeping the filter enabled. An explicit manager URL always opens management.

## Risks / Trade-offs

- A series without a cached thumbnail may show a title page. If the chapter carrying the thumbnail is removed, the next available chapter supplies the fallback.
- Search and chapter counts reflect saved copies only. The **On this device** label and local list explicitly scope those results.
- The PWA adds a small set of static assets at install time. Cache only the local export assets referenced by offline documents. Installation remains best effort when connectivity is interrupted.

## Rollback

The separate experiment can be omitted while retaining the reading fixes, queue and download manager. Existing downloads, the reader and /downloads/ stay usable. Older clients ignore the optional thumbnail field.
