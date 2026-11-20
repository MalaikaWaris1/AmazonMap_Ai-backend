"""Starts the AI service inside Google Colab and prints the public URL for the Node backend.

In a Colab notebook (GPU runtime, T4 is enough):

    from google.colab import drive
    drive.mount('/content/drive')

    !pip install -q unsloth fastapi "uvicorn[standard]" pydantic
    !git clone https://github.com/MalaikaWaris1/AmazonMap_Ai-backend /content/backend   # or upload the ai_service folder
    %cd /content/backend/ai_service

    import os
    os.environ["AI_SERVICE_TOKEN"] = "choose-a-long-random-secret"
    %run colab_launch.py

Keep the cell running. Copy the printed AI_SERVICE_URL and token into the backend .env.
The URL changes every time the Colab session restarts.
"""
import os
import re
import subprocess
import sys
import threading
import time
import urllib.request

PORT = int(os.getenv("AI_PORT", "8000"))
HERE = os.path.dirname(os.path.abspath(__file__))
os.chdir(HERE)
if HERE not in sys.path:
    sys.path.insert(0, HERE)

if not os.getenv("AI_SERVICE_TOKEN"):
    raise SystemExit('Set os.environ["AI_SERVICE_TOKEN"] before running this script.')


def start_server():
    import uvicorn

    config = uvicorn.Config("server:app", host="0.0.0.0", port=PORT, log_level="info")
    server = uvicorn.Server(config)
    threading.Thread(target=server.run, daemon=True).start()


def wait_until_ready(timeout=1200):
    request = urllib.request.Request(
        f"http://127.0.0.1:{PORT}/health", headers={"x-api-key": os.environ["AI_SERVICE_TOKEN"]}
    )
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(request, timeout=5) as response:
                if response.status == 200:
                    return
        except Exception:
            pass
        time.sleep(5)
    raise TimeoutError("The model did not finish loading in time. Check the log above.")


def start_tunnel():
    binary = "/content/cloudflared"
    if not os.path.exists(binary):
        url = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
        urllib.request.urlretrieve(url, binary)
        os.chmod(binary, 0o755)
    process = subprocess.Popen(
        [binary, "tunnel", "--url", f"http://127.0.0.1:{PORT}", "--no-autoupdate"],
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
    )
    pattern = re.compile(r"https://[a-z0-9-]+\.trycloudflare\.com")
    deadline = time.time() + 60
    while time.time() < deadline:
        line = process.stdout.readline()
        match = pattern.search(line or "")
        if match:
            return match.group(0)
    raise TimeoutError("cloudflared did not return a public URL.")


start_server()
print("Loading the model (a few minutes the first time)...")
wait_until_ready()
public_url = start_tunnel()

print("\n" + "=" * 60)
print("AI service is live")
print(f"AI_SERVICE_URL={public_url}")
print("AI_SERVICE_TOKEN=<the secret you set above>")
print("=" * 60)
print("Keep this cell running. Put these two values in the backend .env and restart it.")

while True:  # keep the cell alive
    time.sleep(60)
