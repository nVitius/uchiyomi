## ADDED Requirements

### Requirement: Browse saved copies in Library
Library SHALL offer an On this device filter within Series on clients supporting local downloads and SHALL keep server Downloads permission-gated.

#### Scenario: A reader filters saved series
- **WHEN** a signed-in reader selects On this device and types a title
- **THEN** the shared Library layout shows matching saved series belonging to that account only
- **AND** distinct series with the same title remain separate

#### Scenario: Switch the collection in place
- **WHEN** a connected reader toggles On this device
- **THEN** the search field, toolbar and grid remain mounted
- **AND** server filters remain visible and disabled while showing local copies

#### Scenario: Reveal saved adult series
- **WHEN** the server has classified a saved series as hidden by default for this reader
- **THEN** the local shelf excludes it from results and counts until the reader enables Show 18+ where permitted
- **AND** switching the reveal works without connectivity

#### Scenario: Refresh an older download
- **WHEN** a reader visits Library online with a saved series that lacks metadata
- **THEN** the client may refresh authorized series details without downloading pages again
- **AND** the refresh preserves progress and cannot recreate removed chapters

#### Scenario: Artwork is unavailable
- **WHEN** a saved series has no cached thumbnail and the server is unavailable
- **THEN** a saved page can supply its artwork without waiting for the server

### Requirement: Resume reading local chapters
A device series SHALL show saved chapters in the reader's preferred display order, their saved progress and a reading action based on the local reading sequence.

#### Scenario: A series is partially read
- **WHEN** the reader reopens a series with a partially read chapter
- **THEN** Continue opens its saved page and chapter navigation uses the local sequence
- **AND** opening the series from the reader leads to its device detail

#### Scenario: A reader opens a filtered series
- **WHEN** the reader opens a series with On this device enabled
- **THEN** the chapter list, Continue and Next use only saved chapters
- **AND** the reader may turn the filter off while online to see the full chapter list

#### Scenario: Choose a chapter without connectivity
- **WHEN** a reader opens a saved series offline
- **THEN** the same Series route, header, chapter controls, rows and pagination show the available local data
- **AND** actions requiring the server are disabled while local order and reading controls remain usable

#### Scenario: A reader returns to the full catalog
- **WHEN** the reader disables On this device
- **THEN** title search, layout and the previous server-only filters remain available
- **AND** the Downloads tab continues to represent server downloads

### Requirement: Enter Library automatically offline
A cold offline launch with a valid saved identity SHALL open the local collection. Existing direct reader and download manager links SHALL remain usable offline.

#### Scenario: Open the installed app before ever visiting Library online
- **WHEN** the installed web client or the native host starts at Home without connectivity and a valid offline identity exists
- **THEN** it displays the device collection without requiring a server Library response
- **AND** the saved chapters and Manage downloads are reachable

#### Scenario: No valid identity remains
- **WHEN** the prior reader has signed out or the offline grace has expired
- **THEN** no saved series or reader links are exposed before sign-in

#### Scenario: Move between reading and management
- **WHEN** an offline reader chooses Manage downloads from the device collection
- **THEN** Offline opens with its management controls
- **AND** choosing Library in the main navigation returns to the device collection

#### Scenario: Older native host
- **WHEN** the native navigation bridge has no offline Library capability
- **THEN** the existing Offline destination remains usable

#### Scenario: Reconnect during browsing
- **WHEN** the same reader regains connectivity while browsing On this device
- **THEN** the online tabs return while the current local selection is preserved
