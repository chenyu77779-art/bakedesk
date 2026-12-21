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
    # 108 + 6(茶胚) + 8(6寸抹茶流心) + 0 + (8 + 10) + 8(3-6公里专送) = 148
    assert q_ok.json()["total_price"] == 148.0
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
            "addons": ["ribbon_bow", "crown_topper", "number_candle"],
            "candle_number": "20",
            "card_text": "小桃20岁闪闪发光",
            "allergies": "少糖",
            "payment_method": "alipay",
            "reference_image_data_url": f"data:image/png;base64,{TINY_PNG_B64}",
            "source": "web_customer",
        },
    )
    assert create_resp.status_code == 201
    created = create_resp.json()
    oid = created["id"]
    # 108 + 6 + 8 + 0 + (8 + 10 + 3) + 0(3公里内免配送费) = 143
    assert created["total_price"] == 143.0
    assert created["needs_quote_confirm"] is True
    assert created["quote_confirmed"] is False
    assert created["candle_number"] == "20"
    assert created["payment_method"] == "alipay"
    assert created["deposit_confirmed"] is False

    # 财务防错账校验：待看图核价的订单不可提前标记已收基础定金
    dep_too_early = client.patch(f"/api/orders/{oid}/deposit", json={"confirmed": True})
    assert dep_too_early.status_code == 400
    assert "看图核价" in dep_too_early.json()["detail"]

    # 商家看完顾客参考图，确定造型工费 +35 元 -> 自动重算总价(178)与 30% 定金(53)
    quote_resp = client.patch(f"/api/orders/{oid}/quote", json={"art_fee": 35, "note": "卡通手绘小狗工费35元"})
    assert quote_resp.status_code == 200
    quoted = quote_resp.json()
    assert quoted["quote_confirmed"] is True
    assert quoted["custom_art_fee"] == 35.0
    assert quoted["base_recipe_price"] == 143.0
    assert quoted["total_price"] == 178.0
    assert quoted["deposit_paid"] == 53.0
    assert quoted["balance_due"] == 125.0

    dep_resp = client.patch(f"/api/orders/{oid}/deposit", json={"confirmed": True})
    assert dep_resp.status_code == 200 and dep_resp.json()["deposit_confirmed"] is True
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
    assert detail["photo_confirmed"] is False

    # 顾客验图确认颜值与写字无误
    confirm_photo_resp = client.post(f"/api/orders/{oid}/confirm-photo")
    assert confirm_photo_resp.status_code == 200
    assert confirm_photo_resp.json()["photo_confirmed"] is True
    assert confirm_photo_resp.json()["photo_confirmed_at"] != ""

    # 业务铁律校验：同城专送单未结清尾款强行发车（ready）必须被后端硬拦截
    ready_blocked = client.patch(f"/api/orders/{oid}/status", json={"status": "ready", "operator": "店主手动"})
    assert ready_blocked.status_code == 400
    assert "尾款未结清拦截" in ready_blocked.json()["detail"]

    # 核收 70% 尾款后，顺利放行发车（ready）
    bal_resp = client.patch(f"/api/orders/{oid}/balance", json={"confirmed": True, "operator": "店主发车前核收"})
    assert bal_resp.status_code == 200
    assert bal_resp.json()["balance_confirmed"] is True

    # 全款结清后不可再篡改工费核价
    quote_after_paid = client.patch(f"/api/orders/{oid}/quote", json={"art_fee": 99})
    assert quote_after_paid.status_code == 400

    ready_ok = client.patch(f"/api/orders/{oid}/status", json={"status": "ready", "operator": "店主手动"})
    assert ready_ok.status_code == 200 and ready_ok.json()["status"] == "ready"

    # 4. 严格隐私隔离查单校验
    assert client.get("/api/customer/track?customer_name=林小桃").status_code == 400
    assert client.get("/api/customer/track?customer_name=林小桃&phone_tail=9999").json() == []
    ok_by_id = client.get(f"/api/customer/track?order_id={oid}").json()
    assert len(ok_by_id) == 1 and ok_by_id[0]["id"] == oid and "bom" not in ok_by_id[0]
    ok_by_pair = client.get("/api/customer/track?customer_name=林小桃&phone_tail=7788").json()
    assert len(ok_by_pair) == 1 and ok_by_pair[0]["id"] == oid

    saved_name = detail["finished_photo_url"].split("/")[-1]
    assert (uploads_dir / saved_name).read_bytes() == base64.b64decode(TINY_PNG_B64)

    # 5. 顾客 ↔ 商家双向图文留言同步 + 确认送达后：差评留商家回 & 好评由 AI 自动暖心回评
    m1 = client.post(
        "/api/messages",
        json={
            "order_id": oid,
            "customer_name": "林小桃",
            "sender_role": "customer",
            "content": "蝴蝶结能换浅香槟色吗？附参考图",
            "image_data_url": f"data:image/png;base64,{TINY_PNG_B64}",
        },
    )
    assert m1.status_code == 201
    assert m1.json()["image_url"].startswith("/uploads/MSG_")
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

    # 推进至已送达完成后提交 3 星差评 -> AI 识别差评预警但绝不代回（留给商家亲自回复）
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
    assert rev_data["merchant_reply"] == ""
    assert rev_data["reply_by"] == ""
    assert len(rev_data["ai_actions"]) >= 2

    # 另一笔已完成单（今日 01 沐沐）提交 5 星好评 -> AI 自动生成暖心回复
    today_01 = f"BK-{anchor.isoformat().replace('-', '')}-01"
    rev_praise = client.post(
        f"/api/orders/{today_01}/review",
        json={
            "rating": 5,
            "taste_rating": 5,
            "visual_rating": 5,
            "delivery_rating": 5,
            "tags": ["奶油轻盈不腻", "水果新鲜"],
            "comment": "动物奶油完全不糊嘴，太好吃啦！",
            "photo_data_url": f"data:image/png;base64,{TINY_PNG_B64}",
        },
    )
    assert rev_praise.status_code == 201
    assert rev_praise.json()["needs_attention"] is False
    assert rev_praise.json()["reply_by"] == "ai_auto"
    assert rev_praise.json()["photo_url"].startswith("/uploads/REV_")
    assert len(rev_praise.json()["merchant_reply"]) > 8

    # 顾客端公开脱敏口碑接口校验（包含买家秀与外卖式好评/中差评分类计数且绝不暴露隐私字段）
    pub_rev = client.get("/api/public/reviews").json()
    assert pub_rev["total_reviews"] >= 5
    assert pub_rev["good_count"] >= 2
    assert pub_rev["improve_count"] >= 2
    assert pub_rev["with_photo_count"] >= 1
    assert any(r["photo_url"].startswith("/uploads/REV_") for r in pub_rev["reviews"])
    assert all("order_id" not in r and "customer_phone_tail" not in r for r in pub_rev["reviews"])

    # 商家查看评价汇总与亲自回评差评
    all_revs = client.get("/api/reviews?filter_type=attention").json()
    assert all_revs["stats"]["attention_count"] >= 2
    reply_resp = client.post(
        f"/api/reviews/{rev_data['id']}/reply",
        json={"reply_text": "非常抱歉给您带来不便，下次为您升级减糖配方并加强包装防滑！"},
    )
    assert reply_resp.status_code == 200
    assert reply_resp.json()["reply_by"] == "merchant"
    assert "加强包装防滑" in reply_resp.json()["merchant_reply"]
