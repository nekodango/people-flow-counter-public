# QR CSV v1 ｜ 列の読み方 · Column guide

専用試験版の案です。公開Betaでは利用できません。使い方とExcel取込手順は[日本語](qr-csv.ja.md)へ。

Draft for the dedicated test build. Unavailable in the public Beta. See [English instructions and Excel import](qr-csv.en.md).

UTF-8（BOM付き）・区切りはカンマのみ（タブなし）・改行CRLF。先頭1行は見出しです。サイズにはBOM・見出し・最終改行も含みます。

UTF-8 with BOM, comma only (no tab delimiter), CRLF line endings. File size includes the BOM, header row and final line ending.

**Excelへの取込時に推奨する型**。最初は全列を文字列にします。元の列は文字列（T）で保持します。Nは集計用コピーで各値と合計がともに15桁以内と確認できた場合だけ、別列で整数にできます。msはミリ秒で、1,000 msが1秒です。

**Suggested Excel types.** Import all fields as text first. Keep the original columns as text (T). For N, create separate whole-number columns in a working copy only if each value and the sum fit within 15 digits. 1,000 ms equals one second.

**原文の確認** ｜ UTC各列はミリ秒と末尾のZまで、`local_date` は `YYYY-MM-DD` のまま保持します。日付は `local_start` の先頭10文字と照合します。単独値または合計が16桁以上になる場合、Excelでの数値化や合計の文字列化で桁が変わることがあります。各言語の6節を参照してください。

**Check the original text.** Preserve UTC milliseconds and the final Z. Keep `local_date` as `YYYY-MM-DD` and compare it with the first ten characters of `local_start`. For values or totals with 16 or more digits, converting to a number or turning a sum into text in Excel can change digits. See section 6 in either guide.

## 共通 · Both files

| #   | Column              | 型  | 意味                                               | Meaning                                                            |
| --- | ------------------- | --- | -------------------------------------------------- | ------------------------------------------------------------------ |
| 1   | `csv_version`       | T   | CSVの種類と版。下記参照                            | File type and version listed below                                 |
| 2   | `record_no`         | T   | 今回の出力内の計測番号。1から開始                  | Measurement number within this export, starting at 1               |
| 3   | `session_key`       | T   | 同じ計測を照合するキー全文。版・粒度が違っても共通 | Full matching key for a measurement across revisions and intervals |
| 4   | `revision`          | T   | 計測データの版                                     | Revision of the measurement                                        |
| 5   | `interval_minutes`  | T   | 受信した集計枠の長さ（1・5・15・60分）             | Nominal slot length in minutes (1, 5, 15 or 60)                    |
| 6   | `time_zone`         | T   | 計測開始時の地域の時刻設定（例 Asia/Tokyo）        | Time zone at measurement start, e.g. Asia/Tokyo                    |
| 7   | `status`            | T   | completed は完了、interrupted は中断               | completed or interrupted                                           |
| 8   | `end_reason`        | T   | 終了・中断の理由。下記参照                         | Reason for ending, listed below                                    |
| 9   | `started_at_utc`    | T   | 計測開始（UTC）                                    | Measurement start in UTC                                           |
| 10  | `ended_at_utc`      | T   | 計測終了（UTC）。不明は空欄                        | Measurement end in UTC, blank if unknown                           |
| 11  | `checkpoint_at_utc` | T   | 保存できた範囲の末尾。この時刻を含まない           | End of saved coverage in UTC, exclusive                            |
| 12  | `qr_version`        | T   | 受信QRの形式版（1）                                | QR transfer format version (1)                                     |

計測開始、保存範囲の末尾、照合キー全文の順で並べて採番します。キーは計測を照合するためのもので、送信者の本人確認はできません。

Records are numbered by start time, then checkpoint, then full key. The key links measurements across exports. It does not authenticate the sender.

- `completed` ｜ `user-finish` 手動終了 / manual finish · `source-ended` 入力終了 / input ended
- `interrupted` ｜ `source-lost` 入力停止 / input lost · `page-hidden` 画面非表示 / page hidden · `inference-failed` 人物検出エラー / detection failed · `unexpected-close` 最終状態不明 / final state unknown

## 計測別 18列 · By measurement, 18 columns

`pfc-qr-sessions-v1` · 共通12列に次の6列を追加。1計測1行。 / First 12 columns plus these six. One row per measurement.

