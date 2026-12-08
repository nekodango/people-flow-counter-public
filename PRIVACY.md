# People Flow Counter · Privacy notice

The following describes the public online Beta when you use your own camera. Your browser processes the video and counts crossings on your device. It connects to the app host to load the page and to Google’s model service to obtain MoveNet. [日本語](#日本語)

## What happens when you start the camera?

Selecting **Start camera** requests video access. The app does not request microphone input. MoveNet estimates poses from live frames. The app uses body keypoints, detection boxes, and temporary tracking IDs to follow a person across nearby frames and determine which way they cross the line.

The app does not send camera video, individual frames, pose data, or tracking IDs to a server. It has no video recording, still-image saving, face recognition, identification, or authentication feature. **Finish measurement** ends counting. To release the camera, select **Stop camera** in **Camera settings**.

## What stays in page memory?

- While the camera runs, the page holds the live stream and temporary detection and tracking data. The camera selector uses device IDs and labels supplied by the browser. The debug view can show recent crossing events, including direction, temporary tracking ID, and time.
- During measurement the page holds the start time, counting line, IN direction, and running counts. The latest finished result contains a random session ID, start and end times, reason for ending, input type, line and direction settings, counts in each direction and their total, and version information. It contains no images, poses, tracking IDs, camera device IDs, or event log.
- Stopping the camera leaves the finished result available. Starting another session resets the live counts. Finishing that session replaces the previous result. Reloading or closing the page clears it. The public Beta keeps results in page memory only. It does not transmit results or export QR codes.

## Which services receive requests?

**App host.** Vercel serves the static site built with Vite. When your browser requests HTML, JavaScript, CSS, and other app files, Vercel may process your IP address and other ordinary connection information. Vercel handles these requests and any associated logs as part of hosting. We have not verified which fields Vercel logs for this Beta or how long it retains them.

**Vercel project settings.** As of December 2, 2026, Web Analytics is disabled. Speed Insights measurement and Drains are not configured. These settings may change.

**Google’s MoveNet distribution service.** When person detection first loads, the browser requests the model definition and weights from TensorFlow Hub (`tfhub.dev`). Requests may be redirected to Google-hosted storage. The delivery servers may receive your IP address and ordinary HTTP request information. The model requests contain no camera frames, poses, or counts.

The Beta app code contains no analytics or telemetry integration and calls no external API to process video or collect counts. A new page or reload requires an online connection for supported use. [Model source and third-party notices](./THIRD_PARTY_NOTICES.md)

## Using a camera around other people

Consider who is in view before starting the camera. Aim it only at the area you need, inform people who may appear, and obtain permission where required. Follow local laws and the facility’s rules. The Beta can miss crossings or count them incorrectly. Do not use it as the sole basis for safety-critical decisions.

## What changes in an opt-in autosave test?

In a designated test build with autosave enabled, the browser writes aggregate results to the test site's IndexedDB. The public Beta has autosave turned off. Test records include a random session ID, start time, start time zone, source type, IN and OUT totals, and the counts, measurement duration and observed duration for each minute. They also include session status, end time and reason when available, the last checkpoint, save time and format and revision numbers. Video, poses, tracking IDs, event logs and free text stay out of these records. Results stay on this device.

Only one tab at a time can save measurements to the same test site in a browser profile. If another tab holds the save lock, or the browser cannot provide it, the app displays a notice and keeps that measurement in page memory until you reload or close the page. A new measurement can try to save again.

Committed checkpoints survive a reload in the same browser profile and site. Closing or hiding the page can interrupt the final save. When the test page opens and can acquire the save lock, it checks unfinished records and marks valid ones as interrupted at their last saved checkpoint. The end time stays unknown, including when the final save failed.

In the test build, open **Measurement history** to view saved sessions and their per-minute counts and durations. For completed or interrupted measurements, you can group the saved minutes into 1-, 5-, 15- or 60-minute intervals. The browser calculates these views in memory without saving additional records. Refresh to read the latest saved checkpoint, including for a measurement that may still be running in another tab. Viewing history does not change the records or send them off this device. The public Beta has no history viewer.

From a measurement’s details, you can permanently delete a completed or interrupted session and all its per-minute data. Confirm the start time and IN/OUT counts before deleting. This affects only that session on this device, in this browser profile and test-site origin. No deletion request is sent to a server. An unconfirmed session must first be finalized by saving or by startup recovery. Deletion requires Web Locks. While a tab is saving or waiting to retry, the save lock prevents deletion. If the record changes, refresh and review it again.

To erase all test results, close all tabs for the test site, then remove that site's data in your browser settings. In Chrome, use the site data settings. On iPhone, use Safari’s **Advanced → Website Data** settings. Removing site data also clears other data for that site.

## 日本語

この説明は、ご自身のカメラでPeople Flow Counterの公開オンラインBetaを試す場合を対象としています。映像の処理と通過回数の集計はお使いの端末のブラウザ内で行います。ページの読み込みにはアプリ配信元、MoveNetモデルの取得にはGoogleのモデル配信元との通信が発生します。

### カメラを開始するとどうなりますか？

「Camera開始」を押すと、カメラ映像の利用許可を求めます。マイク入力は要求しません。MoveNetが映像の各フレームから姿勢を推定し、アプリは体の特徴点・検出枠・一時的な追跡IDを使って、連続するフレーム間で人物を追い、線を横切った方向を判定します。

アプリには、カメラ映像・個々のフレーム・姿勢情報・追跡IDをサーバーへ送る処理はありません。録画、静止画の保存、顔認識、本人の識別・認証の機能もありません。「計測を終了」を押すと集計が終わります。カメラの使用も終えるには、「カメラ設定」の「Camera停止」を押してください。

### ページのメモリに何が残りますか？

- カメラ動作中は映像ストリームと検出・追跡用の一時データを扱います。カメラ選択にはブラウザが提供するカメラの機器IDと名称を使います。詳細表示では、最近の通過イベントの方向・一時的な追跡ID・時刻を確認できます。
- 計測中は開始時刻、判定線、INの方向、進行中のカウントを保持します。直前の計測結果には、ランダムな計測セッションID、開始・終了時刻、終了理由、入力種別、判定線と方向の設定、方向別の回数と合計、バージョン情報が含まれます。映像・姿勢情報・追跡ID・カメラの機器ID・通過イベントログは結果に含まれません。
- カメラを止めても終了した計測の結果は残ります。次の計測を開始するとカウンターが0に戻り、その計測を終了すると直前の結果が置き換わります。ページを再読み込みするか閉じると結果は失われます。公開Betaの計測結果はページのメモリ内でのみ保持されます。結果の外部送信やQR出力は行いません。

### どこに通信しますか？

**アプリ配信元**　VercelがViteでビルドした静的サイトを配信します。ブラウザがHTML・JavaScript・CSSなどを取得する際、VercelはIPアドレスなどの通常の接続情報を処理する場合があります。リクエストの処理や、それに伴うログの取り扱いはVercelのホスティング業務に含まれます。このBetaについて、Vercelがアクセスログに記録する項目や保存期間は確認していません。

**Vercelのプロジェクト設定**　2026年12月2日時点で、Web Analyticsは無効です。Speed Insightsによる計測とDrainsは未設定です。これらの設定は今後変更される場合があります。

**GoogleのMoveNetモデル配信元**　人物検出の初回準備時に、ブラウザはTensorFlow Hub（`tfhub.dev`）からモデルの定義と重みを取得します。Googleのストレージに転送される場合があります。各配信元にはIPアドレスなど通常のHTTP接続情報が伝わり得ます。モデル取得のリクエストに映像フレーム・姿勢情報・カウントは含まれません。

Betaのアプリコードにはアクセス解析・テレメトリーの組み込みはなく、映像処理やカウント収集のために外部APIを利用する処理もありません。新規起動・再読み込みにはオンライン環境が必要です。[モデルの出典と第三者ライセンス](./THIRD_PARTY_NOTICES.md)

### カメラに第三者が映るとき

カメラを開始する前に、誰が映るかを確認してください。撮影範囲を必要な場所に絞り、映り得る方には利用目的を知らせ、必要に応じて許可を得てください。地域の法令や施設の規則を守ってください。Betaの計測値には見逃しや誤検出があり、精度は保証されません。安全に関わる判断には計測値を単独で使わないでください。

### 自動保存を有効にしたテスト環境での取り扱い

専用テストビルドで自動保存を有効にすると、ブラウザはテストサイトのIndexedDBに集計結果を書き込みます。公開Betaでは自動保存はOFFです。保存する項目はランダムな計測ID、開始時刻、開始時のタイムゾーン、入力種別、IN・OUTの合計、各分の人数・計測時間・観測時間です。計測状態、確定できた終了時刻と理由、チェックポイント、保存時刻、形式の版とrevisionも記録します。映像・姿勢情報・追跡ID・イベント履歴・自由記述は保存しません。結果は端末内に留まります。

同じブラウザプロファイルの同じテストサイトで、同時に保存できるのは1つのタブです。別タブが保存用ロックを使用中の場合やブラウザがロックを取得できない場合は、その計測が保存できないことを画面に表示します。結果はページのメモリ内にのみ保持され、再読み込みやタブを閉じると失われます。新しい計測では改めて保存を試みます。

保存が完了した分は、同じブラウザプロファイルで同じサイトを再読み込みしても残ります。ページを閉じたり非表示にしたりすると、最後の書込みが完了しない場合があります。テストページを開いた際に保存用ロックを取得できた場合は、未完了の履歴を確認し、整合性の取れた計測結果を最後の保存済みチェックポイントまでの中断記録として確定します。最終保存が失敗した場合も含め、終了時刻は不明のままです。

テストビルドの「計測履歴」では、保存済みの計測と、1分ごとの人数・計測時間・観測時間を確認できます。完了または中断が確定した計測は、1・5・15・60分の粒度で表示できます。集計は端末のメモリ上で行い、結果を追加保存しません。「更新」を押すと、別のタブで計測が続いている可能性のある履歴も、最後に保存できた範囲まで読み直せます。閲覧による記録の変更や端末外への送信はありません。公開Betaには履歴画面はありません。

履歴詳細で開始日時とIN・OUT人数を確認し、完了または中断が確定した履歴1件と、その1分ごとの集計データを削除できます。削除後は元に戻せません。対象は、この端末・ブラウザプロファイル・テストサイトのオリジン内の選択した履歴だけです。削除操作をサーバーに送信することはありません。終了未確定の履歴は最終保存または起動時の復元で確定してから削除できます。Web Locks非対応の場合や、保存・再試行待ちなどでロックを取得できない間は削除できません。表示後に内容が変わった場合は、更新して再確認してください。

テスト結果をすべて消去するにはテストサイトのタブをすべて閉じ、ブラウザの設定で対象サイトのデータを削除してください。Chromeではサイトデータの設定、iPhoneではSafariの「詳細 → Webサイトデータ」から操作できます。そのサイトの他のデータも消去されます。
