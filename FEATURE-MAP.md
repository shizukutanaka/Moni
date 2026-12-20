# Moni 機能地図（FEATURE-MAP）

Moni の全機能・到達方法・識別子・上限を、現行コード（`index.html`／`app/main.js`／収集スクリプト3種）から実測して起こした地図。曖昧な報告から該当箇所へ辿るために使う。値は全てコードで裏取り済みで、実機・実配備でしか測れないものは「未検証」と明記した。

構成: 収集スクリプト（OS 別3種）が `moni-report.json` を作り、単一ファイルのビューア（`index.html`）がそれを表示する。デスクトップ版は Electron の殻（`app/main.js`）が同じ `index.html` を開くだけで、ビューアに Node.js 権限は渡らない。

## 1. 機能一覧

### 1.1 収集（レポートを作る）

| 機能 | 入口 | 識別子・備考 |
| --- | --- | --- |
| Windows で収集 | `collect.bat` をダブルクリック（内部で `collect.ps1` を Windows PowerShell で実行） | 出力は同じフォルダの `moni-report.json`。`collect.ps1` は UTF-16LE with BOM（検証テストが固定） |
| Linux で収集 | `collect.sh` を実行（`chmod +x` 後 `./collect.sh`） | `/proc`・`/sys` と標準コマンドのみ。出力 `moni-report.json` |
| macOS で収集 | `collect-mac.sh` を実行 | `system_profiler`・`diskutil` 等の標準コマンドのみ。出力 `moni-report.json` |
| レポート形式 | 全収集スクリプト共通 | `format` は `"moni-report"`、`version` は `1` のみ受理。`collector` は `"Moni collect.ps1 1.0.0"`／`"Moni collect.sh 1.0.0"`／`"Moni collect-mac.sh 1.0.0"`。取れなかった項目は推測で埋めず null。SMART では null の理由コードを `smart.unavailableReasons` に任意フィールドとして持てる |

### 1.2 ビューア: 読み込み経路（`index.html`）

| 機能 | UI での到達方法 | 識別子 |
| --- | --- | --- |
| ファイルを開く | ヘッダーの「JSON を開く」→ ファイル選択 | `#btnOpen` → `#fileInput`（accept は `.json`）→ `parseAndLoad()` |
| 貼り付けて読み込む | 「貼り付けて読み込む」→ モーダルに貼る →「読み込む」 | `#btnPaste`、`#pasteModal`、`#pasteText`、`#btnPasteLoad`、`#btnPasteCancel` |
| ドラッグ＆ドロップ | ウィンドウへファイルを落とす | `#dropOverlay`（window の drop ハンドラ → `parseAndLoad()`） |
| サンプル表示 | 「サンプルを表示」 | `#btnSample` → `loadSample()`（埋め込み `SAMPLE_REPORT`、`#sampleBanner` が出る。`sample-report.json` と同一であることを検証テストが固定） |
| デスクトップ版の引数読み込み | 起動引数にレポートファイルのパス | `app/main.js` の `reportPathFromArgv()` → 読み込み前にサイズ検査 `reportFileTooLarge()` → `window.Moni.parseAndLoad()` |
| 読み込みエラー表示 | 形式違い・版違い・大きすぎ・JSON 破損で帯が出る | `#errBanner`（`showError()`）。`format` 不一致は `errFormat` を出して**読み込まない**（`parseAndLoad` が false を返す）。`version` が 1 でない場合は `errVersion` で拒否 |

### 1.3 ビューア: 表示

| 機能 | 到達方法 | 識別子・備考 |
| --- | --- | --- |
| カテゴリ別カード表示 | レポート読み込みで自動表示 | `#reportArea`、`#cards`、生成は `buildSections()` → `renderReport()`。カテゴリは10種で順序は `CAT_ORDER`: システム概要／CPU／メモリ／GPU／マザーボード／ストレージ／ネットワーク／ディスプレイ／バッテリー／USB・周辺デバイス |
| 収集メタ情報 | レポート上部に表示 | `#reportMeta`（収集日時 `collectedAt`・収集元 `collector`） |
| 項目検索 | レポート表示中の検索欄に入力 | `#searchInput` → `applySearch()`（行の `data-search` 属性＝ラベル＋表示値で照合）。一致なしで `#noMatch` を表示 |
| 取得不可の表示 | 取れなかった項目は「取得不可」 | `row()` が null／空文字を `t("na")` にする。推測で埋めない。ネットワークの IPv4／IPv6 は空配列を「なし」として表示する。SMART の理由コードがある項目は `smartRow()` が「取得不可（理由）」を表示し、行は引き続き取得不可として扱う |
| 言語切替（日本語／英語） | ヘッダー右のセレクト | `#langSel`（`ja`／`en`）→ `setLang()`。選択は `localStorage` のキー `moni-lang` に保存。保存失敗時は `errLangSave` を `#errBanner` に表示する（その場の表示言語は切り替わる）。文言は `I18N` の `ja`／`en`（キーの対称性は検証テストが固定） |

