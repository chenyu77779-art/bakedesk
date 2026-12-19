"""焙单助手（BakeDesk Atelier）核心确定性业务引擎。

支持 4 款现烤戚风胚 + 16 款自由双层夹心（含按尺寸阶梯加价）+ 6 款大众零踩雷热门特调，
供 FastAPI Web 后端与本地 stdio MCP 服务共用，确保零算术幻觉。
"""

from __future__ import annotations

import json
import math
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from .config import (
    ACTIVE_CAPACITY_STATUSES,
    ADDON_RULES,
    CAKE_HEIGHT_RULES,
    CREAM_FLAVOR_RULES,
    DEFAULT_DAILY_MAX_CAPACITY,
    DELIVERY_LEGACY_ALIAS,
    DELIVERY_RULES,
    DELIVERY_SLOTS,
    DEPOSIT_RATE,
    FILLING_RULES,
    FROSTING_COLORS,
    INGREDIENT_CATEGORIES,
    INGREDIENT_CATEGORY_MAP,
    ORDER_STATUS_FLOW,
    ORDER_STATUS_MAP,
    PRESET_COMBOS,
    PRESET_COMBO_MAP,
    SIZE_RULES,
    SPONGE_RULES,
    STOCK_DEDUCTED_STATUSES,
    SWEETNESS_RULES,
)
from .db import db_session, init_db, now_str

# 各类高危过敏原关键词映射（用于与 16 款自由夹心逐层做安全交叉拦截）
ALLERGEN_KEYWORD_RULES: dict[str, tuple[str, ...]] = {
    "nuts": ("坚果", "榛子", "开心果", "杏仁", "核桃", "花生", "腰果", "巴旦木"),
    "mango": ("芒果",),
    "strawberry": ("草莓",),
    "durian": ("榴莲",),
    "peach": ("黄桃", "桃子", "桃过敏"),
    "matcha": ("抹茶", "茶过敏", "咖啡因"),
    "pork_floss": ("肉松", "素食", "不吃肉", "清真"),
}


def get_catalog() -> dict[str, Any]:
    """返回前端与智能体可用的尺寸、层高、4款戚风胚、16款夹心、奶油口味、甜度、6款特调与配件规则。"""
    return {
        "sizes": [
            {
                "size_inch": k,
                "label": v["label"],
                "base_price": v["base_price"],
                "capacity_cost": v["capacity_cost"],
            }
            for k, v in SIZE_RULES.items()
        ],
        "heights": [
            {
                "code": k,
                "name": v["name"],
                "short_name": v["short_name"],
                "max_fillings": v["max_fillings"],
                "extra_price": v["extra_price"],
                "capacity_extra": v["capacity_extra"],
                "desc": v["desc"],
            }
            for k, v in CAKE_HEIGHT_RULES.items()
        ],
        "cream_flavors": [
            {
                "code": k,
                "name": v["name"],
                "extra_price": v["extra_price"],
                "desc": v["desc"],
                "contains_nuts": bool(v.get("contains_nuts", False)),
                "image": f"/static/assets/ingredients/cream_{k}.jpg",
            }
            for k, v in CREAM_FLAVOR_RULES.items()
        ],
        "sweetness_options": [
            {"code": k, "name": v["name"], "desc": v["desc"]}
            for k, v in SWEETNESS_RULES.items()
        ],
        "sponges": [
            {
                "code": k,
                "name": v["name"],
                "extra_price": v["extra_price"],
                "desc": v["desc"],
                "hex_top": v["hex_top"],
                "hex_side_a": v["hex_side_a"],
                "hex_side_b": v["hex_side_b"],
                "stroke": v["stroke"],
                "speckle": v["speckle"],
                "image": f"/static/assets/ingredients/sponge_{k}.jpg",
            }
            for k, v in SPONGE_RULES.items()
        ],
        "fillings": [
            {
                "code": k,
                "name": v["name"],
                "category": v["category"],
                "desc": v["desc"],
                "extra_by_size": v["extra_by_size"],
                "color": v["color"],
                "contains_nuts": bool(v.get("contains_nuts", False)),
                "image": f"/static/assets/ingredients/filling_{k}.jpg",
            }
            for k, v in FILLING_RULES.items()
        ],
        "presets": list(PRESET_COMBOS),
        "frosting_colors": [
            {
                "code": k,
                "name": v["name"],
                "hex_top": v["hex_top"],
                "hex_side": v["hex_side"],
                "stroke": v["stroke"],
            }
            for k, v in FROSTING_COLORS.items()
        ],
        "addons": [
            {
                "code": k,
                "name": v["name"],
                "price": v["price"],
                "image": f"/static/assets/ingredients/addon_{k}.jpg",
            }
            for k, v in ADDON_RULES.items()
        ],
        "delivery_types": [
            {
                "code": k,
                "name": v["name"],
                "short_name": v["short_name"],
                "fee": v["fee"],
                "requires_address": bool(v.get("requires_address", False)),
                "badge": v.get("badge", ""),
                "desc": v.get("desc", ""),
            }
            for k, v in DELIVERY_RULES.items()
        ],
        "ingredient_categories": list(INGREDIENT_CATEGORIES),
        "delivery_slots": list(DELIVERY_SLOTS),
        "status_flow": list(ORDER_STATUS_FLOW),
    }


def _resolve_delivery_type(delivery_type: str) -> str:
    """解析交付方式编码，兼容旧版 campus_delivery -> delivery_3km。"""
    key = (delivery_type or "pickup").strip()
    key = DELIVERY_LEGACY_ALIAS.get(key, key)
    if key not in DELIVERY_RULES:
        raise ValueError(f"不支持的交付方式：{delivery_type}，可选：{' / '.join(DELIVERY_RULES.keys())}")
    return key


def _validate_date_str(date_str: str) -> date:
    try:
        return date.fromisoformat(date_str)
    except ValueError as exc:
        raise ValueError(f"无效日期格式：{date_str}，请使用 YYYY-MM-DD 格式") from exc


