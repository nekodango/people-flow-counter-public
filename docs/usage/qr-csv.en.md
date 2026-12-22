# Export saved QR results to CSV

**Draft for the test build** · [日本語](qr-csv.ja.md) · [Column definitions and import types](qr-csv-v1.md)

These instructions apply to the dedicated test build with **Saved QR results**. The public Beta does not offer this feature. You can create and use the files on your device without an account or an upload service.

## 1. Choose a report

- **How many crossings did each measurement record?** Choose **By measurement (totals)** for one row per measurement.
- **Which hours were busiest?** Choose **By interval (time periods)** for one row per time slot. The QR result determines the interval length (1, 5, 15 or 60 minutes). Export cannot split it into smaller intervals.

For example, one measurement at each of two entrances with four intervals each gives two totals rows or eight interval rows. Adding both reports would count the same crossings twice. Total means IN plus OUT. One person walking in and back out counts twice. These figures cannot tell you how many distinct people visited.

## 2. Check the destination first

**Check or change the download location before starting a measurement or after it ends and you have verified the final save.** Keep the measurement page visible while counting. If switching to Settings or another tab hides the page, the measurement ends. If you use split screen, keep both pages in view so the measurement page stays visible.

You can also expand **How to check where files are saved** in the export panel. To keep files on your device, choose a folder outside synced locations. Changes also affect downloads from other sites. Note your current settings and restore them if needed after locating the file. Menu names vary.

| Device                   | Before saving                                                                                       | After saving                                                                                       |
| ------------------------ | --------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| Safari on iPhone or iPad | Settings → Apps → Safari → Downloads → On My iPhone or On My iPad                                   | Files → Browse → the same location → Downloads                                                     |
| Chrome on Android        | Settings → Downloads. Check the location if shown.                                                  | Chrome’s Downloads or the device’s file manager                                                    |
| Chrome on a computer     | Settings → Downloads. To choose each time, enable “Ask where to save each file before downloading”. | Open the containing folder from the downloads list. Check the file in Finder or your file manager. |

**Watch for iCloud Drive and other synced folders.** For example, an iPhone can sync a file saved offline to iCloud Drive when it reconnects. Deleting history in the app leaves the downloaded copy intact. Even local folders may be backed up. The app cannot change the location, disable sync or verify backup settings.

## 3. Select saved measurements

Use the same test site, device, browser and profile you used to save the results. Open **Saved QR results**. The separate measurement history contains this device’s own measurements. You can skip scanning if your results are already saved.

### Scan consecutive measurements

1. Choose **Scan QR codes** → **Start camera scanner**. Scan all codes for one measurement from a trusted source. At **Scan and restore complete**, review the result and the message. If the original is already on this device, see the guidance below. Otherwise, select **Save result**.
2. If prompted to update storage on the first save, wait until you are ready to finish all measurements, including those in other tabs on the same test site. Finish them, verify the final saves and close the old tabs. Choose **Confirm and save**. Older builds that only support the previous format can no longer open the history. Use the updated app from then on.
3. For a new result, **wait for “Result saved.”** Then select **Start over** → **Start camera scanner** for the next measurement. Saved history stays intact. Starting over before saving clears the current unsaved scan. If saving fails, follow the on-screen instructions and retry the save before starting over.

If a QR result with the same ID exists, select **Save result** to compare it. Check the message before continuing.

- **“The same result is already saved.”** Select **View saved details** and check the result. If it matches, continue without saving it again.
- **Different revision, interval length or contents** · Scanning another revision or interval length leaves the saved copy unchanged and adds no counts. Use **View saved details** to check the revision, interval length and interval count used for export. If the contents conflict, keep the stored history and check with the sender.
- **“The original measurement is in this device’s measurement history.”** You cannot add this measurement as a QR result on the same test site in this browser profile. Keep the original.

### Choose measurements for export

Use **Back to list** to leave the details. Closing saved history or choosing **View saved details** from the scanner clears the batch selection.

