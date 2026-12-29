import Foundation
import Testing
@testable import UchiyomiCore

struct MobilePasskeyChangeTests {
    private let origin = URL(string: "https://reader.example:8443")!
    private let request = String(repeating: "X", count: 41) + "-_"

    @Test(arguments: [MobilePasskeyChange.Action.add, .remove])
    func opensOnlyTheSelectedServerWithAFreshFragment(action: MobilePasskeyChange.Action) throws {
        let first = try MobilePasskeyChange(origin: origin, request: request, action: action)
        let second = try MobilePasskeyChange(origin: origin, request: request, action: action)
        let parts = try #require(URLComponents(url: first.browserURL, resolvingAgainstBaseURL: false))
        #expect(parts.scheme == "https" && parts.host == "reader.example" && parts.port == 8443)
        #expect(parts.path == "/mobile-passkey/" && parts.query == nil)
        let fragment = try #require(parts.fragment)
        #expect(fragment.hasPrefix("state=") && fragment.hasSuffix("&request=" + request))
        #expect(fragment.count == "state=&request=".count + 86)
        #expect(second.browserURL != first.browserURL)
        for address in ["http://reader.example", "https://reader.example/other", "https://reader.example?state=old",
                        "https://reader.example#old", "https://name@reader.example"] {
            #expect(throws: (any Error).self) { try MobilePasskeyChange(origin: URL(string: address)!, request: request, action: action) }
        }
        for token in ["", String(request.dropFirst()), request + "x", String(request.dropLast()) + "&", "https://elsewhere.example"] {
            #expect(throws: (any Error).self) { try MobilePasskeyChange(origin: origin, request: token, action: action) }
        }
    }

    @Test(arguments: [MobilePasskeyChange.Action.add, .remove])
    func onlyAResultForThisSheetAndActionIsAccepted(action: MobilePasskeyChange.Action) throws {
        let attempt = try MobilePasskeyChange(origin: origin, request: request, action: action)
        let state = String(try #require(attempt.browserURL.fragment).prefix(49))
        let endpoint = "com.uchiyomi.reader:/mobile-passkey"
        let context = "\(state)&iss=https%3A%2F%2Freader.example%3A8443"
        let success: MobilePasskeyChange.Result = action == .add ? .added : .removed
        for result in [success, .cancelled, .failed] {
            let url = URL(string: "\(endpoint)?result=\(result.rawValue)&\(context)")!
            #expect(try attempt.result(from: url) == result)
            let other = try MobilePasskeyChange(origin: origin, request: request, action: action)
            #expect(throws: (any Error).self) { try other.result(from: url) }
        }
        let valid = "result=\(success.rawValue)&\(context)"
        let wrongAction = action == .add ? "removed" : "added"
        for invalid in ["other:/mobile-passkey?\(valid)", "com.uchiyomi.reader://host/mobile-passkey?\(valid)",
                        "com.uchiyomi.reader:/mobile-sign-in?\(valid)", "\(endpoint)/?\(valid)", "\(endpoint)?\(valid)#fragment",
                        "\(endpoint)?\(valid)&result=cancelled", "\(endpoint)?\(valid)&extra=0", "\(endpoint)?result=\(success.rawValue)&\(state)&\(state)",
                        "\(endpoint)?result=\(success.rawValue)&\(state)&iss=https://reader.example", "\(endpoint)?result=\(success.rawValue)&state=old&iss=\(origin)",
                        "\(endpoint)?result=\(wrongAction)&\(context)",
                        "\(endpoint)?code=\(request)&\(context)", "\(endpoint)?result=unexpected&\(context)"] {
            #expect(throws: (any Error).self) { try attempt.result(from: URL(string: invalid)!) }
        }
    }
}
