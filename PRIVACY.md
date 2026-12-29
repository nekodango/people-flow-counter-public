# People Flow Counter · Privacy notice

The following describes the public online Beta when you use your own camera. Your browser processes the video and counts crossings on your device. It connects to the app host to load the page and to Google’s model service to obtain MoveNet. [日本語](#日本語)

Please try the online Beta where only you appear on camera. We do not currently recommend installing it where others may enter the frame or using it in public spaces.

## What happens when you start the camera?

Selecting **Start camera** requests video access. The app does not request microphone input. MoveNet estimates detection boxes and body keypoints from live frames. These points include the nose, eyes, and ears. The tracker matches overlapping boxes across frames and assigns temporary IDs to follow movement. The app uses the bottom center of each box to determine which way a person crosses the line.

The app does not record video or save still images. It has no face recognition, identification, or authentication feature. It does not send camera video, individual frames, pose data, detection boxes, tracking IDs, or crossing events to a server.

**Finish measurement** ends counting. The camera stays on, so detection and tracking can continue. To turn the camera off, select **Stop camera** in **Camera settings**.

## What stays in page memory?

- When the page opens, the app asks the browser which cameras it can list in the camera selector. This does not start the video stream. Selecting **Stop camera** clears the selected device ID, but device IDs and labels in the list may remain in page memory. They are not part of the measurement result.
- While the camera runs, the page holds the live stream and temporary detection and tracking data. The detection overlay shows temporary tracking IDs. The debug view can show up to 10 recent crossing events, including direction, temporary tracking ID, and time. Events can appear before or after a measurement, but only crossings during a measurement count toward its totals.
- To prevent double counting, the counter keeps the line ID, tracking ID, direction, and crossing time for events with the latest timestamp. These can remain in page memory even after you stop the camera. Resetting the counter, starting another measurement, or reloading or closing the page clears them.
- During measurement the page holds the start time, counting line, IN direction, and running counts. It also keeps per-minute counts, measurement duration, and observed duration until the next measurement starts or you reload or close the page.
- The latest finished result contains a random session ID, start and end times, reason for ending, input type, line and direction settings, counts in each direction and their total, and version information. It contains no images, poses, tracking IDs, camera device IDs, or event log.
- Stopping the camera leaves the finished result available. Starting another session resets the live counts. Finishing that session replaces the previous result. Reloading or closing the page clears it.

The public Beta keeps results in page memory only and does not transmit them. It offers no session history, CSV or QR export, or local video input for evaluation. The autosave and history features described below are specific to a test build.

## Which services receive requests?

**App host.** Vercel may process your IP address and other ordinary connection information when your browser requests HTML, JavaScript, CSS, and other app files. Vercel handles these requests and any associated logs as part of hosting. We have not verified which fields Vercel logs for this Beta or how long it retains them.

**Vercel project settings.** On December 2, 2026, Web Analytics was disabled and Speed Insights measurement and Drains were not configured. The current settings are unconfirmed.

**Google’s MoveNet distribution service.** When person detection first loads, the browser uses the model loader’s default TensorFlow Hub address (`tfhub.dev`) to request MoveNet MultiPose Lightning v1. It downloads the model definition and weights separately from the app.

In a separate test of the model loader on December 27, 2026, requests for the model definition and weights went from `tfhub.dev` through `www.kaggle.com` to `storage.googleapis.com`. The current delivery route may differ.

The delivery servers may receive your IP address and ordinary HTTP request information. The model requests contain no camera frames, poses, tracking IDs, or counts.

The Beta app code contains no analytics or telemetry integration and calls no external API to process video or collect counts. A new page or reload requires an online connection for supported use. [Model source and third-party notices](./THIRD_PARTY_NOTICES.md)

## Using a camera around other people

Before starting the camera, check that only you will be in view. If someone else might enter the frame, choose a different location or camera angle first. The app cannot limit detection to you.

Explain why you are using the camera to anyone who might enter the frame and obtain permission where required. Follow local laws and the facility’s rules. Even with permission, please keep only yourself in view.

If someone else enters the frame, end any active session with **Finish measurement**. Then select **Stop camera** in **Camera settings** and adjust the camera angle before restarting.

The Beta can miss crossings or count them incorrectly. Do not use it as the sole basis for safety-critical decisions.

## What changes in an opt-in autosave test?

In a designated test build with autosave enabled, the browser writes aggregate results to the test site's IndexedDB. The public Beta has autosave turned off. Test records include a random session ID, start time, start time zone, source type, IN and OUT totals, and the counts, measurement duration and observed duration for each minute. They also include session status, end time and reason when available, the last checkpoint, save time and format and revision numbers. Video, poses, tracking IDs, event logs and free text stay out of these records. Results stay on this device.

Only one tab at a time can save measurements to the same test site in a browser profile. If another tab holds the save lock, or the browser cannot provide it, the app displays a notice and keeps that measurement in page memory until you reload or close the page. A new measurement can try to save again.

Committed checkpoints survive a reload in the same browser profile and site. Closing or hiding the page can interrupt the final save. When the test page opens and can acquire the save lock, it checks unfinished records and marks valid ones as interrupted at their last saved checkpoint. The end time stays unknown, including when the final save failed.

In the test build, open **Measurement history** to view saved sessions and their per-minute counts and durations. For completed or interrupted measurements, you can group the saved minutes into 1-, 5-, 15- or 60-minute intervals. The browser calculates these views in memory without saving additional records. Refresh to read the latest saved checkpoint, including for a measurement that may still be running in another tab. Viewing history does not change the records or send them off this device. The public Beta has no history viewer.

From a measurement’s details, you can permanently delete a completed or interrupted session and all its per-minute data. Confirm the start time and IN/OUT counts before deleting. This affects only that session on this device, in this browser profile and test-site origin. No deletion request is sent to a server. An unconfirmed session must first be finalized by saving or by startup recovery. Deletion requires Web Locks. While a tab is saving or waiting to retry, the save lock prevents deletion. If the record changes, refresh and review it again.

To erase all test results, close all tabs for the test site, then remove that site's data in your browser settings. In Chrome, use the site data settings. On iPhone, use Safari’s **Advanced → Website Data** settings. Removing site data also clears other data for that site.

## 日本語

この説明は、ご自身のカメラでPeople Flow Counterの公開オンラインBetaを試す場合を対象としています。映像の処理と通過回数の集計はお使いの端末のブラウザ内で行います。ページの読み込みにはアプリ配信元、MoveNetモデルの取得にはGoogleのモデル配信元との通信が発生します。

現在のオンラインBetaは、ご自身だけが映る環境でお試しください。第三者が映り得る場所への設置や、公共空間での使用は、現時点では推奨していません。

### カメラを開始するとどうなりますか？

「Camera開始」を押すと、カメラ映像の利用許可を求めます。マイク入力は要求しません。MoveNetは映像から人物の検出枠と体の特徴点を推定します。特徴点には鼻・目・耳の位置も含まれます。アプリはフレーム間で検出枠の重なりを比べ、一時的な追跡IDを付けて人物の動きを追います。線を横切った方向は、検出枠の下辺中央の点で判定します。

アプリには録画、静止画の保存、顔認識、本人の識別・認証の機能はありません。カメラ映像・個々のフレーム・姿勢情報・検出枠・追跡ID・通過イベントをサーバーに送る処理もありません。

「計測を終了」を押すと集計が終わります。カメラは動作したままで、人物の検出・追跡も続くことがあります。カメラを止めるには、「カメラ設定」の「Camera停止」を押してください。

### ページのメモリに何が残りますか？

- ページを開くと、カメラの選択肢を表示するため、ブラウザが提供できる範囲でカメラの一覧を取得します。この操作で映像の取得は始まりません。「Camera停止」を押すと、選択中の機器IDはクリアされますが、一覧の機器IDと名称はページのメモリに残ることがあります。これらは計測結果には含まれません。
- カメラ動作中は映像ストリームと検出・追跡用の一時データを扱います。検出枠には一時的な追跡IDが表示されます。詳細表示では、直近の通過イベントを最大10件まで、方向・一時的な追跡ID・時刻とともに確認できます。計測の開始前や終了後にもイベントが表示されることがありますが、集計対象は計測中の通過だけです。
- 二重計上を防ぐため、カウンターは最後に処理した通過イベント（同時刻のものを含む）の判定線ID・追跡ID・方向・通過時刻を保持します。これらはカメラ停止後もページのメモリに残ることがあります。カウンターのリセット、次の計測の開始、ページの再読み込みや終了で消えます。
- 計測中は開始時刻、判定線、INの方向、進行中のカウントを保持します。1分ごとの回数・計測時間・観測時間は、次の計測の開始、ページの再読み込みや終了まで残ります。
- 直前の計測結果には、ランダムな計測セッションID、開始・終了時刻、終了理由、入力種別、判定線と方向の設定、方向別の回数と合計、バージョン情報が含まれます。映像・姿勢情報・追跡ID・カメラの機器ID・通過イベントログは結果に含まれません。
- カメラを止めても終了した計測の結果は残ります。次の計測を開始するとカウンターが0に戻り、その計測を終了すると直前の結果が置き換わります。ページを再読み込みするか閉じると結果は失われます。

公開Betaの計測結果はページのメモリ内でのみ保持し、外部に送信しません。計測履歴、CSV・QR出力、評価用のローカル動画入力は利用できません。後述の自動保存と計測履歴は専用テストビルドの機能です。

### どこに通信しますか？

**アプリ配信元**　ブラウザがVercelからHTML・JavaScript・CSSなどを取得する際、VercelはIPアドレスなどの通常の接続情報を処理する場合があります。リクエストの処理や、それに伴うログの取り扱いはVercelのホスティング業務に含まれます。このBetaについて、Vercelがアクセスログに記録する項目や保存期間は確認していません。

**Vercelのプロジェクト設定**　2026年12月2日の確認時点では、Web Analyticsは無効で、Speed Insightsによる計測とDrainsは未設定でした。現在の設定は未確認です。

**GoogleのMoveNetモデル配信元**　人物検出の初回準備時に、ブラウザはローダーの既定の接続先であるTensorFlow Hub（`tfhub.dev`）にMoveNet MultiPose Lightning v1をリクエストし、アプリとは別にモデルの定義と重みを取得します。

2026年12月27日にモデルの取得処理だけを試験した際は、モデル定義と重みのリクエストは、いずれも `tfhub.dev` から `www.kaggle.com` を経由して `storage.googleapis.com` に転送されました。現在の配信経路は異なる場合があります。

各配信元にはIPアドレスなど通常のHTTP接続情報が伝わり得ます。モデル取得のリクエストに映像フレーム・姿勢情報・追跡ID・カウントは含まれません。

Betaのアプリコードにはアクセス解析・テレメトリーの組み込みはなく、映像処理やカウント収集のために外部APIを利用する処理もありません。新規起動・再読み込みにはオンライン環境が必要です。[モデルの出典と第三者ライセンス](./THIRD_PARTY_NOTICES.md)

### カメラに第三者が映るとき

カメラを開始する前に、ご自身だけが映ることを確認してください。他の方が映り込む可能性がある場合は、先に場所や画角を変えてください。アプリに映る人を利用者本人だけに制限する機能はありません。

映り得る方には利用目的を知らせ、必要に応じて許可を得てください。地域の法令や施設の規則を守ってください。許可を得た場合も、ご自身だけが映る環境でお試しください。

第三者が映った場合は、計測中なら先に「計測を終了」を押し、「カメラ設定」の「Camera停止」でカメラを止めてください。再開前に画角を見直してください。

Betaの計測値には見逃しや誤検出があり、精度は保証されません。安全に関わる判断には計測値を単独で使わないでください。

### 自動保存を有効にしたテスト環境での取り扱い

専用テストビルドで自動保存を有効にすると、ブラウザはテストサイトのIndexedDBに集計結果を書き込みます。公開Betaでは自動保存はOFFです。保存する項目はランダムな計測ID、開始時刻、開始時のタイムゾーン、入力種別、IN・OUTの合計、各分の人数・計測時間・観測時間です。計測状態、確定できた終了時刻と理由、チェックポイント、保存時刻、形式の版とrevisionも記録します。映像・姿勢情報・追跡ID・イベント履歴・自由記述は保存しません。結果は端末内に留まります。

同じブラウザプロファイルの同じテストサイトで、同時に保存できるのは1つのタブです。別タブが保存用ロックを使用中の場合やブラウザがロックを取得できない場合は、その計測が保存できないことを画面に表示します。結果はページのメモリ内にのみ保持され、再読み込みやタブを閉じると失われます。新しい計測では改めて保存を試みます。

保存が完了した分は、同じブラウザプロファイルで同じサイトを再読み込みしても残ります。ページを閉じたり非表示にしたりすると、最後の書込みが完了しない場合があります。テストページを開いた際に保存用ロックを取得できた場合は、未完了の履歴を確認し、整合性の取れた計測結果を最後の保存済みチェックポイントまでの中断記録として確定します。最終保存が失敗した場合も含め、終了時刻は不明のままです。

テストビルドの「計測履歴」では、保存済みの計測と、1分ごとの人数・計測時間・観測時間を確認できます。完了または中断が確定した計測は、1・5・15・60分の粒度で表示できます。集計は端末のメモリ上で行い、結果を追加保存しません。「更新」を押すと、別のタブで計測が続いている可能性のある履歴も、最後に保存できた範囲まで読み直せます。閲覧による記録の変更や端末外への送信はありません。公開Betaには履歴画面はありません。

履歴詳細で開始日時とIN・OUT人数を確認し、完了または中断が確定した履歴1件と、その1分ごとの集計データを削除できます。削除後は元に戻せません。対象は、この端末・ブラウザプロファイル・テストサイトのオリジン内の選択した履歴だけです。削除操作をサーバーに送信することはありません。終了未確定の履歴は最終保存または起動時の復元で確定してから削除できます。Web Locks非対応の場合や、保存・再試行待ちなどでロックを取得できない間は削除できません。表示後に内容が変わった場合は、更新して再確認してください。

テスト結果をすべて消去するにはテストサイトのタブをすべて閉じ、ブラウザの設定で対象サイトのデータを削除してください。Chromeではサイトデータの設定、iPhoneではSafariの「詳細 → Webサイトデータ」から操作できます。そのサイトの他のデータも消去されます。