- **One measurement** · Open **Measurement details** for the result, then **Export this measurement to CSV**. This covers the entire measurement from any detail page, regardless of the checkboxes in the list.
- **Several measurements** · In the list, check **Select for CSV** on each desired row. Selections carry across pages. Check **Selected measurements**, **Selected on other pages** and **Total intervals**, then choose **Export selected measurements to CSV**.
- **Remove a selection** · Uncheck a row, or check the date and other details and use **Deselect** for a row on another page. **Clear selection** and **Finish batch export** both clear all selections. Saved results remain. **Delete QR result** removes the stored result itself.

## 4. Prepare, review and save

1. Choose **Export format**. Reopening the panel restores the default, **By measurement (totals)**. Select **Prepare CSV** once and keep the page visible.
2. At **CSV ready**, check the format, number of measurements, data rows, size, file name and preparation time (UTC). **Before saving, check each measurement’s revision, interval length and interval count.** Files with the same size and crossing totals can have different interval lengths and counts.

   - For a single result, check **Measurement details**. Expand **Matching key** above the export button to compare the full key.
   - For a batch, expand **Review in CSV order** to match record numbers to measurements. Expand **Matching key** under each record to compare the full key. Record numbers apply only to this export. They can differ from selection order.

3. A measurement **without intervals** gets one totals row and no interval rows. In a mixed batch of intervals, review the listed record numbers and check the acknowledgement box to enable saving. If none have intervals, choose totals. An interval with zero crossings still has a row. Check its observed time too.
4. To start again, choose **Discard**. This also works during preparation. The list retains your selections, so adjust them as needed. Preparing alone saves no file.
5. Select **Save CSV** once and follow the browser’s prompts. The message “Download requested. Check the destination and file.” confirms the request. **Check that the file exists at the destination.** Look for `pfc-qr-sessions-` for totals or `pfc-qr-intervals-` for intervals. The timestamp in the suggested name is the preparation time in UTC. Your browser may rename the file. Compare the size, then check the headers and data row count (excluding the header) on import. After importing the totals CSV as described in section 6, compare **column E (interval length) and column M (interval count)** with the values shown before saving. In the interval CSV, column M is the interval number.
6. The export panel closes when the request goes to the browser. To save the other format, verify the first file, then choose **Export this measurement to CSV** again in the same details or **Export selected measurements to CSV** again in the list. Batch selections remain checked while you keep the list open. The format resets to **By measurement (totals)**. Check the selection and format, then prepare and save the second file. Clear the selection when done.

If a result must be withdrawn, discard its prepared copies on every screen. **For current data**, refresh the details with **Refresh** for one measurement. For a batch, refresh the list, clear stale selections and select again. Prepare a new file. A prepared copy can still contain a result subsequently deleted or replaced in another tab. Changing the selection or format, starting a camera or switching to Settings may clear the copy. Check the format again before preparing.

## 5. Troubleshooting

- **Export unavailable** · If counting needs to continue, wait to export. When you are ready to finish, choose **Finish measurement** and verify the final save. If the measurement camera is still running, select **Stop camera**. Pause QR scanning or wait for restoration, then let history reads, saves and deletions finish. If results cannot be matched, refresh and reselect as above. For a matching key error, also check that you are using HTTPS in a compatible browser.
- **Limit reached** · Each export must fit all limits. Select up to 50 measurements and up to 50,000 input intervals both per measurement and in total. Each file can be at most 16 MiB (16,777,216 bytes). Make smaller batches without overlap. If only file size is a problem and totals suffice, try totals. Device capacity can still affect smaller exports.
- **One measurement exceeds 50,000 intervals** · Neither format can export that measurement, and the app cannot split it automatically. Deselect it in a batch. You can ask the sender to issue new QR codes with a longer interval, but scanning them in the same profile will leave the stored result unchanged. Keep the existing history and check whether you can use a receiving device or browser profile where this measurement has not been stored.
- **Cancelled, blocked or failed** · Some devices save without a prompt. After the request, Discard cannot cancel the download. Use the browser’s cancel option if available. Avoid overwriting an existing file. Check the downloads list and folder for duplicates and incomplete files. Check permissions, free space and the destination before preparing again and saving once. The app may receive no indication of cancellation or failure.
- **Limited connectivity** · While online, load the screens you need and confirm you can open the results. Export to local storage may work from a loaded page. Starting offline, reloading offline and fetching missing features or models offline are unsupported. Keep the page open and reconnect if necessary.
- **Hard-to-read QR codes** · Clean the lens, avoid glare and hold still with the whole code and margin in view. Try **Enlarge** or landscape on the sending device. Check **Missing numbers** and use **Previous** or **Next** to show the missing codes. **Pause scanning** keeps progress. If available, resume in **High-resolution test mode**. The requested 1280 × 720 resolution may fall back to normal settings. Closing the scanner or reloading clears unsaved data.

