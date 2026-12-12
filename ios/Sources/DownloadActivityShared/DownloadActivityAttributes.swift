import ActivityKit

struct DownloadActivityAttributes: ActivityAttributes {
    let batchID: String

    struct ContentState: Codable, Hashable {
        let total: Int
        let transferred: Int
        let failed: Int
        let receivedBytes: Int64
        let expectedBytes: Int64?
    }
}
