"""FastAPI 端到端接口测试（自由双层夹心算价、过敏拦截、成品拍立得打卡与顾客隐私隔离查单）。"""

from __future__ import annotations

import base64
from datetime import date, timedelta

from fastapi.testclient import TestClient

from backend.app import app
from backend.seed_data import seed_demo_data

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

    # 1. 目录、4胚、16自由夹心、6热门特调、食材配图路径、实时核价与过敏拦截正常返回
    assert client.get("/").status_code == 200
    cat = client.get("/api/catalog").json()
    assert len(cat["sponges"]) == 4
    assert len(cat["fillings"]) == 16
    assert len(cat["presets"]) == 6
    assert len(cat["frosting_colors"]) == 5
    assert all(item["image"].startswith("/static/assets/ingredients/") for item in cat["sponges"])
    assert all(item["image"].startswith("/static/assets/ingredients/") for item in cat["fillings"])
    assert all(item["image"].startswith("/static/assets/ingredients/") for item in cat["cream_flavors"])
    assert all(item["image"].startswith("/static/assets/ingredients/") for item in cat["addons"])

    q_ok = client.post(
        "/api/quote",
        json={
            "size_inch": 6,
            "sponge_code": "jasmine_tea",
            "fillings": ["matcha_ganache", "oreo_valrhona"],
            "addons": ["ribbon_bow", "crown_topper"],
            "delivery_type": "delivery_6km",
            "allergies": "少糖",
        },
    )
    assert q_ok.status_code == 200
    # 158 + 10(茶胚) + 12(6寸抹茶流心) + 0 + (12 + 15) + 12(3-6公里专送) = 219
    assert q_ok.json()["total_price"] == 219.0
    assert q_ok.json()["allergy_conflict_warning"] is None

    q_conflict = client.post(
        "/api/quote",
        json={
            "size_inch": 6,
            "sponge_code": "pandan",
            "fillings": ["pistachio_cream", "strawberry"],
            "addons": [],
            "delivery_type": "pickup",
            "allergies": "坚果过敏",
        },
    )
    assert q_conflict.status_code == 200
    assert "高危忌口/过敏冲突" in (q_conflict.json()["allergy_conflict_warning"] or "")

    target_day = (anchor + timedelta(days=3)).isoformat()
    cs_resp = client.post(
        f"/api/check-capacity-stock?delivery_date={target_day}",
        json={"size_inch": 6, "sponge_code": "jasmine_tea", "fillings": ["strawberry", "pull_mochi"], "addons": ["ribbon_bow"]},
    )
    assert cs_resp.status_code == 200
    assert cs_resp.json()["can_accept_order"] is True

    # 2. 顾客提交双层自由搭配定制单
    create_resp = client.post(
        "/api/orders",
        json={
            "customer_name": "林小桃",
            "customer_phone_tail": "7788",
            "delivery_date": target_day,
            "delivery_slot": "下午 14:00-17:00",
            "delivery_type": "delivery_3km",
            "delivery_address": "西门保安亭",
            "size_inch": 6,
            "sponge_code": "jasmine_tea",
            "fillings": ["matcha_ganache", "oreo_valrhona"],
            "frosting_color": "mint_sage",
            "addons": ["ribbon_bow", "crown_topper"],
            "card_text": "小桃20岁闪闪发光",
            "allergies": "少糖",
            "reference_image_data_url": f"data:image/png;base64,{TINY_PNG_B64}",
            "source": "web_customer",
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    oid = created["id"]
    # 158 + 10 + 12 + 0 + 27 + 0(3公里内免配送费) = 207
    assert created["total_price"] == 207.0
    assert created["sponge_code"] == "jasmine_tea"
    assert created["fillings"] == ["matcha_ganache", "oreo_valrhona"]
    assert created["reference_photo_url"].startswith("/uploads/REF_")

    # 3. 商家推进至备料（自动扣料）再至待交付，并上传成品打卡照
    p1 = client.patch(f"/api/orders/{oid}/status", json={"status": "prepping", "operator": "店主手动"})
    assert p1.status_code == 200
    assert len(p1.json()["deducted_ingredients"]) >= 6

    photo_resp = client.post(
        f"/api/orders/{oid}/photo",
        json={"image_data_url": f"data:image/png;base64,{TINY_PNG_B64}", "note": "抹茶脆珠出炉实拍！"},
    )
    assert photo_resp.status_code == 200
    detail = photo_resp.json()
    assert detail["finished_photo_url"].startswith("/uploads/")

    # 4. 严格隐私隔离查单校验
    assert client.get("/api/customer/track?customer_name=林小桃").status_code == 400
    assert client.get("/api/customer/track?customer_name=林小桃&phone_tail=9999").json() == []
    ok_by_id = client.get(f"/api/customer/track?order_id={oid}").json()
    assert len(ok_by_id) == 1 and ok_by_id[0]["id"] == oid and "bom" not in ok_by_id[0]
    ok_by_pair = client.get("/api/customer/track?customer_name=林小桃&phone_tail=7788").json()
    assert len(ok_by_pair) == 1 and ok_by_pair[0]["id"] == oid

    saved_name = detail["finished_photo_url"].split("/")[-1]
    assert (uploads_dir / saved_name).read_bytes() == base64.b64decode(TINY_PNG_B64)

    # 5. 顾客 ↔ 商家双向留言同步 + 确认送达后提交评价触发 AI 提炼改进建议与商家回评
    m1 = client.post(
        "/api/messages",
        json={"order_id": oid, "customer_name": "林小桃", "sender_role": "customer", "content": "蝴蝶结能换浅香槟色吗？"},
    )
    assert m1.status_code == 201
    threads = client.get("/api/merchant/messages").json()
    assert any(t["thread_key"] == oid and t["unread_count"] == 1 for t in threads)

    m2 = client.post(
        "/api/messages",
        json={"order_id": oid, "sender_role": "merchant", "content": "可以的，已经帮你换成浅香槟色啦！"},
    )
    assert m2.status_code == 201
    thread_msgs = client.get(f"/api/messages/thread?thread_key={oid}").json()
    assert len(thread_msgs) == 2 and thread_msgs[-1]["sender_role"] == "merchant"

    # 未完成状态不可评价
    rev_early = client.post(f"/api/orders/{oid}/review", json={"rating": 5})
    assert rev_early.status_code == 400

    # 推进至已送达完成后提交 3 星改进评价 -> AI 自动识别预警与提炼改进建议
    assert client.patch(f"/api/orders/{oid}/status", json={"status": "completed"}).status_code == 200
    rev_ok = client.post(
        f"/api/orders/{oid}/review",
        json={
            "rating": 3,
            "taste_rating": 3,
            "visual_rating": 4,
            "delivery_rating": 3,
            "tags": ["略偏甜腻", "配饰移位"],
            "comment": "奶油稍微偏甜腻，而且配送途中蝴蝶结歪了点",
        },
    )
    assert rev_ok.status_code == 201
    rev_data = rev_ok.json()
    assert rev_data["needs_attention"] is True
    assert "差评预警" in rev_data["ai_summary"]
    assert len(rev_data["ai_actions"]) >= 2

    # 商家查看评价汇总与回评
    all_revs = client.get("/api/reviews?filter_type=attention").json()
    assert all_revs["stats"]["attention_count"] >= 2
    reply_resp = client.post(
        f"/api/reviews/{rev_data['id']}/reply",
        json={"reply_text": "非常抱歉给您带来不便，下次为您升级减糖配方并加强包装防滑！"},
    )
    assert reply_resp.status_code == 200
    assert "加强包装防滑" in reply_resp.json()["merchant_reply"]