def resolve_cake_recipe(
    sponge_code: str | None = None,
    fillings: list[str] | None = None,
    preset_code: str | None = None,
    cake_height: str = "standard",
) -> tuple[str, list[str], str, str]:
    """解析并校验蛋糕层高、戚风胚与 1–3 层自由夹心，返回 (sponge_code, fillings_list, 可读组合摘要, cake_height)。"""
    sp = (sponge_code or "").strip()
    fl = [f.strip() for f in (fillings or []) if f and str(f).strip()]
    ht = (cake_height or "standard").strip()

    if preset_code and preset_code.strip() in PRESET_COMBO_MAP:
        preset = PRESET_COMBO_MAP[preset_code.strip()]
        if not sp:
            sp = preset["sponge_code"]
        if not fl:
            fl = list(preset["fillings"])
        if ht not in CAKE_HEIGHT_RULES:
            ht = preset.get("cake_height", "standard")

    if ht not in CAKE_HEIGHT_RULES:
        raise ValueError(f"不支持的层高编码：{ht}，可选：standard / tall")
    max_layers = CAKE_HEIGHT_RULES[ht]["max_fillings"]

    if not sp:
        sp = "original"
    if sp not in SPONGE_RULES:
        raise ValueError(f"不支持的蛋糕胚编码：{sp}，可选：{' / '.join(SPONGE_RULES.keys())}")

    if not fl:
        raise ValueError(f"请至少选择 1 层夹心（当前层高最多可选 {max_layers} 层）")
    if len(fl) > max_layers:
        raise ValueError(f"「{CAKE_HEIGHT_RULES[ht]['short_name']}」最多选择 {max_layers} 层夹心哦，如需 3 层请切换为韩式加高款")

    for code in fl:
        if code not in FILLING_RULES:
            raise ValueError(f"不支持的夹心编码：{code}")

    sp_name = SPONGE_RULES[sp]["name"]
    fl_names = [FILLING_RULES[c]["name"] for c in fl]
    if len(fl) >= 2 and len(set(fl)) == 1:
        filling_summary = f"{len(fl)}层{fl_names[0]}"
    else:
        filling_summary = " + ".join(fl_names)
    prefix = "【加高3层】" if ht == "tall" else ""
    display_name = f"{prefix}{sp_name} · {filling_summary}"
    return sp, fl, display_name, ht


def calculate_recipe_bom(
    size_inch: int,
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    addons: list[str] | None = None,
    preset_code: str | None = None,
    cake_height: str = "standard",
    cream_flavor: str = "classic_milk",
) -> dict[str, float]:
    """按配置表精确折算单个自由搭配定制蛋糕（含常规双层或韩式加高三层）所需的全部原料清单（BOM）。"""
    if size_inch not in SIZE_RULES:
        raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
    sp, fl_list, _, ht = resolve_cake_recipe(
        sponge_code=sponge_code, fillings=fillings, preset_code=preset_code, cake_height=cake_height
    )

    addon_list = addons or []
    for code in addon_list:
        if code not in ADDON_RULES:
            raise ValueError(f"不支持的加料编码：{code}")

    size_cfg = SIZE_RULES[size_inch]
    height_cfg = CAKE_HEIGHT_RULES[ht]
    scale = size_cfg["fruit_scale"]

    cream_g = round(float(size_cfg["cream_g"]) * float(height_cfg["cream_multiplier"]), 1)
    bom: dict[str, float] = {
        "cream": cream_g,
        SPONGE_RULES[sp]["ingredient_code"]: 1.0,
        size_cfg["box_code"]: 1.0,
    }
    if cream_flavor == "pistachio_cream_base":
        bom["pistachio_paste"] = round(bom.get("pistachio_paste", 0.0) + round(45.0 * scale, 1), 1)

    for f_code in fl_list:
        for ing_code, base_qty in FILLING_RULES[f_code]["ingredients_base"].items():
            qty = round(base_qty * scale, 1)
            bom[ing_code] = round(bom.get(ing_code, 0.0) + qty, 1)

    for addon_code in addon_list:
        for ing_code, qty in ADDON_RULES[addon_code]["ingredients"].items():
            bom[ing_code] = round(bom.get(ing_code, 0.0) + float(qty), 1)

    return bom


def check_allergy_conflict(
    fillings: list[str],
    allergies: str = "",
    cream_flavor: str = "classic_milk",
) -> str | None:
    """逐层检测所选自由夹心及奶油基底口味是否与顾客忌口/过敏原存在高危冲突。"""
    text = (allergies or "").strip()
    if not text:
        return None
    cf_cfg = CREAM_FLAVOR_RULES.get(cream_flavor)
    if cf_cfg and cf_cfg.get("allergen_tag"):
        kws = ALLERGEN_KEYWORD_RULES.get(cf_cfg["allergen_tag"], ())
        if kws and any(kw in text for kw in kws):
            return f"高危忌口/过敏冲突：所选奶油口味「{cf_cfg['name']}」与备注「{text}」冲突，请更换奶油口味！"
    for code in fillings:
        cfg = FILLING_RULES.get(code)
        if not cfg:
            continue
        tag = cfg.get("allergen_tag") or ""
        keywords = ALLERGEN_KEYWORD_RULES.get(tag, ())
        if keywords and any(kw in text for kw in keywords):
            return f"高危忌口/过敏冲突：所选夹心「{cfg['name']}」与备注「{text}」冲突，请立即更换该层夹心！"
    return None


