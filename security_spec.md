# Security Specification & Red Team Audit — tocomocco Egipcio Bar Guestlist

## 1. Data Invariants
1. **Guestlist PII Isolation**: Every document in `/guestlist/{dni}` contains attendee PII (`nombre`, `apellido`, `dni`, `acompanante`). Public clients may ONLY `create` a new document keyed by their own numeric DNI (`^[0-9]{7,9}$`). Only verified admins (`tocomoccomusic@gmail.com` with `email_verified == true` or `/admins/{uid}`) may `get`, `list`, `update`, or `delete` guestlist records.
2. **Event State Gate**: Every document in `/guestlist/{dni}` may only be created when `mayor18 == true`, `entered == false`, `createdAt == request.time`, `dni == {dni}`, and `/eventMeta/egipcio-3-enero` is either absent (default open) or `isOpen == true`.
3. **Immutable Registration Keys**: Once a guestlist entry is created, `dni` and `createdAt` can never be altered on `update`.
4. **Public Non-PII Meta**: `/eventMeta/{eventId}` stores zero PII (`isOpen`, `cupo`, `appsScriptUrl`, `updatedAt`). Public `get` is permitted on valid IDs (`list` disabled); writes require verified admin privileges and `updatedAt == request.time`.

## 2. "Dirty Dozen" Adversarial Payloads (Expected: `PERMISSION_DENIED`)
1. **Public Read/List Scraping**: Unauthenticated `list` on `/guestlist` -> `PERMISSION_DENIED` (`isAdmin()` required).
2. **Duplicate DNI Overwrite / Enumeration**: Unauthenticated `get` on `/guestlist/35123456` or `create` on existing DNI -> `PERMISSION_DENIED`.
3. **Shadow Field Injection**: `create` on `/guestlist/35123456` with extra field `{ ..., adminBypass: true }` -> `PERMISSION_DENIED` (`keys().hasOnly(...)`).
4. **Pre-Checked Door Status**: `create` on `/guestlist/35123456` with `{ ..., entered: true }` -> `PERMISSION_DENIED` (`incoming().entered == false`).
5. **Under-18 Bypass**: `create` on `/guestlist/35123456` with `{ ..., mayor18: false }` -> `PERMISSION_DENIED` (`incoming().mayor18 == true`).
6. **DNI Path Mismatch**: `create` on `/guestlist/35123456` with `{ ..., dni: "99999999" }` -> `PERMISSION_DENIED` (`incoming().dni == dni`).
7. **ID Poisoning (Denial of Wallet)**: `create` on `/guestlist/abc-1500-char-junk` -> `PERMISSION_DENIED` (`isValidDni(dni)`).
8. **Timestamp Spoofing**: `create` on `/guestlist/35123456` with backdated client `createdAt` instead of `request.serverTimestamp` -> `PERMISSION_DENIED` (`incoming().createdAt == request.time`).
9. **Unverified Admin Email Spoof**: Signed-in user with `token.email == "tocomoccomusic@gmail.com"` and `email_verified == false` attempting `list` on `/guestlist` -> `PERMISSION_DENIED`.
10. **Closed List Bypass**: Unauthenticated `create` on `/guestlist/35123456` while `/eventMeta/egipcio-3-enero.isOpen == false` -> `PERMISSION_DENIED`.
11. **Value Poisoning on Admin Update**: Admin `update` changing `entered` to a string `"yes"` or modifying `dni` -> `PERMISSION_DENIED`.
12. **Self-Assigned Admin Escalation**: Authenticated user writing `/admins/{uid}` -> `PERMISSION_DENIED` (`allow create, update, delete: if false`).
