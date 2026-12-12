import Foundation
import Testing
@testable import UchiyomiCore

struct DownloadActivityTests {
    private func job(profile: UUID = UUID()) -> OfflineTransferStore.Job {
        .init(profile: profile, id: UUID(), attempt: UUID(), origin: URL(string: "https://example.test")!,
              ownerId: "reader", bookId: "chapter")
    }

    @Test func unknownLengthsAndIndependentCompletions() throws {
        var batch = DownloadActivityProgress()
        var first = job(), second = job()
        batch.record(first)
        batch.record(second)
        batch.progress(first.attempt, received: 25, expected: 100)
        #expect(batch.snapshot.expectedBytes == nil)
        #expect(batch.snapshot.receivedBytes == 25)
        batch.progress(second.attempt, received: 30, expected: 80)
        #expect(batch.snapshot.expectedBytes == 180)
        first.state = .ready
        first.bytes = 100
        batch.record(first)
        // A delayed progress callback and an already imported job cannot erase a completion.
        batch.progress(first.attempt, received: 50, expected: 100)
        batch.reconcile([second])
        let restored = try JSONDecoder().decode(DownloadActivityProgress.self, from: JSONEncoder().encode(batch))
        #expect(restored.snapshot == batch.snapshot)
        #expect(batch.snapshot.transferred == 1)
        #expect(batch.snapshot.receivedBytes == 130)
        #expect(!batch.snapshot.finished)
        second.state = .failed
        batch.record(second)
        #expect(batch.snapshot.failed == 1)
        #expect(batch.snapshot.finished)
    }

    @Test func reconnectReconcilesMissingTasksAndProfileRemoval() {
        var batch = DownloadActivityProgress()
        let removed = job(), kept = job()
        batch.record(removed)
        batch.record(kept)
        batch.reconcile([kept])
        #expect(batch.snapshot.failed == 1)
        batch.removeProfile(removed.profile)
        #expect(batch.snapshot.failed == 0)
        #expect(batch.snapshot.total == 1)
        batch.remove(kept.attempt)
        #expect(batch.chapters.isEmpty)
    }

    @Test func backgroundRelaunchFinishesTheExistingActivityAfterImport() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: root) }
        actor Captures {
            var events: [(DownloadActivityProgress.Snapshot?, Bool)] = []
            func receive(_ state: DownloadActivityProgress.Snapshot?, start: Bool) { events.append((state, start)) }
        }
        let captured = Captures()
        let queue = DispatchQueue(label: "activity-test")
        let sink: DownloadActivityReporter.Sink = { await captured.receive($0, start: $1) }
        let reporter = DownloadActivityReporter(root: root, jobs: [], queue: queue, sink: sink)
        var a = job(), b = job()
        reporter.enqueue(a)
        reporter.enqueue(b)
        a.state = .ready
        a.bytes = 40
        reporter.record(a)
        reporter.remove(a)
        await reporter.delivery?.value
        let first = try #require(await captured.events.first(where: { $0.1 })?.0)
        let restarted = DownloadActivityReporter(root: root, jobs: [b], queue: queue, sink: sink)
        b.state = .ready
        b.bytes = 55
        restarted.record(b)
        await restarted.delivery?.value
        let last = try #require(await captured.events.last?.0)
        #expect(first.id == last.id)
        #expect(last.finished && last.transferred == 2 && last.receivedBytes == 95)
        #expect(await captured.events.filter { $0.1 }.count == 1)
        restarted.enqueue(job())
        await restarted.delivery?.value
        let next = try #require(await captured.events.last?.0)
        #expect(next.id != first.id && next.total == 1 && !next.finished)
    }
}