def calculate_quote(
    size_inch: int,
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    addons: list[str] | None = None,
    delivery_type: str = "pickup",
    allergies: str = "",
    preset_code: str | None = None,
    cake_height: str = "standard",
    cream_flavor: str = "classic_milk",
    sweetness: str = "less_50",
) -> dict[str, Any]:
    """根据标准价目表精确计算：尺寸基础价 + 加高三层加价 + 戚风胚 + 双/三层夹心阶梯加价 + 奶油口味 + 配件 + 配送费。"""
    if size_inch not in SIZE_RULES:
        raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
    dt_key = _resolve_delivery_type(delivery_type)
    cf_key = cream_flavor if cream_flavor in CREAM_FLAVOR_RULES else "classic_milk"
    sw_key = sweetness if sweetness in SWEETNESS_RULES else "less_50"

    sp, fl_list, display_name, ht = resolve_cake_recipe(
        sponge_code=sponge_code, fillings=fillings, preset_code=preset_code, cake_height=cake_height
    )
    addon_list = list(dict.fromkeys(addons or []))
    for code in addon_list:
        if code not in ADDON_RULES:
            raise ValueError(f"不支持的加料编码：{code}")

    size_cfg = SIZE_RULES[size_inch]
    height_cfg = CAKE_HEIGHT_RULES[ht]
    sponge_cfg = SPONGE_RULES[sp]
    cream_cfg = CREAM_FLAVOR_RULES[cf_key]
    delivery_cfg = DELIVERY_RULES[dt_key]

    filling_items = [
        {
            "code": c,
            "name": FILLING_RULES[c]["name"],
            "extra_price": float(FILLING_RULES[c]["extra_by_size"].get(size_inch, 0.0)),
        }
        for c in fl_list
    ]
    fillings_extra_total = round(sum(item["extra_price"] for item in filling_items), 2)

    addon_items = [
        {"code": c, "name": ADDON_RULES[c]["name"], "price": ADDON_RULES[c]["price"]}
        for c in addon_list
    ]
    addons_total = round(sum(item["price"] for item in addon_items), 2)

    total_price = round(
        size_cfg["base_price"]
        + height_cfg["extra_price"]
        + sponge_cfg["extra_price"]
        + cream_cfg["extra_price"]
        + fillings_extra_total
        + addons_total
        + delivery_cfg["fee"],
        2,
    )
    deposit_required = float(math.floor(total_price * DEPOSIT_RATE))
    balance_due = round(total_price - deposit_required, 2)
    cap_cost = round(size_cfg["capacity_cost"] + height_cfg["capacity_extra"], 2)
    bom = calculate_recipe_bom(
        size_inch,
        sponge_code=sp,
        fillings=fl_list,
        addons=addon_list,
        cake_height=ht,
        cream_flavor=cf_key,
    )
    conflict = check_allergy_conflict(fl_list, allergies, cream_flavor=cf_key)

    return {
        "size_inch": size_inch,
        "size_label": size_cfg["label"],
        "cake_height": ht,
        "cake_height_name": height_cfg["short_name"],
        "sponge_code": sp,
        "sponge_name": sponge_cfg["name"],
        "cream_flavor": cf_key,
        "cream_flavor_name": cream_cfg["name"],
        "sweetness": sw_key,
        "sweetness_name": SWEETNESS_RULES[sw_key]["name"],
        "fillings": fl_list,
        "filling_items": filling_items,
        "flavor_name": display_name,
        "delivery_type": dt_key,
        "delivery_name": delivery_cfg["name"],
        "delivery_badge": delivery_cfg.get("badge", ""),
        "delivery_desc": delivery_cfg.get("desc", ""),
        "breakdown": {
            "base_price": size_cfg["base_price"],
            "height_extra": height_cfg["extra_price"],
            "sponge_extra": sponge_cfg["extra_price"],
            "cream_extra": cream_cfg["extra_price"],
            "fillings_extra": fillings_extra_total,
            "addons": addon_items,
            "addons_total": addons_total,
            "delivery_fee": delivery_cfg["fee"],
        },
        "total_price": total_price,
        "deposit_required": deposit_required,
        "balance_due": balance_due,
        "capacity_cost": cap_cost,
        "bom_ingredients": bom,
        "allergy_conflict_warning": conflict,
    }


