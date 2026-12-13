## Decisions

Persist pause and cancellation requests with the batch. The worker that holds the job lock checkpoints completed work, interrupts foreground requests, and releases unfinished background handles. A ready transfer can wait for import while paused. Partial transfers restart with a fresh handle. A cancelled batch no longer reserves its books against future favorites sync.

Keep management in the existing Offline page. Read and manage share the same saved metadata. Group by series ID, measure size from committed files and preserve chapter order within each group. Select by book ID and confirm an explicit snapshot. Remove each chapter and its pages atomically, leaving progress events intact.

Keep the cleanup preference local and per account. Start its eligibility window on opt-in. Check completed local progress after the last save, wait for the reader to close, and confirm the series still includes the file and its completed progress. Recheck the saved copy and progress outbox inside the deletion transaction. A delayed check can run when the app is visible again. Failure leaves copies available.

## Trade-offs

Stopping a transfer may discard incomplete bytes. Manual removal releases local space immediately. Automatic removal may be delayed while the server is unreachable, a copy is the last one available or a progress report is pending. Selecting Never stops further cleanup.
