# Benlich Phase 4 最小 GAS セットアップ手順

`gas/Code.gs` は、以下の 3 つだけを外部から定時トリガーする最小スクリプトです（Gmail・Google カレンダー等の Google データ権限は一切不要です）。

- 定期 Push リマインド（朝 8 時台・夕 17 時台・月末 19 時台）
- まとめ通知（`digest`）の 20 時台集約配信
- Supabase スリープ防止（毎日の定期アクセス＋手動 `runKeepalive()`）

---

## 1. GAS プロジェクトの作成とコード貼り付け

1. [Google Apps Script](https://script.google.com/) で「新しいプロジェクト」を作成（例: `Benlich Cron`）。
2. エディタ上の `Code.gs` の中身をすべて消し、本リポジトリの `gas/Code.gs` をそのまま貼り付けて保存する。

## 2. タイムゾーン確認とスクリプトプロパティ設定

1. 左メニュー「プロジェクトの設定（歯車アイコン）」を開く。
2. タイムゾーンが **`(GMT+09:00) 日本標準時 (Asia/Tokyo)`** になっていることを確認する（`setupTriggers()` 側でも `.inTimezone("Asia/Tokyo")` を明示しています）。
3. 同じ画面下部の「スクリプト プロパティ」→「スクリプト プロパティを追加」から以下 2 件を登録する：

| プロパティ | 設定する値 | 注意事項 |
|---|---|---|
| `BENLICH_BASE_URL` | `https://xxxx.vercel.app` | **308 リダイレクトが発生しない正規 URL を、末尾 `/` なしで指定してください**（リダイレクトが発生すると `Authorization` ヘッダーが脱落して認証失敗になります） |
| `GAS_API_SECRET` | Vercel の `GAS_API_SECRET` と同じ値 | ランダムな 64 文字 hex 等 |

## 3. 疎通テスト（`runKeepalive`）

1. エディタ画面に戻り、上部ツールバーの実行関数ドロップダウンから **`runKeepalive`** を選んで「実行」を押す。
2. 初回のみ権限承認ダイアログが出るため、「外部サービスへの接続（`UrlFetchApp`）」を許可する。
3. 実行ログに `[Benlich GAS] OK (200) on /api/cron/reminders: {"ok":true,"slot":"keepalive",...}` と表示されれば疎通完了です。

## 4. 定期トリガーの一括登録（`setupTriggers`）

1. 実行関数ドロップダウンから **`setupTriggers`** を選んで 1 回「実行」する。
2. 左メニュー「トリガー（時計アイコン）」に以下 4 本が登録されていることを確認する：
   - `runMorningReminder`：毎日 8 時台（`Asia/Tokyo`）
   - `runEveningReminder`：毎日 17 時台（`Asia/Tokyo`）
   - `runMonthEndCheck`：毎日 19 時台（`Asia/Tokyo`、月末日のみ送信）
   - `runDigestDelivery`：毎日 20 時台（`Asia/Tokyo`）

> **補足**: GAS の時間主導トリガー `atHour(N)` は **`N:00〜N:59` のいずれかの時刻**に自動実行される仕様です（毎分ぴったりではありません）。`setupTriggers()` は上記 4 関数のみ重複削除して再登録するため、安全に再実行できます。