def check_daily_capacity(
    delivery_date: str,
    size_inch: int | None = None,
    cake_height: str = "standard",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """查询指定日期的产能占用、剩余容量与是否允许接新单（防爆单核心校验）。"""
    _validate_date_str(delivery_date)
    init_db(db_path)

    with db_session(db_path) as conn:
        cap_row = conn.execute(
            "SELECT max_points, note FROM daily_capacity WHERE date = ?",
            (delivery_date,),
        ).fetchone()
        max_points = float(cap_row["max_points"]) if cap_row else DEFAULT_DAILY_MAX_CAPACITY
        cap_note = cap_row["note"] if cap_row else ""

        placeholders = ",".join("?" for _ in ACTIVE_CAPACITY_STATUSES)
        rows = conn.execute(
            f"""
            SELECT id, delivery_slot, size_inch, capacity_cost, status
            FROM orders
            WHERE delivery_date = ? AND status IN ({placeholders})
            """,
            (delivery_date, *ACTIVE_CAPACITY_STATUSES),
        ).fetchall()

    used_points = round(sum(float(r["capacity_cost"]) for r in rows), 2)
    remaining_points = round(max(0.0, max_points - used_points), 2)
    usage_ratio = round(used_points / max_points, 3) if max_points > 0 else 1.0

    slot_counts = {slot: 0 for slot in DELIVERY_SLOTS}
    for r in rows:
        slot_counts[r["delivery_slot"]] = slot_counts.get(r["delivery_slot"], 0) + 1

    if remaining_points <= 0:
        load_level = "full"
        load_label = "已约满"
    elif usage_ratio >= 0.8:
        load_level = "tight"
        load_label = "快约满"
    else:
        load_level = "available"
        load_label = "可约"

    # 通俗换算：按标准 6 寸常规款折算“还能接几个”
    approx_6inch_left = int(math.floor(remaining_points + 1e-9))
    if remaining_points <= 0:
        human_slot_hint = "今日已约满"
    elif remaining_points < 1.0:
        human_slot_hint = "仅余 4 寸迷你空位"
    else:
        human_slot_hint = f"还可接约 {approx_6inch_left} 个6寸"

    result: dict[str, Any] = {
        "date": delivery_date,
        "order_count": len(rows),
        "used_points": used_points,
        "max_points": max_points,
        "remaining_points": remaining_points,
        "usage_ratio": usage_ratio,
        "load_percent": min(100, int(round(usage_ratio * 100))),
        "load_level": load_level,
        "load_label": load_label,
        "human_slot_hint": human_slot_hint,
        "note": cap_note,
        "slot_counts": slot_counts,
    }

    if size_inch is not None:
        if size_inch not in SIZE_RULES:
            raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
        ht = cake_height if cake_height in CAKE_HEIGHT_RULES else "standard"
        needed = round(SIZE_RULES[size_inch]["capacity_cost"] + CAKE_HEIGHT_RULES[ht]["capacity_extra"], 2)
        can_accept = (used_points + needed) <= max_points + 1e-9
        result["requested_size_inch"] = size_inch
        result["requested_capacity_cost"] = needed
        result["can_accept"] = can_accept
        if can_accept:
            result["reason"] = f"当天档期可约，预计接单负荷 {min(100, int(round(((used_points + needed) / max_points) * 100)))}%。"
        elif remaining_points >= 0.5:
            result["reason"] = f"档期已满拦截：{delivery_date} 当天快约满啦，目前仅余 4 寸迷你款空位，建议换一天或改选 4 寸哦～"
        else:
            result["reason"] = f"档期已满拦截：{delivery_date} 当天手作档期已约满，请换其他可约日期哦～"

    return result


def get_calendar_capacity(
    start_date: str | None = None,
    days: int = 7,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    base = _validate_date_str(start_date) if start_date else date.today()
    days = max(1, min(days, 30))
    return [
        check_daily_capacity((base + timedelta(days=offset)).isoformat(), db_path=db_path)
        for offset in range(days)
    ]


def _get_ingredient_map(conn) -> dict[str, dict[str, Any]]:
    rows = conn.execute("SELECT * FROM ingredients ORDER BY code").fetchall()
    return {r["code"]: dict(r) for r in rows}


def _extract_order_recipe(row_dict: dict[str, Any]) -> tuple[str, list[str], str, str]:
    sp = row_dict.get("sponge_code") or "original"
    if sp not in SPONGE_RULES:
        sp = "original"
    ht = row_dict.get("cake_height") or "standard"
    if ht not in CAKE_HEIGHT_RULES:
        ht = "standard"
    cf = row_dict.get("cream_flavor") or "classic_milk"
    if cf not in CREAM_FLAVOR_RULES:
        cf = "classic_milk"
    raw_fl = json.loads(row_dict.get("fillings_json") or "[]")
    fl = [c for c in raw_fl if c in FILLING_RULES]
    if not fl:
        fl = ["strawberry", "taro_paste"]
    if len(fl) > CAKE_HEIGHT_RULES[ht]["max_fillings"]:
        ht = "tall"
    return sp, fl, ht, cf


def _aggregate_pending_bom(
    conn, start_date: str | None = None, end_date: str | None = None
) -> tuple[dict[str, float], list[dict]]:
    sql = "SELECT * FROM orders WHERE status = 'accepted' AND stock_deducted = 0"
    params: list[Any] = []
    if start_date:
        sql += " AND delivery_date >= ?"
        params.append(start_date)
    if end_date:
        sql += " AND delivery_date <= ?"
        params.append(end_date)
    sql += " ORDER BY delivery_date ASC, delivery_slot ASC"

    rows = conn.execute(sql, params).fetchall()
    totals: dict[str, float] = {}
    orders_list: list[dict] = []
    for r in rows:
        order_dict = dict(r)
        addons = json.loads(order_dict["addons_json"] or "[]")
        sp, fl, ht, cf = _extract_order_recipe(order_dict)
        bom = calculate_recipe_bom(
            order_dict["size_inch"], sponge_code=sp, fillings=fl, addons=addons, cake_height=ht, cream_flavor=cf
        )
        order_dict["addons"] = addons
        order_dict["bom"] = bom
        orders_list.append(order_dict)
        for ing_code, qty in bom.items():
            totals[ing_code] = round(totals.get(ing_code, 0.0) + qty, 1)
    return totals, orders_list


def check_capacity_and_stock(
    delivery_date: str,
    size_inch: int,
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    addons: list[str] | None = None,
    preset_code: str | None = None,
    cake_height: str = "standard",
    cream_flavor: str = "classic_milk",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """同时核查指定日期是否爆单，以及叠加本单自由搭配 BOM 后冰箱库存是否够用。"""
    cap = check_daily_capacity(delivery_date, size_inch=size_inch, cake_height=cake_height, db_path=db_path)
    new_bom = calculate_recipe_bom(
        size_inch,
        sponge_code=sponge_code,
        fillings=fillings,
        addons=addons,
        preset_code=preset_code,
        cake_height=cake_height,
        cream_flavor=cream_flavor,
    )

    today_str = date.today().isoformat()
    end_str = max(delivery_date, (date.today() + timedelta(days=2)).isoformat())

    with db_session(db_path) as conn:
        ing_map = _get_ingredient_map(conn)
        pending_totals, _ = _aggregate_pending_bom(conn, start_date=today_str, end_date=end_str)

    shortages: list[dict[str, Any]] = []
    for code, req_this_order in new_bom.items():
        ing = ing_map.get(code)
        if not ing:
            continue
        current_stock = float(ing["stock_qty"])
        existing_pending = float(pending_totals.get(code, 0.0))
        projected_total = round(existing_pending + req_this_order, 1)
        if projected_total > current_stock:
            shortage = round(projected_total - current_stock, 1)
            shortages.append(
                {
                    "code": code,
                    "name": ing["name"],
                    "unit": ing["unit"],
                    "current_stock": current_stock,
                    "this_order_need": req_this_order,
                    "projected_total_need": projected_total,
                    "shortage_qty": shortage,
                }
            )

    return {
        "capacity": cap,
        "can_accept_order": cap["can_accept"],
        "this_order_bom": [
            {
                "code": c,
                "name": ing_map[c]["name"],
                "qty": q,
                "unit": ing_map[c]["unit"],
            }
            for c, q in new_bom.items()
            if c in ing_map
        ],
        "stock_sufficient": len(shortages) == 0,
        "stock_shortages_if_accepted": shortages,
        "advice": (
            cap["reason"]
            if not cap["can_accept"]
            else (
                "档期与当前库存均充足，可直接接单！"
                if not shortages
                else f"档期可接单，但接单后有 {len(shortages)} 项原料需提前补货："
                + "、".join(f"{s['name']}缺{s['shortage_qty']}{s['unit']}" for s in shortages)
            )
        ),
    }


def _row_to_order_dict(row, events: list[dict] | None = None) -> dict[str, Any]:
    d = dict(row)
    addons = json.loads(d.get("addons_json") or "[]")
    sp, fl, ht, cf = _extract_order_recipe(d)
    sw = d.get("sweetness") or "less_50"
    if sw not in SWEETNESS_RULES:
        sw = "less_50"
    d["cake_height"] = ht
    d["cake_height_name"] = CAKE_HEIGHT_RULES[ht]["short_name"]
    d["cream_flavor"] = cf
    d["cream_flavor_name"] = CREAM_FLAVOR_RULES[cf]["name"]
    d["sweetness"] = sw
    d["sweetness_name"] = SWEETNESS_RULES[sw]["name"]
    d["sponge_code"] = sp
    d["sponge_name"] = SPONGE_RULES[sp]["name"]
    d["fillings"] = fl
    d["filling_names"] = [FILLING_RULES[c]["name"] for c in fl]
    if not d.get("flavor_name"):
        _, _, display_name, _ = resolve_cake_recipe(sp, fl, cake_height=ht)
        d["flavor_name"] = display_name
    d["addons"] = addons
    d["addon_names"] = [ADDON_RULES[a]["name"] for a in addons if a in ADDON_RULES]
    d["size_label"] = SIZE_RULES.get(d["size_inch"], {}).get("label", f"{d['size_inch']}寸")
    frosting_code = d.get("frosting_color") or "ivory"
    d["frosting_color"] = frosting_code
    frosting_cfg = FROSTING_COLORS.get(frosting_code, FROSTING_COLORS["ivory"])
    d["frosting_color_name"] = frosting_cfg["name"]
    d["frosting_hex"] = frosting_cfg["hex_side"]
    raw_dt = d.get("delivery_type") or "pickup"
    norm_dt = DELIVERY_LEGACY_ALIAS.get(raw_dt, raw_dt)
    d["delivery_type"] = norm_dt
    d["delivery_type_name"] = DELIVERY_RULES.get(norm_dt, {}).get("name", raw_dt)
    status_info = ORDER_STATUS_MAP.get(d["status"], {"label": d["status"], "desc": ""})
    d["status_label"] = status_info["label"]
    d["status_desc"] = status_info["desc"]
    d["has_allergy_alert"] = bool(d.get("has_allergy_alert"))
    d["stock_deducted"] = bool(d.get("stock_deducted"))
    d["bom"] = calculate_recipe_bom(
        d["size_inch"], sponge_code=sp, fillings=fl, addons=addons, cake_height=ht, cream_flavor=cf
    )
    if events is not None:
        d["events"] = events
    return d


def create_order(
    customer_name: str,
    delivery_date: str,
    delivery_slot: str,
    size_inch: int,
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    preset_code: str | None = None,
    cake_height: str = "standard",
    cream_flavor: str = "classic_milk",
    sweetness: str = "less_50",
    delivery_type: str = "pickup",
    delivery_address: str = "",
    addons: list[str] | None = None,
    frosting_color: str = "ivory",
    card_text: str = "",
    allergies: str = "",
    reference_photo_url: str = "",
    customer_phone_tail: str = "0000",
    source: str = "web_customer",
    notes: str = "",
    deposit_paid: float | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """创建自由定制蛋糕预定单：执行防爆单拦截、加高/夹心阶梯算价、过敏冲突拦截并写入首条进度。"""
    customer_name = customer_name.strip()
    if not customer_name:
        raise ValueError("请填写顾客昵称或称呼")
    if delivery_slot not in DELIVERY_SLOTS:
        raise ValueError(f"无效交付时段：{delivery_slot}，可选：{' / '.join(DELIVERY_SLOTS)}")

    dt_key = _resolve_delivery_type(delivery_type)
    delivery_address = delivery_address.strip()
    if DELIVERY_RULES[dt_key].get("requires_address") and not delivery_address:
        raise ValueError("选择同城专送时，请填写详细收货地址（如：小区/门牌或校门口位置）")

    phone_digits = "".join(ch for ch in str(customer_phone_tail) if ch.isdigit())
    phone_tail = phone_digits[-4:] if len(phone_digits) >= 4 else (phone_digits.zfill(4) if phone_digits else "0000")

    # 1. 防爆单产能硬拦截
    cap = check_daily_capacity(delivery_date, size_inch=size_inch, cake_height=cake_height, db_path=db_path)
    if not cap["can_accept"]:
        raise ValueError(cap["reason"])

    # 2. 解析层高、胚体与自由夹心 + 精确算价 + 过敏安全检测
    quote = calculate_quote(
        size_inch=size_inch,
        sponge_code=sponge_code,
        fillings=fillings,
        addons=addons,
        delivery_type=delivery_type,
        allergies=allergies,
        preset_code=preset_code,
        cake_height=cake_height,
        cream_flavor=cream_flavor,
        sweetness=sweetness,
    )
    if quote["allergy_conflict_warning"]:
        raise ValueError(quote["allergy_conflict_warning"])

    sp = quote["sponge_code"]
    fl_list = quote["fillings"]
    ht = quote["cake_height"]
    cf_key = quote["cream_flavor"]
    sw_key = quote["sweetness"]
    addon_list = [item["code"] for item in quote["breakdown"]["addons"]]
    frosting_key = frosting_color if frosting_color in FROSTING_COLORS else "ivory"
    deposit = quote["deposit_required"] if deposit_paid is None else round(float(deposit_paid), 2)
    allergies_clean = allergies.strip()
    has_alert = 1 if allergies_clean else 0
    ts = now_str()

    init_db(db_path)
    with db_session(db_path) as conn:
        prefix = f"BK-{delivery_date.replace('-', '')}-"
        existing = conn.execute(
            "SELECT id FROM orders WHERE id LIKE ? ORDER BY id DESC LIMIT 1",
            (f"{prefix}%",),
        ).fetchone()
        next_seq = int(existing["id"].split("-")[-1]) + 1 if existing else 1
        order_id = f"{prefix}{next_seq:02d}"

        conn.execute(
            """
            INSERT INTO orders (
                id, customer_name, customer_phone_tail, source,
                delivery_date, delivery_slot, delivery_type, delivery_address,
                size_inch, cake_height, sponge_code, sponge_name, fillings_json,
                cream_flavor, sweetness,
                flavor_code, flavor_name, frosting_color, addons_json,
                card_text, allergies, has_allergy_alert,
                capacity_cost, total_price, deposit_paid,
                status, stock_deducted, reference_photo_url, finished_photo_url, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', 0, ?, '', ?, ?, ?)
            """,
            (
                order_id,
                customer_name,
                phone_tail,
                source,
                delivery_date,
                delivery_slot,
                dt_key,
                delivery_address,
                size_inch,
                ht,
                sp,
                quote["sponge_name"],
                json.dumps(fl_list, ensure_ascii=False),
                cf_key,
                sw_key,
                preset_code or "custom",
                quote["flavor_name"],
                frosting_key,
                json.dumps(addon_list, ensure_ascii=False),
                card_text.strip(),
                allergies_clean,
                has_alert,
                quote["capacity_cost"],
                quote["total_price"],
                deposit,
                reference_photo_url.strip(),
                notes.strip(),
                ts,
                ts,
            ),
        )

        operator = (
            "MCP智能体"
            if source == "mcp_dm"
            else ("店主手录" if source == "merchant_manual" else "顾客自助下单")
        )
        ev_detail = ORDER_STATUS_MAP["accepted"]["desc"]
        if allergies_clean:
            ev_detail = f"{ev_detail}（高危忌口红标：{allergies_clean}）"
        conn.execute(
            """
            INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
            VALUES (?, 'accepted', ?, ?, ?, ?)
            """,
            (order_id, ORDER_STATUS_MAP["accepted"]["label"], ev_detail, operator, ts),
        )

    order_detail = get_order_detail(order_id, db_path=db_path)
    stock_report = get_inventory_and_shortage_report(
        target_date=delivery_date, days_ahead=1, db_path=db_path
    )
    order_detail["restock_alerts_count"] = stock_report["critical_count"]
    return order_detail


def get_order_detail(order_id: str, db_path: Path | str | None = None) -> dict[str, Any]:
    init_db(db_path)
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id.strip().upper(),)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")
        events = [
            dict(ev)
            for ev in conn.execute(
                "SELECT * FROM order_events WHERE order_id = ? ORDER BY id ASC",
                (row["id"],),
            ).fetchall()
        ]
    return _row_to_order_dict(row, events=events)


def _strip_merchant_private_fields(order: dict[str, Any]) -> dict[str, Any]:
    allowed_keys = (
        "id",
        "customer_name",
        "delivery_date",
        "delivery_slot",
        "delivery_type",
        "delivery_type_name",
        "delivery_address",
        "size_inch",
        "size_label",
        "cake_height",
        "cake_height_name",
        "sponge_code",
        "sponge_name",
        "cream_flavor",
        "cream_flavor_name",
        "sweetness",
        "sweetness_name",
        "fillings",
        "filling_names",
        "flavor_name",
        "frosting_color",
        "frosting_color_name",
        "frosting_hex",
        "addons",
        "addon_names",
        "card_text",
        "allergies",
        "total_price",
        "deposit_paid",
        "status",
        "status_label",
        "status_desc",
        "reference_photo_url",
        "finished_photo_url",
        "created_at",
        "updated_at",
        "events",
    )
    return {k: order[k] for k in allowed_keys if k in order}


def track_customer_orders(
    order_id: str = "",
    customer_name: str = "",
    phone_tail: str = "",
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """顾客端专用隐私隔离查单：仅允许凭精确单号，或【本人称呼 + 4位手机尾号】双要素查询本人订单。"""
    oid = order_id.strip().upper()
    name = customer_name.strip()
    tail = "".join(ch for ch in phone_tail if ch.isdigit())

    if not oid and not (name and len(tail) == 4):
        raise ValueError("请输入完整订单号，或同时输入本人称呼与 4 位手机尾号以核验身份")

    init_db(db_path)
    with db_session(db_path) as conn:
        if oid:
            rows = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM orders
                WHERE customer_name = ? AND customer_phone_tail = ?
                ORDER BY created_at DESC LIMIT 10
                """,
                (name, tail),
            ).fetchall()

        results: list[dict[str, Any]] = []
        for r in rows:
            ev_rows = conn.execute(
                "SELECT * FROM order_events WHERE order_id = ? ORDER BY id ASC",
                (r["id"],),
            ).fetchall()
            full_order = _row_to_order_dict(r, events=[dict(e) for e in ev_rows])
            results.append(_strip_merchant_private_fields(full_order))

    return results


def list_orders(
    delivery_date: str | None = None,
    status: str | None = None,
    query: str | None = None,
    allergy_only: bool = False,
    limit: int = 100,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    init_db(db_path)
    sql = "SELECT * FROM orders WHERE 1=1"
    params: list[Any] = []
    if delivery_date:
        _validate_date_str(delivery_date)
        sql += " AND delivery_date = ?"
        params.append(delivery_date)
    if status and status != "all":
        if status not in ORDER_STATUS_MAP:
            raise ValueError(f"不支持的订单状态：{status}")
        sql += " AND status = ?"
        params.append(status)
    if allergy_only:
        sql += " AND has_allergy_alert = 1"
    if query and query.strip():
        q = f"%{query.strip()}%"
        sql += " AND (id LIKE ? OR customer_name LIKE ? OR customer_phone_tail LIKE ? OR card_text LIKE ? OR allergies LIKE ? OR flavor_name LIKE ?)"
        params.extend([q, q, q, q, q, q])

    sql += " ORDER BY delivery_date DESC, delivery_slot ASC, id DESC LIMIT ?"
    params.append(max(1, min(limit, 300)))

    with db_session(db_path) as conn:
        rows = conn.execute(sql, params).fetchall()
        order_ids = [r["id"] for r in rows]
        events_by_order: dict[str, list[dict]] = {oid: [] for oid in order_ids}
        if order_ids:
            placeholders = ",".join("?" for _ in order_ids)
            ev_rows = conn.execute(
                f"SELECT * FROM order_events WHERE order_id IN ({placeholders}) ORDER BY id ASC",
                order_ids,
            ).fetchall()
            for ev in ev_rows:
                events_by_order[ev["order_id"]].append(dict(ev))

    return [_row_to_order_dict(r, events=events_by_order[r["id"]]) for r in rows]


def update_order_status(
    order_id: str,
    new_status: str,
    operator: str = "店主手动",
    note: str = "",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """推进或取消订单状态；首次进入备料/制作阶段自动扣减 BOM 原料库存（防重复扣料）。"""
    if new_status not in ORDER_STATUS_MAP:
        raise ValueError(f"不支持的目标状态：{new_status}")

    init_db(db_path)
    ts = now_str()
    deducted_items: list[dict[str, Any]] = []

    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id.strip().upper(),)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")

        oid = row["id"]
        old_status = row["status"]
        if old_status == new_status:
            return get_order_detail(oid, db_path=db_path)
        if old_status == "cancelled":
            raise ValueError("已取消订单不可再推进状态")
        if old_status == "completed" and new_status == "cancelled":
            raise ValueError("已完成交付的订单不可取消")

        stock_deducted = int(row["stock_deducted"])
        if new_status in STOCK_DEDUCTED_STATUSES and stock_deducted == 0:
            row_dict = dict(row)
            addons = json.loads(row_dict.get("addons_json") or "[]")
            sp, fl, ht, cf = _extract_order_recipe(row_dict)
            bom = calculate_recipe_bom(
                row_dict["size_inch"], sponge_code=sp, fillings=fl, addons=addons, cake_height=ht, cream_flavor=cf
            )
            ing_map = _get_ingredient_map(conn)
            for code, qty in bom.items():
                if code not in ing_map:
                    continue
                cur = float(ing_map[code]["stock_qty"])
                new_qty = round(max(0.0, cur - qty), 1)
                conn.execute(
                    "UPDATE ingredients SET stock_qty = ?, updated_at = ? WHERE code = ?",
                    (new_qty, ts, code),
                )
                conn.execute(
                    """
                    INSERT INTO inventory_logs (ingredient_code, change_qty, reason, order_id, created_at)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (code, -qty, f"订单 {oid} 领料制作", oid, ts),
                )
                deducted_items.append(
                    {
                        "code": code,
                        "name": ing_map[code]["name"],
                        "deducted": qty,
                        "remaining": new_qty,
                        "unit": ing_map[code]["unit"],
                    }
                )
            stock_deducted = 1

        conn.execute(
            "UPDATE orders SET status = ?, stock_deducted = ?, updated_at = ? WHERE id = ?",
            (new_status, stock_deducted, ts, oid),
        )

        st_info = ORDER_STATUS_MAP[new_status]
        detail_text = note.strip() if note.strip() else st_info["desc"]
        conn.execute(
            """
            INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (oid, new_status, st_info["label"], detail_text, operator, ts),
        )

    result = get_order_detail(order_id, db_path=db_path)
    result["deducted_ingredients"] = deducted_items
    return result


def attach_order_photo(
    order_id: str,
    photo_url: str,
    note: str = "蛋糕已新鲜出炉，店主已上传成品拍照打卡，点击可放大欣赏",
    operator: str = "店主实拍",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    photo_url = photo_url.strip()
    if not photo_url:
        raise ValueError("成品照片路径不能为空")

    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id.strip().upper(),)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")
        oid = row["id"]
        conn.execute(
            "UPDATE orders SET finished_photo_url = ?, updated_at = ? WHERE id = ?",
            (photo_url, ts, oid),
        )
        conn.execute(
            """
            INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
            VALUES (?, ?, '📸 成品出炉打卡', ?, ?, ?)
            """,
            (oid, row["status"], note.strip() or "已上传新鲜出炉成品照", operator, ts),
        )
    return get_order_detail(order_id, db_path=db_path)


def restock_ingredient(
    ingredient_code: str,
    add_qty: float,
    reason: str = "采购入库",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    if add_qty == 0:
        raise ValueError("入库/调整数量不能为 0")

    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM ingredients WHERE code = ?", (ingredient_code,)).fetchone()
        if not row:
            raise KeyError(f"未找到原料编码：{ingredient_code}")

        new_qty = round(max(0.0, float(row["stock_qty"]) + float(add_qty)), 1)
        conn.execute(
            "UPDATE ingredients SET stock_qty = ?, updated_at = ? WHERE code = ?",
            (new_qty, ts, ingredient_code),
        )
        conn.execute(
            """
            INSERT INTO inventory_logs (ingredient_code, change_qty, reason, order_id, created_at)
            VALUES (?, ?, ?, NULL, ?)
            """,
            (ingredient_code, round(float(add_qty), 1), reason.strip() or "采购入库", ts),
        )
        updated = conn.execute("SELECT * FROM ingredients WHERE code = ?", (ingredient_code,)).fetchone()

    return dict(updated)


def get_inventory_and_shortage_report(
    target_date: str | None = None,
    days_ahead: int = 2,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """核心 BOM 缺口盘点引擎：对比冰箱实时库存与未来待做自由混搭订单耗材，输出精准采购单。"""
    init_db(db_path)
    if target_date:
        start_d = _validate_date_str(target_date)
        end_d = start_d + timedelta(days=max(1, days_ahead) - 1)
    else:
        start_d = date.today()
        end_d = start_d + timedelta(days=max(1, days_ahead))

    start_str = start_d.isoformat()
    end_str = end_d.isoformat()

    with db_session(db_path) as conn:
        ing_map = _get_ingredient_map(conn)
        needed_map, pending_orders = _aggregate_pending_bom(conn, start_date=start_str, end_date=end_str)
        recent_logs = [
            dict(r)
            for r in conn.execute(
                """
                SELECT l.*, i.name AS ingredient_name, i.unit
                FROM inventory_logs l
                JOIN ingredients i ON l.ingredient_code = i.code
                ORDER BY l.id DESC LIMIT 15
                """
            ).fetchall()
        ]

    items: list[dict[str, Any]] = []
    purchase_list: list[dict[str, Any]] = []
    critical_count = 0
    low_count = 0
    estimated_total_cost = 0.0

    for code, ing in ing_map.items():
        stock = round(float(ing["stock_qty"]), 1)
        safety = round(float(ing["safety_threshold"]), 1)
        needed = round(float(needed_map.get(code, 0.0)), 1)
        after_orders = round(stock - needed, 1)
        shortage = round(max(0.0, needed - stock), 1)

        if shortage > 0:
            raw_buy = shortage + safety
            status = "critical"
            status_label = "急需补货（硬缺口）"
            critical_count += 1
        elif needed > 0 and after_orders < safety:
            raw_buy = round(safety - after_orders, 1)
            status = "low"
            status_label = "库存偏低（建议补料）"
            low_count += 1
        else:
            raw_buy = 0.0
            status = "ok"
            status_label = "库存充足"

        if raw_buy > 0:
            if ing["unit"] == "g":
                recommended_buy = float(math.ceil(raw_buy / 50.0) * 50)
            else:
                recommended_buy = float(math.ceil(raw_buy))
        else:
            recommended_buy = 0.0

        est_cost = round(recommended_buy * float(ing["unit_cost"]), 2)
        if status in ("critical", "low"):
            estimated_total_cost = round(estimated_total_cost + est_cost, 2)
            purchase_list.append(
                {
                    "code": code,
                    "name": ing["name"],
                    "category": INGREDIENT_CATEGORY_MAP.get(code, "其他"),
                    "unit": ing["unit"],
                    "status": status,
                    "status_label": status_label,
                    "current_stock": stock,
                    "needed_qty": needed,
                    "shortage_qty": shortage,
                    "recommended_buy_qty": recommended_buy,
                    "estimated_cost": est_cost,
                }
            )

        items.append(
            {
                "code": code,
                "name": ing["name"],
                "category": INGREDIENT_CATEGORY_MAP.get(code, "其他"),
                "unit": ing["unit"],
                "stock_qty": stock,
                "safety_threshold": safety,
                "needed_qty": needed,
                "after_orders_qty": after_orders,
                "shortage_qty": shortage,
                "recommended_buy_qty": recommended_buy,
                "estimated_cost": est_cost,
                "status": status,
                "status_label": status_label,
                "updated_at": ing["updated_at"],
            }
        )

    severity_rank = {"critical": 0, "low": 1, "ok": 2}
    items.sort(key=lambda x: (severity_rank[x["status"]], -x["shortage_qty"], -x["needed_qty"], x["code"]))
    purchase_list.sort(key=lambda x: (severity_rank[x["status"]], -x["shortage_qty"]))

    return {
        "window_start": start_str,
        "window_end": end_str,
        "pending_orders_count": len(pending_orders),
        "critical_count": critical_count,
        "low_count": low_count,
        "estimated_purchase_cost": estimated_total_cost,
        "categories": list(INGREDIENT_CATEGORIES),
        "purchase_list": purchase_list,
        "ingredients": items,
        "recent_logs": recent_logs,
    }


def get_ops_and_restock_brief(
    target_date: str | None = None,
    days_ahead: int = 2,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    target = target_date or (date.today() + timedelta(days=1)).isoformat()
    _validate_date_str(target)

    capacity = check_daily_capacity(target, db_path=db_path)
    day_orders = list_orders(delivery_date=target, db_path=db_path)
    active_orders = [o for o in day_orders if o["status"] != "cancelled"]
    allergy_orders = [
        {
            "order_id": o["id"],
            "customer_name": o["customer_name"],
            "delivery_slot": o["delivery_slot"],
            "cake": f"{o['size_inch']}寸 {o['flavor_name']}",
            "allergies": o["allergies"],
            "card_text": o["card_text"],
        }
        for o in active_orders
        if o["has_allergy_alert"]
    ]

    schedule_by_slot: dict[str, list[dict]] = {slot: [] for slot in DELIVERY_SLOTS}
    for o in active_orders:
        schedule_by_slot.setdefault(o["delivery_slot"], []).append(
            {
                "order_id": o["id"],
                "customer_name": o["customer_name"],
                "cake": f"{o['size_inch']}寸 {o['flavor_name']}",
                "delivery_type": o["delivery_type_name"],
                "delivery_address": o["delivery_address"],
                "card_text": o["card_text"],
                "allergies": o["allergies"],
                "status": o["status_label"],
                "total_price": o["total_price"],
            }
        )

    inventory_report = get_inventory_and_shortage_report(
        target_date=target, days_ahead=days_ahead, db_path=db_path
    )

    return {
        "target_date": target,
        "capacity": capacity,
        "total_orders": len(active_orders),
        "total_revenue_expected": round(sum(o["total_price"] for o in active_orders), 2),
        "allergy_alerts_count": len(allergy_orders),
        "allergy_alerts": allergy_orders,
        "schedule_by_slot": schedule_by_slot,
        "restock_summary": {
            "window": f"{inventory_report['window_start']} ~ {inventory_report['window_end']}",
            "pending_orders_count": inventory_report["pending_orders_count"],
            "critical_count": inventory_report["critical_count"],
            "low_count": inventory_report["low_count"],
            "estimated_purchase_cost": inventory_report["estimated_purchase_cost"],
            "purchase_list": inventory_report["purchase_list"],
        },
    }


def get_dashboard_summary(db_path: Path | str | None = None) -> dict[str, Any]:
    init_db(db_path)
    today = date.today()
    today_str = today.isoformat()
    tomorrow_str = (today + timedelta(days=1)).isoformat()
    month_ago_str = (today - timedelta(days=30)).isoformat()

    today_cap = check_daily_capacity(today_str, db_path=db_path)
    tomorrow_cap = check_daily_capacity(tomorrow_str, db_path=db_path)
    inv_report = get_inventory_and_shortage_report(target_date=today_str, days_ahead=2, db_path=db_path)

    with db_session(db_path) as conn:
        today_active = conn.execute(
            "SELECT COUNT(*) AS c FROM orders WHERE delivery_date = ? AND status != 'cancelled'",
            (today_str,),
        ).fetchone()["c"]
        pending_allergy = conn.execute(
            "SELECT COUNT(*) AS c FROM orders WHERE delivery_date >= ? AND status IN ('accepted','prepping','making','ready') AND has_allergy_alert = 1",
            (today_str,),
        ).fetchone()["c"]
        rev_row = conn.execute(
            "SELECT COUNT(*) AS cnt, COALESCE(SUM(total_price), 0) AS total FROM orders WHERE delivery_date >= ? AND status != 'cancelled'",
            (month_ago_str,),
        ).fetchone()

    return {
        "today": today_str,
        "tomorrow": tomorrow_str,
        "today_orders": int(today_active),
        "today_capacity": today_cap,
        "tomorrow_capacity": tomorrow_cap,
        "pending_allergy_alerts": int(pending_allergy),
        "critical_shortages": inv_report["critical_count"],
        "low_stock_items": inv_report["low_count"],
        "estimated_purchase_cost": inv_report["estimated_purchase_cost"],
        "recent_30d_orders": int(rev_row["cnt"]),
        "recent_30d_revenue": round(float(rev_row["total"]), 2),
    }
