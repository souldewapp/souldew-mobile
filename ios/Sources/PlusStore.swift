// souldew+ as an in-app purchase (StoreKit 2) – the only way souldew+ is sold on iOS (App Store Review Guidelines 3.1.1).
//
//  · Products: an auto-renewable subscription group "souldew+" (monthly / yearly – placeholder ids until the owner creates
//    the real ones in App Store Connect). Prices, periods and any introductory offer come from StoreKit, never from us.
//  · A purchase is bound to the signed-in souldew account (appAccountToken = a UUID derived from the account id), and
//    every VERIFIED transaction (StoreKit checks Apple's signature) is handed to the accounts service:
//    POST /iap/apple/transactions { signedTransaction } with the account's bearer. The service checks the transaction
//    again against Apple's chain and adds it as an entitlement source; the app then reads the entitlement as always
//    (Plus.swift – the signed entitlement token decides, so the pack key and the looks follow it).
//  · Transaction.updates (renewals, refunds, purchases on another device or from "Ask to Buy") and the current
//    entitlements at start are handed over the same way; "Restore purchases" = AppStore.sync() + the same.
//  · Simulator tests: the StoreKit configuration StoreKit/souldew.storekit (scheme + the hosted unit tests); a stub
//    (-sdStoreStub YES, Debug/SDTEST simulator builds only) stands in for StoreKit when the app is started without Xcode (simctl),
//    so the purchase screen and the hand-off can be driven against the local test service.
import Foundation
import StoreKit
import CryptoKit
import UIKit

final class PlusStore {
    static let shared = PlusStore()
    static let productIDs = ["app.souldew.plus.monthly", "app.souldew.plus.yearly"]

    /** Events to the page: ["kind": "updated" | "handed-off" | "hand-off-failed", …] */
    var emit: (([String: Any]) -> Void)?
    private var updates: Task<Void, Never>?
    private var handed = Set<UInt64>() // transaction ids handed to the service in this run
    /** Why the last hand-off was refused: apple_purchase_in_use (another souldew account owns this purchase), unknown_product, invalid_signed_data, offline … */
    private(set) var lastError: String?

    private var stub: Bool {
        #if targetEnvironment(simulator) && (DEBUG || SDTEST)
        return UserDefaults.standard.bool(forKey: "sdStoreStub")
        #else
        return false
        #endif
    }

