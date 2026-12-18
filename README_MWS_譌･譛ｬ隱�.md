# Japan Bot 認証サイト（MWS用・PostgreSQL版）

## MWSへのアップロード
1. MWSで「Webサイトを追加」→ Pythonを選択。
2. このZIPをアップロードして展開。`main.py`、`requirements.txt`、`pages/` が最上位にある状態にします。
3. 環境変数に次を設定します。
   - `DISCORD_TOKEN`：Discord Botトークン（BOT本体と同じ）
   - `OAUTH2_CLIENT_ID`：DiscordアプリのClient ID
   - `OAUTH2_CLIENT_SECRET`：DiscordアプリのClient Secret
   - `REDIRECT_URI`：このサイトの公開URL + `/callback`
   - `DATABASE_URL`：Neon PostgreSQL接続URL（BOT本体と同じもの）
4. `main.py` を起動ファイルにして起動します。コードは環境変数 `PORT` を読み、`0.0.0.0` で待ち受けます。

## Discord Developer Portal
サイトの公開URLが決まったら、OAuth2 Redirects に `REDIRECT_URI` と完全に同じURLを登録してください。例：`https://あなたのサイトURL/callback`

## 注意
- BOT本体とは別のWebサイトとして作成してください。
- BOT側の `PUBLIC_BASE_URL` に、このサイトの公開URL（末尾の / なし）を設定してください。
- Neonの接続URLはチャットに貼らず、MWSの環境変数欄に直接設定してください。
- 無料プランの動的Webサイトは7日ごとの延長が必要です。
