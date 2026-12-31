# Kanzis Firestore Security Specification

## 1. Data Invariants
1. A `UserProfile` document at `/users/{userId}` can only be read, created, updated, or deleted by the authenticated owner whose `request.auth.uid == userId`.
2. Every `UserProfile` write requires `request.auth.token.email_verified == true`.
3. `UserProfile.username` must be 3–24 characters matching `^[a-zA-Z0-9_.-]+$`.
4. `UserProfile.createdAt` and `UserProfile.uid` are immutable after creation; `updatedAt` must equal `request.time`.
5. A `CoachSession` at `/users/{userId}/sessions/{sessionId}` requires the parent `/users/{userId}` profile document to exist (Master Gate).
6. `CoachSession.ownerId` must always equal both `request.auth.uid` and `{userId}` and remain immutable after creation.
7. List queries on `/users/{userId}/sessions` explicitly verify `isOwner(userId) && resource.data.ownerId == request.auth.uid`.
8. No raw video, base64 image, or audio blobs are permitted in Firestore; string sizes and array lengths are strictly bounded.
9. Unknown/shadow fields are rejected on create (`hasOnly`) and update (`affectedKeys().hasOnly`).

## 2. Adversarial ("Dirty Dozen") Payloads
1. Unauthenticated read of `/users/alice` -> DENIED
2. Authenticated `bob` reading `/users/alice` (PII email leak) -> DENIED
3. Authenticated `bob` creating `/users/alice` -> DENIED
4. Unverified email user writing `/users/alice` -> DENIED
5. Shadow field injection `{ ...validProfile, isAdmin: true }` on create -> DENIED
6. Invalid username `{ ...validProfile, username: "ab" }` or `"bad name!"` -> DENIED
7. Client-forged timestamp `createdAt: "2020-01-01T00:00:00Z"` -> DENIED
8. Oversized ID path poisoning `/users/alice/sessions/${"a".repeat(200)}` -> DENIED
9. Orphaned session create before `/users/alice` exists -> DENIED
10. Cross-user `ownerId` spoofing on session create (`ownerId: "bob"` under `/users/alice/sessions/s1`) -> DENIED
11. Unbounded `followUps` array (`size > 40`) or `spokenFeedback` (`size > 1200`) -> DENIED
12. `alice` modifying immutable `ownerId` or `clientCreatedAt` on session update -> DENIED
