"""核心确定性引擎单元测试（算价、防爆单、过敏冲突拦截、BOM 缺口计算、状态机与防重复扣料）。"""

from __future__ import annotations

from datetime import date, timedelta

import pytest

from backend.seed_data import seed_demo_data
from backend.service import (
    calculate_quote,
    calculate_recipe_bom,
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
    anchor = date(2026, 12, 16)
    seed_demo_data(db_path=db_file, reset=True, anchor_date=anchor)
    return db_file, anchor


def test_quote_calculation_precision():
    """验证 6 寸草莓芋泥 + 皇冠插件 + 校门配送 精确算价与定金。"""
    q = calculate_quote(
        size_inch=6,
        flavor_code="strawberry_taro",
        addons=["crown_topper", "number_candle"],
        delivery_type="campus_delivery",
        allergies="少糖",
    )
    # 158 + 22 + (15 + 6) + 8 = 209.0; deposit = floor(209 * 0.3) = 62
    assert q["total_price"] == 209.0
    assert q["deposit_required"] == 62.0
    assert q["balance_due"] == 147.0
    assert q["capacity_cost"] == 1.0
    assert q["allergy_conflict_warning"] is None
    assert q["bom_ingredients"]["cream"] == 280.0
    assert q["bom_ingredients"]["strawberry"] == 120.0
    assert q["bom_ingredients"]["taro_paste"] == 150.0


def test_allergy_conflict_blocked(demo_db):
    """验证坚果过敏顾客点开心果口味时，代码强制报错拦截。"""
    db_file, anchor = demo_db
    target_day = (anchor + timedelta(days=3)).isoformat()
    with pytest.raises(ValueError, match="高危过敏冲突"):
        create_order(
            customer_name="测试同学",
            delivery_date=target_day,
            delivery_slot="下午 14:00-17:00",
            size_inch=6,
            flavor_code="pistachio_berry",
            delivery_type="pickup",
            allergies="严重坚果过敏",
            db_path=db_file,
        )


def test_overbooking_capacity_blocked(demo_db):
    """验证后天已占用 4.5/5.0 产能点，再接 6 寸（1.0点）会被防爆单拦截，但 4 寸（0.5点）允许接单。"""
    db_file, anchor = demo_db
    busy_day = (anchor + timedelta(days=2)).isoformat()

    cap6 = check_daily_capacity(busy_day, size_inch=6, db_path=db_file)
    assert cap6["used_points"] == 4.5
    assert cap6["remaining_points"] == 0.5
    assert cap6["can_accept"] is False

    with pytest.raises(ValueError, match="防爆单拦截"):
        create_order(
            customer_name="王同学",
            delivery_date=busy_day,
            delivery_slot="下午 14:00-17:00",
            size_inch=6,
            flavor_code="strawberry_cream",
            db_path=db_file,
        )

    # 4 寸刚好占 0.5 点，可以成功落单并填满当日 5.0/5.0
    order4 = create_order(
        customer_name="王同学",
        delivery_date=busy_day,
        delivery_slot="下午 14:00-17:00",
        size_inch=4,
        flavor_code="strawberry_cream",
        db_path=db_file,
    )
    assert order4["status"] == "accepted"
    cap_after = check_daily_capacity(busy_day, db_path=db_file)
    assert cap_after["used_points"] == 5.0
    assert cap_after["load_level"] == "full"


def test_shortage_calculation_and_restock(demo_db):
    """验证 BOM 原料缺口精准计算与采购入库清零缺口。"""
    db_file, anchor = demo_db
    tomorrow = (anchor + timedelta(days=1)).isoformat()

    report = get_inventory_and_shortage_report(target_date=tomorrow, days_ahead=1, db_path=db_file)
    # 明日 4 个 6 寸蛋糕需淡奶油 4*280=1120g，当前库存 620g -> 硬缺口 500g
    cream_item = next(i for i in report["ingredients"] if i["code"] == "cream")
    assert cream_item["needed_qty"] == 1120.0
    assert cream_item["shortage_qty"] == 500.0
    assert cream_item["status"] == "critical"

    # 执行采购入库 1200g -> 库存变为 1820g，缺口清零且高于安全库存 500g
    restock_ingredient("cream", 1200.0, reason="山姆补货淡奶油", db_path=db_file)
    report_after = get_inventory_and_shortage_report(target_date=tomorrow, days_ahead=1, db_path=db_file)
    cream_after = next(i for i in report_after["ingredients"] if i["code"] == "cream")
    assert cream_after["stock_qty"] == 1820.0
    assert cream_after["shortage_qty"] == 0.0
    assert cream_after["status"] == "ok"


def test_status_flow_deducts_stock_only_once(demo_db):
    """验证订单首次进入备料阶段自动扣减 BOM 库存，后续推进制作/完成绝不重复扣料。"""
    db_file, anchor = demo_db
    day3 = (anchor + timedelta(days=3)).isoformat()
    order = create_order(
        customer_name="赵同学",
        delivery_date=day3,
        delivery_slot="晚上 18:00-20:30",
        size_inch=6,
        flavor_code="oreo_sea_salt",
        delivery_type="campus_delivery",
        delivery_address="西门保安亭",
        addons=["number_candle"],
        card_text="生日快乐",
        allergies="少糖",
        source="mcp_dm",
        db_path=db_file,
    )
    oid = order["id"]
    assert len(order["events"]) == 1

    # 推进到 prepping -> 应扣减 280g 奶油、100g 奥利奥碎、1个6寸胚、1套6寸盒、1套蜡烛
    before_cream = next(
        i["stock_qty"]
        for i in get_inventory_and_shortage_report(target_date=day3, days_ahead=1, db_path=db_file)["ingredients"]
        if i["code"] == "cream"
    )
    updated1 = update_order_status(oid, "prepping", operator="MCP智能体", db_path=db_file)
    assert updated1["stock_deducted"] is True
    assert len(updated1["deducted_ingredients"]) == 5

    after_prep_cream = next(
        i["stock_qty"]
        for i in get_inventory_and_shortage_report(target_date=day3, days_ahead=1, db_path=db_file)["ingredients"]
        if i["code"] == "cream"
    )
    assert after_prep_cream == round(before_cream - 280.0, 1)

    # 继续推进到 making 和 completed -> 绝不再次扣减奶油
    updated2 = update_order_status(oid, "making", operator="店主手动", db_path=db_file)
    assert updated2["deducted_ingredients"] == []
    updated3 = update_order_status(oid, "completed", operator="店主手动", db_path=db_file)
    assert len(updated3["events"]) == 4

    after_done_cream = next(
        i["stock_qty"]
        for i in get_inventory_and_shortage_report(target_date=day3, days_ahead=1, db_path=db_file)["ingredients"]
        if i["code"] == "cream"
    )
    assert after_done_cream == after_prep_cream


def test_ops_brief_and_combined_check(demo_db):
    """验证综合核查与明日简报输出结构完整。"""
    db_file, anchor = demo_db
    tomorrow = (anchor + timedelta(days=1)).isoformat()

    brief = get_ops_and_restock_brief(target_date=tomorrow, days_ahead=1, db_path=db_file)
    assert brief["total_orders"] == 4
    assert brief["allergy_alerts_count"] == 3
    assert brief["restock_summary"]["critical_count"] >= 2

    check = check_capacity_and_stock(
        delivery_date=tomorrow,
        size_inch=6,
        flavor_code="strawberry_cream",
        addons=["extra_fruit"],
        db_path=db_file,
    )
    assert check["can_accept_order"] is True
    assert check["stock_sufficient"] is False
    assert len(check["stock_shortages_if_accepted"]) >= 2
