"""FastAPI 端到端接口测试（含成品拍照打卡上传与静态资源可访问校验）。"""

from __future__ import annotations

import base64
from datetime import date, timedelta

from fastapi.testclient import TestClient

from backend.app import app
from backend.seed_data import seed_demo_data


# 最小合法 1x1 PNG 图像字节（用于验证成品照上传与落盘）
TINY_PNG_B64 = (
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII="
)


def test_full_web_api_and_photo_checkin(tmp_path, monkeypatch):
    db_file = tmp_path / "api_e2e.db"
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir(parents=True, exist_ok=True)

    anchor = date.today()
    seed_demo_data(db_path=db_file, reset=True, anchor_date=anchor)

    monkeypatch.setattr("backend.config.DEFAULT_DB_PATH", db_file)
    monkeypatch.setattr("backend.db.DEFAULT_DB_PATH", db_file)
    monkeypatch.setattr("backend.app.UPLOADS_DIR", uploads_dir)

    client = TestClient(app)

    # 1. 目录、首页 HTML、实时核价与过敏拦截接口正常返回
    assert client.get("/").status_code == 200
    cat = client.get("/api/catalog").json()
    assert len(cat["flavors"]) == 6
    assert len(cat["frosting_colors"]) == 5

    q_ok = client.post(
        "/api/quote",
        json={
            "size_inch": 6,
            "flavor_code": "strawberry_mochi",
            "addons": ["ribbon_bow", "crown_topper"],
            "delivery_type": "campus_delivery",
            "allergies": "少糖",
        },
    )
    assert q_ok.status_code == 200
    assert q_ok.json()["total_price"] == 211.0
    assert q_ok.json()["allergy_conflict_warning"] is None

    q_conflict = client.post(
        "/api/quote",
        json={
            "size_inch": 6,
            "flavor_code": "pistachio_berry",
            "addons": [],
            "delivery_type": "pickup",
            "allergies": "坚果过敏",
        },
    )
    assert q_conflict.status_code == 200
    assert "高危过敏冲突" in (q_conflict.json()["allergy_conflict_warning"] or "")

    target_day = (anchor + timedelta(days=3)).isoformat()
    cs_resp = client.post(
        f"/api/check-capacity-stock?delivery_date={target_day}",
        json={"size_inch": 6, "flavor_code": "strawberry_mochi", "addons": ["ribbon_bow"]},
    )
    assert cs_resp.status_code == 200
    assert cs_resp.json()["can_accept_order"] is True

    # 2. 顾客通过网页接口提交定制单（樱花粉 + 红颜草莓麻薯 + 丝绒蝴蝶结）
    create_resp = client.post(
        "/api/orders",
        json={
            "customer_name": "林小桃",
            "customer_phone_tail": "7788",
            "delivery_date": target_day,
            "delivery_slot": "下午 14:00-17:00",
            "delivery_type": "campus_delivery",
            "delivery_address": "西门保安亭",
            "size_inch": 6,
            "flavor_code": "strawberry_mochi",
            "frosting_color": "sakura_pink",
            "addons": ["ribbon_bow", "crown_topper"],
            "card_text": "小桃20岁闪闪发光",
            "allergies": "少糖",
            "source": "web_customer",
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    oid = created["id"]
    assert created["frosting_color"] == "sakura_pink"
    # 158 + 18 + 12 + 15 + 8 = 211
    assert created["total_price"] == 211.0

    # 3. 商家推进至备料中（自动扣料）再推进至待交付
    p1 = client.patch(f"/api/orders/{oid}/status", json={"status": "prepping", "operator": "店主手动"})
    assert p1.status_code == 200
    assert len(p1.json()["deducted_ingredients"]) >= 5

    p2 = client.patch(f"/api/orders/{oid}/status", json={"status": "ready", "operator": "店主手动"})
    assert p2.status_code == 200

    # 4. 商家上传最终成品拍照打卡图
    photo_resp = client.post(
        f"/api/orders/{oid}/photo",
        json={
            "image_data_url": f"data:image/png;base64,{TINY_PNG_B64}",
            "note": "新鲜出炉定型，樱花粉蝴蝶结超美！",
        },
    )
    assert photo_resp.status_code == 200
    detail = photo_resp.json()
    assert detail["finished_photo_url"].startswith("/uploads/")
    assert any("成品出炉打卡" in ev["title"] for ev in detail["events"])

    # 5. 验证顾客端查单隐私隔离：模糊查不到他人，必须完整单号或称呼+4位尾号精确核验
    bad_track = client.get("/api/customer/track?customer_name=林小桃")
    assert bad_track.status_code == 400

    wrong_tail = client.get("/api/customer/track?customer_name=林小桃&phone_tail=9999")
    assert wrong_tail.status_code == 200
    assert wrong_tail.json() == []

    ok_by_id = client.get(f"/api/customer/track?order_id={oid}")
    assert ok_by_id.status_code == 200
    assert len(ok_by_id.json()) == 1
    assert ok_by_id.json()[0]["id"] == oid
    assert "bom" not in ok_by_id.json()[0]

    ok_by_pair = client.get("/api/customer/track?customer_name=林小桃&phone_tail=7788")
    assert ok_by_pair.status_code == 200
    assert len(ok_by_pair.json()) == 1
    assert ok_by_pair.json()[0]["id"] == oid

    # 验证文件真实写入临时目录
    saved_name = detail["finished_photo_url"].split("/")[-1]
    saved_path = uploads_dir / saved_name
    assert saved_path.exists()
    assert saved_path.read_bytes() == base64.b64decode(TINY_PNG_B64)
