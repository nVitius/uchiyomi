import Foundation
import Testing
@testable import UchiyomiCore

private final class FixtureGrants: OfflineTransferGrants {
    private var values: [String: String] = [:]
    func put(_ grant: String, for job: OfflineTransferStore.Job) throws { values[job.taskKey] = grant }
    func grant(for job: OfflineTransferStore.Job) -> String? { values[job.taskKey] }
    func remove(_ job: OfflineTransferStore.Job) throws { values.removeValue(forKey: job.taskKey) }
    func removeProfile(_ id: UUID) throws { values = values.filter { !$0.key.hasPrefix(id.uuidString + "/") } }
}

/// Hold a resumed request in the running state without opening a network connection.
private final class PendingTransferProtocol: URLProtocol {
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {}
    override func stopLoading() {}
}

/// A complete chapter package served through Foundation's normal download/delegate path.
private final class ChapterTransferProtocol: URLProtocol {
    static let package: Data = {
        let manifest = Data(#"{"ownerId":"reader","bookId":"chapter"}"#.utf8)
        var length = UInt32(manifest.count).bigEndian
        return Data("UYO1".utf8) + withUnsafeBytes(of: &length) { Data($0) } + manifest + Data([1, 2, 3])
    }()
    override class func canInit(with request: URLRequest) -> Bool { true }
    override class func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    override func startLoading() {
        let data = Self.package
        let response = HTTPURLResponse(url: request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                                       headerFields: ["Content-Type": "application/octet-stream", "Content-Length": String(data.count)])!
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocol(self, didLoad: data)
        client?.urlProtocolDidFinishLoading(self)
    }
    override func stopLoading() {}
}

struct OfflineTransferTests {
    private let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    private let profile = ServerProfile(id: UUID(), origin: URL(string: "https://books.example:8443")!, port: 49161)
    private func job() -> OfflineTransferStore.Job {
        .init(profile: profile.id, id: UUID(), attempt: UUID(), origin: profile.origin, ownerId: "reader", bookId: "chapter")
    }
    private func package(owner: String = "reader", book: String = "chapter") throws -> Data {
        let manifest = try JSONSerialization.data(withJSONObject: ["ownerId": owner, "bookId": book])
        var count = UInt32(manifest.count).bigEndian
        return Data("UYO1".utf8) + withUnsafeBytes(of: &count) { Data($0) } + manifest
            + Data(repeating: 42, count: OfflineTransferStore.chunkSize)
    }
    private func response(_ url: URL, count: Int) -> HTTPURLResponse {
        HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                        headerFields: ["Content-Type": "application/octet-stream", "Content-Length": String(count)])!
    }
    private func local(_ id: UUID, _ suffix: String = "", owner: String? = "reader", method: String = "GET", body: Data = Data()) -> HTTPRequest {
        let headers = owner.map { ["x-uchiyomi-owner": $0] } ?? [:]
        return HTTPRequest(method: method, target: BackgroundTransfers.route + id.uuidString + suffix, headers: headers, body: body)
    }

