## ADDED Requirements

### Requirement: Choose chapters before saving a series

An idle series Offline action SHALL open a picker with Next, First, All unread, All chapters and Choose chapters. The picker SHALL preview the first new chapter and the number of new copies before queuing.

#### Scenario: Continue in reading order
- **WHEN** a reader partway through chapter 4 chooses Next 2 in a newest-first list
- **THEN** the picker targets chapters 4 and 5 in reading order
- **AND** nothing enters the queue until confirmation

#### Scenario: Limit the requested range
- **WHEN** the reader chooses First 3 with chapter 1 saved and chapter 2 queued
- **THEN** the preview offers only chapter 3
- **AND** unavailable chapters without a saved copy never enter the queue

#### Scenario: Completed and partially read chapters
- **WHEN** the reader chooses All unread
- **THEN** unfinished chapters are eligible, including a chapter in progress
- **AND** All chapters also allows completed chapters

#### Scenario: Adjust a limited range
- **WHEN** the reader selects Next or First
- **THEN** the checked row offers decrement, increment and direct number entry
- **AND** the Save button shows the number of eligible new copies

#### Scenario: Keep the list stable without losing the custom count
- **WHEN** the reader switches from Next 5 to All unread or All chapters
- **THEN** the checkmark moves to the selected row and the count controls disappear without moving the presets
- **AND** switching back to Next or First restores 5

#### Scenario: Empty or invalid range
- **WHEN** a limited range has a nonpositive or nonintegral count, or the selection has no eligible copies
- **THEN** confirmation is disabled

#### Scenario: Manual selection
- **WHEN** the reader opens Choose chapters
- **THEN** the same sheet shows a checklist in the reader's list order, searchable by chapter number or title
- **AND** saved, queued and pruned chapters cannot be selected
- **AND** only Save queues the selected chapters

#### Scenario: Return to presets
- **WHEN** the reader ticks chapters and taps Back
- **THEN** the previous preset returns
- **AND** reopening Choose chapters in the same sheet restores the ticks

### Requirement: Local selection preference

The picker SHALL remember the last successfully submitted preset and count on the device when local storage is available.

#### Scenario: Save individual chapters
- **WHEN** the reader saves chapters from the checklist
- **THEN** the device keeps the previously saved preset and count

#### Scenario: No usable preference
- **WHEN** storage is unavailable or the saved choice is invalid
- **THEN** the picker starts at Next 10 and still allows changes

### Requirement: Durable download queue

The reader SHALL persist requests per account, prevent duplicate work, and expose progress from the series and Offline views.

#### Scenario: View an active transfer
- **WHEN** a reader taps Offline on a series with a pending job
- **THEN** the reader opens the existing progress view
- **AND** the view distinguishes complete chapters from in-progress page or byte transfers

#### Scenario: Automatic sync overlaps a manual batch
- **WHEN** Smart Offline plans a favorite with chapters already reserved by this account or added to the queue during sync
- **THEN** Smart Offline skips those chapters and continues with the remaining eligible copies
- **AND** another account's queue does not affect the current reader's plan

#### Scenario: Resume or retry
- **WHEN** a reader retries a partially completed job or returns after interruption
- **THEN** completed copies remain intact and only unfinished work resumes
- **AND** a different signed-in account cannot view or import the original account's queue

### Requirement: Background transfers and optional Live Activity

Supported iOS clients SHALL use the system downloader, reconnect to staged transfers on resume and expose optional aggregate transfer progress without identifying the server, account or series.

#### Scenario: Suspended reader
- **WHEN** iOS receives a chapter while the reader is suspended
- **THEN** the reader can import the staged chapter for its owner when it returns
- **AND** a temporary interruption of the device connection does not by itself report a server outage

#### Scenario: Foreground fallback
- **WHEN** background transfer support is unavailable
- **THEN** the foreground queue still saves chapters without a Live Activity
