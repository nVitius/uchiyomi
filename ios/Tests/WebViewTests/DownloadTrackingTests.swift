import XCTest
@testable import Uchiyomi

@available(iOS 26.0, *)
@MainActor
final class DownloadTrackingTests: XCTestCase {
    private final class Job: DownloadTrackingTask {
        let progress = Progress(totalUnitCount: 0)
        var expirationHandler: (() -> Void)?
        var subtitle = ""
        var results = [Bool]()
        func updateTitle(_ title: String, subtitle: String) { self.subtitle = subtitle }
        func setTaskCompleted(success: Bool) { results.append(success) }
    }

    private let id = UUID()
    private var launches: [DownloadTracking.Launch] = []
    private var starts: [DownloadTracking.Snapshot] = []
    private var samples = 0
    private func tracker(eligible: Bool = true) -> DownloadTracking {
        DownloadTracking(eligible: { eligible }, submit: { [weak self] _, _, launch in
            self?.launches.append(launch)
        }, refresh: { [weak self] in self?.samples += 1 }, fallback: { [weak self] snapshot, start in
            if let snapshot, start { await MainActor.run { self?.starts.append(snapshot) } }
        })
    }

    private func snapshot(_ transferred: Int, bytes: Int64 = 0, expected: Int64? = nil,
                          failed: Int = 0, batch: UUID? = nil) -> DownloadTracking.Snapshot {
        .init(id: batch ?? id, total: 4, transferred: transferred, failed: failed,
              receivedBytes: bytes, expectedBytes: expected)
    }

    func testPermittedIdentifierMatchesInstalledApp() throws {
        let bundle = try XCTUnwrap(Bundle.main.bundleIdentifier)
        XCTAssertEqual(Bundle.main.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String],
                       [bundle + ".downloads.*"])
    }

    // Opt in on a disposable foreground simulator. Scheduling can legitimately
    // be unavailable there, in which case the caller must receive a rejection.
    func testSystemSchedulerRespondsToImmediateRequest() async throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["UCHI_TEST_CONTINUED_PROCESSING"] == "1")
        let response = expectation(description: "Immediate scheduling decision")
        DownloadTracking.schedule(id, subtitle: "Testing progress") { task in
            if let task {
                task.expirationHandler = {}
                task.progress.totalUnitCount = 1
                task.progress.completedUnitCount = 1
                task.setTaskCompleted(success: true)
                print("Continued processing launched on this simulator")
            } else {
                print("Continued processing declined on this simulator")
            }
            response.fulfill()
        }
        await fulfillment(of: [response], timeout: 10)
    }

    func testOneTrackerUsesLatestCountsAndFinishesOnce() async throws {
        let tracker = tracker(), job = Job()
        await tracker.present(snapshot(0), canStart: true)
        await tracker.present(snapshot(1, bytes: 1_200_000), canStart: false)
        try XCTUnwrap(launches.first)(job)
        for _ in 0..<100 where samples == 0 { await Task.yield() }
        XCTAssertEqual(samples, 1)
        XCTAssertEqual(job.progress.totalUnitCount, 4)
        XCTAssertEqual(job.progress.completedUnitCount, 1)
        XCTAssertTrue(job.subtitle.contains("1 of 4"))
        XCTAssertTrue(job.subtitle.contains("MB"))
        await tracker.present(snapshot(2, bytes: 30, expected: 50), canStart: false)
        XCTAssertEqual(job.progress.totalUnitCount, 50)
        XCTAssertEqual(job.progress.completedUnitCount, 30)
        await tracker.present(snapshot(4, bytes: 50, expected: 50), canStart: false)
        await tracker.present(nil, canStart: false)
        XCTAssertNil(job.expirationHandler)
        XCTAssertEqual(job.results, [true])
        XCTAssertEqual(launches.count, 1)
        XCTAssertTrue(starts.isEmpty)
    }

    func testRejectionFallsBackOnceWithCurrentCounts() async throws {
        let tracker = tracker()
        await tracker.present(snapshot(0), canStart: true)
        await tracker.present(snapshot(1), canStart: false)
        let launch = try XCTUnwrap(launches.first)
        launch(nil)
        for _ in 0..<100 where starts.isEmpty { await Task.yield() }
        XCTAssertEqual(starts, [snapshot(1)])
        let late = Job()
        launch(late)
        XCTAssertEqual(late.results, [false])
        await tracker.present(snapshot(2), canStart: false)
        XCTAssertEqual(starts.count, 1)
    }

    func testRestoredAndIneligibleBatchesDoNotScheduleTasks() async {
        let tracker = tracker(eligible: false)
        await tracker.present(snapshot(0), canStart: false)
        XCTAssertTrue(starts.isEmpty)
        let next = snapshot(0, batch: UUID())
        await tracker.present(next, canStart: true)
        XCTAssertTrue(launches.isEmpty)
        XCTAssertEqual(starts, [next])
    }

    func testExpirationDoesNotRestartTrackingOrCreateASecondActivity() async throws {
        let tracker = tracker(), job = Job()
        await tracker.present(snapshot(0), canStart: true)
        try XCTUnwrap(launches.first)(job)
        let expire = try XCTUnwrap(job.expirationHandler)
        expire()
        for _ in 0..<100 where job.results.isEmpty { await Task.yield() }
        XCTAssertEqual(job.results, [false])
        await tracker.present(snapshot(2), canStart: false)
        await tracker.present(snapshot(3), canStart: true)
        XCTAssertEqual(launches.count, 1)
        XCTAssertTrue(starts.isEmpty)
    }

    func testCancelBeforeLaunchAndFailureOnNextBatch() async throws {
        let tracker = tracker()
        await tracker.present(snapshot(0), canStart: true)
        let first = try XCTUnwrap(launches.first)
        await tracker.present(nil, canStart: false)
        let next = UUID()
        await tracker.present(snapshot(0, batch: next), canStart: true)
        let stale = Job(), active = Job()
        first(stale)
        XCTAssertEqual(stale.results, [false])
        try XCTUnwrap(launches.last)(active)
        await tracker.present(snapshot(3, failed: 1, batch: next), canStart: false)
        XCTAssertEqual(active.results, [false])
        XCTAssertTrue(starts.isEmpty)
    }
}
