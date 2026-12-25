# Expense Manager Security Specification

## 1. Data Invariants
1. **Strict Admin Trust Anchor**: Only the verified master admin email (`neloypal94@gmail.com` with `email_verified == true`) or a UID recorded inside `/admins/{uid}` holds admin privileges. Client-provided role fields are never trusted.
2. **User Isolation & PII Protection**: `/users/{userId}` contains PII (`email`, `username`, `department`). Only the owning user or an admin can `get` a profile. Only an admin can `list` users.
3. **Self-Role Escalation Prevention**: A normal user creating or updating their own `/users/{userId}` document cannot assign `role: 'admin'` or clear `disabled: true`.
4. **Expense Ownership**: Every `/expenses/{expenseId}` document carries immutable `ownerId`, `createdByUid`, `createdByName`, `currency: 'BDT'`, and `createdAt`. Normal users may only read, list (enforced via `resource.data.ownerId == request.auth.uid`), create, update, or delete their own expenses while active (`disabled == false`).
5. **Immutable Audit Trail**: `/auditLogs/{logId}` is strictly append-only (`allow update, delete: if false`). Normal users can only append logs for their own expense actions with `actorUid == request.auth.uid` and `timestamp == request.time`. Only admins can `list` audit logs.
6. **Disabled Account Revocation**: Setting `disabled: true` on `/users/{userId}` immediately revokes that user's access to create, update, delete, or read expenses and audit logs via rule-side `get()` checks.
7. **Temporal & Volumetric Integrity**: All timestamps must equal `request.time`. Every string field has strict `.size()` bounds. Document IDs must match `^[a-zA-Z0-9_\-]+$` and length `<= 128`. Amounts must be positive numbers `> 0 && <= 100000000`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Unverified Admin Email Spoof**: User with `email: "neloypal94@gmail.com"` and `email_verified: false` tries to list `/users` or `/expenses`. -> MUST BE DENIED.
2. **Self-Admin Registration**: Normal user tries `create /users/{ownUid}` with `{ "role": "admin", "disabled": false }`. -> MUST BE DENIED.
3. **Self-Reactivation**: Disabled user tries `update /users/{ownUid}` with `{ "disabled": false }`. -> MUST BE DENIED.
4. **Shadow Field Injection on Expense**: User creates `/expenses/exp1` with an extra ghost field `{ "approvedByAdmin": true }`. -> MUST BE DENIED.
5. **Cross-User Expense Read**: Normal user A calls `get /expenses/expOwnedByB`. -> MUST BE DENIED.
6. **Unfiltered Expense List Query**: Normal user A calls `list /expenses` without `where('ownerId', '==', uidA)`. -> MUST BE DENIED.
7. **Owner Spoofing on Create**: Normal user A creates `/expenses/exp2` with `{ "ownerId": "uidB" }`. -> MUST BE DENIED.
8. **Immutable Field Tampering**: Normal user A updates `/expenses/exp1` trying to change `ownerId` or `createdByUid` or `createdAt`. -> MUST BE DENIED.
9. **Value Poisoning (Negative/Huge Amount)**: Normal user creates `/expenses/exp3` with `{ "amount": -500 }` or `{ "amount": "9999" }`. -> MUST BE DENIED.
10. **ID Poisoning**: Attacker creates `/expenses/<150-char string with spaces>`. -> MUST BE DENIED.
11. **Audit Log Tampering / Deletion**: Admin or normal user attempts `update` or `delete` on `/auditLogs/log1`. -> MUST BE DENIED.
12. **Client Timestamp Forgery**: Normal user creates `/expenses/exp4` with `createdAt: Timestamp(2020-01-01)` instead of `request.time`. -> MUST BE DENIED.