    /** The account's purchase token: the same UUID for the same souldew account on every device (SHA-256 of its id). */
    static func accountToken(_ accountId: String) -> UUID {
        var b = Array(SHA256.hash(data: Data("souldew-account:\(accountId)".utf8)).prefix(16))
        b[6] = (b[6] & 0x0f) | 0x50 // version 5 style
        b[8] = (b[8] & 0x3f) | 0x80
        return UUID(uuid: (b[0], b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13], b[14], b[15]))
    }

    /** At app start: listen for transactions that arrive outside a purchase, and hand over what is current. */
    func start() {
        guard updates == nil, !stub else { return }
        updates = Task.detached { [weak self] in
            for await r in Transaction.updates { await self?.received(r) }
        }
        Task { await handOffCurrent() }
    }

    private func received(_ r: VerificationResult<Transaction>) async {
        guard case .verified(let t) = r else { return } // an unverified transaction never counts
        await handOff(jws: r.jwsRepresentation, id: t.id)
        await t.finish()
        await MainActor.run { self.emit?(["kind": "updated", "product": t.productID]) }
    }

    /** Every current, verified entitlement → the service (once per run). */
    func handOffCurrent() async {
        for await r in Transaction.currentEntitlements {
            if case .verified(let t) = r, Self.productIDs.contains(t.productID) { await handOff(jws: r.jwsRepresentation, id: t.id) }
        }
    }

    /** The signed transaction to the accounts service, as the signed-in player (skipped while signed out). */
    @discardableResult
    private func handOff(jws: String, id: UInt64) async -> Bool {
        if handed.contains(id) { return true }
        guard await MainActor.run(body: { Account.shared.ids() }) != nil else { return false }
        let (status, body) = await withCheckedContinuation { (c: CheckedContinuation<(Int, [String: Any]), Never>) in
            DispatchQueue.main.async { Account.shared.request("POST", "/iap/apple/transactions", body: ["signedTransaction": jws]) { c.resume(returning: ($0, $1)) } }
        }
        let ok = (200..<300).contains(status)
        if ok { handed.insert(id) }
        TestHooks.log("STORE hand-off \(status)")
        let code = (body["error"] as? [String: Any])?["code"] as? String
        lastError = ok ? nil : (status == 0 ? "offline" : code ?? "other")
        await MainActor.run { self.emit?(["kind": ok ? "handed-off" : "hand-off-failed", "status": status, "error": code ?? NSNull(), "subscription": body["subscription"] ?? NSNull()]) }
        return ok
    }

    // MARK: the page's calls

    /** The products as the page shows them: id, name, price, period – StoreKit's own words and prices. */
    func products() async -> [[String: Any]] {
        if stub { return Self.stubProducts }
        guard let ps = try? await Product.products(for: Self.productIDs) else { return [] }
        let active = await activeProducts()
        return ps.sorted { ($0.subscription?.subscriptionPeriod.unit == .year ? 1 : 0) < ($1.subscription?.subscriptionPeriod.unit == .year ? 1 : 0) }.map { p in
            var o: [String: Any] = ["id": p.id, "name": p.displayName, "description": p.description, "price": p.displayPrice, "active": active.contains(p.id)]
            if let s = p.subscription {
                o["period"] = Self.period(s.subscriptionPeriod)
                if let intro = s.introductoryOffer {
                    o["intro"] = ["price": intro.displayPrice, "period": Self.period(intro.period), "free": intro.paymentMode == .freeTrial, "count": intro.periodCount]
                }
            }
            return o
        }
    }

    private static func period(_ p: Product.SubscriptionPeriod) -> [String: Any] {
        let unit: String
        switch p.unit {
        case .day: unit = "day"
        case .week: unit = "week"
        case .month: unit = "month"
        case .year: unit = "year"
        @unknown default: unit = "month"
        }
        return ["unit": unit, "value": p.value]
    }

    func activeProducts() async -> Set<String> {
        var out = Set<String>()
        for await r in Transaction.currentEntitlements {
            if case .verified(let t) = r, t.revocationDate == nil { out.insert(t.productID) }
        }
        return out
    }

    /** Buy: → ["status": "purchased" | "pending" | "cancelled" | "failed", "handedOff": Bool, "error"?]. Needs a signed-in account. */
    func purchase(_ id: String, scene: UIWindowScene?) async -> [String: Any] {
        guard let ids = await MainActor.run(body: { Account.shared.ids() }) else { return ["status": "failed", "error": "signed_out"] }
        if stub { return await stubPurchase(id) }
        guard let p = try? await Product.products(for: [id]).first else { return ["status": "failed", "error": "unknown_product"] }
        do {
            let r: Product.PurchaseResult
            let opts: Set<Product.PurchaseOption> = [.appAccountToken(Self.accountToken(ids.sub))]
            if let scene = scene { r = try await p.purchase(confirmIn: scene, options: opts) } else { r = try await p.purchase(options: opts) }
            switch r {
            case .success(let v):
                guard case .verified(let t) = v else { return ["status": "failed", "error": "unverified"] }
                let ok = await handOff(jws: v.jwsRepresentation, id: t.id)
                await t.finish()
                return ["status": "purchased", "handedOff": ok, "product": t.productID, "error": ok ? NSNull() : (lastError ?? "other") as Any]
            case .pending: return ["status": "pending"]
            case .userCancelled: return ["status": "cancelled"]
            @unknown default: return ["status": "failed", "error": "unknown"]
            }
        } catch {
            return ["status": "failed", "error": String(describing: error).prefix(120).description]
        }
    }

    /** "Restore purchases": sync with the App Store, then hand over every current entitlement again. */
    func restore() async -> [String: Any] {
        if stub { return ["ok": true, "active": [String]()] }
        do { try await AppStore.sync() } catch { return ["ok": false, "error": "sync_failed"] }
        handed.removeAll()
        lastError = nil
        await handOffCurrent()
        // (e.g. apple_purchase_in_use: this Apple ID's subscription belongs to another souldew account)
        return ["ok": true, "active": Array(await activeProducts()), "error": lastError ?? NSNull() as Any]
    }

    /** Apple's own sheet to change or cancel the subscription. */
    func manage(scene: UIWindowScene?) async -> Bool {
        guard let scene = scene, !stub else { return false }
        do { try await AppStore.showManageSubscriptions(in: scene); return true } catch { return false }
    }

    // MARK: the simulator stub (no StoreKit configuration outside Xcode)

    private static let stubProducts: [[String: Any]] = [
        ["id": "app.souldew.plus.monthly", "name": "souldew+", "description": "Themes, banners, frames and your handheld in 3D", "price": "4,99 €", "period": ["unit": "month", "value": 1], "active": false],
        ["id": "app.souldew.plus.yearly", "name": "souldew+ (Jahr)", "description": "Themes, banners, frames and your handheld in 3D", "price": "44,99 €", "period": ["unit": "year", "value": 1], "active": false],
    ]
    /** A stand-in transaction (the JWS shape, unsigned – the local stub service only reads it; the real service checks Apple's chain). */
    private func stubPurchase(_ id: String) async -> [String: Any] {
        guard let ids = await MainActor.run(body: { Account.shared.ids() }) else { return ["status": "failed", "error": "signed_out"] }
        let now = Date().timeIntervalSince1970 * 1000
        let days: Double = id.hasSuffix("yearly") ? 365 : 30
        let payload: [String: Any] = ["transactionId": "\(Int(now))", "originalTransactionId": "\(Int(now))", "productId": id, "bundleId": "app.souldew.mobile",
                                      "purchaseDate": now, "expiresDate": now + days * 86_400_000, "type": "Auto-Renewable Subscription",
                                      "appAccountToken": Self.accountToken(ids.sub).uuidString.lowercased(), "environment": "Xcode"]
        let enc = { (o: [String: Any]) in Plus.b64url(try! JSONSerialization.data(withJSONObject: o)) }
        let jws = "\(enc(["alg": "ES256", "x5c": ["stub"]])).\(enc(payload)).c3R1Yg"
        let ok = await handOff(jws: jws, id: UInt64(now))
        return ["status": "purchased", "handedOff": ok, "product": id, "error": ok ? NSNull() : (lastError ?? "other") as Any]
    }
}
