"""焙单助手（BakeDesk Atelier）核心确定性业务引擎。

支持 4 款现烤戚风胚 + 16 款自由双层夹心（含按尺寸阶梯加价）+ 6 款大众零踩雷热门特调，
供 FastAPI Web 后端与本地 stdio MCP 服务共用，确保零算术幻觉。
"""

from __future__ import annotations

import json
import math
import os
import re
import urllib.request
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any

from .config import (
    ACTIVE_CAPACITY_STATUSES,
    ADDON_RULES,
    CAKE_HEIGHT_RULES,
    CREAM_FLAVOR_RULES,
    DEFAULT_DAILY_MAX_CAPACITY,
    DEFAULT_SLOT_MAX_CAPACITY,
    DELIVERY_LEGACY_ALIAS,
    DELIVERY_RULES,
    DELIVERY_SLOTS,
    DEPOSIT_RATE,
    FILLING_RULES,
    FROSTING_COLORS,
    INGREDIENT_CATEGORIES,
    INGREDIENT_CATEGORY_MAP,
    INGREDIENT_PERISHABLE_MAP,
    ORDER_STATUS_FLOW,
    ORDER_STATUS_MAP,
    PRESET_COMBOS,
    PRESET_COMBO_MAP,
    SIZE_RULES,
    SLOT_CUTOFF_HOURS,
    SPONGE_RULES,
    STOCK_DEDUCTED_STATUSES,
    SWEETNESS_RULES,
)
from .db import db_session, init_db, now_str

# 各类高危过敏原关键词映射（用于与 16 款自由夹心逐层做安全交叉拦截）
ALLERGEN_KEYWORD_RULES: dict[str, tuple[str, ...]] = {
    "nuts": ("坚果", "果仁", "榛子", "开心果", "杏仁", "核桃", "花生", "腰果", "巴旦木", "夏威夷果"),
    "mango": ("芒果",),
    "strawberry": ("草莓",),
    "blueberry": ("蓝莓",),
    "grape": ("葡萄", "青提", "提子"),
    "durian": ("榴莲",),
    "peach": ("黄桃", "白桃", "桃子", "桃过敏"),
    "matcha": ("抹茶", "茶过敏", "咖啡因"),
    "pork_floss": ("肉松", "素食", "不吃肉", "清真"),
}
# “水果过敏”等统称命中全部鲜果类过敏原
FRUIT_ALLERGEN_TAGS = {"mango", "strawberry", "blueberry", "grape", "durian", "peach"}
FRUIT_GROUP_KEYWORDS = ("水果过敏", "鲜果过敏")

# 蛋、奶、麸质是所有款式的基础用料，换夹心也避不开
BASE_ALLERGEN_KEYWORDS: dict[str, tuple[str, ...]] = {
    "鸡蛋": ("鸡蛋", "蛋清", "蛋白过敏", "蛋过敏"),
    "牛奶": ("牛奶", "乳糖", "乳制品", "奶制品", "奶过敏"),
    "小麦/麸质": ("麸质", "小麦", "面粉", "面筋"),
}
NO_ALLERGY_PHRASES = ("无过敏", "没有过敏", "没过敏", "不过敏")