## 6. Import and summarize in Excel

See the [column and type guide](qr-csv-v1.md). Menus vary by version. The English Excel steps below are guidance pending hands-on verification.

### 6.1 Set text types before conversion

1. Keep the original CSV. Start with a blank workbook and look for **Data** → **Get Data** → **From Text/CSV**. Choose **UTF-8 and comma only**. The file starts with an encoding marker called a BOM. Clear Tab if selected.
2. Check the preview against this diagram. If you see a single column with commas, correct the delimiter.

| Header preview (middle columns omitted) | Column A      | Column B    | Last column       |
| --------------------------------------- | ------------- | ----------- | ----------------- |
| By measurement, 18 columns              | `csv_version` | `record_no` | R · `observed_ms` |
| By interval, 24 columns                 | `csv_version` | `record_no` | X · `observed_ms` |

3. Use either method below. If you cannot set types, switch to an import method that allows it.

- **Power Query** · Disable automatic type detection if available. Open **Transform Data** and remove any automatic **Changed Type** step under **Applied Steps**. Start from the unconverted table immediately after promoting the first row to headers. Select every column, set the type to **Text** and load. Automatic conversion may turn UTC into local time, such as Japan time, even when the milliseconds survive.
- **Text Import Wizard** · Choose **Delimited**, confirm UTF-8 and comma only, then select all columns from first to last and set their format to **Text** before importing.

Keep matching keys, revisions, timestamps and offsets as text. Compare each UTC timestamp with the original. For example, check `2026-12-08T14:37:12.345Z` all the way through the milliseconds and final Z (`.345Z`). Keep an unknown end time blank. Excel may convert `local_date` into a date serial number. If you need a date type, convert a separate working column and check the date against the first ten characters of `local_start`, especially across midnight.

### 6.2 Check for 16 or more digits

**Individual values** · Opening a CSV directly and converting a long integer to a number can change digits after the first 15. If prompted, choose the option to skip conversion and compare with the original. If already converted, close without saving and reimport the original as text. Formatting afterward cannot recover lost digits.

**Sums** · `500000000000002` and `500000000000001` each have 15 digits. Their exact sum is `1000000000000003`. Excel may give no import warning. A `SUM` displayed as `1E+15` tells you little about the last digit. If B10 holds this sum, `=B10-10^15` can give 3 even when `=TEXT(B10,"0")` produces a string ending in zero. Check the arithmetic separately from the display and the text conversion.

The app checks one prepared file at a time. Consider sums across files too. In a working copy, convert only counts and durations whose values and sums you know fit within 15 digits. If unsure, keep text and use a tool that adds large integers exactly. Excel may omit text values from sums.

### 6.3 Make a working copy for calculations

If you are combining files, first read “Entrances, shifts and repeat exports” below. Keep the original CSV and the imported text sheet. **Duplicate the sheet and work on the copy.** This example assumes an interval CSV with headers in A1 through X1 and data starting in row 2.

- Keep A through X as text, including the matching key, revision, local date, UTC timestamps, offsets and interval number.
- Use the formulas below **only for columns where each value and the sum fit within 15 digits**. Include all files you plan to combine. For example, the sum of 338 nonnegative integers with at most 12 digits each fits within 15 digits. For 16 or more digits or an unknown length, skip that conversion and follow section 6.2.
- Add columns to the right and set their format to **General**. Enter a header in row 1 and the formula in row 2. Fill down to the last data row. If you see the formula itself, check the format and re-enter it.

