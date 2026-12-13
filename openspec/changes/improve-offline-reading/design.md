## Context

A download stores page blobs and one chapter record per account. The reader already saves local progress. The series page has a chapter order setting and a shared rule for picking the next book.

## Goals / Non-Goals

Make every saved series readable from the collapsed card and keep the reader's next chapter consistent with the list. Keep the existing Offline destination, permissions, download triggers and deletion confirmations. A new Library view and changes to transfer management can be considered independently.

## Decisions

- Use the server's numeric sort key when present. For earlier saves, sort by the leading number, then compare labels and titles naturally with book ID as a final tie-breaker. Display order can be reversed without reversing the reader's sequence.
- Mirror only the account's chapter order alongside its existing offline display preferences. A local settings change retains the identity's original expiry.
- Feed locally available chapters into the series page's Continue rule. Import initial progress by querying the requesting account's indexed `read_progress` row after the visibility check. Use its timestamp and preserve newer local progress when publishing the chapter in IndexedDB.
- Count committed page bytes once. Older copies appear immediately and are measured in the background, one chapter per transaction. Re-read the current record in each transaction to preserve concurrent progress updates and deletions.
- Use the greater of the browser's site usage and this account's measured image bytes when estimating remaining site storage. Adding them could count the same images twice.

## Risks / Trade-offs

The browser may omit caches or other accounts' content from its estimate. Hide the meter if the site quota or saved total is unavailable. Older saves may lack a numeric sort key or reading position, so local ordering and progress remain usable without a server refresh. Legacy size scans incur one initial read of saved pages and stop on navigation or an account change.
