## ADDED Requirements

### Requirement: Control an active batch

Offline SHALL allow the active account to pause, resume and cancel batches while preserving committed chapters.

#### Scenario: Pause and reconnect

- **WHEN** a paused batch survives a reload and favorites sync runs
- **THEN** the batch stays paused and its remaining chapters stay reserved until resume or cancellation

#### Scenario: Cancel a native transfer

- **WHEN** the user cancels a batch with completed and pending chapters
- **THEN** the worker releases remaining native files and leaves committed copies available

### Requirement: Manage local copies

The app SHALL sort saved series by recent save, title or size and confirm removal of selected local copies.

#### Scenario: Enter selection without losing your place

- **WHEN** a reader taps Select on Offline
- **THEN** the saved series, expanded chapters and reading shortcuts keep their positions
- **AND** checkboxes replace the delete controls and bulk actions appear above any bottom navigation
- **AND** Done restores reading actions and clears the selection

#### Scenario: Remove a subset

- **WHEN** the user confirms removal of selected chapters or series
- **THEN** only matching saved copies for the active account are removed and pending progress stays queued

### Requirement: Optional cleanup

Cleanup SHALL default to off for each account and device. When enabled, it SHALL respect the chosen delay after completion and keep copies whose remote availability or progress cannot be confirmed.

#### Scenario: Finish offline

- **WHEN** a reader finishes a downloaded chapter with a pending progress event
- **THEN** the chapter stays available until sync and confirmation that the server still has it

#### Scenario: Clean up eligible copies

- **WHEN** the reader has closed, the delay has elapsed, progress is synced and the downloaded chapter remains on the server
- **THEN** only matching copies finished since opt-in and since their most recent save are eligible for automatic removal
