# Third-party notices

People Flow Counterの独自部分は Copyright 2026 nekodango、MIT Licenseです。依存ソフトウェア、モデル、テンプレート素材にはそれぞれの提供者の条件が適用されます。[本体ライセンス](./LICENSE)

オンラインBetaのJavaScriptと一緒に配布するライセンス全文・帰属表示は、ソースでは `public/licenses/NOTICES.txt`、静的サイトでは `licenses/NOTICES.txt` にあります。各JavaScriptチャンク内のコメントからこのファイルを参照できます。[配布用全文](./public/licenses/NOTICES.txt)

## ブラウザに届けるコード

バージョンはロックファイルと導入済みファイルで照合し、配布範囲は通常のVite production buildのチャンクに記録されたモジュールIDで確認しました。Viteが記録するnpmパッケージは15件です。ほかに生成コードと、依存の内部に取り込まれているコードがあります。

| ソフトウェアと版 | SPDX | 帰属と本番での使われ方 |
|---|---|---|
| [Vue 3.5.42](https://github.com/vuejs/core) | MIT | Yuxi (Evan) You、Vue contributors。直接依存の `vue` は入口。チャンクに残るのは同版の `@vue/reactivity`、`@vue/runtime-core`、`@vue/runtime-dom`、`@vue/shared`。npmのLICENSEと生成済みモジュールの表示を同梱 |
| [Vue I18n 11.4.27](https://github.com/intlify/vue-i18n) | MIT | kazuya kawaguchi。上流リポジトリの2016年、npmのLICENSEの2020年、モジュールの2026年の著作権表示を保持。`vue-i18n`、`@intlify/core-base`、`@intlify/message-compiler`、`@intlify/shared` は同版。`shared` が記載するVue由来のユーティリティとJason Millerのmittにもクレジットを付与。[mitt](https://github.com/developit/mitt) |
| [TensorFlow.js 4.22.0](https://github.com/tensorflow/tfjs/tree/tfjs-v4.22.0) | Apache-2.0 | Google LLC。WebGL内の一部にGoogle Inc.表記あり。`@tensorflow/tfjs-core`、`@tensorflow/tfjs-converter`、`@tensorflow/tfjs-backend-webgl` に加え、WebGL側が使用する `@tensorflow/tfjs-backend-cpu` のコードも配信。パッケージごとに配信モジュールの著作権表示を採録。[リリース原文](https://github.com/tensorflow/tfjs/blob/tfjs-v4.22.0/LICENSE) |
| [TensorFlow.js Models pose-detection 2.1.3](https://github.com/tensorflow/tfjs-models/tree/pose-detection-v2.1.3/pose-detection) | Apache-2.0 | Google LLC。MoveNetのローダー、推論処理、追跡・フィルターのJavaScriptを配信。モデル重みは別配信。[リリース原文](https://github.com/tensorflow/tfjs-models/blob/pose-detection-v2.1.3/LICENSE) |
| [long.js 4.0.0](https://github.com/dcodeIO/long.js) | Apache-2.0 | npmの著者表示はDaniel Wirtz。READMEはGoogle Closure Library由来と明記。インストール済みの `long/LICENSE` に個別の権利者名は記されていない |
| [seedrandom 3.0.5](https://github.com/davidbau/seedrandom) | MIT | David Bau。主実装のMIT本文と、Aleaの原作者Johannes Baagøeの個別MIT表示を同梱。他の疑似乱数アルゴリズムの原作者も同梱テキストに記載 |
| [Vite 8.3.8](https://github.com/vitejs/vite)、[Vite Vue plugin 6.0.8](https://github.com/vitejs/vite-plugin-vue)、[Rolldown 1.2.19](https://github.com/rolldown/rolldown) | MIT | ビルドツールのうちpreload、Vue export、モジュール相互運用の短いヘルパーが配信JSに入る。VoidZero、Vite contributors、Evan Youほか各原文の表示、preloadのGuy Bedfordへの帰属、Rolldownの `THIRD-PARTY-LICENSE`（Rollup contributors、Evan Wallace）を同梱 |
| [Microsoft TypeScriptの生成ヘルパー](https://github.com/microsoft/tslib) | 0BSD | Microsoft Corporation。上流のコンパイル済みJSに `__awaiter` 等を含む。ヘルパーを生成したコンパイラーの版は不明。ロックされた `tslib` は2.4.0で、この版のライセンス全文を同梱。独立したtslibモジュールはチャンク一覧にない |

TensorFlow.jsとpose-detectionの該当npmパッケージにはルートのLICENSEがありません。実装ヘッダー、上流の該当リリースのLICENSE、Apache公式本文を照合しました。該当リリースのツリーと使用パッケージから、別途同梱すべき独立のApache NOTICEファイルは見つかりませんでした。seedrandomは実装ファイル自体に許諾全文を収録しています。Viteの自動抽出で本文が空になるこれらのパッケージも、配布用全文に収録しています。[Apache License 2.0 第4条](https://www.apache.org/licenses/LICENSE-2.0)

## Google MoveNet MultiPose Lightning

**提供者はGoogle、モデル形式はTensorFlow.js、バージョンは1、モデルのライセンス表示はApache-2.0です。** モデルカードの著者はFrancois Belletti、Yu-Hui Chen、Ard Oerlemans、Ronny Votelです。クライアントに配布する推論コードには上表のTensorFlow.jsとpose-detectionの条件が適用されます。[Googleの配布仕様](https://github.com/tensorflow/tfhub.dev/blob/master/assets/docs/google/models/movenet/multipose/lightning/tfjs/1.md) · [公式モデルカード](https://storage.googleapis.com/movenet/MoveNet.MultiPose%20Model%20Card.pdf)

通常のカメラ画面はモデルURLを上書きせず、pose-detection 2.1.3の既定値 `https://tfhub.dev/google/tfjs-model/movenet/multipose/lightning/1` を使います。TFJSが生成する `/model.json?tfjs-format=file` へのGETは、確認時にはGoogleのストレージに転送され、モデル定義と重みのマニフェストが返りました。ブラウザはモデル定義・重みを外部提供者から取得します。本リポジトリと現行の静的配布物にはモデルファイルを含めていません。[ローダー](https://github.com/tensorflow/tfjs-models/blob/pose-detection-v2.1.3/pose-detection/src/movenet/constants.ts)

**用途とライセンス。** モデルカードが想定するのは一般端末での近距離の運動・フィットネス等です。監視と本人識別を想定用途の範囲外とし、許容範囲を超える利用についてはモデル所有者への事前相談を案内しています。オンラインBetaは利用者のカメラで姿勢と一時的な追跡IDを端末内処理し、通過を集計します。本人の照合、映像の保存・送信は行いません。それでも、公共空間の第三者を継続観測する設置では、匿名集計でも監視と受け取られる余地があります。Apache本文上の許諾と、提供者が示した用途境界の両方を踏まえ、そのような運用を案内する前に、観測対象・場所・期間・保存項目を示してモデル所有者に用途適合性を確認し、必要に応じて法的判断を受けてください。[モデル配布文書のIntended UseとLicense](https://github.com/tensorflow/tfhub.dev/blob/master/assets/docs/google/models/movenet/multipose/lightning/tfjs/1.md#intended-use)

現行版ではモデル名・提供元・版・ライセンス・モデルカードを明示し、配布する推論コードのライセンス全文を添付します。モデルの取得には外部配信サービスの条件も関わります。将来、重みをGit、Vercel、オフラインパック等から再配布するときは、取得した正確な版と来歴を記録し、その配布物に含まれるライセンス、著作権表示、適用されるNOTICEを確認して同梱します。変更したファイルには変更表示を付け、モデルカードと用途説明も配布先で読めるようにします。[Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0)

### How People Flow Counter uses MoveNet

**Counting crossings.** Your browser downloads Google’s MoveNet MultiPose Lightning v1 and runs it on your device to estimate body poses. The online Beta uses temporary tracking IDs to follow movement between frames. It counts crossings of the line you draw as IN or OUT based on the direction of travel.

**Privacy.** The app does not record video, save still images, recognize faces, or identify people. It does not send camera frames, pose data, tracking IDs, or counts to a server.

**Trying the Beta.** Please make sure only you appear on camera. We do not currently recommend using the Beta in public spaces or anywhere others might enter the frame.

**Scope of use.** The MoveNet model card lists surveillance and identity recognition as out of scope. Before recommending public use, we want to clarify whether Google considers continuous counting of passersby in public spaces a form of surveillance, even if the app reports only aggregate counts.

## 間接依存・開発環境

2027年1月2日、Debian 13（Linux x64）で npm 11.21.3 の `npm ci --ignore-scripts --no-audit --no-fund` を実行し、ルートを除く359ロックパス（実パッケージ名と版の組合せ352件）を照合しました。310件が導入済みで、49件は未導入の任意依存です。台帳にはnpmエイリアス・ネストした重複も個別に残し、パッケージ名、版、直接／間接の関係、配布範囲、宣言・確認したライセンス、帰属、プロジェクトURL、全文の所在、追加表示、確認事項を記載しています。[全依存の台帳（TSV）](./docs/licenses/npm-inventory.tsv)

| 台帳の配布区分 | ロックパス数 | 配布時の扱い |
|---|---:|---|
| `chunk` | 15 | 実際の本番チャンクにモジュールIDあり。配布用全文とビルド時の自動一覧で確認 |
| `entry` | 1 | Vueの直接の入口。残る4個の実装パッケージとともに表示 |
| `helper` | 3 | 生成ヘルパーの出所。各ツールの実行環境は配布しない |
| `non-shipped` | 47 | 通常依存・peerのうち当該パッケージのモジュールがチャンクにないもの。例はMediaPipe Pose、WebGPU・WASMバックエンド、型定義、コンパイラー、ビルド時にプライバシー説明をHTML化する server-renderer。アプリに同梱する場合は再調査 |
| `dev` | 244 | ローカルの開発・テスト・ビルド依存。IndexedDBの単体テストで使う fake-indexeddb も含む。ツール自体を再配布する場合は当該パッケージと内包物の条件を確認 |
| `optional-absent` | 49 | この環境で未導入のネイティブ依存43件とRolldownのWASM関連6件。今回、未導入のRolldownネイティブ14件とWASM関連6件のnpm梱包を確認。ほか3件は過去の調査記録を保持し、残り26件の個別アーカイブの著作権・NOTICEは未確認 |

Rolldown 1.2.19が追加した任意の `@rolldown/binding-wasm32-wasi` とその依存5件は、今回のビルド環境には導入されず、ブラウザにも配信されません。`@napi-rs/wasm-runtime@1.2.6` のMIT本文は[該当版の上流LICENSE](https://github.com/napi-rs/napi-rs/blob/4fff029f67693d08be0ff16818eb9ead2637a99e/LICENSE)で照合しました。ツールを再配布する場合は、同梱の `dist/fs.js` にあるMIT・BSD-3-Clauseの表示と、`@tybys/wasm-util` が記載するNode.js由来のコードにも注意してください。

配布区分のうち導入の有無は確認環境に依存します。今回導入した Linux x64 用の oxlint・Rolldown のバインディングと lightningcss は梱包ファイルを確認しました。ネイティブバイナリ内部の表示は未調査です。

台帳内の単純なファイル名は当該 `lock_path` からの相対パスです。`family:` は同系列ツールの参照、`upstream reference` は上流の補助資料です。権利者の記載が見つからない箇所では、著者表示を別記しました。追加表示の欄は確認したファイル・既知の組込みに基づき、ファイル内の個別の表示も有効です。開発環境や `node_modules` 一式を配布するときはこのBeta向けの添付文書だけを流用せず、各原文を保ってください。

- `memorystream@0.3.1` はロックのライセンス宣言が空ですが、導入済みLICENSEはDmitry NizovtsevのMITです。
- 開発用の `glob@15.0.21` は旧版 `10.5.0` のISCからBlueOak-1.0.0に変わりました。別経路の `glob@7.2.3` は引き続きISCです。`glob@15.0.21` と `minimatch@11.0.33` の圧縮版には、MITの `brace-expansion` と `balanced-match` も含まれます。ツールを再配布する際は、台帳に記載した各ライセンスと帰属表示を確認してください。
- テスト用の `@vue/test-utils@2.5.1` は `js-beautify` の整形処理を内包しています。`editorconfig@4.0.3` が使う `verkit@0.5.0` はKevin DengによるMITライセンスのライブラリです。これらの開発依存はブラウザ向けの配信コードに含まれません。
- 開発用の `postcss-selector-parser@7.1.8` は `cssesc@3.0.0` を独立した依存から外し、そのコードを改変して内包しています。npm配布物の `dist/util/cssesc.js` には、[上流ソース](https://github.com/postcss/postcss-selector-parser/blob/7.1.8/src/util/cssesc.js)と同じ Mathias Bynens の著作権表示とMITライセンス全文があります。再配布時は本体の `LICENSE-MIT` とともにこの表示を保持してください。
- Lintで使う `eslint-scope@9.1.3` は `esrecurse@4.3.0` のコードを内包しています。独立した依存はなくなりましたが、[lib/visitor.js](https://github.com/eslint/js/blob/74c5949121d1d4d8a711711edb6635d79c4b9eb7/packages/eslint-scope/lib/visitor.js) と `dist/eslint-scope.cjs` に Copyright (C) 2014 Yusuke Suzuki <utatane.tea@gmail.com> とBSD-2-Clause全文があります。ソース再配布時は著作権表示、2条件、免責条項を保持し、バイナリ再配布時はこれらを添付文書等に掲載してください。
- `file-entry-cache@11.1.5` と `flat-cache@6.1.23` の同梱MIT本文は © Jared Wray と記載しています。旧版（それぞれ8.0.0、4.0.1）では Roy Riojas と Jared Wray の連名でした。旧版のコードを再配布する場合は当時の表示を保持してください。
- 開発用の `hashery@1.5.1` のブラウザ向けファイルには `hookified@1.15.1` が、`qified` 配下の `hookified@2.2.0` のブラウザ向けファイルにはBabel由来のOxcヘルパーが含まれます。いずれもこのBetaのチャンクには入りません。ツールを再配布する際のMIT表示と本文の所在は台帳に記録しています。
- `lightningcss`／各ネイティブ版はMPL-2.0、`mdn-data` はCC0-1.0です。開発用ツールやデータ自体を同梱する際は、該当するソース提供・帰属等の条件を個別に扱います。ほかにISC、BSD-2-Clause、BSD-3-Clause、BlueOak-1.0.0、MIT-0等があります。
- npm梱包に全文がない一部の非配布依存では標準本文を参照しています。例は `natural-compare@1.4.0`、旧 `tr46@0.0.3` です。旧 `keyv@4.5.4` の調査ではnpm梱包から版固有の完全な許諾文を確認できませんでした。現行の開発用 `keyv@5.6.0` では同梱の `LICENSE` にMIT全文と Luke Childs（2017–2021）、Jared Wray（2021–2022）の著作権表示を確認しました。開発用 `saxes@6.0.0` の上流文書には、ISCに加え組込み部分のMIT表示があります。

## 素材とソース履歴

現行画面は端末のシステムフォント、アプリのCSS、判定線等のSVG／Canvas描画を使用します。公開用動画、外部フォント、外部アイコンパック、写真、モデル重みは本番成果物に含まれません。

開発元の初期版（2026-08-24）にはcreate-vueの雛形、Vueロゴ、favicon、アイコンが含まれます。履歴のロゴ・favicon・5個のアイコンは、上流テンプレートのファイルとGit blobが一致しました。create-vueは生成テンプレートにCC0-1.0を指定しています。歴史上の `base.css` はVue themeを出典としており、テーマはEvan YouのMITです。`IconTooling.vue` にはTemplarian/MaterialDesignのApache-2.0表示があります。[create-vueのライセンスとテンプレート条項](https://github.com/vuejs/create-vue/blob/main/LICENSE) · [Vue theme](https://github.com/vuejs/theme) · [Material Design Icons](https://github.com/Templarian/MaterialDesign/blob/master/LICENSE)

VueロゴはEvan Youのデザインです。公式artworkの表示はCC-BY-NC-SA-4.0で、OSS・Vue統合の説明等に関する個別の利用条件もあります。この公開用ソースは開発元のGit履歴を引き継がず、元の素材の帰属表示を保持しています。ロゴを商用製品のブランド等に転用するときは公式の許諾範囲を確認してください。現在のデモ画面にはこれらの画像はありません。[履歴素材の原文](./docs/licenses/template-notices.txt) · [Vue公式のロゴ利用条件](https://github.com/vuejs/art/blob/master/README.md)

## 配布前の照合

1. GitHubには本体のLICENSE、この文書、台帳、履歴素材の表示、配布用全文を含めます。npmの依存本体はロックファイルから取得します。
2. オンラインBetaを配布するときは `npm run build` の `dist/` 一式を使用します。`licenses/NOTICES.txt` と `licenses/bundled-packages.json` の両方を含めます。前者は全文・追加帰属、後者はそのビルドのモジュールからViteが自動記録した名前・版と取得できた範囲の本文です。
3. 依存・ビルド設定・モデルを変えたら、自動一覧と台帳の `chunk` の名前・版を比較し、仮想ヘルパー・パッケージ内の別著作物・モデル・NOTICEも再点検します。本体LICENSEを変更した場合も配布用全文を同期します。