| New column and suggested header | Interval source | Row 2 formula | PivotTable use       | Compare with totals file |
| ------------------------------- | --------------- | ------------- | -------------------- | ------------------------ |
| Y Hour order                    | O `local_hour`  | `=VALUE(O2)`  | Rows, ascending 0–23 | —                        |
| Z IN crossings                  | T `in_count`    | `=VALUE(T2)`  | Sum                  | N `session_in`           |
| AA OUT crossings                | U `out_count`   | `=VALUE(U2)`  | Sum                  | O `session_out`          |
| AB Total crossings              | V `total_count` | `=VALUE(V2)`  | Sum                  | P `session_total`        |
| AC Measured ms                  | W `measured_ms` | `=VALUE(W2)`  | Sum                  | Q `measured_ms`          |
| AD Observed ms                  | X `observed_ms` | `=VALUE(X2)`  | Sum                  | R `observed_ms`          |

### 6.4 Check the PivotTable and save a separate workbook

1. Choose **Insert** → **PivotTable**. Include the headers and new columns in the source range and create the PivotTable on a new sheet. With 338 data rows and all six new columns, the range is `A1:AD339`.
2. Filter by `record_no` within a single file or by the full `session_key` across files. In Rows, place `local_date` first, then Hour order. Add `utc_offset` to distinguish repeated hours during daylight saving changes. Use `start_utc` to check the actual sequence.
3. In Values, use **Count** for `interval_no` in column M. Use **Sum** separately for each numeric crossing and duration column above. Choosing **Count** for a crossing field would count rows. Avoid adding an original column and its numeric copy together.
4. Check against the totals CSV for the same measurement, revision and interval length. Compare the interval count with `interval_count` in M and the other five sums with the columns in the table. A four-hour measurement starting partway through a minute can span 241 one-minute slots including the partial first and last slots. An example has 2,405 IN, 1,968 OUT, 4,373 total crossings, 14,400,000 ms measured and 7,514,550 ms observed. Check measurements with no intervals in the totals file.
5. Check the selection and any overlapping times before clearing the filter for a combined view. Avoid adding total crossings to IN and OUT or adding subtotals and grand totals to detail rows. Choose **File** → **Save As** or its equivalent to save a separate **Excel Workbook (.xlsx)** under a new name. Reopen it to check the results and verify that the original CSV is unchanged.

### Entrances, shifts and repeat exports

The CSV has no entrance or operator column. Keep a local list such as “North gate, morning, team A” with the start time, full matching key, revision, interval length and chosen file. Avoid names. At handover, check for overlaps or gaps in actual measured times and verify the IN direction. Keep distinct entrances separate even if times and counts match.

Repeat exports and different interval lengths with the same `session_key` refer to one measurement. Compare saved coverage and interruptions before choosing one revision and one interval length. If several files contain the same measurement, choose one source file for that measurement and exclude its copies from the others. **Removing duplicates by matching key alone in an interval file would delete valid intervals.** Within a revision and interval length, check `interval_no` and `start_utc` as well. CSV has no dedicated marker for synthetic test data. Keep test imports and folders separate. Exclude results of unknown origin. If the entrance is unknown, wait for confirmation. Times and counts alone cannot identify it.

## 7. Manage copies

The CSV contains no images or names, but times, counts and matching keys can be linked to other exports or outside records. Shield QR screens from bystanders, lock your device and limit recipients, fields and retention. If a device is lost or a file is shared by mistake, revoke access where possible and notify the people responsible.

Browser storage and downloaded files are separate. Clearing site data may erase history. Deleting history leaves CSV files and workbooks behind. Deleting a CSV leaves history intact. To remove a stored result, open **Saved QR results** → **Measurement details**, verify the target, select **Delete QR result** and confirm with **Delete**. When finished, check and remove unneeded files, copies, shared and synced versions and items in the trash separately. Clearing the browser’s download list may leave files on disk.
