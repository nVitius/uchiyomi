## Context

The series page already knows the reader's Continue destination, which chapters are available, and which are on this device. The reader can be suspended while a native transfer is still running.

## Decisions

- Use the existing Continue choice and chapter order for Next. First counts from the beginning. Both count readable chapters before excluding saved and queued copies, so First 10 never unexpectedly extends past the first ten readable chapters. Unread includes a chapter in progress.
- Group the four presets in a single list. Show a checkmark on the selected row. Next and First share a count, editable on the selected row by typing or stepping. All unread and All chapters hide the controls without moving the rows. The Save button previews the number of new copies.
- Keep the searchable checklist in the Save offline sheet. Keep ticks in memory until the sheet closes. Only a confirmed preset save updates local preferences.
- Persist the owner, series, chapter IDs and per-chapter progress in IndexedDB. Deduplicate inside a transaction and publish only complete chapters. Retry can reuse healthy staged files.
- The iOS gateway submits scoped transfers and retains handles across suspension. Transfer completion and reader import are separate milestones. The optional Live Activity reports transfers while the Offline page reports saved copies.

## Risks and trade-offs

The browser and older wrappers need the reader in the foreground. iOS may delay progress updates and can cancel transfers after a force-quit. Reconnecting by handle avoids duplicate work after a lost reply. Account checks guard asynchronous publication. A staged chapter may need temporary storage until the reader imports it.

## Rollout

The foreground path works independently. Deploy matching BFF and iOS builds for background transfers. A missing Live Activity or a device with Live Activities disabled does not block saving.
