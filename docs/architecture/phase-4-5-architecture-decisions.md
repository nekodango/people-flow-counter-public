# Phase 4.5 Architecture Decisions

## Status and scope

This document records the architecture decisions agreed after the Phase 4.5 read-only audit. It defines guardrails for Phase 5 and later work without introducing new implementation scope.

## 1. Product principles

- The product remains local-first and supports on-site completion.
- Camera images stay browser-local.
- Pose and tracking data stay browser-local.
- Core counting must not depend on a Cloud API.
- Offline operation, QR result collection, and multilingual support are future core differentiators.
- Demo Mode reuses the real counting pipeline as much as possible.

## 2. Offline and storage decision

The preferred future MoveNet distribution is a same-origin, self-hosted model combined with Service Worker and Cache Storage. The current TFHub dependency will eventually be removed, but this work will not be started before Phase 5.

Storage responsibilities are separated as follows:

| Storage       | Intended data                                                                                                  |
| ------------- | -------------------------------------------------------------------------------------------------------------- |
| Cache Storage | Application shell, JavaScript, CSS, lazy chunks, MoveNet model files, translations, and the bundled Demo video |
| IndexedDB     | Measurement Sessions, immutable Measurement Results, and imported session IDs                                  |

Mutable Measurement Results must not be stored in Cache Storage. Cache Storage is for reproducible application resources; mutable domain data belongs in IndexedDB.

## 3. Detector boundary

Phase 5 detector work must keep the Performance Profile separate from the Model Source.

| Responsibility      | Examples                                                                                    |
| ------------------- | ------------------------------------------------------------------------------------------- |
| Performance Profile | Input dimension, target FPS, adaptive-quality state                                         |
| Model Source        | Current TFHub default, future same-origin model URL, or a future IOHandler only if required |

Adaptive performance logic must not select or encode the model distribution source.

## 4. Pose input boundary

`usePoseDetection` continues to accept a stable `HTMLVideoElement`. Camera-specific `MediaStream` handling must not move into Pose Detection.

This boundary allows Camera and Demo Video inputs to share the same Pose Detection, Tracking, Line Crossing, and People Counter pipeline.

## 5. Measurement Session semantics

A future formal Measurement Session snapshots the following configuration when the session starts:

- Counting line geometry
- IN direction mapping
- Input source kind

These values remain fixed during the session. To change one, the current session must first be finished or cancelled. Configuration revision history will not be introduced initially.

The current Phase 4 counter behavior remains unchanged until Measurement Session functionality is implemented.

## 6. Measurement Result V1 direction

A future `MeasurementResult` V1 should contain at least:

- `schemaVersion`
- `sessionId`
- `startedAt`
- `endedAt`
- `sourceKind: camera | demo`
- Raw `A_TO_B` and `B_TO_A` counts
- Derived `IN`, `OUT`, and `total`
- Direction mapping
- Counting line geometry
- Optional `siteId`
- Optional `operatorNote`
- `appVersion`

Locale is presentation context rather than measurement semantics, so it is not a required V1 field.

The result must not contain:

- Camera images or video
- Pose keypoints
- Bounding Boxes
- Tracking IDs
- Representative-point history
- Crossing-event history
- Camera device ID or label
- User agent
- GPS data
- Debug logs

## 7. QR decision

QR is a transport adapter, not the primary domain model.

```text
People Counter
  -> Measurement Session
  -> immutable Measurement Result
  -> serialization / validation
  -> QR adapter
```

The initial serialization format should be JSON. Compression, Base64URL encoding, and signatures will not be introduced until measured payload size or concrete security requirements justify them. Duplicate imports should be handled using `sessionId`.

## 8. Multilingual decision

Domain and Composable layers should move toward storing error codes, validation codes, and parameters instead of translated messages. Translation belongs in the presentation layer.

Changing locale must not reset or recreate:

- Camera or `MediaStream`
- Detector
- Tracking
- Counter
- Counting Line
- Measurement Session

New Phase 5 errors and statuses should be code-first wherever practical. Translation resources must remain compatible with future offline caching.

## 9. Demo Mode decision

Demo Mode will reuse the production measurement pipeline:

```text
Camera MediaStream -> stable HTMLVideoElement --+
                                               |
Bundled Demo Video -> stable HTMLVideoElement --+
                                               v
                                        Pose Detection
                                               |
                                           Tracking
                                               |
                                        Line Crossing
                                               |
                                        People Counter
```

The minimum future input abstraction candidate is a `VideoSource` discriminated union. A more general `FrameSource` abstraction will not be introduced at this stage.

Every Demo Mode result must use `sourceKind: demo`.

## 10. Demo loop boundary

At each Demo video loop boundary:

- Pose tracker state must reset.
- Line Crossing state must reset.

This prevents a person at the end of the video from being treated as the same track as a person at the beginning. Whether the Counter resets on every loop will be decided with the Demo Mode UX implementation.

## 11. Phase 5 guardrails

Phase 5 covers actual inference benchmarks, input dimensions such as 256 and 192, adaptive quality, and hysteresis.

Phase 5 must follow these rules:

- Do not hard-code device names.
- Keep model source separate from performance configuration.
- Keep `HTMLVideoElement` as the Pose input boundary.
- Do not include benchmark data in `MeasurementResult`.
- Do not start Demo Mode or Offline implementation alongside the performance work.

## 12. Deferred work

The following will not be implemented before Phase 5:

- Service Worker
- PWA support
- MoveNet self-hosting
- IndexedDB result persistence
- Measurement Session implementation
- QR generator library
- QR scanner
- i18n library
- Translations
- `VideoSource` implementation
- Demo video asset
- Demo Mode UI

## 13. Recommended future order

### Phase 5

- Performance measurement and adaptive MoveNet configuration

### After Phase 5

1. Measurement Session and Measurement Result
2. Multilingual foundation
3. `VideoSource` and Demo Mode
4. MoveNet self-hosting
5. QR transport

### Before public release

1. Service Worker and offline cache
2. Offline end-to-end verification
3. QR offline verification
4. Demo Mode offline verification
5. Japanese and English verification

## 14. Decision boundary

These decisions summarize the completed audit. They do not authorize implementation of the deferred features or add new product architecture beyond the boundaries recorded above.
