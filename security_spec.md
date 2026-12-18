# Security Specification — Pendaftaran Ibadah Natal JKI Maranatha

## 1. Data Invariants
1. **One Registration Per Email**: Every registration document is keyed by `emailHash` (64-char lowercase SHA-256 hex digest of normalized email). Public users may only `create` a new registration and `emailLock`; `update` and `delete` on `registrations` are restricted strictly to verified committee admins (`isAdmin()`). Attempting to register a second time with the same email hits `update` and is rejected by Firestore.
2. **Strict Single Service Selection**: `serviceId` must be exactly `'pagi'` or `'sore'`.
3. **Mandatory Companion Names**: `seatCount` must be an integer `1..5`, and `companions` must be a list of length `seatCount - 1` where every entry is a non-empty string (2–120 chars).
4. **Atomic Quota Enforcement**: Creating a registration MUST atomically update (or initialize) `/serviceQuotas/{serviceId}` in the same write batch so `bookedSeats` increases by `seatCount` and never exceeds `capacity` (400).
5. **PII Isolation**: `/registrations/{emailHash}` contains personal data (`email`, `fullName`, `phone`, `companions`) and is strictly unreadable (`get` / `list`) by unauthenticated or non-admin users. Public duplicate checks query `/emailLocks/{emailHash}` via exact-ID `get` only (`list` is denied), which stores zero PII.
6. **Verified Admin Gate**: Committee admin privileges require `request.auth != null` and either a verified admin email (`yohanneslumain@gmail.com` or `multimedia.jkimaranatha@gmail.com`) with `request.auth.token.email_verified == true`, the committee portal UID, or membership in `/admins/{uid}`.

## 2. The Dirty Dozen Adversarial Payloads (Must All Return PERMISSION_DENIED)
1. **Duplicate Email Overwrite**: Public user sends `set` on existing `/registrations/{emailHash}` -> triggers `update`, denied.
2. **PII Scraping (Get)**: Unauthenticated or non-admin user calls `get(/registrations/{emailHash})` -> denied.
3. **PII Scraping (List)**: Unauthenticated or non-admin user calls `list(/registrations)` -> denied.
4. **Email Lock Enumeration**: Public user calls `list(/emailLocks)` -> denied.
5. **Shadow Field Injection**: Public create on `/registrations/{emailHash}` includes extra field `isAdmin: true` -> denied by `hasOnly`.
6. **Pre-Checked-In Forgery**: Public create sets `checkedIn: true` -> denied by `incoming().checkedIn == false`.
7. **Missing Companion Names**: Public create sets `seatCount: 3` with `companions: []` or `companions: ["", ""]` -> denied by `companions.size() == seatCount - 1` and element checks.
8. **Seat Limit Abuse**: Public create requests `seatCount: 6` or `seatCount: 0` -> denied by `seatCount >= 1 && seatCount <= 5`.
9. **Quota Overbooking / Tampering**: Public user updates `/serviceQuotas/pagi` directly without a matching new registration, or pushes `bookedSeats > 400` -> denied by `existsAfter` / `getAfter` / `bookedSeats <= existing().capacity`.
10. **Forged Server Timestamp**: Public create sets `createdAt` to a client-chosen past date -> denied by `incoming().createdAt == request.time`.
11. **Unverified Admin Spoof**: User with `email == "yohanneslumain@gmail.com"` or `"multimedia.jkimaranatha@gmail.com"` and `email_verified == false` attempts to list `/registrations` -> denied.
12. **Path ID Poisoning**: Attacker passes a 1KB junk string as `{emailHash}` or `{serviceId}` -> denied by `isValidEmailHash` / `isValidServiceId`.
