"""焙单助手（BakeDesk）一键启动本地 Web 服务脚本。"""

from __future__ import annotations

import socket
import uvicorn


def _get_lan_ip() -> str:
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        sock.connect(("8.8.8.8", 80))
        ip = sock.getsockname()[0]
        sock.close()
        return ip
    except Exception:
        return "127.0.0.1"


if __name__ == "__main__":
    port = 8765
    lan_ip = _get_lan_ip()
    print("=" * 60)
    print("🎂 焙单助手 BakeDesk Atelier 已启动！")
    print(f"   电脑端访问：http://127.0.0.1:{port}")
    print(f"   同 Wi-Fi 手机试玩（可发同学体验拿 B2 加分）：http://{lan_ip}:{port}")
    print("=" * 60)
    uvicorn.run("backend.app:app", host="0.0.0.0", port=port, reload=False)
