#!/data/data/com.termux/files/usr/bin/bash
cd "$(dirname "$0")"
termux-wake-lock 2>/dev/null || true
python -m pip install --upgrade pip
pip install -r requirements.txt
mkdir -p logs
echo "Japan Bot 認証サイトを起動します"
while true; do
  date >> logs/server.log
  python main.py >> logs/server.log 2>&1
  echo "[再起動] $(date)" >> logs/server.log
  sleep 3
done
