import ActivityKit
import BackgroundTasks
import OSLog
import UIKit

// URLSession owns the files. The continued task owns only progress tracking,
// so system expiration and dismissal never cancel a chapter download.
@available(iOS 26.0, *)
@MainActor
final class DownloadTracking {
    typealias Snapshot = DownloadActivityProgress.Snapshot
    typealias Launch = @MainActor (DownloadTrackingTask?) -> Void
    typealias Submit = @MainActor (UUID, String, @escaping Launch) -> Void

    static let shared = DownloadTracking(
        eligible: { UIApplication.shared.applicationState == .active && ActivityAuthorizationInfo().areActivitiesEnabled },
        submit: schedule,
        refresh: {
            if UIApplication.shared.applicationState != .active { BackgroundTransfers.shared.refreshProgress() }
        },
        fallback: DownloadLiveActivity.present
    )

    private let eligible: () -> Bool
    private let submit: Submit
    private let refresh: () -> Void
    private let fallback: DownloadActivityReporter.Sink
    private var latest: Snapshot?
    private var attempted: UUID?
    private var running: DownloadTrackingTask?
    private var worker: Task<Void, Never>?
    private static let title = "Tracking downloads"
    private nonisolated static let log = Logger(subsystem: Bundle.main.bundleIdentifier ?? "Uchiyomi", category: "DownloadTracking")

    init(eligible: @escaping () -> Bool, submit: @escaping Submit, refresh: @escaping () -> Void,
         fallback: @escaping DownloadActivityReporter.Sink) {
        self.eligible = eligible
        self.submit = submit
        self.refresh = refresh
        self.fallback = fallback
    }

    func present(_ snapshot: Snapshot?, canStart: Bool) async {
        if let latest, latest.id != snapshot?.id { stop(success: false) }
        if let snapshot, latest != nil {
            latest = snapshot
            if let running { report(snapshot, to: running) }
            if snapshot.finished { stop(success: snapshot.failed == 0) }
            return
        }
        guard let snapshot, canStart, !snapshot.finished, attempted != snapshot.id else {
            await fallback(snapshot, false)
            return
        }
        // Registering the same identifier twice is a fatal scheduler error.
        attempted = snapshot.id
        guard eligible() else { await fallback(snapshot, true); return }

        // Retire the previous batch's custom activity before requesting the system UI.
        await fallback(nil, false)
        let id = snapshot.id
        latest = snapshot
        // The request is immediate-only. If the OS never delivers its handler,
        // don't leave the batch without any feedback.
        worker = Task { [weak self] in
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
            self?.worker = nil
            await self?.useFallback(for: id)
        }
        submit(id, Self.subtitle(snapshot)) { [weak self] task in
            guard let self, self.latest?.id == id, self.running == nil else {
                task?.setTaskCompleted(success: false)
                return
            }
            guard let task else {
                Task { await self.useFallback(for: id) }
                return
            }
            self.start(task, id: id)
        }
    }

    private func useFallback(for id: UUID) async {
        guard let latest, latest.id == id, running == nil else { return }
        stop(success: false)
        await fallback(latest, true)
    }

    private func start(_ task: DownloadTrackingTask, id: UUID) {
        worker?.cancel()
        running = task
        task.expirationHandler = { [weak self] in
            Task { @MainActor in
                guard let self, self.latest?.id == id else { return }
                self.stop(success: false)
            }
        }
        if let latest { report(latest, to: task) }
        // A background session may coalesce byte callbacks. While iOS gives us
        // runtime, read its counters even if WebKit is asleep. Never estimate them.
        worker = Task { [weak self] in
            while let refresh = self?.refresh, !Task.isCancelled {
                refresh()
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
            }
        }
    }

    private func stop(success: Bool) {
        worker?.cancel()
        worker = nil
        latest = nil
        running?.expirationHandler = nil
        running?.setTaskCompleted(success: success)
        running = nil
    }

    private static func subtitle(_ snapshot: Snapshot) -> String {
        let counts = "\(snapshot.transferred) of \(snapshot.total) transferred"
        if snapshot.failed > 0 { return "\(counts) · \(snapshot.failed) failed" }
        guard snapshot.receivedBytes > 0 else { return counts }
        return "\(counts) · \(snapshot.receivedBytes.formatted(.byteCount(style: .file)))"
    }

    private func report(_ snapshot: Snapshot, to task: DownloadTrackingTask) {
        // Streamed packages often lack a total length. Use real chapter counts
        // in that case and keep received bytes visible in the subtitle.
        if let total = snapshot.expectedBytes, total > 0 {
            task.progress.totalUnitCount = total
            task.progress.completedUnitCount = min(snapshot.receivedBytes, total)
        } else {
            task.progress.totalUnitCount = Int64(snapshot.total)
            task.progress.completedUnitCount = Int64(snapshot.transferred)
        }
        task.updateTitle(Self.title, subtitle: Self.subtitle(snapshot))
    }

    static func schedule(_ id: UUID, subtitle: String, launch: @escaping Launch) {
        guard let bundle = Bundle.main.bundleIdentifier,
              let permitted = Bundle.main.object(forInfoDictionaryKey: "BGTaskSchedulerPermittedIdentifiers") as? [String],
              permitted.contains(bundle + ".downloads.*") else {
            log.notice("Download tracking identifier does not match the installed app")
            launch(nil)
            return
        }
        let identifier = bundle + ".downloads." + id.uuidString
        let scheduler = BGTaskScheduler.shared
        guard scheduler.register(forTaskWithIdentifier: identifier, using: .main, launchHandler: { task in
            MainActor.assumeIsolated {
                guard let tracking = task as? BGContinuedProcessingTask else {
                    task.setTaskCompleted(success: false)
                    launch(nil)
                    return
                }
                launch(tracking)
            }
        }) else {
            log.notice("Could not register download tracking")
            launch(nil)
            return
        }

        let request = BGContinuedProcessingTaskRequest(identifier: identifier, title: title, subtitle: subtitle)
        request.strategy = .fail
        Task.detached {
            do {
                if #available(iOS 27.0, *) {
                    try await scheduler.submitTaskRequest(request)
                } else {
                    try scheduler.submit(request)
                }
            } catch {
                let reason = error as NSError
                log.notice("Download tracking unavailable (\(reason.domain, privacy: .public) \(reason.code))")
                await launch(nil)
            }
        }
    }
}

@available(iOS 26.0, *)
protocol DownloadTrackingTask: AnyObject {
    var progress: Progress { get }
    var expirationHandler: (() -> Void)? { get set }
    func updateTitle(_ title: String, subtitle: String)
    func setTaskCompleted(success: Bool)
}

@available(iOS 26.0, *)
extension BGContinuedProcessingTask: DownloadTrackingTask {}
