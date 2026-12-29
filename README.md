# People Flow Counter · Online Beta

People Flow Counter uses Google’s MoveNet model to estimate poses in your browser. The app uses detection boxes and temporary tracking IDs to follow movement between frames without identifying people. Draw a line across a walking route and the app counts crossings in each direction as **IN** or **OUT**. A camera-equipped phone, tablet, or computer is enough. No dedicated counting equipment is required.

**Please try the online Beta where only you appear on camera.** We do not currently recommend installing it where others may enter the frame or using it in public spaces.

![People Flow Counter showing the counting line and an OUT count of 1](./docs/images/demo-screenshot.png)

**[Open the live demo (online Beta)](https://people-flow-counter-public.vercel.app/)**

The app does not record camera video. Video and measurement results stay in your browser. Loading the app and downloading MoveNet require an internet connection. [Privacy notice](./PRIVACY.md) · [日本語の使い方](#日本語)

## Quick Demo

This edited clip shows a crossing in each direction. One adds 1 to OUT and the other adds 1 to IN.

![The OUT and IN counters update beside the camera view as people cross the line](./docs/images/demo-counting.gif)

## Try it with your camera

If someone else enters the frame, end any active session with **Finish measurement**. Then select **Stop camera** in **Camera settings** and adjust the camera angle before restarting.

1. Open People Flow Counter in your browser. Use the **Language** menu at the top to switch between English and 日本語.
2. Select **Start camera** and allow camera access when prompted. To choose another available camera or switch between front and rear, open **Camera settings**.
3. Wait until you see the live video and **Set counting line** becomes available. The first start may take a moment while the model loads and adjusts to your device.
4. Select **Set counting line**, drag across the walking route on the video, then select **Use this line**. Check the IN and OUT labels on either side. Use **Reverse IN / OUT direction** if needed.
5. Select **Start measurement**. IN and OUT start at zero. Keep the page visible. The camera, line, and direction are locked during measurement.
6. Walk across the line between its endpoints. The point at the bottom center of the detection box, near the person’s feet, determines the crossing. A return trip counts in the opposite direction.
7. Select **Finish measurement**. Under **Previous measurement result**, check IN, OUT, start and end times, and the reason the session ended. The camera stays on.
8. To turn the camera off, select **Stop camera** in **Camera settings**. The result stays on the page. Starting another measurement resets the live counters to zero. Finishing it replaces the previous result.

## Browser and device requirements

Use a browser with camera access and working WebGL. Open the app over HTTPS, or use `localhost` for local development. The layout adapts to phones and tablets in portrait and landscape. You can draw the line by touch, mouse, or pen.

- As of December 2, 2026, the online Beta has passed testing over HTTPS on Vercel in **Chrome on Mac** and **Safari on iPhone**.
- A user tested autosave and session history in a dedicated Phase B/C build on Mac Chrome and iPhone Safari. Autosave is off in the public online Beta. [Phase B/C device test results (Japanese)](./docs/testing/phase-bc-real-device-validation-2026-12.md)
- **Earlier performance tests** checked how detection quality adjusts to device speed on Mac, Xperia 1 II, iPad, Teclast T50 mini, and moto g64 5G. There is no recorded retest of the current Beta on Xperia 1 II, iPad, or Teclast T50 mini. [Device test notes (Japanese)](./docs/performance/phase-5-real-device-validation.md)
- Compatibility with other browser and device combinations is unverified.

### Live camera check (December 29, 2026)

The administrator tested the public online Beta alone using each device’s live camera feed. They ran each condition separately, ended each measurement manually, and reported that the final **IN / OUT** counts matched expectations in all six measurements.

| Condition                                 | Expected | iPhone (Safari) | moto g64 5G (Chrome) |
| ----------------------------------------- | -------- | --------------- | -------------------- |
| Empty frame for 30 seconds                | 0 / 0    | 0 / 0           | 0 / 0                |
| One crossing, right to left on screen     | 0 / 1    | 0 / 1           | 0 / 1                |
| Four round trips at a normal walking pace | 4 / 4    | 4 / 4           | 4 / 4                |

Individual crossings were not matched by time. This check did not cover long distances, multiple people, public spaces, or extended use. The deployed revision was not recorded.

## Beta limits

- The browser requests MoveNet separately when person detection first loads. Starting a new page or reloading offline is unsupported.
- The public Beta keeps the latest finished result in page memory only. Reloading or closing the page loses it. Copy down any numbers you need. It does not save results persistently, show session history, or export CSV files or QR codes.
- The public Beta accepts live camera input only. You cannot load local videos for evaluation. Features may differ in development and test builds.
- If person detection fails during measurement, the app ends the session and warns that counts up to the interruption may be incomplete. Stop and restart the camera before trying again. Hiding the page or losing camera input also ends the session.
- Device speed, lighting, distance, and people blocking one another can cause missed or false counts. Accuracy and suitability in crowds, libraries, and other public facilities are unverified. Do not rely on these counts alone for safety-critical decisions.

## 日本語

People Flow Counterは、ご自身のカメラで通過回数を計測できるオンラインBetaです。特別な人数計測機器は不要です。端末のブラウザ内でGoogleのMoveNetが姿勢を推定し、アプリが検出枠と一時的な追跡IDでフレーム間の動きを追います。本人の識別は行いません。設定した線を横切るたびに方向別に **IN** または **OUT** を集計します。

**現在のオンラインBetaは、ご自身だけが映る環境でお試しください。** 第三者が映り得る場所への設置や、公共空間での使用は、現時点では推奨していません。

アプリはカメラ映像を録画・送信せず、計測結果もサーバーに送りません。アプリの読み込みとMoveNetの取得には通信が必要です。[プライバシーについて](./PRIVACY.md#日本語)

[オンラインBetaを開く](https://people-flow-counter-public.vercel.app/) · [カウントの様子を見る（編集済みGIF）](#quick-demo)

### 使い方

第三者が映った場合は、計測中なら先に「計測を終了」を押し、「カメラ設定」の「Camera停止」でカメラを止めてください。再開前に画角を見直してください。

1. ブラウザでPeople Flow Counterを開きます。画面上部の「言語」で日本語と英語を切り替えられます。
2. 「Camera開始」を押し、ブラウザに求められたらカメラの利用を許可します。端末に複数のカメラがある場合は「カメラ設定」でカメラの選択や前面・背面の切替ができます。
3. 映像が表示され、「判定線設定」を押せるようになるまで待ちます。初回はモデルの取得と端末に合わせた調整に時間がかかることがあります。
4. 「判定線設定」を押し、画面上で人の通り道を横切るように線を引いて「この線を使う」を押します。線の両側のINとOUTを確認し、必要なら「IN / OUT方向を反転」を押します。
5. 「計測を開始」を押すと、INとOUTが0から始まります。計測中はページを表示したままにしてください。カメラ・判定線・方向の設定は終了まで固定されます。
6. 線の両端の間を歩いて横切ります。人物を囲む検出枠の下辺中央にある足元の点で通過を判定します。反対側へ戻ると逆方向の通過として数えます。
7. 「計測を終了」を押し、「直前の計測結果」でIN・OUT、開始・終了時刻、終了理由を確認します。カメラはこの時点でも動いています。
8. カメラも止めたいときは、「カメラ設定」の「Camera停止」を押します。停止後も結果は画面に残ります。次の計測を開始するとカウンターは0に戻り、その計測を終了すると直前の結果が更新されます。

### 動作環境と制約

- カメラの利用許可とWebGLが必要です。HTTPSまたは開発時の `localhost` で開いてください。スマートフォン・タブレットの縦画面・横画面に応じて配置が変わり、タッチ・マウス・ペンで線を引けます。
- 2026年12月2日時点で、VercelのHTTPS環境で **MacのChrome** と **iPhoneのSafari** によるオンラインBetaの実機試験に合格しています。
- 利用者がMacのChromeとiPhoneのSafariで、Phase B・Cの専用テストビルドの自動保存と計測履歴を確認しました。公開中のオンラインBetaでは自動保存はOFFです。[Phase B・Cの実機検証記録](./docs/testing/phase-bc-real-device-validation-2026-12.md)
- 過去にはMac、Xperia 1 II、iPad、Teclast T50 mini、moto g64 5Gで端末性能に応じた推論品質の調整を確認しました。Xperia 1 II、iPad、Teclast T50 miniで現行Betaを再試験した記録はありません。[過去の実機試験記録](./docs/performance/phase-5-real-device-validation.md)
- その他の端末・ブラウザの組み合わせは未検証です。

#### ライブ計測の確認（2026年12月29日）

管理者が1人で公開オンラインBetaを使い、各端末のカメラ映像を直接入力して3条件を個別に計測しました。管理者の申告では、全6項目を手動で終了し、いずれも **IN / OUT** の最終集計が期待値と一致しました。

| 条件                 | 期待値 | iPhone（Safari） | moto g64 5G（Chrome） |
| -------------------- | ------ | ---------------- | --------------------- |
| 無人30秒             | 0 / 0  | 0 / 0            | 0 / 0                 |
| 片道1回（画面右→左） | 0 / 1  | 0 / 1            | 0 / 1                 |
| 通常歩行4往復        | 4 / 4  | 4 / 4            | 4 / 4                 |

個々の通過を時刻で照合していません。遠距離、複数人、公共空間、長時間の利用は今回の確認範囲外です。試験時の配信SHAは記録されていません。

#### オンラインBetaの制約

- 人物検出の初回準備時に、ブラウザがMoveNetを別途取得します。オフラインでの新規起動・再読み込みには対応していません。
- 公開Betaでは、直前に終了した計測結果はページのメモリ内だけに残り、再読み込みやページを閉じると失われます。必要な数値は控えてください。結果の永続保存、計測履歴、CSV・QR出力は利用できません。
- 公開Betaの入力はカメラのライブ映像のみです。評価用のローカル動画は読み込めません。開発・試験用ビルドとは利用できる機能が異なる場合があります。
- 計測中に人物検出がエラーで継続できなくなると、自動的に中断します。結果には中断時点の値と、通過人数に漏れがある可能性が表示されます。再度試すときはカメラを停止してから起動してください。ページが非表示になったときやカメラ入力が途切れたときも計測は終了します。
- 端末性能、明るさ、距離、人物の重なりなどにより、見逃しや誤検出が起こり得ます。混雑した場所や図書館などの公共施設での精度・利用適性は保証していません。安全に関わる判断には、計測値を単独で使わないでください。

## Development / 開発

Use npm and Node.js `^22.18.0 || >=24.12.0`. From the repository root, install the locked dependencies and start Vite. Open the localhost URL it prints.

```sh
npm ci
npm run dev
```

| Command              | Purpose / 用途                                                           |
| -------------------- | ------------------------------------------------------------------------ |
| `npm run test:unit`  | Run the Vitest suite once / 単体テスト                                   |
| `npm run type-check` | Check TypeScript and Vue types / 型検査                                  |
| `npm run lint`       | Run Oxlint and ESLint / 静的解析                                         |
| `npm run build`      | Type-check and build the production site in `dist/` / 型検査と本番ビルド |
| `npm run preview`    | Serve the built site locally / ビルド結果のローカル確認                  |

Built with Vue 3, TypeScript, Vite, and TensorFlow.js (WebGL). The MoveNet adapter uses the internal loader from `@tensorflow-models/pose-detection@2.1.3` to load MultiPose Lightning without importing the unused MediaPipe implementation. When updating that dependency, recheck the loader, bounding-box coordinate conversion, and tracking reset. [MoveNet adapter](./src/ml/createMoveNetDetector.ts)

## License / ライセンス

Copyright 2026 nekodango. People Flow Counter’s own code is released under the MIT License. Google distributes MoveNet MultiPose Lightning v1 separately under Apache-2.0. See the third-party notices for the model source, model card, intended uses, and dependency licenses.

本体はMIT Licenseです。GoogleのMoveNetモデルには別途Apache-2.0のライセンス表示があります。モデルの出典・モデルカード・想定用途、依存ソフトウェアのライセンスは第三者ライセンス文書を参照してください。[MIT License](./LICENSE) · [Third-party notices / 第三者ライセンス](./THIRD_PARTY_NOTICES.md)
