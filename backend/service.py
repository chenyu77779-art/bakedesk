"""焙单助手（BakeDesk）核心确定性业务引擎。

供 FastAPI Web 后端与本地 stdio MCP 服务共用，确保双入口采用完全一致的
算价公式、防爆单产能红线、BOM 原料折算与状态机逻辑（零算术幻觉）。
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
    DEFAULT_DAILY_MAX_CAPACITY,
    DELIVERY_RULES,
    DELIVERY_SLOTS,
    DEPOSIT_RATE,
    FLAVOR_RULES,
    FROSTING_COLORS,
    ORDER_STATUS_FLOW,
    ORDER_STATUS_MAP,
    SIZE_RULES,
    STOCK_DEDUCTED_STATUSES,
)
from .db import db_session, init_db, now_str

# 常见坚果过敏关键词（用于与含坚果口味做安全交叉校验）
NUT_ALLERGY_KEYWORDS = ("坚果", "开心果", "杏仁", "核桃", "花生", "榛子", "腰果", "巴旦木")


def get_catalog() -> dict[str, Any]:
    """返回前端与智能体可用的标准菜单、尺寸、加料、交付规则与状态流定义。"""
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
        "flavors": [
            {
                "code": k,
                "name": v["name"],
                "tag": v.get("tag", ""),
                "extra_price": v["extra_price"],
                "desc": v["desc"],
                "contains_nuts": bool(v.get("contains_nuts", False)),
            }
            for k, v in FLAVOR_RULES.items()
        ],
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
            }
            for k, v in ADDON_RULES.items()
        ],
        "delivery_types": [
            {"code": k, "name": v["name"], "fee": v["fee"]}
            for k, v in DELIVERY_RULES.items()
        ],
        "delivery_slots": list(DELIVERY_SLOTS),
        "status_flow": list(ORDER_STATUS_FLOW),
    }


def _validate_date_str(date_str: str) -> date:
    """校验 YYYY-MM-DD 日期字符串并返回 date 对象。"""
    try:
        return date.fromisoformat(date_str)
    except ValueError as exc:
        raise ValueError(f"无效日期格式：{date_str}，请使用 YYYY-MM-DD 格式") from exc


def calculate_recipe_bom(size_inch: int, flavor_code: str, addons: list[str] | None = None) -> dict[str, float]:
    """按配置表精确折算单个定制蛋糕所需的原料清单（BOM）。"""
    if size_inch not in SIZE_RULES:
        raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
    if flavor_code not in FLAVOR_RULES:
        raise ValueError(f"不支持的口味编码：{flavor_code}")

    addon_list = addons or []
    for code in addon_list:
        if code not in ADDON_RULES:
            raise ValueError(f"不支持的加料编码：{code}")

    size_cfg = SIZE_RULES[size_inch]
    flavor_cfg = FLAVOR_RULES[flavor_code]
    scale = size_cfg["fruit_scale"]

    bom: dict[str, float] = {
        "cream": float(size_cfg["cream_g"]),
        size_cfg["sponge_code"]: 1.0,
        size_cfg["box_code"]: 1.0,
    }

    for ing_code, base_qty in flavor_cfg["ingredients_base"].items():
        qty = round(base_qty * scale, 1)
        bom[ing_code] = round(bom.get(ing_code, 0.0) + qty, 1)

    for addon_code in addon_list:
        for ing_code, qty in ADDON_RULES[addon_code]["ingredients"].items():
            bom[ing_code] = round(bom.get(ing_code, 0.0) + float(qty), 1)

    return bom


def check_allergy_conflict(flavor_code: str, allergies: str = "") -> str | None:
    """检测顾客忌口/过敏原是否与所选口味存在高危冲突。"""
    if not allergies:
        return None
    flavor_cfg = FLAVOR_RULES.get(flavor_code, {})
    if flavor_cfg.get("contains_nuts") and any(kw in allergies for kw in NUT_ALLERGY_KEYWORDS):
        return f"高危过敏冲突：所选口味「{flavor_cfg['name']}」含坚果成分，但备注包含「{allergies}」，请立即联系顾客更换口味！"
    if flavor_code == "mango_sago" and "芒果" in allergies:
        return f"高危忌口冲突：所选口味「{flavor_cfg['name']}」含鲜芒果丁，但备注包含「{allergies}」，请更换口味！"
    if flavor_code in ("strawberry_mochi", "pistachio_berry") and "草莓" in allergies:
        return f"高危忌口冲突：所选口味「{flavor_cfg['name']}」含新鲜草莓，但备注包含「{allergies}」，请更换口味！"
    if flavor_code == "matcha_chestnut" and ("抹茶" in allergies or "茶" in allergies or "栗子" in allergies):
        return f"高危忌口冲突：所选口味「{flavor_cfg['name']}」含抹茶/板栗，但备注包含「{allergies}」，请更换口味！"
    return None


def calculate_quote(
    size_inch: int,
    flavor_code: str,
    addons: list[str] | None = None,
    delivery_type: str = "pickup",
    allergies: str = "",
) -> dict[str, Any]:
    """根据标准价目表精确计算报价、定金、产能点数与耗材 BOM。"""
    if size_inch not in SIZE_RULES:
        raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
    if flavor_code not in FLAVOR_RULES:
        raise ValueError(f"不支持的口味编码：{flavor_code}")
    if delivery_type not in DELIVERY_RULES:
        raise ValueError(f"不支持的交付方式：{delivery_type}，可选：pickup / campus_delivery")

    addon_list = list(dict.fromkeys(addons or []))
    for code in addon_list:
        if code not in ADDON_RULES:
            raise ValueError(f"不支持的加料编码：{code}")

    size_cfg = SIZE_RULES[size_inch]
    flavor_cfg = FLAVOR_RULES[flavor_code]
    delivery_cfg = DELIVERY_RULES[delivery_type]

    addon_items = [
        {"code": c, "name": ADDON_RULES[c]["name"], "price": ADDON_RULES[c]["price"]}
        for c in addon_list
    ]
    addons_total = round(sum(item["price"] for item in addon_items), 2)
    total_price = round(
        size_cfg["base_price"] + flavor_cfg["extra_price"] + addons_total + delivery_cfg["fee"],
        2,
    )
    deposit_required = float(math.floor(total_price * DEPOSIT_RATE))
    balance_due = round(total_price - deposit_required, 2)
    bom = calculate_recipe_bom(size_inch, flavor_code, addon_list)
    conflict = check_allergy_conflict(flavor_code, allergies)

    return {
        "size_inch": size_inch,
        "size_label": size_cfg["label"],
        "flavor_code": flavor_code,
        "flavor_name": flavor_cfg["name"],
        "delivery_type": delivery_type,
        "delivery_name": delivery_cfg["name"],
        "breakdown": {
            "base_price": size_cfg["base_price"],
            "flavor_extra": flavor_cfg["extra_price"],
            "addons": addon_items,
            "addons_total": addons_total,
            "delivery_fee": delivery_cfg["fee"],
        },
        "total_price": total_price,
        "deposit_required": deposit_required,
        "balance_due": balance_due,
        "capacity_cost": size_cfg["capacity_cost"],
        "bom_ingredients": bom,
        "allergy_conflict_warning": conflict,
    }


def check_daily_capacity(
    delivery_date: str,
    size_inch: int | None = None,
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
        load_label = "已满载（暂停接单）"
    elif usage_ratio >= 0.8:
        load_level = "tight"
        load_label = "档期紧张（即将满载）"
    else:
        load_level = "available"
        load_label = "档期充足"

    result: dict[str, Any] = {
        "date": delivery_date,
        "order_count": len(rows),
        "used_points": used_points,
        "max_points": max_points,
        "remaining_points": remaining_points,
        "usage_ratio": usage_ratio,
        "load_level": load_level,
        "load_label": load_label,
        "note": cap_note,
        "slot_counts": slot_counts,
    }

    if size_inch is not None:
        if size_inch not in SIZE_RULES:
            raise ValueError(f"不支持的尺寸：{size_inch} 寸，可选：4 / 6 / 8")
        needed = SIZE_RULES[size_inch]["capacity_cost"]
        can_accept = (used_points + needed) <= max_points + 1e-9
        result["requested_size_inch"] = size_inch
        result["requested_capacity_cost"] = needed
        result["can_accept"] = can_accept
        result["reason"] = (
            f"可以接单：下单后产能为 {round(used_points + needed, 2)}/{max_points} 点。"
            if can_accept
            else f"防爆单拦截：{delivery_date} 仅剩 {remaining_points} 产能点，无法承接 {size_inch} 寸蛋糕（需 {needed} 点），建议改约其他日期或改选更小尺寸。"
        )

    return result


def get_calendar_capacity(
    start_date: str | None = None,
    days: int = 7,
    db_path: Path | str | None = None,
) -> list[dict[str, Any]]:
    """返回连续多日的档期产能余量，供顾客点单日历与商家排期视图展示。"""
    base = _validate_date_str(start_date) if start_date else date.today()
    days = max(1, min(days, 30))
    return [
        check_daily_capacity((base + timedelta(days=offset)).isoformat(), db_path=db_path)
        for offset in range(days)
    ]


def _get_ingredient_map(conn) -> dict[str, dict[str, Any]]:
    rows = conn.execute("SELECT * FROM ingredients ORDER BY code").fetchall()
    return {r["code"]: dict(r) for r in rows}


def _aggregate_pending_bom(conn, start_date: str | None = None, end_date: str | None = None) -> tuple[dict[str, float], list[dict]]:
    """汇总指定日期区间内所有待备料（尚未扣减库存）有效订单的原料总需求。"""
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
        bom = calculate_recipe_bom(order_dict["size_inch"], order_dict["flavor_code"], addons)
        order_dict["addons"] = addons
        order_dict["bom"] = bom
        orders_list.append(order_dict)
        for ing_code, qty in bom.items():
            totals[ing_code] = round(totals.get(ing_code, 0.0) + qty, 1)
    return totals, orders_list


def check_capacity_and_stock(
    delivery_date: str,
    size_inch: int,
    flavor_code: str,
    addons: list[str] | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """同时核查指定日期是否爆单，以及叠加本单后是否存在原料库存缺口。"""
    cap = check_daily_capacity(delivery_date, size_inch=size_inch, db_path=db_path)
    new_bom = calculate_recipe_bom(size_inch, flavor_code, addons)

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
    d["addons"] = addons
    d["addon_names"] = [ADDON_RULES[a]["name"] for a in addons if a in ADDON_RULES]
    d["size_label"] = SIZE_RULES.get(d["size_inch"], {}).get("label", f"{d['size_inch']}寸")
    frosting_code = d.get("frosting_color") or "ivory"
    d["frosting_color"] = frosting_code
    frosting_cfg = FROSTING_COLORS.get(frosting_code, FROSTING_COLORS["ivory"])
    d["frosting_color_name"] = frosting_cfg["name"]
    d["frosting_hex"] = frosting_cfg["hex_side"]
    d["delivery_type_name"] = DELIVERY_RULES.get(d["delivery_type"], {}).get("name", d["delivery_type"])
    status_info = ORDER_STATUS_MAP.get(d["status"], {"label": d["status"], "desc": ""})
    d["status_label"] = status_info["label"]
    d["status_desc"] = status_info["desc"]
    d["has_allergy_alert"] = bool(d.get("has_allergy_alert"))
    d["stock_deducted"] = bool(d.get("stock_deducted"))
    d["bom"] = calculate_recipe_bom(d["size_inch"], d["flavor_code"], addons)
    if events is not None:
        d["events"] = events
    return d


def create_order(
    customer_name: str,
    delivery_date: str,
    delivery_slot: str,
    size_inch: int,
    flavor_code: str,
    delivery_type: str = "pickup",
    delivery_address: str = "",
    addons: list[str] | None = None,
    frosting_color: str = "ivory",
    card_text: str = "",
    allergies: str = "",
    customer_phone_tail: str = "0000",
    source: str = "web_customer",
    notes: str = "",
    deposit_paid: float | None = None,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """创建定制蛋糕预定单：执行防爆单拦截、精准算价、过敏检测并写入首条进度时间轴。"""
    customer_name = customer_name.strip()
    if not customer_name:
        raise ValueError("请填写顾客昵称或称呼")
    if delivery_slot not in DELIVERY_SLOTS:
        raise ValueError(f"无效交付时段：{delivery_slot}，可选：{' / '.join(DELIVERY_SLOTS)}")

    delivery_address = delivery_address.strip()
    if delivery_type == "campus_delivery" and not delivery_address:
        raise ValueError("选择校门口冷链配送时，请填写配送地点（如：西门保安亭）")

    phone_digits = "".join(ch for ch in str(customer_phone_tail) if ch.isdigit())
    phone_tail = phone_digits[-4:] if len(phone_digits) >= 4 else (phone_digits.zfill(4) if phone_digits else "0000")

    # 1. 防爆单产能硬拦截
    cap = check_daily_capacity(delivery_date, size_inch=size_inch, db_path=db_path)
    if not cap["can_accept"]:
        raise ValueError(cap["reason"])

    # 2. 精确算价与过敏安全检测
    quote = calculate_quote(size_inch, flavor_code, addons, delivery_type, allergies=allergies)
    if quote["allergy_conflict_warning"]:
        raise ValueError(quote["allergy_conflict_warning"])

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
                size_inch, flavor_code, flavor_name, frosting_color, addons_json,
                card_text, allergies, has_allergy_alert,
                capacity_cost, total_price, deposit_paid,
                status, stock_deducted, notes, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'accepted', 0, ?, ?, ?)
            """,
            (
                order_id,
                customer_name,
                phone_tail,
                source,
                delivery_date,
                delivery_slot,
                delivery_type,
                delivery_address,
                size_inch,
                flavor_code,
                quote["flavor_name"],
                frosting_key,
                json.dumps(addon_list, ensure_ascii=False),
                card_text.strip(),
                allergies_clean,
                has_alert,
                quote["capacity_cost"],
                quote["total_price"],
                deposit,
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
    # 附带最新一次该日后库存预警提示，方便下单后立即提醒店主
    stock_report = get_inventory_and_shortage_report(
        target_date=delivery_date, days_ahead=1, db_path=db_path
    )
    order_detail["restock_alerts_count"] = stock_report["critical_count"]
    return order_detail


def get_order_detail(order_id: str, db_path: Path | str | None = None) -> dict[str, Any]:
    """获取单笔订单完整详情及淘宝快递式进度时间轴。"""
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
    """裁剪商家内部字段，确保顾客端查单仅暴露本人可见的进度与定制信息。"""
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
        "flavor_code",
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
    """按日期、状态、关键词或忌口筛选订单列表。"""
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
        sql += " AND (id LIKE ? OR customer_name LIKE ? OR customer_phone_tail LIKE ? OR card_text LIKE ? OR allergies LIKE ?)"
        params.extend([q, q, q, q, q])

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
        # 首次进入备料或制作阶段 -> 按 BOM 自动扣减冰箱库存
        if new_status in STOCK_DEDUCTED_STATUSES and stock_deducted == 0:
            addons = json.loads(row["addons_json"] or "[]")
            bom = calculate_recipe_bom(row["size_inch"], row["flavor_code"], addons)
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
    """为指定订单绑定最终成品拍照打卡图，并在进度时间轴追加打卡记录。"""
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
    """为指定原料执行采购入库（或负向盘点修正），并落盘库存流水。"""
    if add_qty == 0:
        raise ValueError("入库/调整数量不能为 0")

    init_db(db_path)
    ts = now_str()
    with db_session(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM ingredients WHERE code = ?", (ingredient_code,)
        ).fetchone()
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
        updated = conn.execute(
            "SELECT * FROM ingredients WHERE code = ?", (ingredient_code,)
        ).fetchone()

    return dict(updated)


def get_inventory_and_shortage_report(
    target_date: str | None = None,
    days_ahead: int = 2,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """核心 BOM 缺口盘点引擎：对比冰箱实时库存与未来待做订单耗材，精确输出补货采购清单。"""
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

        # 建议补货量：优先补足缺口 + 保持安全库存（按合理最小采购单位取整）
        if shortage > 0:
            raw_buy = shortage + safety
            status = "critical"
            status_label = "急需补货（硬缺口）"
            critical_count += 1
        elif after_orders < safety:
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

    # 急需补货排在最前
    severity_rank = {"critical": 0, "low": 1, "ok": 2}
    items.sort(key=lambda x: (severity_rank[x["status"]], -x["shortage_qty"], x["code"]))
    purchase_list.sort(key=lambda x: (severity_rank[x["status"]], -x["shortage_qty"]))

    return {
        "window_start": start_str,
        "window_end": end_str,
        "pending_orders_count": len(pending_orders),
        "critical_count": critical_count,
        "low_count": low_count,
        "estimated_purchase_cost": estimated_total_cost,
        "purchase_list": purchase_list,
        "ingredients": items,
        "recent_logs": recent_logs,
    }


def get_ops_and_restock_brief(
    target_date: str | None = None,
    days_ahead: int = 2,
    db_path: Path | str | None = None,
) -> dict[str, Any]:
    """生成指定日期（默认明天）的经营排程、高危忌口清单与原料补货简报。"""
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
    """为商家工作台顶部卡片提供聚合指标（今日进度、明日排单、高危忌口数、缺料预警数、近30天营收）。"""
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