### 1.4 ビューア: レポート比較

| 機能 | 到達方法 | 識別子・備考 |
| --- | --- | --- |
| 2レポート比較 | レポート表示中に「レポートを比較」→ 2つ目のファイルを選ぶ | `#btnCompare` → `#compareFileInput` → `setCompare()`（収集日時で前回／今回を自動判定し、主表示は今回側になる）→ `#diffArea` に `renderDiff()` |
| 比較結果の内訳 | 比較パネル内 | 変更／追加／削除をカテゴリ別に表示。変更なし項目は「変更のない項目を表示」から展開。閉じるボタンは動的生成の `#btnDiffClose` |
| 比較対象外 | パネル末尾に画面上でも明記 | 収集日時、稼働時間、ドライブ空き容量、バッテリー充電率と状態、ネットワーク接続状態、SMART の温度と電源投入時間・回数・摩耗率・予備領域・総書込み量。SMART 健康状態だけは比較対象（`flattenReport()`／`diffReports()`） |

### 1.5 ビューア: 書き出し

| 機能 | 到達方法 | 識別子・出力 |
| --- | --- | --- |
| テキスト書き出し | 「テキストで書き出し」 | `#btnExportTxt` → `buildTextExport()` → `moni-report.txt` |
| JSON 書き出し | 「JSON で書き出し」 | `#btnExportJson` → `moni-report.json`（整形済み） |
| BIOSMAN 用書き出し | 「BIOSMAN 用に書き出し」 | `#btnExportBiosman` → `buildBiosmanExport()` → `biosman-import.txt`（`BASEBOARD_MANUFACTURER`／`BASEBOARD_PRODUCT`／`BIOS_VERSION`／`BIOS_RELEASEDATE` の4行のみ。値の改行は空白へ置換） |
| 共有用書き出し（相談用） | 「共有用に書き出し」→ モーダルで伏せる／伏せないを選ぶ → テキスト or JSON | `#btnShareExport`、`#shareModal`、ラジオ `name="shareMask"`（`masked` が既定・`full`）、`#shareMaskedInfo`／`#shareFullInfo`、`#btnShareTxt`／`#btnShareJson`／`#btnShareCancel`。マスクは `maskReport()` が項目単位で実施し、対象はコンピュータ名・MAC アドレス・IPv4／IPv6（値は `(masked)` に置換、null は null のまま）。出力名は `moni-report-shared.json`／`moni-report-shared.txt` |
| 書き出しボタンの有効化 | レポート未読込では4ボタンとも無効 | `#btnExportTxt`／`#btnExportJson`／`#btnExportBiosman`／`#btnShareExport` は `disabled` で始まり、`renderReport()` で有効化 |

### 1.6 デスクトップ版（Electron の殻）

| 機能 | 識別子・備考 |
| --- | --- |
| ウィンドウでビューアを開く | `app/main.js` の `createWindow()`。ビューア側は `contextIsolation: true`／`nodeIntegration: false`／`sandbox: true`、preload なし |
| 外部遷移の遮断 | `setWindowOpenHandler` は全て deny、`will-navigate` はビューア自身の URL 以外を抑止 |
| 起動・配布 | `npm start`（ソース版）。配布は `npm run dist`（electron-builder）: Windows は portable exe、macOS は zip、Linux は AppImage（`package.json` の `build`） |

### 1.7 検証用 API（テストフック）

`window.Moni` に公開され、`tests/ui-test` が使う: `loadReport`／`parseAndLoad`／`loadSample`／`setLang`／`buildTextExport`／`buildBiosmanExport`／`getReport`／`diffReports`／`maskReport`／`setCompare`／`getCompare`。

## 2. 核の流れ（最初の成功まで）

### 2.1 自分の PC の情報を見る（設計上の値。実機での操作数の実測は未検証）

| # | 操作 | 識別子 |
| --- | --- | --- |
| 1 | 困っている PC で収集スクリプトを実行する（Windows は `collect.bat` をダブルクリック、Linux／macOS はシェルで実行） | `collect.bat`／`collect.sh`／`collect-mac.sh` → `moni-report.json` ができる |
| 2 | Moni を開く（デスクトップ版を起動、またはブラウザで `index.html` を開く） | `app/main.js`／`index.html`。空状態 `#emptyState` に3ステップの案内が出る |
| 3 | 「JSON を開く」から `moni-report.json` を選ぶ（ドラッグ＆ドロップ・貼り付けでも可） | `#btnOpen` → `#fileInput` → `parseAndLoad()` |
| 4 | カテゴリ別カードで確認する | `#cards`（10カテゴリ） |

