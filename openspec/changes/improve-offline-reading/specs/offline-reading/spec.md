## ADDED Requirements

### Requirement: Read directly from a saved series

The Offline page SHALL group the signed-in account's saved chapters by series ID and provide a reading action while each list is collapsed.

#### Scenario: Opening a series on an offline launch

- **WHEN** a reader with a valid offline identity opens Offline
- **THEN** each series starts collapsed and the reading action targets a locally saved chapter
- **AND** toggling one list with the keyboard or pointer leaves the other lists unchanged

#### Scenario: Resuming a partially read series

- **WHEN** more than one saved chapter is in progress
- **THEN** Continue selects the most recently read unfinished chapter
- **AND** expanded rows show a saved page or a finished state where applicable

#### Scenario: Choosing the next chapter

- **WHEN** some saved chapters are finished and no saved chapter is in progress
- **THEN** Next selects the first saved unread chapter after the highest finished one, falling back to the earliest saved unread chapter
- **AND** if every saved chapter is finished, Read again opens the first one

### Requirement: Consistent order and progress

The client SHALL respect the account's chapter list order offline and use ascending reading order for navigation between chapters.

#### Scenario: Newest first with older downloads

- **WHEN** the account chose newest first and some local chapters have no numeric sort key
- **THEN** the list uses the server's key where available and a stable numeric and natural label order elsewhere, independent of download time
- **AND** the reader still advances toward later chapters

#### Scenario: Downloading after reading elsewhere

- **WHEN** the caller can access a book and has a stored position
- **THEN** the manifest includes only that caller's position and its original timestamp
- **AND** a transfer finishing later preserves any newer progress already on the device

### Requirement: Accurate saved sizes

The Offline page SHALL summarize the saved chapter count and measured size of saved page blobs for the current account on this device.

#### Scenario: Missing server sizes

- **WHEN** a downloaded chapter has no server byte estimate
- **THEN** the client counts the page blobs it stores and includes their measured bytes in the chapter, series and account totals

#### Scenario: Earlier downloads

- **WHEN** an earlier save has only a server estimate
- **THEN** the chapter is accessible while the client measures its own committed blobs locally
- **AND** measurement cannot recreate a deleted chapter or overwrite newer progress

#### Scenario: Viewing saved copies online or offline

- **WHEN** the reader opens Offline with or without a connection
- **THEN** the page shows the saved chapter count and includes the total size once measured
- **AND** the page omits the browser quota meter and link to server downloads
