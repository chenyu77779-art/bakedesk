"""生成 1 个月脱敏校园私房烘焙模拟数据（4款风味胚 + 16款2026小红书潮流双层自由夹心）。"""

from __future__ import annotations

import json
import math
from datetime import date, datetime, timedelta
from pathlib import Path

from .config import (
    ADDON_RULES,
    DELIVERY_RULES,
    DEPOSIT_RATE,
    FILLING_RULES,
    ORDER_STATUS_MAP,
    SIZE_RULES,
    SPONGE_RULES,
    STOCK_DEDUCTED_STATUSES,
)
from .db import db_session, init_db
from .service import resolve_cake_recipe


def _calc_seed_pricing(
    size_inch: int,
    sponge_code: str,
    fillings: list[str],
    addons: list[str],
    delivery_type: str,
) -> tuple[float, float, float]:
    size_cfg = SIZE_RULES[size_inch]
    sponge_cfg = SPONGE_RULES[sponge_code]
    delivery_cfg = DELIVERY_RULES[delivery_type]
    fillings_extra = sum(float(FILLING_RULES[f]["extra_by_size"].get(size_inch, 0.0)) for f in fillings)
    addons_total = sum(ADDON_RULES[a]["price"] for a in addons)
    total = round(
        size_cfg["base_price"] + sponge_cfg["extra_price"] + fillings_extra + addons_total + delivery_cfg["fee"],
        2,
    )
    deposit = float(math.floor(total * DEPOSIT_RATE))
    return size_cfg["capacity_cost"], total, deposit


