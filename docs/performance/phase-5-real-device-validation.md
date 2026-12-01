# Phase 5 Real-device Performance Validation

Phase 5-Dでは、端末名やUser Agentを使わず、実際の推論性能から`High (256)`または`Reduced (192)`を選ぶone-way adaptive qualityを5端末で検証した。

これは現在の実装とthresholdに対する実機検証記録であり、正式な対応端末保証一覧ではない。Supported Device MatrixはPhase 6で別途整備する。

## Devices

- Mac
- Xperia 1 II
- iPad
- Teclast T50 mini
- moto g64 5G

## Fast group

Mac、Xperia 1 II、iPadは`High (256)`を維持し、`Reduced (192)`への誤downshiftは確認されなかった。

## Slow group

Teclast T50 miniとmoto g64 5Gは、実測performanceに基づいて`Reduced (192)`へdownshiftし、推論時間と推論間隔が改善した。

### Teclast T50 mini

`High (256)`:

- Inference FPS: 約3.8
- Median inference time: 約250〜256 ms
- Median inference gap: 約255〜260 ms
- P90 inference gap: 約262〜290 ms

`Reduced (192)`:

- Inference FPS: 約5.0
- Median inference time: 約203 ms
- Median inference gap: 約206 ms
- P90 inference gap: 約211 ms
- Gap over 400 ms: 0
- Gap over 500 ms: 0

### moto g64 5G

`High (256)`:

- Inference FPS: 約4.0
- Median inference time: 約235〜283 ms
- Median inference gap: 約239〜306 ms
- P90 inference gap: 最大約432 ms
- Gap over 400 ms: 最大2

`Reduced (192)`:

- Inference FPS: 約5.0
- Median inference time: 約205〜236 ms
- Median inference gap: 約208〜251 ms
- P90 inference gap: 約209〜294 ms
- Gap over 400 ms: 0

## Accuracy observation

Teclast T50 miniでは、`Reduced (192)`への切替後にBounding Boxが以前より途切れにくく、Line Crossingも安定したように見えた。これは実機上の観察であり、正式な検出精度またはcount精度の保証ではない。小さい人物や遠距離の人物を含む精度は継続して確認する。

## Initial interaction observation

Teclast T50 miniでは、Camera開始直後の`High (256)`性能評価中に判定線のcandidate表示が指へ十分追従しない場合が観察された。main threadまたはGPUのcontentionが有力な仮説だが、performance traceによる原因確定には至っていない。

この初期体験への対策として、人物検出がinteraction-readyになるまで新しい判定線編集の開始だけを一時的に無効化する。Pose inferenceとadaptive quality評価は継続し、Fast端末はpost-warm-upのfast sampleから早期に操作可能とする。Slow端末は必要なdownshift後、最初のaccepted inferenceで操作可能とする。

Fast端末でもCamera開始からinteraction-readyまで数秒のinitial preparationが発生する場合がある。Phase 5-E5では待ち時間やperformance thresholdを変更せず、実際の状態を「Camera準備」「人物検出準備」「端末に合わせた調整」の最大3段階へまとめて表示する。これは進行状況を伝えるUX改善であり、warm-up、sampling、early-ready、adaptive downshiftのアルゴリズムは変更しない。

## Architecture

- quality選択はactual runtime performanceに基づく
- device name hardcodingを使用しない
- User Agent sniffingを使用しない
- 自動変更は`High (256)`から`Reduced (192)`へのone-way downshiftのみ
- downshift時もCamera stream、Counter、IN／OUT mapping、確定判定線を維持する
- Tracker、smoothing、Pose、Line Crossingのtransient stateだけを新しいqualityへ切り替える

## Known limitations

- Runtime dimension変更は`@tensorflow-models/pose-detection@2.1.3`のprivate internal contractへadapter内で限定的に依存する
- `Reduced (192)`におけるsmall／distant personの検出精度は継続確認が必要
- 現在のthresholdは今回の5端末検証に基づき、将来の追加実測で再評価する可能性がある
- Supported Device MatrixはPhase 6で別途整備する
