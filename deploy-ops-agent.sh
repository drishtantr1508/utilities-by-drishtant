#!/usr/bin/env bash
set -e

echo "[*] Deploying ops-agent to GCP..."
ssh gcp "mkdir -p ~/ops-agent"
rsync -avz --exclude="venv" --exclude="__pycache__" ops-agent/ gcp:~/ops-agent/

echo "[*] Creating/updating ops-agent venv..."
ssh gcp "if [ ! -d ~/ops-agent/venv ]; then python3 -m venv ~/ops-agent/venv; fi && ~/ops-agent/venv/bin/pip install -q -r ~/ops-agent/requirements.txt"

echo "[*] Configuring scoped sudoers for systemctl & journalctl..."
ssh gcp "cat << 'EOF' | sudo tee /etc/sudoers.d/ops-agent > /dev/null
drishtant ALL=(root) NOPASSWD: /bin/systemctl start notion.service, /bin/systemctl stop notion.service, /bin/systemctl restart notion.service
drishtant ALL=(root) NOPASSWD: /bin/systemctl start salary.service, /bin/systemctl stop salary.service, /bin/systemctl restart salary.service
drishtant ALL=(root) NOPASSWD: /bin/systemctl start portfolio.service, /bin/systemctl stop portfolio.service, /bin/systemctl restart portfolio.service
drishtant ALL=(root) NOPASSWD: /bin/journalctl -u notion.service -n 35 --no-pager, /bin/journalctl -u salary.service -n 35 --no-pager, /bin/journalctl -u portfolio.service -n 35 --no-pager
EOF
sudo chmod 0440 /etc/sudoers.d/ops-agent"

echo "[*] Moving notion.service to 127.0.0.1:8002 and starting ops-agent.service on 0.0.0.0:8000..."
ssh gcp "sudo sed -i 's/--host 0.0.0.0 --port 8000/--host 127.0.0.1 --port 8002/' /etc/systemd/system/notion.service
cat << 'EOF' | sudo tee /etc/systemd/system/ops-agent.service > /dev/null
[Unit]
Description=Utilities Ops Agent & Reverse Proxy Gateway
After=network.target

[Service]
Type=simple
User=drishtant
Group=drishtant
WorkingDirectory=/home/drishtant/ops-agent
Environment=\"PATH=/home/drishtant/ops-agent/venv/bin:/usr/local/bin:/usr/bin:/bin\"
ExecStart=/home/drishtant/ops-agent/venv/bin/uvicorn main:app --host 0.0.0.0 --port 8000 --workers 1
Restart=always
RestartSec=3s

[Install]
WantedBy=multi-user.target
EOF
sudo systemctl daemon-reload
sudo systemctl enable ops-agent.service
sudo systemctl stop notion.service
sudo systemctl start ops-agent.service
sudo systemctl start notion.service"

echo "[✔] ops-agent.service live on :8000, notion.service on 127.0.0.1:8002!"
