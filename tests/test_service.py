"""核心确定性引擎单元测试（4款戚风胚+16款双层自由夹心阶梯算价、防爆单、过敏冲突拦截、BOM缺口、防重复扣料）。"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from backend.seed_data import seed_demo_data
from backend.service import (
    calculate_quote,
    check_capacity_and_stock,
    check_daily_capacity,
    create_order,
    get_inventory_and_shortage_report,
    get_ops_and_restock_brief,
    restock_ingredient,
    update_order_status,
)


@pytest.fixture()
def demo_db(tmp_path):
    db_file = tmp_path / "test_bakedesk.db"
    anchor = date(2026, 12, 17)
    seed_demo_data(db_path=db_file, reset=True, anchor_date=anchor)
    return db_file, anchor


def test_quote_calculation_precision():
    """验证 6寸 鲜榨斑斓胚(+10) + 意式开心果酱(+20) + 红颜草莓(+0) + 皇冠(+15) + 丝绒蝴蝶结(+12) + 3-6公里专送(+12) 与 3公里内免费(+0)。"""
    q = calculate_quote(
        size_inch=6,
        sponge_code="pandan",
        fillings=["pistachio_cream", "strawberry"],
        addons=["crown_topper", "ribbon_bow"],
        delivery_type="delivery_6km",
        allergies="少糖",
    )
    # 158 + 10 + 20 + 0 + (15 + 12) + 12 = 227.0; deposit = floor(227 * 0.3) = 68
    assert q["total_price"] == 227.0
    assert q["deposit_required"] == 68.0
    assert q["balance_due"] == 159.0
    assert q["capacity_cost"] == 1.0
    assert q["allergy_conflict_warning"] is None
    assert q["bom_ingredients"]["cream"] == 280.0
    assert q["bom_ingredients"]["pistachio_paste"] == 80.0
    assert q["bom_ingredients"]["strawberry"] == 120.0
    assert q["bom_ingredients"]["sponge_pandan"] == 1.0

    # 3公里内免配送费（¥0）及兼容旧编码 campus_delivery
    q_free = calculate_quote(
        size_inch=6,
        sponge_code="pandan",
        fillings=["pistachio_cream", "strawberry"],
        addons=["crown_topper", "ribbon_bow"],
        delivery_type="delivery_3km",
    )
    assert q_free["total_price"] == 215.0
    assert q_free["breakdown"]["delivery_fee"] == 0.0

    q_far = calculate_quote(
        size_inch=6,
        sponge_code="original",
        fillings=["strawberry", "taro_paste"],
        delivery_type="delivery_far",
    )
    assert q_far["total_price"] == 158.0
    assert q_far["delivery_badge"] == "运费实结"


def test_tiered_filling_price_by_size():
    """验证 4寸 vs 8寸 的自由夹心按尺寸阶梯加价公式精确无误。"""
    q4 = calculate_quote(size_inch=4, sponge_code="original", fillings=["durian", "blueberry_jam"])
    # 88 + 0 + (12 + 10) = 110
    assert q4["total_price"] == 110.0

    q8 = calculate_quote(size_inch=8, sponge_code="cocoa", fillings=["durian", "blueberry_jam"])
    # 238 + 10 + (32 + 28) = 308
    assert q8["total_price"] == 308.0


def test_tall_three_layer_and_cream_flavor():
    """验证韩式加高三层 Tall Cake (+28, +0.3产能, 1.28x淡奶油) 与特调奶油口味精确算价及过敏拦截。"""
    qt = calculate_quote(
        size_inch=6,
        cake_height="tall",
        sponge_code="pandan",
        fillings=["taro_paste", "pull_mochi", "salted_yolk_floss"],
        cream_flavor="jasmine_longjing",
        sweetness="light_30",
    )
    # 158 + 28(加高) + 10(斑斓) + 8(茉莉龙井奶油) + 0 = 204
    assert qt["total_price"] == 204.0
    assert qt["capacity_cost"] == 1.3
    assert qt["bom_ingredients"]["cream"] == 358.4
    assert qt["sweetness_name"] == "3分微糖"

    # 常规双层塞 3 层夹心应报错提示切韩式加高
    with pytest.raises(ValueError, match="最多选择 2 层"):
        calculate_quote(size_inch=6, cake_height="standard", fillings=["strawberry", "mango", "taro_paste"])

    # 选开心果基底奶油 + 坚果过敏应触发高危过敏拦截
    q_nut = calculate_quote(
        size_inch=6,
        fillings=["strawberry", "taro_paste"],
        cream_flavor="pistachio_cream_base",
        allergies="坚果过敏",
    )
    assert "高危忌口/过敏冲突" in (q_nut["allergy_conflict_warning"] or "")


def test_allergy_conflict_blocked(demo_db):
    """验证坚果过敏顾客选法芙娜榛子巧克力薄脆或开心果酱时，代码强制报错拦截。"""
    db_file, anchor = demo_db
    target_day = (anchor + timedelta(days=3)).isoformat()
    with pytest.raises(ValueError, match="高危忌口/过敏冲突"):
        create_order(
            customer_name="测试同学",
            delivery_date=target_day,
            delivery_slot="下午 14:00-17:00",
            size_inch=6,
            sponge_code="cocoa",
            fillings=["sea_salt_caramel", "hazelnut_crunch"],
            delivery_type="pickup",
            allergies="严重坚果过敏",
            db_path=db_file,
        )


def test_overbooking_capacity_blocked(demo_db):
    """验证后天已占用 4.5/5.0 产能点，再接 6寸(1.0)被拦截，4寸(0.5)允许接单。"""
    db_file, anchor = demo_db
    busy_day = (anchor + timedelta(days=2)).isoformat()

    cap6 = check_daily_capacity(busy_day, size_inch=6, db_path=db_file)
    assert cap6["used_points"] == 4.5
    assert cap6["can_accept"] is False

    with pytest.raises(ValueError, match="档期已满拦截"):
        create_order(
            customer_name="王同学",
            delivery_date=busy_day,
            delivery_slot="下午 14:00-17:00",
            size_inch=6,
            sponge_code="original",
            fillings=["strawberry", "taro_paste"],
            db_path=db_file,
        )

    order4 = create_order(
        customer_name="王同学",
        delivery_date=busy_day,
        delivery_slot="下午 14:00-17:00",
        size_inch=4,
        sponge_code="pandan",
        fillings=["mango", "grape_boba"],
        frosting_color="sakura_pink",
        db_path=db_file,
    )
    assert order4["status"] == "accepted"
    assert order4["sponge_code"] == "pandan"
    assert order4["fillings"] == ["mango", "grape_boba"]


def test_shortage_calculation_and_restock(demo_db):
    """验证自由混搭 BOM 原料缺口精准计算（淡奶油/草莓/蓝莓/茉莉茶胚）与一键入库清零缺口。"""
    db_file, anchor = demo_db
    tomorrow = (anchor + timedelta(days=1)).isoformat()

    report = get_inventory_and_shortage_report(target_date=tomorrow, days_ahead=1, db_path=db_file)
    assert report["categories"] == ["乳品与鲜果", "流心与脆脆", "现烤蛋糕胚", "盒与配件"]
    cream_item = next(i for i in report["ingredients"] if i["code"] == "cream")
    assert cream_item["category"] == "乳品与鲜果"
    assert cream_item["needed_qty"] == 1120.0
    assert cream_item["shortage_qty"] == 500.0
    assert cream_item["status"] == "critical"

    tea_sponge = next(i for i in report["ingredients"] if i["code"] == "sponge_jasmine_tea")
    assert tea_sponge["needed_qty"] == 2.0
    assert tea_sponge["shortage_qty"] == 1.0
    assert tea_sponge["status"] == "critical"

    restock_ingredient("cream", 1200.0, reason="补货蓝风车淡奶油", db_path=db_file)
    report_after = get_inventory_and_shortage_report(target_date=tomorrow, days_ahead=1, db_path=db_file)
    cream_after = next(i for i in report_after["ingredients"] if i["code"] == "cream")
    assert cream_after["shortage_qty"] == 0.0
    assert cream_after["status"] == "ok"


def test_status_flow_deducts_stock_only_once(demo_db):
    """验证首次进入备料扣减 BOM，后续推进绝不重复扣料。"""
    db_file, anchor = demo_db
    day3 = (anchor + timedelta(days=3)).isoformat()
    order = create_order(
        customer_name="赵同学",
        delivery_date=day3,
        delivery_slot="晚上 18:00-20:30",
        size_inch=6,
        sponge_code="cocoa",
        fillings=["oreo_valrhona", "creme_brulee"],
        frosting_color="cocoa_milk",
        delivery_type="campus_delivery",
        delivery_address="西门保安亭",
        addons=["number_candle"],
        card_text="生日快乐",
        allergies="少糖",
        source="mcp_dm",
        db_path=db_file,
    )
    oid = order["id"]

    before_cream = next(
        i["stock_qty"]
        for i in get_inventory_and_shortage_report(target_date=day3, days_ahead=1, db_path=db_file)["ingredients"]
        if i["code"] == "cream"
    )
    updated1 = update_order_status(oid, "prepping", operator="MCP智能体", db_path=db_file)
    assert updated1["stock_deducted"] is True
    assert len(updated1["deducted_ingredients"]) >= 6

    after_prep_cream = next(
        i["stock_qty"]
        for i in get_inventory_and_shortage_report(target_date=day3, days_ahead=1, db_path=db_file)["ingredients"]
        if i["code"] == "cream"
    )
    assert after_prep_cream == round(before_cream - 280.0, 1)

    updated2 = update_order_status(oid, "making", operator="店主手动", db_path=db_file)
    assert updated2["deducted_ingredients"] == []


def test_ops_brief_and_combined_check(demo_db):
    db_file, anchor = demo_db
    tomorrow = (anchor + timedelta(days=1)).isoformat()

    brief = get_ops_and_restock_brief(target_date=tomorrow, days_ahead=1, db_path=db_file)
    assert brief["total_orders"] == 4
    assert brief["restock_summary"]["critical_count"] >= 3

    check = check_capacity_and_stock(
        delivery_date=tomorrow,
        size_inch=6,
        sponge_code="jasmine_tea",
        fillings=["strawberry", "blueberry_jam"],
        addons=["extra_fruit"],
        db_path=db_file,
    )
    assert check["can_accept_order"] is True
    assert check["stock_sufficient"] is False


def test_ai_review_distinguishes_praise_vs_complaint():
    """验证中文正向否定表达（如「轻盈不腻」「完全不糊嘴」）绝不被误判为差评，而真实吐槽精准提炼。"""
    from backend.service import analyze_review_with_ai

    praise = analyze_review_with_ai(
        rating=5,
        taste_rating=5,
        visual_rating=5,
        delivery_rating=5,
        tags=["奶油轻盈不腻", "水果新鲜", "颜值很还原"],
        comment="动物奶油完全不糊嘴，甜度刚好，写字超好看！",
        cake_desc="6寸 斑斓胚 · 金枕榴莲",
    )
    assert praise["needs_attention"] is False
    assert praise["sentiment"] == "positive"

    complaint = analyze_review_with_ai(
        rating=3,
        taste_rating=3,
        visual_rating=4,
        delivery_rating=3,
        tags=["略偏甜腻", "配饰移位"],
        comment="奶油稍微有点甜腻，送到时蝴蝶结歪掉了",
        cake_desc="6寸 可可胚 · 蓝莓奥利奥",
    )
    assert complaint["needs_attention"] is True
    assert complaint["sentiment"] == "improve"
    assert len(complaint["ai_actions"]) >= 2