| #   | Column           | 型  | 意味                                  | Meaning                                          |
| --- | ---------------- | --- | ------------------------------------- | ------------------------------------------------ |
| 13  | `interval_count` | N   | この計測の区間数。0なら区間別に行なし | Number of intervals. Zero means no interval rows |
| 14  | `session_in`     | N   | 計測全体のIN                          | IN for the measurement                           |
| 15  | `session_out`    | N   | 計測全体のOUT                         | OUT for the measurement                          |
| 16  | `session_total`  | N   | 計測全体のIN＋OUT                     | IN + OUT for the measurement                     |
| 17  | `measured_ms`    | N   | 全区間の計測時間の合計                | Sum of measured time in ms                       |
| 18  | `observed_ms`    | N   | 全区間の観測時間の合計                | Sum of observed time in ms                       |

## 区間別 24列 · By interval, 24 columns

`pfc-qr-intervals-v1` · 共通12列に次の12列を追加。0区間の計測の番号は欠番になり得ます。 / First 12 columns plus these twelve. Measurements without intervals can leave gaps in record numbers.

| #   | Column        | 型  | 意味                                          | Meaning                                                    |
| --- | ------------- | --- | --------------------------------------------- | ---------------------------------------------------------- |
| 13  | `interval_no` | T   | 計測内で1から始まる区間番号                   | Interval number starting at 1 within each measurement      |
| 14  | `local_date`  | T   | 集計枠の現地日付（YYYY-MM-DD）                | Local date of slot (YYYY-MM-DD)                            |
| 15  | `local_hour`  | T   | 現地の時台（0～23）。時刻順には作業列で数値化 | Local hour (0–23). Use a numeric helper column for sorting |
| 16  | `local_start` | T   | 現地の集計枠の開始ラベル                      | Nominal start of the local time slot                       |
| 17  | `utc_offset`  | T   | 現地のUTCからの時差（例 UTC+09:00）           | Local offset from UTC, e.g. UTC+09:00                      |
| 18  | `start_utc`   | T   | 区間の実測開始（含む）                        | Actual start in UTC, inclusive                             |
| 19  | `end_utc`     | T   | 区間の実測終了（含まない）                    | Actual end in UTC, exclusive                               |
| 20  | `in_count`    | N   | 区間のIN                                      | IN in this interval                                        |
| 21  | `out_count`   | N   | 区間のOUT                                     | OUT in this interval                                       |
| 22  | `total_count` | N   | 区間のIN＋OUT                                 | IN + OUT in this interval                                  |
| 23  | `measured_ms` | N   | 実際に計測した長さ                            | Measured duration in ms                                    |
| 24  | `observed_ms` | N   | 有効な検出処理が続いたと判断できた時間        | Time in ms assessed as continuously observed               |

### 集計時の注意 · Aggregation

1計測の区間行には同じ `session_key` が入ります。キーだけで重複削除しないでください。同じ版・集計粒度の計測別と照合するときは、区間番号の個数と、IN、OUT、通過合計、計測時間、観測時間それぞれの和を使います。時台の並べ替え専用の数値列は合計しません。[日本語の手順](qr-csv.ja.md)の6.3〜6.4節に列と式の例があります。

All intervals of a measurement share a `session_key`. Never remove duplicate rows by that key alone. For the same revision and interval length, compare the count of interval numbers and the separate sums of IN, OUT, total crossings, measured time and observed time with the totals file. Use the numeric hour for sorting only. See sections 6.3–6.4 of the [English guide](qr-csv.en.md) for formulas.

### 時間の読み方 · Reading times

UTCは世界共通の時刻で、末尾のZが目印です。例えば、UTC+09:00の1分枠 `2026-12-08T23:37` で実測開始が `2026-12-08T14:37:12.345Z` なら、現地の23時37分12.345秒から計測しています。次の分までの計測時間は47,655 msです。枠の長さを一律に掛けず、実測値を使います。観測時間が短ければ計数漏れの可能性があります。中断・観測時間0の行を「通過者がいなかった」と決めつけないでください。

UTC is a common time reference, marked by a trailing Z. In a one-minute slot labelled `2026-12-08T23:37` at UTC+09:00, a start of `2026-12-08T14:37:12.345Z` means 23:37:12.345 local time. Only 47,655 ms remain to the next minute. Use actual durations. Short observation times can mean missed crossings. An interruption or zero observed time cannot establish that nobody passed.
