import Foundation
import Testing
@testable import UchiyomiCore

struct MobilePasskeyEnrollmentTests {
    private let origin = URL(string: "https://reader.example:8443")!
    private let request = String(repeating: "X", count: 41) + "-_"

    @Test func enrollmentOpensOnlyTheSelectedServerWithAFreshFragment() throws {
        let first = try MobilePasskeyEnrollment(origin: origin, request: request)
        let second = try MobilePasskeyEnrollment(origin: origin, request: request)
        let parts = try #require(URLComponents(url: first.browserURL, resolvingAgainstBaseURL: false))
        #expect(parts.scheme == "https" && parts.host == "reader.example" && parts.port == 8443)
        #expect(parts.path == "/mobile-passkey/" && parts.query == nil)
        let fragment = try #require(parts.fragment)
        #expect(fragment.hasPrefix("state=") && fragment.hasSuffix("&request=" + request))
        #expect(fragment.count == "state=&request=".count + 86)
        #expect(second.browserURL != first.browserURL)
        for address in ["http://reader.example", "https://reader.example/other", "https://reader.example?state=old",
                        "https://reader.example#old", "https://name@reader.example"] {
            #expect(throws: (any Error).self) { try MobilePasskeyEnrollment(origin: URL(string: address)!, request: request) }
        }
        for token in ["", String(request.dropFirst()), request + "x", String(request.dropLast()) + "&", "https://elsewhere.example"] {
            #expect(throws: (any Error).self) { try MobilePasskeyEnrollment(origin: origin, request: token) }
        }
    }

    @Test func onlyAResultForThisSheetIsAccepted() throws {
        let attempt = try MobilePasskeyEnrollment(origin: origin, request: request)
        let state = String(try #require(attempt.browserURL.fragment).prefix(49))
        let endpoint = "com.uchiyomi.reader:/mobile-passkey"
        let context = "\(state)&iss=https%3A%2F%2Freader.example%3A8443"
        for result in [MobilePasskeyEnrollment.Result.added, .cancelled, .failed] {
            let url = URL(string: "\(endpoint)?result=\(result.rawValue)&\(context)")!
            #expect(try attempt.result(from: url) == result)
            let other = try MobilePasskeyEnrollment(origin: origin, request: request)
            #expect(throws: (any Error).self) { try other.result(from: url) }
        }
        let valid = "result=added&\(context)"
        for invalid in ["other:/mobile-passkey?\(valid)", "com.uchiyomi.reader://host/mobile-passkey?\(valid)",
                        "com.uchiyomi.reader:/mobile-sign-in?\(valid)", "\(endpoint)/?\(valid)", "\(endpoint)?\(valid)#fragment",
                        "\(endpoint)?\(valid)&result=cancelled", "\(endpoint)?\(valid)&extra=0", "\(endpoint)?result=added&\(state)&\(state)",
                        "\(endpoint)?result=added&\(state)&iss=https://reader.example", "\(endpoint)?result=added&state=old&iss=\(origin)",
                        "\(endpoint)?code=\(request)&\(context)", "\(endpoint)?result=unexpected&\(context)"] {
            #expect(throws: (any Error).self) { try attempt.result(from: URL(string: invalid)!) }
        }
    }
}
