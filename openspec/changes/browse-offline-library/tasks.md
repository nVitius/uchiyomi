## 1. Device Library

- [x] 1.1 Filter Library → Series using the shared cards, toolbar, search, supported sorts and account-scoped local chapters.
- [x] 1.2 Add artwork fallback, optional saved thumbnails, filtered series details, progress and Continue.
- [x] 1.3 Preserve local reader navigation, the Offline manager and their direct URLs.
- [x] 1.4 Keep the connected toolbar and grid mounted, disable server filters and apply the saved 18+ classification locally.
- [x] 1.5 Refresh details for existing series and share the Series header, chapter rows, sorting and pager offline.

## 2. Offline entry

- [x] 2.1 Route an authenticated offline launch to Library and keep online queries out of the device collection.
- [x] 2.2 Precache Library and Series routes and assets and expose offline Library to supporting native hosts.

## 3. Verification

- [x] 3.1 Cover owner isolation, chapter ordering, thumbnail races, local navigation and service worker installation in tests.
- [x] 3.2 Exercise the exported app in an offline mobile browser and update the existing end-to-end and native fixtures.
- [x] 3.3 Document Library browsing and the download manager as separate entry points.
- [x] 3.4 Verify local reveal, legacy metadata refresh, desktop controls and a cold Series reload with the network cut.
