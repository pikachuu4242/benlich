# Benlich

二人暮らし向けの生活管理 PWA アプリです。  
在庫管理・家計簿（割り勘/精算/個人口座）・家事タスク・買い物リスト・伝言板・帰宅予定・共有カレンダーを一つのモバイルファースト画面で扱えます。

## 主な機能

- **帰宅予定・夕食要否**: 今日・明日・未来日の帰宅時刻／在宅／夕食不要／未定の登録と、曜日ごとの最頻値候補表示
- **家事タスク**: カテゴリ管理、担当指定（自分／相手／どちらでも）、期限、繰り返し周期（毎日・毎週・毎月・N日ごと）、完了履歴
- **買い物リスト**: 共有／個人の切り替え、重複品目の数量加算、購入チェックから在庫・支出登録への引き継ぎ
- **在庫管理**: 冷蔵／冷凍／常温食品／調味料／日用品カテゴリ、グラム・個数・3択（ある/少ない/ない）のハイブリッド残量管理、品名辞書、購入履歴、一括減算、操作履歴と取り消し（Undo）
- **伝言板**: テキスト投稿、宛先指定（全員/メモ または 相手）、ピン留め、既読（「見たよ」）
- **共有カレンダー**: 月間表示、家（共通）／自分共有／相手共有／自分のみ（非公開）の色分けと帰宅予定の併記
- **家計簿・割り勘・個人口座**: 共有費（支出ごとに割り勘比率変更可）・個人費・個人収入・固定費の自動補完・精算差額算出・個人口座残高（口座間振替・残高調整含む）
- **通知（Web Push）**: 種類ごとの即時／まとめ／オフ設定、静かな時間帯（JST）、定期リマインド（朝・夕・月末）
- **オプション連携**: 外部定期トリガー用 API（`gas/Code.gs`）およびステートレス MCP サーバー（`/api/mcp`）

## 技術スタック

- **フロントエンド**: Next.js (App Router) / TypeScript / Tailwind CSS / SWR / PWA（Service Worker + Web Push）
- **バックエンド / DB / 認証**: Supabase（PostgreSQL / Row Level Security / Google OAuth）
- **ホスティング**: Vercel

## セキュリティ・プライバシー設計

- 許可された 2 名のメールアドレス（`allowed_users` テーブルおよび `ALLOWED_EMAILS`）のみログイン・データアクセスを許可します。
- 全テーブルで Supabase RLS（Row Level Security）を有効化し、個人データ（個人口座・残高・個人費・個人収入・個人買い物・非公開カレンダー予定・通知設定・Push 購読情報）は本人のみアクセス可能です。

## セットアップ

環境変数や外部サービスのキーは各自で用意してください。

### 1. 依存関係のインストール

```bash
npm install
```

### 2. Supabase の準備

1. Supabase で新規プロジェクトを作成し、Google OAuth プロバイダを有効化します。
2. `supabase/migrations/` 内の SQL ファイルを連番順（`0001` 〜 `0006`）に Supabase SQL Editor で実行します。
3. SQL Editor から `public.allowed_users` テーブルへ利用する 2 名のメールアドレスと初期表示名を登録します（`0001_phase1_init.sql` 末尾のコメントを参照）。

### 3. 環境変数の設定

`.env.local.example` を `.env.local` にコピーし、各自の値を設定してください（本番デプロイ時は Vercel 等の Environment Variables に設定します）。

- Supabase 関連: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- 認可関連: `ALLOWED_EMAILS`
- Web Push（VAPID）関連: `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`（`npx web-push generate-vapid-keys` で生成）
- アプリ URL: `NEXT_PUBLIC_APP_URL`
- オプション（MCP / GAS 定期通知を使う場合のみ）: `MUSE_MCP_API_KEY`, `MUSE_OWNER_EMAIL`, `MUSE_MCP_ENABLE_PUSH`, `GAS_API_SECRET`

### 4. 開発サーバー起動・ビルド

```bash
npm run dev
```

本番ビルド確認:

```bash
npm run typecheck
npm run lint
npm run build
```

定期通知・まとめ通知用の最小 Google Apps Script については `gas/README.md` を参照してください。

## ライセンス

[MIT License](./LICENSE)
