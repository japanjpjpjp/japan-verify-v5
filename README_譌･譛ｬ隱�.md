# Japan Bot Auth Site（PostgreSQL版）

- `.env.example` を `.env` に変更して設定
- `pip install -r requirements.txt`
- エントリーポイント `main.py` / 起動 `python main.py`

BOT本体と同じNeonの `DATABASE_URL` を設定してください。OAuth2 Redirect URI は `https://japan-server-verify-v2-ls38y.puratya.com/callback` です。