def seed_demo_data(db_path: Path | str | None = None, reset: bool = True, anchor_date: date | None = None) -> dict:
    """初始化并写入约 30 天的脱敏双层自由搭配订单模拟数据。"""
    target = init_db(db_path)
    today = anchor_date or date.today()

    # 结合明日待做订单自然触发 4 项红标补货预警（淡奶油、红颜草莓、蓝莓果酱、茉莉茶香现烤胚）
    initial_stock: dict[str, float] = {
        "cream": 620.0,            # 明日 4 个 6寸需 1120g -> 硬缺口 500g
        "strawberry": 160.0,       # 明日需 320g -> 硬缺口 160g
        "mango": 420.0,
        "green_grape": 380.0,
        "white_peach": 320.0,
        "blueberry": 90.0,         # 明日需 150g -> 硬缺口 60g
        "durian": 300.0,
        "taro_paste": 400.0,
        "brulee_mix": 360.0,
        "matcha_powder": 60.0,
        "pistachio_paste": 260.0,
        "caramel_sauce": 300.0,
        "mochi": 260.0,
        "pork_floss": 240.0,
        "choco_pearls": 260.0,
        "oreo_crumb": 300.0,
        "hazelnut_crunch": 260.0,
        "grape_boba": 320.0,
        "sponge_original": 5.0,
        "sponge_jasmine_tea": 1.0, # 明日需 2 个 -> 硬缺口 1 个
        "sponge_pandan": 3.0,
        "sponge_cocoa": 3.0,
        "box_4": 5.0,
        "box_6": 6.0,
        "box_8": 4.0,
        "candle_set": 8.0,
        "crown_topper": 4.0,
        "ribbon_set": 6.0,
        "macaron": 9.0,
    }

    # (day_offset, slot, name, tail, source, delivery_type, address, size, sponge, fillings, frosting, addons, card_text, allergies, status, notes)
    demo_specs = [
        # --- 历史已完成订单（过去 24 天） ---
        (-24, "下午 14:00-17:00", "林同学", "3812", "web_customer", "pickup", "", 6, "original", ["strawberry", "taro_paste"], "sakura_pink", ["number_candle"], "林溪20岁快乐", "", "completed", ""),
        (-21, "晚上 18:00-20:30", "周同学", "1904", "mcp_dm", "campus_delivery", "西门保安亭", 8, "pandan", ["mango", "grape_boba"], "butter_yellow", ["crown_topper", "ribbon_bow"], "寝室团建开心", "少糖", "completed", "小红书私信定制"),
        (-18, "下午 14:00-17:00", "小陈", "6621", "web_customer", "pickup", "", 4, "cocoa", ["oreo_valrhona", "creme_brulee"], "cocoa_milk", [], "Happy Birthday", "", "completed", ""),
        (-15, "下午 14:00-17:00", "阿宁", "4450", "mcp_dm", "campus_delivery", "南门快递驿站", 6, "jasmine_tea", ["white_peach", "green_grape"], "sakura_pink", ["extra_fruit"], "阿宁21岁顺遂", "不要芒果", "completed", "微信语音转单"),
        (-12, "上午 10:00-12:00", "苏同学", "7731", "web_customer", "pickup", "", 6, "cocoa", ["sea_salt_caramel", "hazelnut_crunch"], "cocoa_milk", ["ribbon_bow"], "周年纪念日快乐", "", "completed", ""),
        (-9, "晚上 18:00-20:30", "小陆", "5209", "web_customer", "campus_delivery", "东门菜鸟驿站", 6, "jasmine_tea", ["matcha_ganache", "oreo_valrhona"], "mint_sage", ["number_candle"], "室长生日快乐", "少奶油", "completed", ""),
        (-6, "下午 14:00-17:00", "许同学", "8113", "mcp_dm", "pickup", "", 8, "original", ["taro_paste", "salted_yolk_floss"], "ivory", ["crown_topper", "macaron_ring"], "社团招新庆功", "有同学对坚果过敏，严禁坚果碎", "completed", "抖音私信录单"),
        (-3, "下午 14:00-17:00", "唐同学", "2945", "web_customer", "pickup", "", 4, "pandan", ["durian", "mango"], "butter_yellow", ["number_candle"], "考完试犒劳自己", "", "completed", ""),
        (-1, "晚上 18:00-20:30", "江同学", "9032", "web_customer", "campus_delivery", "西门公交站", 6, "cocoa", ["blueberry_jam", "oreo_valrhona"], "cocoa_milk", ["ribbon_bow"], "江江天天开心", "", "completed", ""),

        # --- 今日订单（不同制作节点） ---
        (0, "上午 10:00-12:00", "沐沐", "1028", "web_customer", "pickup", "", 4, "original", ["strawberry", "pull_mochi"], "sakura_pink", ["number_candle"], "沐沐19岁快乐", "", "completed", "一早来自提"),
        (0, "下午 14:00-17:00", "阿梨", "5567", "web_customer", "campus_delivery", "西门宿管旁", 6, "jasmine_tea", ["white_peach", "green_grape"], "sakura_pink", ["crown_topper", "ribbon_bow"], "祝阿梨20岁发光发亮", "坚果过敏！严禁坚果碎", "ready", "高危过敏备注"),
        (0, "下午 14:00-17:00", "何同学", "3341", "mcp_dm", "pickup", "", 6, "pandan", ["mango", "grape_boba"], "butter_yellow", ["number_candle"], "老何生日大吉", "少糖", "making", "小红书私信由AI录单"),
        (0, "晚上 18:00-20:30", "温同学", "7820", "web_customer", "campus_delivery", "北门食堂门口", 8, "jasmine_tea", ["matcha_ganache", "oreo_valrhona"], "mint_sage", ["ribbon_bow", "macaron_ring"], "306寝室全家福", "", "prepping", "晚上聚餐用"),

        # --- 明日订单（合计 4.0 / 5.0 产能点，触发高危忌口 + 奶油/草莓/蓝莓/茉莉茶胚缺口预警） ---
        (1, "上午 10:00-12:00", "小鹿", "6102", "web_customer", "pickup", "", 6, "original", ["strawberry", "pull_mochi"], "sakura_pink", ["extra_fruit", "ribbon_bow"], "小鹿21岁万事胜意", "严重坚果过敏，少糖", "accepted", "小红书同款粉白蝴蝶结风"),
        (1, "下午 14:00-17:00", "顾同学", "4489", "mcp_dm", "campus_delivery", "西门校医院旁", 6, "jasmine_tea", ["white_peach", "green_grape"], "mint_sage", ["crown_topper"], "学姐毕业答辩顺利", "不要芒果，不放酒精", "accepted", "抖音私信AI接单"),
        (1, "下午 14:00-17:00", "沈同学", "2218", "web_customer", "pickup", "", 6, "cocoa", ["blueberry_jam", "strawberry"], "ivory", ["macaron_ring"], "纪念日快乐呀", "", "accepted", "加一张空白小卡片"),
        (1, "晚上 18:00-20:30", "宋同学", "8890", "web_customer", "campus_delivery", "南门体育馆入口", 6, "jasmine_tea", ["matcha_ganache", "taro_paste"], "mint_sage", ["number_candle"], "篮球队长生日快乐", "少奶油", "accepted", ""),

        # --- 后天订单（接近满载 4.5 / 5.0 产能点，演示防爆单拦截） ---
        (2, "上午 10:00-12:00", "程同学", "3190", "web_customer", "pickup", "", 8, "original", ["taro_paste", "salted_yolk_floss"], "sakura_pink", ["crown_topper"], "程程生日快乐", "", "accepted", ""),
        (2, "下午 14:00-17:00", "夏同学", "6742", "mcp_dm", "campus_delivery", "西门保安亭", 8, "pandan", ["pistachio_cream", "strawberry"], "mint_sage", ["ribbon_bow"], "冬日小确幸", "", "accepted", "小红书私信定制"),
        (2, "晚上 18:00-20:30", "谢同学", "5013", "web_customer", "pickup", "", 8, "cocoa", ["sea_salt_caramel", "hazelnut_crunch"], "cocoa_milk", ["number_candle"], "祝老谢早日上岸", "不要水果夹心", "accepted", ""),

        # --- 大后天订单（余量充足） ---
        (3, "下午 14:00-17:00", "叶同学", "9511", "web_customer", "pickup", "", 6, "pandan", ["durian", "creme_brulee"], "butter_yellow", ["number_candle"], "平安喜乐", "", "accepted", ""),
    ]

    with db_session(target) as conn:
        if reset:
            conn.execute("DELETE FROM order_events")
            conn.execute("DELETE FROM inventory_logs")
            conn.execute("DELETE FROM orders")
            conn.execute("DELETE FROM daily_capacity")

        ts_now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
        for code, qty in initial_stock.items():
            conn.execute(
                "UPDATE ingredients SET stock_qty = ?, updated_at = ? WHERE code = ?",
                (qty, ts_now, code),
            )
            if reset:
                conn.execute(
                    """
                    INSERT INTO inventory_logs (ingredient_code, change_qty, reason, order_id, created_at)
                    VALUES (?, ?, ?, NULL, ?)
                    """,
                    (code, qty, "初始盘点入库", ts_now),
                )

        conn.execute(
            "INSERT OR REPLACE INTO daily_capacity (date, max_points, note) VALUES (?, ?, ?)",
            ((today + timedelta(days=2)).isoformat(), 5.0, "周末前夕订单密集，注意防爆单"),
        )

        seq_by_day: dict[str, int] = {}
        status_chain = ["accepted", "prepping", "making", "ready", "completed"]

        for spec in demo_specs:
            (
                day_offset,
                slot,
                cust_name,
                phone_tail,
                source,
                delivery_type,
                address,
                size_inch,
                sponge_code,
                fillings,
                frosting_color,
                addons,
                card_text,
                allergies,
                status,
                notes,
            ) = spec

            d_str = (today + timedelta(days=day_offset)).isoformat()
            seq_by_day[d_str] = seq_by_day.get(d_str, 0) + 1
            order_id = f"BK-{d_str.replace('-', '')}-{seq_by_day[d_str]:02d}"

            cap_cost, total_price, deposit = _calc_seed_pricing(
                size_inch, sponge_code, fillings, addons, delivery_type
            )
            sp, fl_list, display_name, _ = resolve_cake_recipe(sponge_code, fillings)
            has_alert = 1 if allergies.strip() else 0
            stock_deducted = 1 if status in STOCK_DEDUCTED_STATUSES else 0

            base_dt = datetime.combine(today + timedelta(days=day_offset - 1), datetime.min.time()) + timedelta(
                hours=10 + seq_by_day[d_str]
            )
            created_str = base_dt.strftime("%Y-%m-%d %H:%M:%S")
            updated_dt = base_dt + timedelta(hours=3)
            updated_str = updated_dt.strftime("%Y-%m-%d %H:%M:%S")

            conn.execute(
                """
                INSERT INTO orders (
                    id, customer_name, customer_phone_tail, source,
                    delivery_date, delivery_slot, delivery_type, delivery_address,
                    size_inch, sponge_code, sponge_name, fillings_json,
                    flavor_code, flavor_name, frosting_color, addons_json,
                    card_text, allergies, has_allergy_alert,
                    capacity_cost, total_price, deposit_paid,
                    status, stock_deducted, finished_photo_url, notes, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)
                """,
                (
                    order_id,
                    cust_name,
                    phone_tail,
                    source,
                    d_str,
                    slot,
                    delivery_type,
                    address,
                    size_inch,
                    sp,
                    SPONGE_RULES[sp]["name"],
                    json.dumps(fl_list, ensure_ascii=False),
                    "custom",
                    display_name,
                    frosting_color,
                    json.dumps(addons, ensure_ascii=False),
                    card_text,
                    allergies,
                    has_alert,
                    cap_cost,
                    total_price,
                    deposit,
                    status,
                    stock_deducted,
                    notes,
                    created_str,
                    updated_str,
                ),
            )

            target_idx = status_chain.index(status) if status in status_chain else 0
            creator_op = "MCP智能体" if source == "mcp_dm" else "顾客自助下单"
            for idx in range(target_idx + 1):
                st = status_chain[idx]
                st_info = ORDER_STATUS_MAP[st]
                ev_dt = base_dt + timedelta(hours=idx * 2)
                op = creator_op if idx == 0 else ("店主手动" if idx % 2 == 1 else "MCP智能体")
                detail = st_info["desc"]
                if idx == 0 and allergies:
                    detail = f"{detail}（重点忌口：{allergies}）"
                conn.execute(
                    """
                    INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
                    VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (order_id, st, st_info["label"], detail, op, ev_dt.strftime("%Y-%m-%d %H:%M:%S")),
                )

    return {
        "db_path": str(target),
        "seeded_orders": len(demo_specs),
        "anchor_date": today.isoformat(),
    }


if __name__ == "__main__":
    summary = seed_demo_data(reset=True)
    print(f"Seed complete: {summary}")