### 2.2 見た目だけ先に確認する

| # | 操作 | 識別子 |
| --- | --- | --- |
| 1 | Moni を開き「サンプルを表示」を押す | `#btnSample` → `loadSample()`。架空 PC のサンプルが全カテゴリ表示され、`#sampleBanner` が出る |

### 2.3 相談用コピーを渡す

レポート表示中に「共有用に書き出し」（`#btnShareExport`）→ 既定の「伏せる」のまま「JSON で書き出し」（`#btnShareJson`）→ `moni-report-shared.json` を相手に渡す。

## 3. 上限と定数

全て `index.html`（ビューア）と `app/main.js`（デスクトップ版）の定義から実測。

| 項目 | 値 | 定義場所・備考 |
| --- | --- | --- |
| 受理するレポート形式 | `format` が `"moni-report"` かつ `version` が `1` のみ | `parseAndLoad()`。形式不一致・版違いは読み込まずエラー表示 |
| 入力テキスト上限 | 1,048,576 UTF-16 コードユニット（1Mi） | `MAX_INPUT_TEXT_LENGTH`。貼り付け経路にも同じ上限 |
| 入力ファイルサイズ上限（事前検査） | 3,145,728 バイト（テキスト上限の3倍） | `MAX_INPUT_FILE_SIZE`。デコード前に `File.size` で拒否（`fileTooLarge()`）。デスクトップ版の引数経路も同じ考え方で `MAX_REPORT_FILE_BYTES` = 3Mi バイト（`app/main.js`） |
| 文字列の切り詰め | 512 コードユニット | `MAX_STRING_LENGTH`（`capStringLengths()` が読み込み時に適用） |
| 入れ子の深さ上限 | 8 | `MAX_STRING_DEPTH`。超えた入れ子は null 化 |
| オブジェクトのキー数上限 | 256 | `MAX_OBJECT_KEYS` |
| 配列の長さ上限（汎用） | 512 | `MAX_ARRAY_LENGTH` |
| 配列の件数上限（カテゴリ別） | メモリモジュール 128／物理ディスク 256／論理ドライブ 256／GPU 64／ディスプレイ 64／ネットワーク 128／周辺デバイス 512／IPv4 64／IPv6 64 | `ARRAY_COUNT_LIMITS`（`sanitizeReport()` が適用） |
| 数値の受理範囲 | 有限数かつ 0 以上・`Number.MAX_SAFE_INTEGER` 以下（温度だけ負値も可、充電率と SMART spare は 0〜100、SMART wear は 0〜255） | `asRangedReportNumber()` 系。範囲外・非数値は null（＝「取得不可」表示）になり、黙って別の値に化けない |
| カテゴリ数 | 10 | `CAT_ORDER`（比較パネルの並びも同じ） |
| 対応言語 | 日本語・英語の2言語 | `I18N` の `ja`／`en`。初期言語は保存値 → ブラウザ言語の順 |
| デスクトップ版ウィンドウ | 既定 1200×900、最小 720×480 | `app/main.js` の `createWindow()` |
| 書き出しのダウンロード猶予 | 400 ミリ秒後にオブジェクト URL を破棄 | `download()` |

## 4. 確かめ方

- **検証テスト全走**: `npm test`（= `node tests/validate.js`）。現行は **148 件全合格**（2026-12-20 実測）。内訳はサンプルとスキーマの適合、`SAMPLE_REPORT` と `sample-report.json` の一致、収集スクリプト3種のスキーマキー網羅と読み取り専用であること（ネットワーク送信・変更コマンドの不在）、I18N の対称性、比較とマスクの検証、デスクトップ版のサイズ検査の整合など。
- **デスクトップ版の起動確認**: `npm run test:desktop`（正常・不正なレポートで起動確認）。
- **実 UI 検証**: `npm run test:ui`（Electron + Xvfb で `tests/ui-test` を実行。比較・マスクを含む）。
- **数字の数え直し**: 上限は `index.html` 内の定数定義（`MAX_INPUT_TEXT_LENGTH`、`ARRAY_COUNT_LIMITS` 等）を grep する。カテゴリ数は `CAT_ORDER` の要素数。収集側の形式は各スクリプト末尾のレポート組み立て行（`format`／`version`／`collector`）を見る。
- **未検証**: 実機（Windows／macOS の実 PC）での収集→表示の操作数の実測、ダウンロード後の SmartScreen・Gatekeeper の挙動。地図の操作数はコードと画面定義から数えた設計上の値である。
