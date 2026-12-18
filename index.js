import { neon } from '@neondatabase/serverless';

const API = 'https://discord.com/api/v10';
const html = (title, message, status = 200) => new Response(`<!doctype html><nhtml lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><body style="margin:0;min-height:100vh;display:grid;place-items:center;background:#101827;color:#fff;font-family:system-ui,sans-serif"><main style="max-width:520px;margin:24px;padding:28px;border:1px solid #334155;border-radius:18px;text-align:center;background:#172235"><h1>${escapeHtml(title)}</h1><p>${escapeHtml(message)}</p><p>Discordに戻ってください。</p></main></body></html>`, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[c]));
}
function getSql(env) {
  if (!env.DATABASE_URL) throw new Error('DATABASE_URL is not configured');
  return neon(env.DATABASE_URL);
}
async function ensureTables(sql) {
  await sql`CREATE TABLE IF NOT EXISTS guild_settings (guild_id BIGINT PRIMARY KEY, role_id BIGINT NOT NULL)`;
  await sql`CREATE TABLE IF NOT EXISTS authorized_users (guild_id BIGINT NOT NULL, user_id BIGINT NOT NULL, access_token TEXT NOT NULL, refresh_token TEXT NOT NULL, expires_at DOUBLE PRECISION NOT NULL, created_at DOUBLE PRECISION NOT NULL, PRIMARY KEY (guild_id, user_id))`;
  await sql`CREATE TABLE IF NOT EXISTS japan_auth_states (state TEXT PRIMARY KEY, guild_id BIGINT NOT NULL, expires_at DOUBLE PRECISION NOT NULL)`;
}
async function discordFetch(url, options = {}) {
  return fetch(url, { ...options, headers: { 'user-agent': 'Japan-Bot-Auth/1.0', ...(options.headers || {}) } });
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405 });
    if (url.pathname === '/') {
      return html('Japan Bot 認証', 'Discordサーバーの認証ページです。サーバー内の認証パネルからアクセスしてください。');
    }
    if (url.pathname === '/authorize') {
      const guildId = url.searchParams.get('guild_id') || '';
      if (!/^\d{15,22}$/.test(guildId)) return html('認証エラー', 'サーバーIDが正しくありません。', 400);
      if (!env.OAUTH2_CLIENT_ID || !env.OAUTH2_CLIENT_SECRET || !env.DATABASE_URL || !env.DISCORD_TOKEN) {
        return html('設定エラー', 'サイト管理者による設定が完了していません。', 500);
      }
      try {
        const sql = getSql(env);
        await ensureTables(sql);
        const settings = await sql`SELECT role_id FROM guild_settings WHERE guild_id = ${guildId} LIMIT 1`;
        if (!settings.length) return html('認証エラー', 'このサーバーの認証設定が見つかりません。管理者に連絡してください。', 404);
        const state = crypto.randomUUID();
        const expires = Math.floor(Date.now() / 1000) + 600;
        await sql`INSERT INTO japan_auth_states (state, guild_id, expires_at) VALUES (${state}, ${guildId}, ${expires})`;
        const redirectUri = `${url.origin}/callback`;
        const params = new URLSearchParams({ client_id: env.OAUTH2_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: 'identify guilds.join', state, prompt: 'consent' });
        return Response.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`, 302);
      } catch (e) {
        return html('接続エラー', 'データベースに接続できませんでした。時間をおいて再度お試しください。', 500);
      }
    }
    if (url.pathname === '/callback') {
      const code = url.searchParams.get('code');
      const state = url.searchParams.get('state');
      if (!code || !state) return html('認証エラー', 'Discordから認証情報を受け取れませんでした。最初からやり直してください。', 400);
      try {
        const sql = getSql(env);
        await ensureTables(sql);
        const states = await sql`SELECT guild_id FROM japan_auth_states WHERE state = ${state} AND expires_at > ${Math.floor(Date.now()/1000)} LIMIT 1`;
        await sql`DELETE FROM japan_auth_states WHERE state = ${state}`;
        if (!states.length) return html('認証エラー', '認証の有効期限が切れました。最初からやり直してください。', 400);
        const guildId = String(states[0].guild_id);
        const settings = await sql`SELECT role_id FROM guild_settings WHERE guild_id = ${guildId} LIMIT 1`;
        if (!settings.length) return html('認証エラー', '認証設定が見つかりません。', 404);
        const redirectUri = `${url.origin}/callback`;
        const tokenRes = await discordFetch(`${API}/oauth2/token`, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ client_id: env.OAUTH2_CLIENT_ID, client_secret: env.OAUTH2_CLIENT_SECRET, grant_type: 'authorization_code', code, redirect_uri: redirectUri })
        });
        if (!tokenRes.ok) return html('認証エラー', 'Discord認証に失敗しました。最初からやり直してください。', 400);
        const token = await tokenRes.json();
        if (!['identify', 'guilds.join'].every(scope => (token.scope || '').split(' ').includes(scope))) return html('認証エラー', '必要な権限が許可されていません。', 403);
        const userRes = await discordFetch(`${API}/users/@me`, { headers: { authorization: `Bearer ${token.access_token}` } });
        if (!userRes.ok) return html('認証エラー', 'Discordユーザー情報を取得できませんでした。', 400);
        const user = await userRes.json();
        const joinRes = await discordFetch(`${API}/guilds/${guildId}/members/${user.id}`, {
          method: 'PUT', headers: { authorization: `Bot ${env.DISCORD_TOKEN}`, 'content-type': 'application/json' },
          body: JSON.stringify({ access_token: token.access_token })
        });
        if (![201, 204].includes(joinRes.status)) return html('参加エラー', 'サーバーへの参加に失敗しました。BOTの設定・権限を確認してください。', 403);
        const roleRes = await discordFetch(`${API}/guilds/${guildId}/members/${user.id}/roles/${settings[0].role_id}`, {
          method: 'PUT', headers: { authorization: `Bot ${env.DISCORD_TOKEN}`, 'content-type': 'application/json' }, body: '{}'
        });
        if (roleRes.status !== 204) return html('ロール付与エラー', 'サーバーには参加できましたが、ロール付与に失敗しました。BOTのロール位置と権限を確認してください。', 403);
        const now = Math.floor(Date.now()/1000);
        await sql`INSERT INTO authorized_users (guild_id, user_id, access_token, refresh_token, expires_at, created_at) VALUES (${guildId}, ${user.id}, ${token.access_token}, ${token.refresh_token}, ${now + Number(token.expires_in)}, ${now}) ON CONFLICT (guild_id, user_id) DO UPDATE SET access_token = EXCLUDED.access_token, refresh_token = EXCLUDED.refresh_token, expires_at = EXCLUDED.expires_at, created_at = EXCLUDED.created_at`;
        return html('認証完了！', `${user.global_name || user.username || 'ユーザー'} さん、認証が完了しました。`);
      } catch (e) {
        return html('処理エラー', '認証処理中にエラーが発生しました。時間をおいて再度お試しください。', 500);
      }
    }
    return html('ページが見つかりません', '指定されたページは見つかりません。', 404);
  }
};