    @Test func stageReadAndRemoveOnTheOriginalProfileOnly() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let store = OfflineTransferStore(root: root), job = job()
        try store.save(job)
        let bytes = try package()
        let temporary = root.appendingPathComponent("temporary")
        try bytes.write(to: temporary)
        try store.finish(job, response: response(job.endpoint, count: bytes.count), temporary: temporary)
        let service = BackgroundTransfers(root: root, configuration: .ephemeral, grants: FixtureGrants())
        let other = ServerProfile(id: UUID(), origin: profile.origin, port: 49162)
        #expect(await service.respond(local(job.id, owner: nil), profile: profile).status == 403)
        #expect(await service.respond(local(job.id, owner: "other"), profile: profile).status == 404)
        #expect(await service.respond(local(job.id), profile: other).status == 404)
        let status = await service.respond(local(job.id), profile: profile)
        let json = try #require(JSONSerialization.jsonObject(with: status.body) as? [String: Any])
        #expect(json["state"] as? String == "ready"); #expect(json["total"] as? Int == bytes.count)
        let chunk = OfflineTransferStore.chunkSize
        let first = await service.respond(local(job.id, "/data?offset=0"), profile: profile)
        let last = await service.respond(local(job.id, "/data?offset=\(chunk)"), profile: profile)
        #expect(first.body.count == chunk); #expect(first.body + last.body == bytes)
        let end = await service.respond(local(job.id, "/data?offset=\(bytes.count)"), profile: profile)
        #expect(end.status == 200 && end.body.isEmpty)
        #expect(await service.respond(local(job.id, "/data?offset=\(bytes.count+1)"), profile: profile).status == 416)
        #expect(await service.respond(local(job.id, "/data?offset=-1"), profile: profile).status == 400)
        #expect(await service.respond(local(job.id, method: "DELETE", body: Data()), profile: other).status == 204)
        #expect(await service.respond(local(job.id, method: "DELETE"), profile: profile).status == 204)
        #expect(await service.respond(local(job.id), profile: profile).status == 404)
    }

    @Test func wrongOriginOwnerBookAndIncompleteResponseCannotBecomeReady() throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let store = OfflineTransferStore(root: root)
        for (bytes, url, delta) in [
            (try package(owner: "other"), profile.origin.appendingPathComponent("api/offline-transfer"), 0),
            (try package(book: "wrong"), profile.origin.appendingPathComponent("api/offline-transfer"), 0),
            (try package(), URL(string: "https://changed.example/api/offline-transfer")!, 0),
            (try package(), profile.origin.appendingPathComponent("api/offline-transfer"), 1),
        ] {
            let item = job()
            try store.save(item)
            let temporary = root.appendingPathComponent(UUID().uuidString)
            try bytes.write(to: temporary)
            try store.finish(item, response: response(url, count: bytes.count + delta), temporary: temporary)
            let failed = try #require(try store.read(item.profile, item.id))
            #expect(failed.state == .failed)
            #expect(try store.data(failed, offset: 0).status == 409)
        }
    }

    @Test func interruptedTransferStaysFailedUntilExplicitlyReleased() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let store = OfflineTransferStore(root: root), grants = FixtureGrants(), item = job()
        let grant = String(repeating: "a", count: 64)
        try store.save(item)
        try grants.put(grant, for: item)
        let service = BackgroundTransfers(root: root, configuration: .ephemeral, grants: grants)
        let status = await service.respond(local(item.id), profile: profile)
        let json = try #require(JSONSerialization.jsonObject(with: status.body) as? [String: Any])
        #expect(json["state"] as? String == "failed"); #expect(json["total"] is NSNull)
        #expect(grants.grant(for: item) == nil)
        let body = try JSONSerialization.data(withJSONObject: ["ownerId": item.ownerId, "bookId": item.bookId, "grant": grant])
        let repeated = await service.respond(local(item.id, method: "POST", body: body), profile: profile)
        #expect(repeated.status == 200); #expect(try store.read(item.profile, item.id)?.attempt == item.attempt)
        let changed = try JSONSerialization.data(withJSONObject: ["ownerId": item.ownerId, "bookId": "different", "grant": grant])
        #expect(await service.respond(local(item.id, method: "POST", body: changed), profile: profile).status == 409)
        try await service.removeProfile(profile.id)
        #expect(try store.read(item.profile, item.id) == nil)
        #expect(await service.respond(local(item.id, method: "POST", body: body), profile: profile).status == 403)
    }

    @Test func relaunchResumesOnlyAnActiveMatchingSuspendedTask() throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let store = OfflineTransferStore(root: root), item = job()
        try store.save(item)
        let service = BackgroundTransfers(root: root, configuration: .ephemeral, grants: FixtureGrants())
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [PendingTransferProtocol.self]
        let session = URLSession(configuration: configuration)
        defer { session.invalidateAndCancel() }
        let task = session.downloadTask(with: item.endpoint)
        task.taskDescription = item.taskKey
        #expect(task.state == .suspended)
        try service.restoreSuspendedTask(task)
        #expect(task.state == .running)

        let orphan = session.downloadTask(with: item.endpoint)
        try service.restoreSuspendedTask(orphan)
        #expect(orphan.state == .canceling || orphan.state == .completed)
    }

    @Test func enqueueAndDownloadDelegateDriveTheActivityBeforeWebImport() async throws {
        defer { try? FileManager.default.removeItem(at: root) }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.protocolClasses = [ChapterTransferProtocol.self]
        let service = BackgroundTransfers(root: root, configuration: configuration, grants: FixtureGrants())
        actor Events {
            var snapshots: [DownloadActivityProgress.Snapshot] = []
            func append(_ snapshot: DownloadActivityProgress.Snapshot?) {
                if let snapshot { snapshots.append(snapshot) }
            }
        }
        let events = Events()
        service.observeDownloads { state, _ in await events.append(state) }
        let id = UUID()
        let body = try JSONSerialization.data(withJSONObject: ["ownerId": "reader", "bookId": "chapter", "grant": String(repeating: "a", count: 64)])
        #expect(await service.respond(local(id, method: "POST", body: body), profile: profile).status == 200)
        let deadline = ContinuousClock.now + .seconds(5)
        while await events.snapshots.last?.finished != true && ContinuousClock.now < deadline {
            try await Task.sleep(for: .milliseconds(20))
        }
        let history = await events.snapshots
        let first = try #require(history.first), last = try #require(history.last)
        #expect(!first.finished && first.total == 1)
        #expect(first.id == last.id && last.finished && last.transferred == 1 && last.failed == 0)
        #expect(last.receivedBytes == ChapterTransferProtocol.package.count)
    }

    @Test func firstRequestHasNoAccountCredentials() throws {
        let request = try #require(BackgroundTransfers.transferRequest(profile: profile))
        #expect(request.url?.absoluteString == "https://books.example:8443/api/offline-transfer")
        #expect(request.httpShouldHandleCookies == false)
        #expect(request.value(forHTTPHeaderField: "Authorization") == nil)
        let endpoint = try #require(request.url)
        func space(_ host: String = "books.example", _ port: Int = 8443, _ scheme: String = "https",
                   _ realm: String = BackgroundTransfers.realm, _ method: String = NSURLAuthenticationMethodHTTPBasic) -> URLProtectionSpace {
            URLProtectionSpace(host: host, port: port, protocol: scheme, realm: realm, authenticationMethod: method)
        }
        #expect(BackgroundTransfers.matches(space(), endpoint: endpoint))
        for foreign in [space("another.example"), space("books.example", 443), space("books.example", 8443, "http"),
                        space("books.example", 8443, "https", "another realm"),
                        space("books.example", 8443, "https", BackgroundTransfers.realm, NSURLAuthenticationMethodHTTPDigest)] {
            #expect(!BackgroundTransfers.matches(foreign, endpoint: endpoint))
        }
        let insecure = ServerProfile(id: UUID(), origin: URL(string: "http://localhost:9000")!, port: 49161)
        #expect(BackgroundTransfers.transferRequest(profile: insecure) == nil)
    }
}
