import os, time
from pathlib import Path
from contextlib import asynccontextmanager
from urllib.parse import urlencode, urlsplit, urlunsplit, parse_qsl
import asyncpg, httpx
from dotenv import load_dotenv
from fastapi import FastAPI, Request
from fastapi.responses import HTMLResponse, RedirectResponse
from fastapi.templating import Jinja2Templates

load_dotenv()
CLIENT_ID=os.getenv("OAUTH2_CLIENT_ID", "")
CLIENT_SECRET=os.getenv("OAUTH2_CLIENT_SECRET", "")
BOT_TOKEN=os.getenv("DISCORD_TOKEN", "")
REDIRECT_URI=os.getenv("REDIRECT_URI", "https://japan-server-verify-v2-ls38y.puratya.com/callback")
DATABASE_URL=os.getenv("DATABASE_URL", "")
API="https://discord.com/api/v10"
BASE_DIR=Path(__file__).resolve().parent
templates=Jinja2Templates(directory=str(BASE_DIR / "pages"))
db=None


def clean_dsn(value):
    p=urlsplit(value)
    q=[(k,v) for k,v in parse_qsl(p.query, keep_blank_values=True)
       if k not in ("sslmode", "channel_binding")]
    return urlunsplit((p.scheme,p.netloc,p.path,urlencode(q),p.fragment))


@asynccontextmanager
async def lifespan(app: FastAPI):
    global db
    if not DATABASE_URL:
        raise RuntimeError("DATABASE_URL を .env に設定してください。")
    db=await asyncpg.create_pool(dsn=clean_dsn(DATABASE_URL), ssl="require",
                                statement_cache_size=0, min_size=1, max_size=5)
    async with db.acquire() as conn:
        await conn.execute("""
        CREATE TABLE IF NOT EXISTS guild_settings(
            guild_id BIGINT PRIMARY KEY, role_id BIGINT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS authorized_users(
            guild_id BIGINT NOT NULL, user_id BIGINT NOT NULL,
            access_token TEXT NOT NULL, refresh_token TEXT NOT NULL,
            expires_at DOUBLE PRECISION NOT NULL, created_at DOUBLE PRECISION NOT NULL,
            PRIMARY KEY(guild_id,user_id)
        );
        """)
    try:
        yield
    finally:
        await db.close()

app=FastAPI(lifespan=lifespan)


@app.get("/", response_class=HTMLResponse)
async def home():
    return HTMLResponse("""<!doctype html><html lang=ja><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>Japan Bot 認証</title><body style='font-family:sans-serif;background:#101827;color:white;display:grid;place-items:center;min-height:90vh'><main style='text-align:center;padding:28px'><h1>Japan Bot 認証</h1><p>Discordサーバーの認証ページです。</p><p>サーバー内の認証パネルからアクセスしてください。</p></main></body></html>""")


@app.get("/authorize")
async def authorize(guild_id: int):
    if not CLIENT_ID or not REDIRECT_URI:
        return HTMLResponse("OAuth2設定が不足しています。", status_code=500)
    params={"client_id":CLIENT_ID,"redirect_uri":REDIRECT_URI,"response_type":"code",
            "scope":"identify guilds.join","state":str(guild_id),"prompt":"consent"}
    return RedirectResponse("https://discord.com/oauth2/authorize?"+urlencode(params))


@app.get("/callback", response_class=HTMLResponse)
async def callback(request: Request):
    code=request.query_params.get("code")
    state=request.query_params.get("state","")
    if not code or not state.isdigit():
        return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"認証情報が不足しています。"},status_code=400)
    gid=int(state)
    async with db.acquire() as conn:
        setting=await conn.fetchrow("SELECT role_id FROM guild_settings WHERE guild_id=$1",gid)
    if not setting:
        return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"認証設定が見つかりません。BOTとサイトが同じNeonデータベースを使っているか確認してください。"},status_code=404)
    if not BOT_TOKEN:
        return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"サイト側のBOTトークン設定がありません。"},status_code=500)
    async with httpx.AsyncClient(timeout=30) as http:
        token=await http.post(f"{API}/oauth2/token",data={
            "client_id":CLIENT_ID,"client_secret":CLIENT_SECRET,"grant_type":"authorization_code",
            "code":code,"redirect_uri":REDIRECT_URI
        },headers={"Content-Type":"application/x-www-form-urlencoded"})
        if token.status_code!=200:
            return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"Discord認証に失敗しました。最初からやり直してください。"},status_code=400)
        td=token.json()
        if not {"identify","guilds.join"}.issubset(set(td.get("scope","").split())):
            return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"必要な権限が許可されていません。"},status_code=403)
        user_resp=await http.get(f"{API}/users/@me",headers={"Authorization":f"Bearer {td['access_token']}"})
        if user_resp.status_code!=200:
            return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"ユーザー情報を取得できません。"},status_code=400)
        user=user_resp.json()
        joined=await http.put(f"{API}/guilds/{gid}/members/{user['id']}",
            headers={"Authorization":f"Bot {BOT_TOKEN}"},json={"access_token":td["access_token"]})
        if joined.status_code not in (201,204):
            return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"サーバー参加に失敗しました。BOTの権限や設定を確認してください。"},status_code=403)
        role=await http.put(f"{API}/guilds/{gid}/members/{user['id']}/roles/{setting['role_id']}",
            headers={"Authorization":f"Bot {BOT_TOKEN}"},json={})
        if role.status_code!=204:
            return templates.TemplateResponse(request=request,name="auth_error.html",context={"message":"ロール付与に失敗しました。BOTのロール位置と権限を確認してください。"},status_code=403)
    now=time.time()
    async with db.acquire() as conn:
        await conn.execute("""INSERT INTO authorized_users(guild_id,user_id,access_token,refresh_token,expires_at,created_at)
        VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(guild_id,user_id) DO UPDATE SET access_token=EXCLUDED.access_token,
        refresh_token=EXCLUDED.refresh_token,expires_at=EXCLUDED.expires_at""",
        gid,int(user["id"]),td["access_token"],td["refresh_token"],now+int(td["expires_in"]),now)
    return templates.TemplateResponse(request=request,name="authorized.html",
        context={"username":user.get("global_name") or user.get("username","ユーザー")})


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app,host="0.0.0.0",port=int(os.getenv("PORT","8000")))
