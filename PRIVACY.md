# People Flow Counter · Privacy notice

This notice covers the online Beta when you use your own camera. Your browser processes the video and counts crossings on your device. It connects to the app host to load the page and to Google’s model service to obtain MoveNet. [日本語](#日本語)

## What happens when you start the camera?

Selecting **Start camera** requests video access. The app does not request microphone input. MoveNet estimates poses from live frames. The app uses body keypoints, detection boxes, and temporary tracking IDs to follow a person across nearby frames and determine which way they cross the line.

The app does not send camera video, individual frames, pose data, or tracking IDs to a server. It has no video recording, still-image saving, face recognition, identification, or authentication feature. **Finish measurement** ends counting. To release the camera, select **Stop camera** in **Camera settings**.

## What stays in page memory?

- While the camera runs, the page holds the live stream and temporary detection and tracking data. The camera selector uses device IDs and labels supplied by the browser. The debug view can show recent crossing events, including direction, temporary tracking ID, and time.
- During measurement the page holds the start time, counting line, IN direction, and running counts. The latest finished result contains a random session ID, start and end times, reason for ending, input type, line and direction settings, counts in each direction and their total, and version information. It contains no images, poses, tracking IDs, camera device IDs, or event log.
- Stopping the camera leaves the finished result available. Starting another session resets the live counts. Finishing that session replaces the previous result. Reloading or closing the page clears it. The app does not transmit results, write them to persistent storage, keep a session history, or export QR codes.

## Which services receive requests?

**App host.** Vercel serves the static site built with Vite. When your browser requests HTML, JavaScript, CSS, and other app files, Vercel may process your IP address and other ordinary connection information. Vercel handles these requests and any associated logs as part of hosting. We have not verified which fields Vercel logs for this Beta or how long it retains them.

**Vercel project settings.** As of December 2, 2026, Web Analytics is disabled. Speed Insights measurement and Drains are not configured. Vercel Authentication restricts access to all deployments (Deployment Protection is set to **All Deployments**). These settings may change.

**Google’s MoveNet distribution service.** When person detection first loads, the browser requests the model definition and weights from TensorFlow Hub (`tfhub.dev`). Requests may be redirected to Google-hosted storage. The delivery servers may receive your IP address and ordinary HTTP request information. The model requests contain no camera frames, poses, or counts.

The Beta app code contains no analytics or telemetry integration and calls no external API to process video or collect counts. A new page or reload requires an online connection for supported use. [Model source and third-party notices](./THIRD_PARTY_NOTICES.md)

## Using a camera around other people

Consider who is in view before starting the camera. Aim it only at the area you need, inform people who may appear, and obtain permission where required. Follow local laws and the facility’s rules. The Beta can miss crossings or count them incorrectly. Do not use it as the sole basis for safety-critical decisions.

## 日本語

この説明は、ご自身のカメラでPeople Flow CounterのオンラインBetaを試す場合を対象としています。映像の処理と通過回数の集計はお使いの端末のブラウザ内で行います。ページの読み込みにはアプリ配信元、MoveNetモデルの取得にはGoogleのモデル配信元との通信が発生します。

### カメラを開始するとどうなりますか？

「Camera開始」を押すと、カメラ映像の利用許可を求めます。マイク入力は要求しません。MoveNetが映像の各フレームから姿勢を推定し、アプリは体の特徴点・検出枠・一時的な追跡IDを使って、連続するフレーム間で人物を追い、線を横切った方向を判定します。

アプリには、カメラ映像・個々のフレーム・姿勢情報・追跡IDをサーバーへ送る処理はありません。録画、静止画の保存、顔認識、本人の識別・認証の機能もありません。「計測を終了」を押すと集計が終わります。カメラの使用も終えるには、「カメラ設定」の「Camera停止」を押してください。

### ページのメモリに何が残りますか？

- カメラ動作中は映像ストリームと検出・追跡用の一時データを扱います。カメラ選択にはブラウザが提供するカメラの機器IDと名称を使います。詳細表示では、最近の通過イベントの方向・一時的な追跡ID・時刻を確認できます。
- 計測中は開始時刻、判定線、INの方向、進行中のカウントを保持します。直前の計測結果には、ランダムな計測セッションID、開始・終了時刻、終了理由、入力種別、判定線と方向の設定、方向別の回数と合計、バージョン情報が含まれます。映像・姿勢情報・追跡ID・カメラの機器ID・通過イベントログは結果に含まれません。
- カメラを止めても終了した計測の結果は残ります。次の計測を開始するとカウンターが0に戻り、その計測を終了すると直前の結果が置き換わります。ページを再読み込みするか閉じると結果は失われます。アプリに結果の外部送信・永続保存・計測履歴の保存・QR出力の機能はありません。

### どこに通信しますか？

**アプリ配信元**　VercelがViteでビルドした静的サイトを配信します。ブラウザがHTML・JavaScript・CSSなどを取得する際、VercelはIPアドレスなどの通常の接続情報を処理する場合があります。リクエストの処理や、それに伴うログの取り扱いはVercelのホスティング業務に含まれます。このBetaについて、Vercelがアクセスログに記録する項目や保存期間は確認していません。

**Vercelのプロジェクト設定**　2026年12月2日時点で、Web Analyticsは無効です。Speed Insightsによる計測とDrainsは未設定です。Deployment Protectionは **All Deployments** に設定され、すべてのデプロイへのアクセスをVercel Authenticationで制限しています。これらの設定は今後変更される場合があります。

**GoogleのMoveNetモデル配信元**　人物検出の初回準備時に、ブラウザはTensorFlow Hub（`tfhub.dev`）からモデルの定義と重みを取得します。Googleのストレージに転送される場合があります。各配信元にはIPアドレスなど通常のHTTP接続情報が伝わり得ます。モデル取得のリクエストに映像フレーム・姿勢情報・カウントは含まれません。

Betaのアプリコードにはアクセス解析・テレメトリーの組み込みはなく、映像処理やカウント収集のために外部APIを利用する処理もありません。新規起動・再読み込みにはオンライン環境が必要です。[モデルの出典と第三者ライセンス](./THIRD_PARTY_NOTICES.md)

### カメラに第三者が映るとき

カメラを開始する前に、誰が映るかを確認してください。撮影範囲を必要な場所に絞り、映り得る方には利用目的を知らせ、必要に応じて許可を得てください。地域の法令や施設の規則を守ってください。Betaの計測値には見逃しや誤検出があり、精度は保証されません。安全に関わる判断には計測値を単独で使わないでください。
