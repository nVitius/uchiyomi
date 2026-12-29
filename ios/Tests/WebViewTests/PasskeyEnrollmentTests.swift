import AuthenticationServices
import WebKit
import XCTest
@testable import Uchiyomi

@MainActor
final class PasskeyEnrollmentTests: XCTestCase {
    private func waitFor(_ test: () async throws -> Bool) async throws {
        for _ in 0..<200 {
            if try await test() { return }
            try await Task.sleep(nanoseconds: 20_000_000)
        }
        throw ClientError.invalid("Passkey change did not settle.")
    }

    func testSetupIsBoundToTheTappedButtonAndNeverCommitsASession() async throws {
        try await verifyChange(.add)
    }

    func testRemovalIsBoundToTheTappedButtonAndNeverCommitsASession() async throws {
        try await verifyChange(.remove)
    }

    private func verifyChange(_ action: MobilePasskeyChange.Action) async throws {
        let successResult = action == .add ? "added" : "removed"
        let wrongResult = action == .add ? "removed" : "added"
        let marker = "data-uchiyomi-\(action.rawValue)-passkey"
        let otherMarker = action == .add ? "data-uchiyomi-remove-passkey" : "data-uchiyomi-add-passkey"
        let profile = ServerProfile(id: UUID(), origin: URL(string: "https://reader.example:8443")!, port: 53054)
        let client = try RemoteClient(origin: profile.origin, vault: NoWrites())
        var active = true, canPresent = true
        var opened: [URL] = []
        var replies: [ASWebAuthenticationSession.CompletionHandler] = []
        var cancellations = 0
        let bridge = ServerSignInBridge(profile: profile, client: client, isActive: { active }, probe: { _ in .available },
            present: { _, url, reply in
                guard canPresent else { return nil }
                opened.append(url)
                replies.append(reply)
                return { cancellations += 1 }
            }, availabilityChanged: { _ in }) { _ in XCTFail("Passkey changes cannot sign in") }
        let web = try await NativeWebView.make(profile: profile, policy: GatewayPolicy(profile: profile, token: "test"), serverSignIn: bridge)
        defer { bridge.retire(); web.stopLoading(); client.cancel() }
        let account = URL(string: "/profile/?tab=account", relativeTo: profile.localOrigin)!.absoluteURL
        let fixture = """
            <main id="signed-in"><button \(marker)>\(action.rawValue)</button></main>
            <script>
            window.results = [];
            document.addEventListener('uchiyomi:passkey-open', event => results.push('open'));
            document.addEventListener('uchiyomi:passkey-result', event => results.push(event.detail));
            window.requestSetup = (request = 'A'.repeat(43)) => {
              const button = document.querySelector('button');
              delete button.dataset.passkeyRequest;
              button.click();
              button.disabled = true;
              button.dataset.passkeyRequest = request;
              button.dispatchEvent(new Event('uchiyomi:passkey-start'));
              button.disabled = false;
              return true;
            };
            </script>
            """
        func evaluate(_ expression: String) async throws -> Any? {
            try await web.evaluateJavaScript(expression)
        }
        func load(_ url: URL) async throws {
            web.loadHTMLString(fixture, baseURL: url)
            try await waitFor {
                guard !web.isLoading, web.url == url else { return false }
                return (try? await evaluate("typeof requestSetup === 'function'")) as? Bool == true
            }
        }
        func expect(_ results: [String]) async throws {
            try await waitFor { try await evaluate("results") as? [String] == results }
        }
        func callback(_ index: Int, result: String? = nil) throws -> URL {
            let parts = try XCTUnwrap(URLComponents(url: opened[index], resolvingAgainstBaseURL: false))
            XCTAssertEqual(parts.host, "reader.example")
            XCTAssertEqual(parts.port, 8443)
            XCTAssertEqual(parts.path, "/mobile-passkey/")
            XCTAssertNil(parts.query)
            let context = try XCTUnwrap(parts.fragment)
            XCTAssertEqual(context.components(separatedBy: "&").last, "request=" + String(repeating: "A", count: 43))
            return URL(string: "com.uchiyomi.reader:/mobile-passkey?result=\(result ?? successResult)&\(context.prefix(49))&iss=\(profile.origin)")!
        }

        try await load(account)
        let capability = try await evaluate("""
            Object.isFrozen(uchiyomiNative.passkeyEnrollment) && uchiyomiNative.passkeyEnrollment.version === 1 &&
            Object.isFrozen(uchiyomiNative.passkeyManagement) && uchiyomiNative.passkeyManagement.version === 1 &&
            !window.uchiyomiPasskey && !window.webkit?.messageHandlers?.serverSignIn
            """)
        XCTAssertEqual(capability as? Bool, true)
        _ = try await evaluate("requestSetup()")
        try await Task.sleep(nanoseconds: 150_000_000)
        XCTAssertTrue(opened.isEmpty, "A synthetic click in page JS must never present a sheet")

        // WKWebView cannot synthesize a trusted tap. From here on, replace only
        // the user gesture check in the test's isolated world, never in app code.
        let controller = web.configuration.userContentController
        controller.removeAllUserScripts()
        let tapped = ServerSignInBridge.observationScript.replacingOccurrences(of: "!event.isTrusted", with: "false")
        controller.addUserScript(WKUserScript(source: tapped, injectionTime: .atDocumentStart,
                                              forMainFrameOnly: true, in: ServerSignInBridge.world))
        try await load(account)
        _ = try await evaluate("requestSetup('bad request')")
        _ = try await evaluate("document.querySelector('button').setAttribute('\(otherMarker)', ''); requestSetup()")
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertTrue(opened.isEmpty, "A malformed request or ambiguous action cannot open a sheet")
        _ = try await evaluate("document.querySelector('button').removeAttribute('\(otherMarker)'); true")
        _ = try await evaluate("requestSetup()")
        try await expect(["open"])
        _ = try await evaluate("document.querySelector('button').dispatchEvent(new Event('uchiyomi:passkey-start'))")
        let success = try callback(0)
        replies[0](success, nil)
        try await expect(["open", successResult])
        XCTAssertEqual(opened.count, 1)
        XCTAssertEqual(web.url, account)

        _ = try await evaluate("results = []; requestSetup()")
        try await expect(["open"])
        replies[1](success, nil) // previous state
        try await expect(["open", "failed"])
        _ = try await evaluate("results = []; requestSetup()")
        try await expect(["open"])
        replies[2](nil, ASWebAuthenticationSessionError(.canceledLogin))
        try await expect(["open", "cancelled"])

        _ = try await evaluate("results = []; requestSetup()")
        try await expect(["open"])
        _ = try await evaluate("document.querySelector('button').dataset.passkeyRequest = 'B'.repeat(43)")
        try await waitFor { cancellations == 1 }
        replies[3](try callback(3), nil)
        _ = try await evaluate("requestSetup()")
        try await expect(["open", "open"])
        _ = try await evaluate("document.querySelector('button').remove(); true")
        try await waitFor { cancellations == 2 }
        replies[4](try callback(4), nil)
        try await expect(["open", "open"])

        try await load(account)
        active = false
        _ = try await evaluate("requestSetup()")
        try await expect(["cancelled"])
        active = true
        canPresent = false
        _ = try await evaluate("requestSetup()")
        try await expect(["cancelled", "failed"])
        canPresent = true
        _ = try await evaluate("requestSetup()")
        try await expect(["cancelled", "failed", "open"])
        bridge.resetDocument()
        try await expect(["cancelled", "failed", "open", "cancelled"])
        XCTAssertEqual(cancellations, 3)
        replies[5](try callback(5), nil)

        _ = try await evaluate("results = []; requestSetup()")
        try await expect(["open"])
        replies[6](try callback(6, result: wrongResult), nil)
        try await expect(["open", "failed"])

        _ = try await evaluate("results = []; requestSetup()")
        try await expect(["open"])
        _ = try await evaluate("""
            document.querySelector('button').removeAttribute('\(marker)');
            document.querySelector('button').setAttribute('\(otherMarker)', '');
            true
            """)
        try await waitFor { cancellations == 4 }
        replies[7](try callback(7), nil)
        try await expect(["open"])

        try await load(account)
        _ = try await evaluate("document.querySelector('main').setAttribute('data-uchiyomi-hosted-sign-in',''); requestSetup()")
        try await Task.sleep(nanoseconds: 100_000_000)
        XCTAssertEqual(opened.count, 8, "A signed-out screen cannot open passkey management")
    }

    private struct NoWrites: CookieVault {
        func read() -> Data? { nil }
        func write(_ data: Data) { XCTFail("Passkey changes cannot change the app's saved cookies") }
    }
}
