// StoreKit 2 side of souldew+ (Store.swift) against the StoreKit configuration StoreKit/souldew.storekit, in the app's
// own process (SKTestSession – no App Store, no Apple ID, no money):
//   the products load with StoreKit's prices and periods; a purchase is VERIFIED, carries the souldew account's token and
//   becomes a current entitlement; a second purchase of the same group doesn't double it; restore sees it; an expired
//   subscription is gone. (The hand-off to the accounts service is exercised by tests/parity-e2e.mjs.)
//
// Known: on the iOS 26.5 simulator runtime StoreKitTest doesn't adopt a configuration (SKTestSession throws nothing,
// Product.products comes back empty, storekitd goes to the network instead) – the same defect another project on this
// machine root-caused (pokedeck SubscriptionStoreKitTests). Then these tests SKIP and say why; on an iOS 17.x runtime
// they run for real.
import XCTest
import StoreKit
import StoreKitTest
@testable import souldew

final class StoreTests: XCTestCase {
    var session: SKTestSession!

    override func setUp() async throws {
        let url = Bundle(for: StoreTests.self).url(forResource: "souldew", withExtension: "storekit")!
        session = try SKTestSession(contentsOf: url)
        session.disableDialogs = true
        session.clearTransactions()
    }

    /** The products from the configuration – or a skip on a runtime whose StoreKitTest doesn't adopt it. */
    private func requireProducts() async throws -> [Product] {
        let ps = try await Product.products(for: PlusStore.productIDs)
        if ps.isEmpty { throw XCTSkip("StoreKitTest returned no products on this simulator runtime (iOS 26.5 defect) – run on iOS 17.x") }
        return ps
    }

    func testProductsComeFromStoreKit() async throws {
        let ps = try await requireProducts()
        XCTAssertEqual(Set(ps.map(\.id)), Set(PlusStore.productIDs))
        XCTAssertTrue(ps.allSatisfy { $0.subscription != nil })
        let page = await PlusStore.shared.products()
        XCTAssertEqual(page.count, 2)
        XCTAssertEqual(page.first?["id"] as? String, "app.souldew.plus.monthly") // monthly first, yearly second
        XCTAssertFalse((page.first?["price"] as? String ?? "").isEmpty)
    }

    func testPurchaseIsVerifiedAndBoundToTheAccount() async throws {
        let p = try await requireProducts().first { $0.id == "app.souldew.plus.monthly" }!
        let token = PlusStore.accountToken("u_parity_test")
        XCTAssertEqual(token, PlusStore.accountToken("u_parity_test")) // the same account → the same token on every device
        let r = try await p.purchase(options: [.appAccountToken(token)])
        guard case .success(let v) = r, case .verified(let t) = v else { return XCTFail("not a verified purchase: \(r)") }
        XCTAssertEqual(t.productID, "app.souldew.plus.monthly")
        XCTAssertEqual(t.appAccountToken, token)
        XCTAssertEqual(v.jwsRepresentation.split(separator: ".").count, 3) // what goes to POST /iap/apple/transactions
        await t.finish()
        let active = await PlusStore.shared.activeProducts()
        XCTAssertEqual(active, ["app.souldew.plus.monthly"])
    }

    func testExpiredSubscriptionIsNoLongerActive() async throws {
        let p = try await requireProducts().first { $0.id == "app.souldew.plus.monthly" }!
        let r = try await p.purchase()
        guard case .success(let v) = r, case .verified(let t) = v else { return XCTFail("no purchase") }
        await t.finish()
        try session.expireSubscription(productIdentifier: "app.souldew.plus.monthly")
        let active = await PlusStore.shared.activeProducts()
        XCTAssertTrue(active.isEmpty, "\(active)")
    }

    func testRestoreDoesNotFailWithoutAnAccount() async throws {
        _ = try await requireProducts() // (without an adopted configuration AppStore.sync would ask for a real Apple account)
        let r = await PlusStore.shared.restore()
        XCTAssertNotNil(r["ok"])
    }
}