def get_catalog() -> dict[str, Any]:
    """返回前端与智能体可用的尺寸、层高、4款戚风胚、16款夹心、奶油口味、甜度、6款特调与配件规则。"""
    return {
        "sizes": [
            {
                "size_inch": k,
                "label": v["label"],
                "size_ref": v.get("size_ref", v["label"]),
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
        "slot_max_capacity": DEFAULT_SLOT_MAX_CAPACITY,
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


def _allergy_keyword_hit(tag: str, text: str) -> bool:
    if any(kw in text for kw in ALLERGEN_KEYWORD_RULES.get(tag, ())):
        return True
    return tag in FRUIT_ALLERGEN_TAGS and any(kw in text for kw in FRUIT_GROUP_KEYWORDS)


def check_allergy_conflict(
    fillings: list[str],
    allergies: str = "",
    cream_flavor: str = "classic_milk",
    sponge_code: str = "original",
    addons: list[str] | None = None,
) -> str | None:
    """检测基础用料、奶油、蛋糕胚、夹心与配件是否与顾客忌口/过敏原存在高危冲突。"""
    text = (allergies or "").strip()
    if not text:
        return None
    for label, keywords in BASE_ALLERGEN_KEYWORDS.items():
        if any(kw in text for kw in keywords):
            return f"高危忌口/过敏冲突：本店所有蛋糕都含{label}，与备注「{text}」冲突，请先联系店主确认，暂不能直接下单！"

    parts = [("奶油口味", CREAM_FLAVOR_RULES.get(cream_flavor)), ("蛋糕胚", SPONGE_RULES.get(sponge_code))]
    parts += [("夹心", FILLING_RULES.get(code)) for code in fillings]
    parts += [("配件", ADDON_RULES.get(code)) for code in addons or []]
    for kind, cfg in parts:
        if not cfg:
            continue
        tags = cfg.get("allergen_tags") or ([cfg["allergen_tag"]] if cfg.get("allergen_tag") else [])
        if any(_allergy_keyword_hit(tag, text) for tag in tags):
            return f"高危忌口/过敏冲突：所选{kind}「{cfg['name']}」与备注「{text}」冲突，请更换该项！"
    return None


def check_allergy_needs_manual(allergies: str = "") -> str | None:
    """备注写了过敏但系统认不出具体过敏原时，提示人工确认，不默默放行。"""
    known = [kw for kws in ALLERGEN_KEYWORD_RULES.values() for kw in kws]
    known += [kw for kws in BASE_ALLERGEN_KEYWORDS.values() for kw in kws]
    known += list(FRUIT_GROUP_KEYWORDS)
    for seg in re.split(r"[，,。；;、！!\s]+", allergies or ""):
        if not any(w in seg for w in ("过敏", "不耐")) or any(p in seg for p in NO_ALLERGY_PHRASES):
            continue
        if not any(kw in seg for kw in known):
            return f"系统无法自动核对「{seg}」，请店主与顾客人工确认用料后再制作"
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
    conflict = check_allergy_conflict(
        fl_list, allergies, cream_flavor=cf_key, sponge_code=sp, addons=addon_list
    )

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
        "allergy_manual_check": check_allergy_needs_manual(allergies),
    }


def check_daily_capacity(
    delivery_date: str,
    size_inch: int | None = None,
    cake_height: str = "standard",
    delivery_slot: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """查询指定日期的全天与分时段产能占用、剩余容量与是否允许接新单（双层防爆单核心校验）。"""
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
    slot_used_points = {slot: 0.0 for slot in DELIVERY_SLOTS}
    for r in rows:
        sl = r["delivery_slot"]
        slot_counts[sl] = slot_counts.get(sl, 0) + 1
        slot_used_points[sl] = round(slot_used_points.get(sl, 0.0) + float(r["capacity_cost"]), 2)

    now_dt = datetime.now()
    is_today = delivery_date == now_dt.date().isoformat()
    slot_details: list[dict[str, Any]] = []
    slot_detail_map: dict[str, dict[str, Any]] = {}
    for slot in DELIVERY_SLOTS:
        s_used = round(slot_used_points.get(slot, 0.0), 2)
        s_max = float(DEFAULT_SLOT_MAX_CAPACITY)
        s_rem = round(max(0.0, s_max - s_used), 2)
        cutoff_h = SLOT_CUTOFF_HOURS.get(slot, 24)
        is_past = bool(is_today and now_dt.hour >= cutoff_h)
        if is_past:
            s_level, s_label = "past", "已截单"
        elif s_rem <= 0:
            s_level, s_label = "full", "已约满"
        elif s_rem < 1.0:
            s_level, s_label = "tight", "仅余4寸"
        elif s_used >= s_max * 0.6:
            s_level, s_label = "tight", "余位紧张"
        else:
            s_level, s_label = "available", "可约"
        info = {
            "slot": slot,
            "order_count": slot_counts.get(slot, 0),
            "used_points": s_used,
            "max_points": s_max,
            "remaining_points": s_rem,
            "is_past": is_past,
            "load_level": s_level,
            "load_label": s_label,
        }
        slot_details.append(info)
        slot_detail_map[slot] = info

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
        "slot_max_points": DEFAULT_SLOT_MAX_CAPACITY,
        "slot_details": slot_details,
    }

    if size_inch is not None:
        if size_inch not in SIZE_RULES:
            raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
        ht = cake_height if cake_height in CAKE_HEIGHT_RULES else "standard"
        needed = round(SIZE_RULES[size_inch]["capacity_cost"] + CAKE_HEIGHT_RULES[ht]["capacity_extra"], 2)
        day_can_accept = (used_points + needed) <= max_points + 1e-9

        slot_can_accept = True
        slot_block_reason = ""
        if delivery_slot and delivery_slot in slot_detail_map:
            sd = slot_detail_map[delivery_slot]
            result["requested_slot"] = delivery_slot
            result["slot_remaining_points"] = sd["remaining_points"]
            alt_slots = [
                x["slot"]
                for x in slot_details
                if x["slot"] != delivery_slot and not x["is_past"] and x["remaining_points"] + 1e-9 >= needed
            ]
            alt_hint = f"，可改选：{' / '.join(alt_slots)}" if alt_slots else "，建议换一天预约"
            if sd["is_past"]:
                slot_can_accept = False
                slot_block_reason = f"时段已截单拦截：今日「{delivery_slot}」已过现烤截单时间{alt_hint}～"
            elif (sd["used_points"] + needed) > sd["max_points"] + 1e-9:
                slot_can_accept = False
                slot_block_reason = (
                    f"时段档期已满拦截：{delivery_date}「{delivery_slot}」手作名额已满"
                    f"（避免单时段扎堆赶工影响出品）{alt_hint}～"
                )

        can_accept = day_can_accept and slot_can_accept
        result["requested_size_inch"] = size_inch
        result["requested_capacity_cost"] = needed
        result["can_accept"] = can_accept
        if can_accept:
            result["reason"] = f"当天及所选时段档期均可约，预计全天接单负荷 {min(100, int(round(((used_points + needed) / max_points) * 100)))}%。"
        elif not day_can_accept:
            if remaining_points >= 0.5:
                result["reason"] = f"档期已满拦截：{delivery_date} 当天快约满啦，目前仅余 4 寸迷你款空位，建议换一天或改选 4 寸哦～"
            else:
                result["reason"] = f"档期已满拦截：{delivery_date} 当天手作档期已约满，请换其他可约日期哦～"
        else:
            result["reason"] = slot_block_reason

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
    delivery_slot: str | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """同时核查指定日期与时段是否爆单，以及叠加本单自由搭配 BOM 后冰箱库存是否够用。"""
    cap = check_daily_capacity(
        delivery_date,
        size_inch=size_inch,
        cake_height=cake_height,
        delivery_slot=delivery_slot,
        db_path=db_path,
    )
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
    pm = d.get("payment_method") or "wechat"
    d["payment_method"] = pm if pm in ("wechat", "alipay") else "wechat"
    d["payment_method_name"] = "支付宝转账" if d["payment_method"] == "alipay" else "微信转账"
    d["deposit_confirmed"] = bool(d.get("deposit_confirmed"))
    d["balance_confirmed"] = bool(d.get("balance_confirmed"))
    d["needs_quote_confirm"] = bool(d.get("needs_quote_confirm") or d.get("reference_photo_url"))
    d["custom_art_fee"] = round(float(d.get("custom_art_fee") or 0.0), 2)
    raw_qc = d.get("quote_confirmed")
    d["quote_confirmed"] = bool(1 if raw_qc is None else raw_qc)
    d["base_recipe_price"] = round(max(0.0, float(d.get("total_price", 0)) - d["custom_art_fee"]), 2)
    d["candle_number"] = str(d.get("candle_number") or "").strip()
    d["photo_confirmed_at"] = str(d.get("photo_confirmed_at") or "").strip()
    d["photo_confirmed"] = bool(d["photo_confirmed_at"])
    d["balance_due"] = round(max(0.0, float(d.get("total_price", 0)) - float(d.get("deposit_paid", 0))), 2)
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
    candle_number: str = "",
    payment_method: str = "wechat",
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

    # 1. 解析层高、胚体与自由夹心 + 精确算价 + 高危过敏安全检测（食品安全最高优先级）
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

    # 2. 全天 + 单时段双维度防爆单硬拦截
    cap = check_daily_capacity(
        delivery_date,
        size_inch=size_inch,
        cake_height=cake_height,
        delivery_slot=delivery_slot,
        db_path=db_path,
    )
    if not cap["can_accept"]:
        raise ValueError(cap["reason"])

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
    ref_clean = reference_photo_url.strip()
    needs_quote_confirm = 1 if ref_clean else 0
    quote_confirmed = 0 if ref_clean else 1
    candle_num_clean = candle_number.strip()[:12] if "number_candle" in addon_list else ""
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
                status, stock_deducted, payment_method, deposit_confirmed,
                reference_photo_url, needs_quote_confirm, custom_art_fee, quote_confirmed, candle_number,
                finished_photo_url, photo_confirmed_at, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', 0, ?, 0, ?, ?, 0, ?, ?, '', '', ?, ?, ?)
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
                payment_method if payment_method in ("wechat", "alipay") else "wechat",
                ref_clean,
                needs_quote_confirm,
                quote_confirmed,
                candle_num_clean,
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
        if ref_clean:
            ev_detail = f"{ev_detail}（含参考样式图，待店主看图确认造型工费后重算 30% 定金）"
        if allergies_clean:
            ev_detail = f"{ev_detail}（高危忌口红标：{allergies_clean}）"
        if quote["allergy_manual_check"]:
            ev_detail = f"{ev_detail}（{quote['allergy_manual_check']}）"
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
        rev_row = conn.execute("SELECT * FROM order_reviews WHERE order_id = ?", (row["id"],)).fetchone()
        msg_rows = conn.execute(
            "SELECT * FROM order_messages WHERE order_id = ? ORDER BY id ASC",
            (row["id"],),
        ).fetchall()
    order = _row_to_order_dict(row, events=events)
    order["review"] = _row_to_review_dict(rev_row) if rev_row else None
    order["messages"] = [dict(m) for m in msg_rows]
    order["unread_msg_count"] = sum(
        1 for m in order["messages"] if m["sender_role"] == "customer" and not m["is_read_by_merchant"]
    )
    return order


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
        "candle_number",
        "card_text",
        "allergies",
        "total_price",
        "deposit_paid",
        "balance_due",
        "payment_method",
        "payment_method_name",
        "deposit_confirmed",
        "balance_confirmed",
        "status",
        "status_label",
        "status_desc",
        "reference_photo_url",
        "needs_quote_confirm",
        "custom_art_fee",
        "quote_confirmed",
        "base_recipe_price",
        "finished_photo_url",
        "photo_confirmed_at",
        "photo_confirmed",
        "notes",
        "review",
        "messages",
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
            rev_row = conn.execute("SELECT * FROM order_reviews WHERE order_id = ?", (r["id"],)).fetchone()
            msg_rows = conn.execute(
                "SELECT * FROM order_messages WHERE order_id = ? ORDER BY id ASC",
                (r["id"],),
            ).fetchall()
            full_order = _row_to_order_dict(r, events=[dict(e) for e in ev_rows])
            full_order["review"] = _row_to_review_dict(rev_row) if rev_row else None
            full_order["messages"] = [dict(m) for m in msg_rows]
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
        msgs_by_order: dict[str, list[dict]] = {oid: [] for oid in order_ids}
        review_by_order: dict[str, dict] = {}
        if order_ids:
            placeholders = ",".join("?" for _ in order_ids)
            ev_rows = conn.execute(
                f"SELECT * FROM order_events WHERE order_id IN ({placeholders}) ORDER BY id ASC",
                order_ids,
            ).fetchall()
            for ev in ev_rows:
                events_by_order[ev["order_id"]].append(dict(ev))

            msg_rows = conn.execute(
                f"SELECT * FROM order_messages WHERE order_id IN ({placeholders}) ORDER BY id ASC",
                order_ids,
            ).fetchall()
            for m in msg_rows:
                msgs_by_order[m["order_id"]].append(dict(m))

            rev_rows = conn.execute(
                f"SELECT * FROM order_reviews WHERE order_id IN ({placeholders})",
                order_ids,
            ).fetchall()
            for rv in rev_rows:
                review_by_order[rv["order_id"]] = _row_to_review_dict(rv)

    result_list: list[dict[str, Any]] = []
    for r in rows:
        item = _row_to_order_dict(r, events=events_by_order[r["id"]])
        item_msgs = msgs_by_order[r["id"]]
        item["messages"] = item_msgs
        item["msg_count"] = len(item_msgs)
        item["unread_msg_count"] = sum(
            1 for m in item_msgs if m["sender_role"] == "customer" and not m["is_read_by_merchant"]
        )
        rv = review_by_order.get(r["id"])
        item["review"] = rv
        item["has_review"] = rv is not None
        item["review_rating"] = rv["rating"] if rv else None
        result_list.append(item)
    return result_list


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

        # 业务铁律：同城专送/闪送单必须先收清 70% 尾款才可安排发车（ready）或直接完单（completed）
        raw_dt = row["delivery_type"] or "pickup"
        norm_dt = DELIVERY_LEGACY_ALIAS.get(raw_dt, raw_dt)
        is_delivery = bool(DELIVERY_RULES.get(norm_dt, {}).get("requires_address", False))
        if new_status in ("ready", "completed") and is_delivery and not int(row["balance_confirmed"] or 0):
            bal_due = round(max(0.0, float(row["total_price"]) - float(row["deposit_paid"])), 2)
            raise ValueError(
                f"尾款未结清拦截：同城专送订单须先让顾客验图并核收尾款 ¥{bal_due:g}，收齐尾款后才可安排发车！"
            )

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
        if new_status == "cancelled" and stock_deducted == 1 and "损耗" not in detail_text:
            detail_text = f"{detail_text}（已进入备料阶段，生鲜备料已扣减不可逆，定金按退改须知协商处理）"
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
            "UPDATE orders SET finished_photo_url = ?, photo_confirmed_at = '', updated_at = ? WHERE id = ?",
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


def confirm_order_photo(
    order_id: str,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """顾客查看出炉成品照后确认颜值与写字无误，同意发车/交付（留证定责闭环）。"""
    oid = (order_id or "").strip().upper()
    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")
        if row["status"] == "cancelled":
            raise ValueError("已取消订单无需验图确认")
        if not (row["finished_photo_url"] or "").strip():
            raise ValueError("店主尚未上传出炉成品实拍照，暂无法验图确认")
        if not (row["photo_confirmed_at"] or "").strip():
            conn.execute(
                "UPDATE orders SET photo_confirmed_at = ?, updated_at = ? WHERE id = ?",
                (ts, ts, oid),
            )
            conn.execute(
                """
                INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
                VALUES (?, ?, '✅ 顾客已验图确认', '顾客已核对出炉成品颜值与写字内容无误，确认可以发车/自提', '顾客本人', ?)
                """,
                (oid, row["status"], ts),
            )
    return _strip_merchant_private_fields(get_order_detail(oid, db_path=db_path))


def confirm_order_quote(
    order_id: str,
    art_fee: float,
    note: str = "",
    operator: str = "店主核价",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """商家看完顾客参考样式图后，确认造型/手绘工费并自动重算最终总价与 30% 定金。"""
    oid = (order_id or "").strip().upper()
    fee = round(float(art_fee), 2)
    if fee < 0 or fee > 2000:
        raise ValueError("造型/手绘工费需在 0 ~ 2000 元之间")

    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")
        if row["status"] in ("completed", "cancelled"):
            raise ValueError("已完成或已取消的订单不可再核价")
        if int(row["balance_confirmed"] or 0) == 1:
            raise ValueError("该订单已结清全款，不可再修改核价工费")
        if int(row["deposit_confirmed"] or 0) == 1:
            raise ValueError("该订单已核收定金，如需调整工费请先撤销定金标记再核价，防止账目错乱")

        prev_fee = float(row["custom_art_fee"] or 0.0)
        base_price = round(max(0.0, float(row["total_price"]) - prev_fee), 2)
        new_total = round(base_price + fee, 2)
        new_deposit = float(math.floor(new_total * DEPOSIT_RATE))
        new_balance = round(new_total - new_deposit, 2)

        conn.execute(
            """
            UPDATE orders
            SET custom_art_fee = ?, total_price = ?, deposit_paid = ?, quote_confirmed = 1, updated_at = ?
            WHERE id = ?
            """,
            (fee, new_total, new_deposit, ts, oid),
        )
        fee_desc = f"基础配方 ¥{base_price:g} + 造型工费 ¥{fee:g} = 最终总价 ¥{new_total:g}" if fee > 0 else f"按基础造型不另加收工费，最终总价 ¥{new_total:g}"
        extra_note = f" · {note.strip()}" if note.strip() else ""
        detail = f"{fee_desc}，已重算 30% 定金 ¥{new_deposit:g}（尾款 ¥{new_balance:g}）{extra_note}"
        conn.execute(
            """
            INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
            VALUES (?, ?, '🎨 店主已完成看图核价', ?, ?, ?)
            """,
            (oid, row["status"], detail, operator, ts),
        )
    return get_order_detail(oid, db_path=db_path)


def confirm_order_deposit(
    order_id: str,
    confirmed: bool = True,
    operator: str = "店主手动",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """商家核对并标记是否已收到顾客 30% 预约定金（防跑单闭环，同步顾客进度时间轴）。"""
    oid = (order_id or "").strip().upper()
    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")
        if confirmed:
            if row["status"] == "cancelled":
                raise ValueError("已取消订单不可核收定金")
            raw_qc = row["quote_confirmed"]
            if raw_qc is not None and int(raw_qc) == 0:
                raise ValueError("该单含参考样式图，请先完成「看图核价」重算定金后再标记已收定金")
        conn.execute(
            "UPDATE orders SET deposit_confirmed = ?, updated_at = ? WHERE id = ?",
            (1 if confirmed else 0, ts, oid),
        )
        pm_label = "支付宝转账" if row["payment_method"] == "alipay" else "微信转账"
        title = "已核收预约定金" if confirmed else "定金状态改为待核对"
        detail = (
            f"店主已确认收到 {pm_label} 定金 ¥{row['deposit_paid']}，档期已稳妥锁定！"
            if confirmed
            else "店主已重置定金核对状态，请留意微信/支付宝确认。"
        )
        conn.execute(
            """
            INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (oid, row["status"], title, detail, operator, ts),
        )
    return get_order_detail(oid, db_path=db_path)


def confirm_order_balance(
    order_id: str,
    confirmed: bool = True,
    operator: str = "店主手动",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """商家核对并标记已收齐顾客 70% 尾款（收齐尾款方可发车交付，同步顾客进度时间轴）。"""
    oid = (order_id or "").strip().upper()
    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
        if not row:
            raise KeyError(f"未找到订单：{order_id}")
        if row["status"] == "cancelled":
            raise ValueError("已取消订单不可核收尾款")

        bal_due = round(max(0.0, float(row["total_price"]) - float(row["deposit_paid"])), 2)
        if confirmed:
            # 确认收齐尾款时，一并确保定金状态为已核收（全款结清）
            conn.execute(
                "UPDATE orders SET balance_confirmed = 1, deposit_confirmed = 1, updated_at = ? WHERE id = ?",
                (ts, oid),
            )
        else:
            conn.execute(
                "UPDATE orders SET balance_confirmed = 0, updated_at = ? WHERE id = ?",
                (ts, oid),
            )
        pm_label = "支付宝转账" if row["payment_method"] == "alipay" else "微信转账"
        title = "💵 已核收尾款（全款结清）" if confirmed else "尾款状态改为待核对"
        detail = (
            f"店主已核收 {pm_label} 尾款 ¥{bal_due:g}（全款 ¥{row['total_price']:g} 已结清），马上安排打包发车/交付！"
            if confirmed
            else "店主已重置尾款核对状态，请留意微信/支付宝确认。"
        )
        conn.execute(
            """
            INSERT INTO order_events (order_id, status, title, detail, operator, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """,
            (oid, row["status"], title, detail, operator, ts),
        )
    return get_order_detail(oid, db_path=db_path)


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
    perishable_idle_alerts: list[dict[str, Any]] = []
    critical_count = 0
    low_count = 0
    estimated_total_cost = 0.0

    for code, ing in ing_map.items():
        stock = round(float(ing["stock_qty"]), 1)
        safety = round(float(ing["safety_threshold"]), 1)
        needed = round(float(needed_map.get(code, 0.0)), 1)
        after_orders = round(stock - needed, 1)
        shortage = round(max(0.0, needed - stock), 1)
        perishable_days = INGREDIENT_PERISHABLE_MAP.get(code, 0)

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

        # 易腐生鲜临期损耗识别：有余量、保质期<=3天且统计窗口内待做单零消耗
        is_perishable_idle = bool(perishable_days > 0 and status == "ok" and needed <= 0 and stock >= safety and stock > 0)
        if is_perishable_idle:
            perishable_idle_alerts.append(
                {
                    "code": code,
                    "name": ing["name"],
                    "category": INGREDIENT_CATEGORY_MAP.get(code, "其他"),
                    "unit": ing["unit"],
                    "stock_qty": stock,
                    "perishable_days": perishable_days,
                    "suggestion": f"近两日待做零消耗（易腐保质约{perishable_days}天），建议做明日切块/盒子蛋糕清仓或优先主推该口味",
                }
            )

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
                "perishable_days": perishable_days,
                "is_perishable_idle": is_perishable_idle,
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
    perishable_idle_alerts.sort(key=lambda x: (x["perishable_days"], -x["stock_qty"]))

    return {
        "window_start": start_str,
        "window_end": end_str,
        "pending_orders_count": len(pending_orders),
        "critical_count": critical_count,
        "low_count": low_count,
        "estimated_purchase_cost": estimated_total_cost,
        "cost_disclaimer": "参考估算价（鲜果随城市与季节波动，采购以精确克数/个数为准）",
        "perishable_idle_count": len(perishable_idle_alerts),
        "perishable_idle_alerts": perishable_idle_alerts,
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
    reviews_bundle = list_reviews_with_ai_digest(db_path=db_path)
    unread_threads = [t for t in list_merchant_message_threads(db_path=db_path) if t["unread_count"] > 0]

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
            "cost_disclaimer": inventory_report["cost_disclaimer"],
            "purchase_list": inventory_report["purchase_list"],
            "perishable_idle_count": inventory_report["perishable_idle_count"],
            "perishable_idle_alerts": inventory_report["perishable_idle_alerts"],
        },
        "feedback_summary": {
            "avg_rating": reviews_bundle["stats"]["avg_rating"],
            "total_reviews": reviews_bundle["stats"]["total_reviews"],
            "attention_reviews_count": reviews_bundle["stats"]["attention_count"],
            "unread_messages_count": sum(t["unread_count"] for t in unread_threads),
            "ai_shop_digest": reviews_bundle["ai_shop_digest"],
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
        fb_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_reviews,
                COALESCE(ROUND(AVG(rating), 1), 5.0) AS avg_rating,
                COALESCE(SUM(CASE WHEN needs_attention = 1 THEN 1 ELSE 0 END), 0) AS attention_cnt,
                COALESCE(SUM(CASE WHEN needs_attention = 1 AND merchant_reply = '' THEN 1 ELSE 0 END), 0) AS unreplied_attention_cnt,
                COALESCE(SUM(CASE WHEN merchant_reply = '' THEN 1 ELSE 0 END), 0) AS unreplied_cnt
            FROM order_reviews
            """
        ).fetchone()
        unread_msg_cnt = conn.execute(
            "SELECT COUNT(*) AS c FROM order_messages WHERE sender_role = 'customer' AND is_read_by_merchant = 0"
        ).fetchone()["c"]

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
        "total_reviews": int(fb_row["total_reviews"]),
        "avg_rating": float(fb_row["avg_rating"]) if fb_row["total_reviews"] else 5.0,
        "attention_reviews_count": int(fb_row["attention_cnt"]),
        "unreplied_attention_reviews_count": int(fb_row["unreplied_attention_cnt"]),
        "unreplied_reviews_count": int(fb_row["unreplied_cnt"]),
        "unread_messages_count": int(unread_msg_cnt),
    }


# ==================== 双向定制留言板（售前咨询 + 单内沟通，支持发送图片） ====================

def create_message(
    thread_key: str,
    sender_role: str,
    content: str = "",
    customer_name: str = "顾客",
    order_id: str = "",
    image_url: str = "",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """写入顾客或商家的沟通留言（支持图文或纯发图）；商家回复时自动将该会话顾客未读标为已读。"""
    role = (sender_role or "").strip().lower()
    if role not in ("customer", "merchant"):
        raise ValueError("消息发送角色仅支持 customer 或 merchant")
    text = (content or "").strip()
    img = (image_url or "").strip()
    if not text and not img:
        raise ValueError("请输入留言内容或上传一张参考图片")
    if len(text) > 300:
        raise ValueError("单条留言最多 300 字")

    oid = (order_id or "").strip().upper()
    tkey = (thread_key or oid).strip()
    if not tkey:
        raise ValueError("缺少会话标识或订单号")

    init_db(db_path)
    ts = now_str()
    resolved_name = (customer_name or "").strip() or "顾客"

    with db_session(db_path) as conn:
        if oid:
            ord_row = conn.execute("SELECT id, customer_name FROM orders WHERE id = ?", (oid,)).fetchone()
            if not ord_row:
                raise KeyError(f"未找到订单：{oid}")
            tkey = ord_row["id"]
            if resolved_name == "顾客":
                resolved_name = ord_row["customer_name"]
        else:
            prev = conn.execute(
                "SELECT customer_name FROM order_messages WHERE thread_key = ? ORDER BY id ASC LIMIT 1",
                (tkey,),
            ).fetchone()
            if prev and prev["customer_name"] and resolved_name == "顾客":
                resolved_name = prev["customer_name"]

        is_read_m = 1 if role == "merchant" else 0
        is_read_c = 1 if role == "customer" else 0
        cur = conn.execute(
            """
            INSERT INTO order_messages (
                thread_key, order_id, customer_name, sender_role, content, image_url,
                is_read_by_merchant, is_read_by_customer, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (tkey, oid, resolved_name, role, text, img, is_read_m, is_read_c, ts),
        )
        if role == "merchant":
            conn.execute(
                "UPDATE order_messages SET is_read_by_merchant = 1 WHERE thread_key = ? AND sender_role = 'customer'",
                (tkey,),
            )
        row = conn.execute("SELECT * FROM order_messages WHERE id = ?", (cur.lastrowid,)).fetchone()
    return dict(row)


def list_thread_messages(
    thread_key: str,
    mark_read_for: str = "",
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """按唯一会话键或订单号读取单条对话记录（保证顾客端严格隔离，仅看自己的会话）。"""
    tkey = (thread_key or "").strip()
    if not tkey:
        raise ValueError("请提供会话标识或订单号")
    init_db(db_path)
    with db_session(db_path) as conn:
        if mark_read_for == "merchant":
            conn.execute(
                "UPDATE order_messages SET is_read_by_merchant = 1 WHERE thread_key = ? AND sender_role = 'customer'",
                (tkey,),
            )
        elif mark_read_for == "customer":
            conn.execute(
                "UPDATE order_messages SET is_read_by_customer = 1 WHERE thread_key = ? AND sender_role = 'merchant'",
                (tkey,),
            )
        rows = conn.execute(
            "SELECT * FROM order_messages WHERE thread_key = ? ORDER BY id ASC",
            (tkey,),
        ).fetchall()
    return [dict(r) for r in rows]


def list_merchant_message_threads(db_path: Path | str | None = None) -> list[dict[str, Any]]:
    """商家端消息收件箱：按会话聚合售前咨询与订单留言，未读置顶。"""
    init_db(db_path)
    with db_session(db_path) as conn:
        rows = conn.execute("SELECT * FROM order_messages ORDER BY id ASC").fetchall()
        order_ids = list({r["order_id"] for r in rows if r["order_id"]})
        order_brief_map: dict[str, dict[str, Any]] = {}
        if order_ids:
            placeholders = ",".join("?" for _ in order_ids)
            o_rows = conn.execute(
                f"SELECT id, size_inch, flavor_name, delivery_date, status FROM orders WHERE id IN ({placeholders})",
                order_ids,
            ).fetchall()
            for o in o_rows:
                order_brief_map[o["id"]] = dict(o)

    threads_map: dict[str, dict[str, Any]] = {}
    for r in rows:
        m = dict(r)
        tkey = m["thread_key"]
        if tkey not in threads_map:
            ob = order_brief_map.get(m["order_id"]) if m["order_id"] else None
            threads_map[tkey] = {
                "thread_key": tkey,
                "order_id": m["order_id"],
                "customer_name": m["customer_name"],
                "thread_type": "order" if m["order_id"] else "pre_sale",
                "order_summary": f"{ob['size_inch']}寸 {ob['flavor_name']} · {ob['delivery_date']}" if ob else "下单前咨询",
                "unread_count": 0,
                "last_message": m["content"],
                "last_sender_role": m["sender_role"],
                "last_time": m["created_at"],
                "messages": [],
            }
        t = threads_map[tkey]
        t["messages"].append(m)
        if m["sender_role"] == "customer" and not m["is_read_by_merchant"]:
            t["unread_count"] += 1
        t["last_message"] = m["content"] or ("[参考图片]" if m.get("image_url") else "")
        t["last_sender_role"] = m["sender_role"]
        t["last_time"] = m["created_at"]

    threads = list(threads_map.values())
    threads.sort(key=lambda x: (0 if x["unread_count"] > 0 else 1, x["last_time"]), reverse=False)
    # 保证未读在前、同组内最新时间在前
    unread_list = sorted([t for t in threads if t["unread_count"] > 0], key=lambda x: x["last_time"], reverse=True)
    read_list = sorted([t for t in threads if t["unread_count"] == 0], key=lambda x: x["last_time"], reverse=True)
    return unread_list + read_list


# ==================== 淘宝/美团式收货评价 + AI 双模改进建议提炼 ====================

IMPROVE_REVIEW_TAGS = {
    "略偏甜腻",
    "奶油微化",
    "配饰移位",
    "写字一般",
    "还原度有偏差",
    "配送偏慢",
    "水果偏酸",
    "胚体偏干",
}


def _try_llm_extract_review(
    rating: int,
    taste_rating: int,
    visual_rating: int,
    delivery_rating: int,
    tags: list[str],
    comment: str,
    cake_desc: str,
) -> tuple[str, list[str]] | None:
    """若本机配置了可选外部大模型 API Key，则优先调用真实大模型提炼改进建议；未配置或超时自动降级。"""
    api_key = (os.environ.get("BAKEDESK_LLM_API_KEY") or os.environ.get("OPENAI_API_KEY") or "").strip()
    if not api_key:
        return None
    base_url = (os.environ.get("BAKEDESK_LLM_BASE_URL") or "https://api.openai.com/v1").rstrip("/")
    model = (os.environ.get("BAKEDESK_LLM_MODEL") or "gpt-4o-mini").strip()
    prompt = (
        f"你是私房定制蛋糕店经营顾问。请根据这条顾客收货评价提炼给店主的简明结论和1-3条可执行改进建议。\n"
        f"蛋糕：{cake_desc}\n"
        f"总评：{rating}/5（口味{taste_rating}、颜值{visual_rating}、配送包装{delivery_rating}）\n"
        f"标签：{'、'.join(tags) or '无'}\n"
        f"顾客原话：{comment or '未填写文字'}\n"
        f"请严格返回JSON对象：{{\"summary\": \"一句话结论(<=45字)\", \"actions\": [\"建议1\", \"建议2\"]}}"
    )
    payload = json.dumps(
        {
            "model": model,
            "temperature": 0.3,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "user", "content": prompt}],
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"{base_url}/chat/completions",
        data=payload,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {api_key}"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=5) as resp:
            body = json.loads(resp.read().decode("utf-8"))
        raw_content = body["choices"][0]["message"]["content"]
        parsed = json.loads(raw_content)
        summary = str(parsed.get("summary") or "").strip()
        actions = [str(a).strip() for a in (parsed.get("actions") or []) if str(a).strip()][:3]
        if summary and actions:
            return summary, actions
    except Exception:
        return None
    return None


def _strip_positive_negations(text: str) -> str:
    """剔除中文正向否定表达（如「不腻」「完全不糊嘴」「甜度刚好」「没化」），避免好评被误判为差评。"""
    cleaned = text
    positive_phrases = (
        "完全不糊嘴",
        "一点不糊嘴",
        "不糊嘴",
        "轻盈不腻",
        "完全不腻",
        "一点不腻",
        "一点也不腻",
        "毫不腻",
        "都不腻",
        "不甜腻",
        "不会甜腻",
        "不会太甜",
        "不太甜",
        "不甜",
        "不腻",
        "甜度刚好",
        "清甜",
        "香甜",
        "脆甜",
        "没有化",
        "没化",
        "没有歪",
        "没歪",
        "没有塌",
        "没塌",
        "不酸",
        "不干",
        "不噎",
        "没漏",
        "没有漏",
        "不慢",
        "很还原",
        "超还原",
        "挺还原",
        "非常还原",
        "写字好看",
        "写字超好看",
        "字很好看",
    )
    for phrase in positive_phrases:
        cleaned = cleaned.replace(phrase, " ")
    return cleaned


def analyze_review_with_ai(
    rating: int,
    taste_rating: int,
    visual_rating: int,
    delivery_rating: int,
    tags: list[str],
    comment: str,
    cake_desc: str = "",
) -> dict[str, Any]:
    """双模 AI 评价提炼引擎：识别差评/改进预警，自动生成面向店主的精准优化建议。"""
    improve_tags_picked = [t for t in tags if t in IMPROVE_REVIEW_TAGS]
    has_improve_tag = bool(improve_tags_picked)
    # 仅扫描改进标签与清洗过正向否定句的顾客原话，杜绝“轻盈不腻 / 不糊嘴”误判
    scan_text = f"{' '.join(improve_tags_picked)} {_strip_positive_negations(comment or '')}".strip()

    issue_dimensions: list[tuple[str, str]] = []
    # 1. 甜度/奶油腻度维度（极简短句，一眼扫完）
    if (
        any(k in scan_text for k in ("略偏甜腻", "太甜", "偏甜", "有点甜", "略甜", "过甜", "齁甜", "太腻", "偏腻", "有点腻", "略腻", "发腻", "腻了", "糊嘴", "奶油太多"))
        or taste_rating <= 3
    ):
        issue_dimensions.append(("甜度偏腻", "甜度偏腻：同类单引导 5 分减糖或茶香奶油"))
    # 2. 配送/融化/配饰移位维度
    if (
        any(k in scan_text for k in ("奶油微化", "化了", "融化", "歪了", "歪掉", "塌了", "晃了", "移位", "配饰移位", "送晚", "偏慢", "迟到", "配送偏慢"))
        or delivery_rating <= 3
    ):
        issue_dimensions.append(("配送固形", "配饰移位/微化：专送加防滑托、双冰袋与加深插签"))
    # 3. 颜值还原度与巧克力写字维度
    if (
        any(k in scan_text for k in ("还原度有偏差", "还原度差", "色差", "不一样", "写字一般", "字稍微挤", "字太挤", "字挤", "字歪", "字丑", "画丑", "糊了"))
        or visual_rating <= 3
    ):
        issue_dimensions.append(("写字与还原", "写字/造型对齐：长祝福双行排版，出库前先拍确认"))
    # 4. 水果新鲜度与胚体口感
    if any(k in scan_text for k in ("偏酸", "很酸", "太酸", "不新鲜", "水果偏酸", "烂果", "胚体偏干", "有点干", "太干", "发噎", "水果少", "料少", "果肉少")):
        issue_dimensions.append(("鲜果品控", "鲜果/胚体：切前验甜度，烤胚密封锁水防干"))
    # 5. 配件核对/沟通服务
    if any(k in scan_text for k in ("漏发", "漏放", "忘了给", "忘放", "没给餐具", "没给蜡烛", "回复慢", "没看到留言", "态度不好")):
        issue_dimensions.append(("出餐核对", "出餐核对：装盒前逐项复核蜡烛、餐具与备注"))

    needs_attention = rating <= 3 or min(taste_rating, visual_rating, delivery_rating) <= 3 or has_improve_tag or bool(issue_dimensions)
    if rating <= 2:
        sentiment = "negative"
    elif needs_attention:
        sentiment = "improve"
    else:
        sentiment = "positive"

    # 优先尝试外部大模型 API，否则走内置极简精准提炼
    llm_res = _try_llm_extract_review(rating, taste_rating, visual_rating, delivery_rating, tags, comment, cake_desc)
    if llm_res:
        summary, actions = llm_res
        return {
            "sentiment": sentiment,
            "needs_attention": needs_attention,
            "ai_summary": summary,
            "ai_actions": actions[:3],
            "ai_source": "llm_api",
        }

    if issue_dimensions:
        dim_names = " / ".join(d[0] for d in issue_dimensions[:2])
        prefix = "⚠️ 差评预警" if rating <= 3 else "💡 改进提醒"
        summary = f"{prefix}（{dim_names}）"
        actions = [d[1] for d in issue_dimensions[:3]]
    elif needs_attention:
        summary = f"⚠️ 差评预警（{rating}星）"
        actions = ["尽快亲自回评致歉，了解具体口感或配送问题"]
    else:
        praise_tags = [t for t in tags if t not in IMPROVE_REVIEW_TAGS]
        highlight = " / ".join(praise_tags[:2]) if praise_tags else "口碑好评"
        summary = f"好评（{highlight}）"
        actions = []

    return {
        "sentiment": sentiment,
        "needs_attention": needs_attention,
        "ai_summary": summary,
        "ai_actions": actions[:3],
        "ai_source": "local_ai",
    }


def generate_ai_praise_reply(
    customer_name: str,
    cake_desc: str,
    tags: list[str],
    comment: str = "",
) -> str:
    """好评专属 AI 自动暖心回复（仅用于无差评/无吐槽的 4–5 星好评，差评绝不代回）。"""
    who = f"{customer_name}" if customer_name and customer_name != "匿名顾客" else "宝"
    praise_tags = [t for t in tags if t not in IMPROVE_REVIEW_TAGS]
    if "忌口很细心" in praise_tags or "过敏" in comment:
        focus = "严控过敏原和食材安全一直是我们最看重的"
    elif "颜值很还原" in praise_tags:
        focus = "很高兴颜值和细节还原达到了你的期待"
    elif "水果新鲜" in praise_tags:
        focus = "当季鲜果现切和新鲜现烤胚一直是我们坚持的"
    elif "奶油轻盈不腻" in praise_tags:
        focus = "纯动物奶油轻盈不腻得到你的认可超开心"
    else:
        focus = f"很开心这款 {cake_desc or '定制蛋糕'} 合你心意"
    return f"谢谢 {who} 的五星鼓励！{focus}，祝每天都甜甜开心，下次想换新夹心随时找我们～"


def _row_to_review_dict(row) -> dict[str, Any]:
    d = dict(row)
    d["tags"] = json.loads(d.pop("tags_json", "[]") or "[]")
    d["ai_actions"] = json.loads(d.pop("ai_actions_json", "[]") or "[]")
    d["is_anonymous"] = bool(d.get("is_anonymous"))
    d["needs_attention"] = bool(d.get("needs_attention"))
    d["display_name"] = "匿名顾客" if d["is_anonymous"] else d["customer_name"]
    return d


def create_or_update_review(
    order_id: str,
    rating: int,
    taste_rating: int = 5,
    visual_rating: int = 5,
    delivery_rating: int = 5,
    tags: list[str] | None = None,
    comment: str = "",
    is_anonymous: bool = False,
    photo_url: str = "",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """顾客收货完成后提交评价（支持可选买家秀照片），触发 AI 提炼改进建议落库。"""
    oid = (order_id or "").strip().upper()
    if not oid:
        raise ValueError("缺少订单号")
    for score_val, label in (
        (rating, "综合评分"),
        (taste_rating, "口味评分"),
        (visual_rating, "颜值评分"),
        (delivery_rating, "配送评分"),
    ):
        if not (1 <= int(score_val) <= 5):
            raise ValueError(f"{label}须在 1–5 星之间")

    init_db(db_path)
    ts = now_str()
    clean_tags = [str(t).strip() for t in (tags or []) if str(t).strip()][:8]
    clean_comment = (comment or "").strip()[:300]
    clean_photo = (photo_url or "").strip()

    with db_session(db_path) as conn:
        ord_row = conn.execute("SELECT * FROM orders WHERE id = ?", (oid,)).fetchone()
        if not ord_row:
            raise KeyError(f"未找到订单：{oid}")
        if ord_row["status"] != "completed":
            raise ValueError("订单确认送达完成后才可提交评价哦")

        cake_desc = f"{ord_row['size_inch']}寸 {ord_row['flavor_name']}"
        ai_res = analyze_review_with_ai(
            rating=int(rating),
            taste_rating=int(taste_rating),
            visual_rating=int(visual_rating),
            delivery_rating=int(delivery_rating),
            tags=clean_tags,
            comment=clean_comment,
            cake_desc=cake_desc,
        )

        # 好评由 AI 自动生成暖心致谢回复（省事），差评/需改进留空交给店主亲自诚恳回复
        auto_reply = ""
        auto_reply_by = ""
        auto_reply_at = ""
        if not ai_res["needs_attention"]:
            auto_reply = generate_ai_praise_reply(
                customer_name="匿名顾客" if is_anonymous else ord_row["customer_name"],
                cake_desc=cake_desc,
                tags=clean_tags,
                comment=clean_comment,
            )
            auto_reply_by = "ai_auto"
            auto_reply_at = ts

        existing = conn.execute(
            "SELECT id, merchant_reply, reply_by, photo_url FROM order_reviews WHERE order_id = ?",
            (oid,),
        ).fetchone()
        if existing:
            keep_manual = existing["reply_by"] == "merchant" and bool(existing["merchant_reply"])
            final_photo = clean_photo if clean_photo else (existing["photo_url"] or "")
            conn.execute(
                """
                UPDATE order_reviews
                SET is_anonymous = ?, rating = ?, taste_rating = ?, visual_rating = ?, delivery_rating = ?,
                    tags_json = ?, comment = ?, photo_url = ?, sentiment = ?, needs_attention = ?,
                    ai_summary = ?, ai_actions_json = ?, ai_source = ?,
                    merchant_reply = ?, reply_by = ?, merchant_replied_at = ?, created_at = ?
                WHERE order_id = ?
                """,
                (
                    1 if is_anonymous else 0,
                    int(rating),
                    int(taste_rating),
                    int(visual_rating),
                    int(delivery_rating),
                    json.dumps(clean_tags, ensure_ascii=False),
                    clean_comment,
                    final_photo,
                    ai_res["sentiment"],
                    1 if ai_res["needs_attention"] else 0,
                    ai_res["ai_summary"],
                    json.dumps(ai_res["ai_actions"], ensure_ascii=False),
                    ai_res["ai_source"],
                    existing["merchant_reply"] if keep_manual else auto_reply,
                    existing["reply_by"] if keep_manual else auto_reply_by,
                    ts if (keep_manual or auto_reply) else "",
                    ts,
                    oid,
                ),
            )
        else:
            conn.execute(
                """
                INSERT INTO order_reviews (
                    order_id, customer_name, is_anonymous,
                    rating, taste_rating, visual_rating, delivery_rating,
                    tags_json, comment, photo_url, sentiment, needs_attention,
                    ai_summary, ai_actions_json, ai_source,
                    merchant_reply, reply_by, merchant_replied_at, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    oid,
                    ord_row["customer_name"],
                    1 if is_anonymous else 0,
                    int(rating),
                    int(taste_rating),
                    int(visual_rating),
                    int(delivery_rating),
                    json.dumps(clean_tags, ensure_ascii=False),
                    clean_comment,
                    clean_photo,
                    ai_res["sentiment"],
                    1 if ai_res["needs_attention"] else 0,
                    ai_res["ai_summary"],
                    json.dumps(ai_res["ai_actions"], ensure_ascii=False),
                    ai_res["ai_source"],
                    auto_reply,
                    auto_reply_by,
                    auto_reply_at,
                    ts,
                ),
            )
        saved = conn.execute("SELECT * FROM order_reviews WHERE order_id = ?", (oid,)).fetchone()

    return _row_to_review_dict(saved)


def reply_to_review(
    review_id: int,
    reply_text: str,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """商家亲自回复差评或编辑修改好评回复，同步呈现给顾客端。"""
    text = (reply_text or "").strip()
    if not text:
        raise ValueError("回复内容不能为空")
    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute("SELECT id FROM order_reviews WHERE id = ?", (int(review_id),)).fetchone()
        if not row:
            raise KeyError(f"未找到评价记录：{review_id}")
        conn.execute(
            "UPDATE order_reviews SET merchant_reply = ?, reply_by = 'merchant', merchant_replied_at = ? WHERE id = ?",
            (text[:300], ts, int(review_id)),
        )
        updated = conn.execute("SELECT * FROM order_reviews WHERE id = ?", (int(review_id),)).fetchone()
    return _row_to_review_dict(updated)


def list_reviews_with_ai_digest(
    filter_type: str = "all",
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """返回简洁原评价列表 + 顶部极简 3 行 AI 近期差评复盘汇总。"""
    init_db(db_path)
    with db_session(db_path) as conn:
        rows = conn.execute(
            """
            SELECT r.*, o.size_inch, o.flavor_name, o.delivery_date, o.delivery_type, o.frosting_color
            FROM order_reviews r
            JOIN orders o ON r.order_id = o.id
            ORDER BY r.needs_attention DESC, r.created_at DESC
            """
        ).fetchall()

    all_reviews: list[dict[str, Any]] = []
    for r in rows:
        item = _row_to_review_dict(r)
        item["cake_summary"] = f"{r['size_inch']}寸 {r['flavor_name']}"
        item["delivery_date"] = r["delivery_date"]
        all_reviews.append(item)

    total = len(all_reviews)
    avg_rating = round(sum(r["rating"] for r in all_reviews) / total, 1) if total else 5.0
    attention_list = [r for r in all_reviews if r["needs_attention"]]
    positive_list = [r for r in all_reviews if not r["needs_attention"]]
    unreplied_attention = sum(1 for r in attention_list if not r["merchant_reply"])
    unreplied_cnt = sum(1 for r in all_reviews if not r["merchant_reply"])

    # 极致简洁的 AI 近期差评复盘（只给重点，最多 3 条短句，拒绝小作文）
    if not all_reviews:
        ai_shop_digest = {
            "headline": "暂无评价",
            "top_actions": ["收货评价积累后，此处自动提炼差评改进要点"],
            "praise_highlights": [],
        }
    else:
        seen_actions: list[str] = []
        for r in attention_list:
            for act in r["ai_actions"]:
                if act and act not in seen_actions:
                    seen_actions.append(act)
        praise_tags: dict[str, int] = {}
        for r in positive_list:
            for t in r["tags"]:
                if t not in IMPROVE_REVIEW_TAGS:
                    praise_tags[t] = praise_tags.get(t, 0) + 1
        top_praise = [k for k, _ in sorted(praise_tags.items(), key=lambda kv: -kv[1])[:3]]

        if attention_list:
            headline = f"近 {total} 单均分 ★{avg_rating} · {len(attention_list)} 条差评/改进（{unreplied_attention} 条待你回复，好评已自动答谢）"
            top_actions = seen_actions[:3]
        else:
            headline = f"近 {total} 单均分 ★{avg_rating} · 零差评，好评均已自动答谢 ✓"
            top_actions = ["出品稳定，继续保持当前减糖与固形标准即可"]

        ai_shop_digest = {
            "headline": headline,
            "top_actions": top_actions,
            "praise_highlights": top_praise,
        }

    if filter_type == "attention":
        filtered = attention_list
    elif filter_type == "positive":
        filtered = positive_list
    else:
        filtered = all_reviews

    return {
        "stats": {
            "total_reviews": total,
            "avg_rating": avg_rating,
            "attention_count": len(attention_list),
            "unreplied_attention_count": unreplied_attention,
            "positive_count": len(positive_list),
            "unreplied_count": unreplied_cnt,
        },
        "ai_shop_digest": ai_shop_digest,
        "reviews": filtered,
    }


def list_public_reviews(limit: int = 12, db_path: Path | str | None = None) -> dict[str, Any]:
    """顾客端脱敏口碑展示（严守隐私边界：不暴露单号、手机尾号、地址与商家内部AI诊断）。"""
    init_db(db_path)
    with db_session(db_path) as conn:
        rows = conn.execute(
            """
            SELECT r.id, r.customer_name, r.is_anonymous, r.rating, r.taste_rating, r.visual_rating,
                   r.delivery_rating, r.tags_json, r.comment, r.photo_url, r.merchant_reply, r.reply_by,
                   r.created_at, o.size_inch, o.flavor_name
            FROM order_reviews r
            JOIN orders o ON r.order_id = o.id
            ORDER BY r.rating DESC, r.created_at DESC
            LIMIT ?
            """,
            (max(1, min(limit, 30)),),
        ).fetchall()
        stat_row = conn.execute(
            """
            SELECT COUNT(*) AS cnt, COALESCE(ROUND(AVG(rating), 1), 5.0) AS avg_rating,
                   COALESCE(SUM(CASE WHEN rating >= 4 THEN 1 ELSE 0 END), 0) AS good_cnt
            FROM order_reviews
            """
        ).fetchone()

    total = int(stat_row["cnt"])
    avg_rating = float(stat_row["avg_rating"]) if total else 5.0
    good_rate = int(round((stat_row["good_cnt"] / total) * 100)) if total else 100

    tag_counts: dict[str, int] = {}
    items: list[dict[str, Any]] = []
    good_count = 0
    improve_count = 0
    with_photo_count = 0
    for r in rows:
        tags = json.loads(r["tags_json"] or "[]")
        for t in tags:
            if t not in IMPROVE_REVIEW_TAGS:
                tag_counts[t] = tag_counts.get(t, 0) + 1
        raw_name = (r["customer_name"] or "").strip()
        if r["is_anonymous"] or not raw_name:
            display_name = "匿名同学"
        elif len(raw_name) >= 2:
            display_name = f"{raw_name[0]}*{raw_name[-1]}" if len(raw_name) >= 3 else f"{raw_name[0]}*"
        else:
            display_name = "校园买家"
        rating_int = int(r["rating"])
        has_improve = rating_int <= 3 or any(t in IMPROVE_REVIEW_TAGS for t in tags)
        if has_improve:
            improve_count += 1
        else:
            good_count += 1
        photo_u = r["photo_url"] or ""
        if photo_u:
            with_photo_count += 1
        items.append(
            {
                "id": r["id"],
                "display_name": display_name,
                "rating": rating_int,
                "is_improve": has_improve,
                "cake_summary": f"{r['size_inch']}寸 {r['flavor_name']}",
                "tags": tags,
                "comment": r["comment"] or "",
                "photo_url": photo_u,
                "merchant_reply": r["merchant_reply"] or "",
                "reply_by": r["reply_by"] or "",
                "created_date": str(r["created_at"])[:10],
            }
        )

    top_tags = [k for k, _ in sorted(tag_counts.items(), key=lambda kv: -kv[1])[:3]]
    highlight_quote = next((it["comment"] for it in items if it["rating"] >= 5 and it["comment"]), "")
    return {
        "total_reviews": total,
        "avg_rating": avg_rating,
        "good_rate": good_rate,
        "good_count": good_count,
        "improve_count": improve_count,
        "with_photo_count": with_photo_count,
        "top_tags": top_tags,
        "highlight_quote": highlight_quote[:28] + ("…" if len(highlight_quote) > 28 else ""),
        "reviews": items,
    }
