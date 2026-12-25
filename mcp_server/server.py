"""焙单助手（BakeDesk Atelier）本地 stdio MCP 服务。

与 FastAPI Web 看板共用同一份 SQLite 数据库（data/bakedesk.db），
支持 4 款现烤戚风胚 + 16 款双层自由搭配夹心（含中文别名容错）+ 6 款热门特调预设。
"""

from __future__ import annotations

import json
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any

PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

try:
    from mcp.server.mcpserver import MCPServer as _MCPServerBase
except ImportError:
    from mcp.server.fastmcp import FastMCP as _MCPServerBase  # type: ignore

from backend.config import (
    ADDON_RULES,
    DELIVERY_SLOTS,
    FILLING_RULES,
    FROSTING_COLORS,
    PRESET_COMBO_MAP,
    SPONGE_RULES,
)
from backend.db import init_db
from backend.seed_data import seed_demo_data
from backend.service import (
    calculate_quote,
    check_capacity_and_stock as svc_check_capacity_and_stock,
    confirm_order_balance,
    confirm_order_deposit,
    create_order,
    get_ops_and_restock_brief,
    list_orders,
    update_order_status,
)

SPONGE_ALIAS_MAP: dict[str, str] = {
    "original": "original",
    "原味": "original",
    "日式原味": "original",
    "jasmine_tea": "jasmine_tea",
    "茉莉": "jasmine_tea",
    "伯爵": "jasmine_tea",
    "红茶": "jasmine_tea",
    "茶香": "jasmine_tea",
    "pandan": "pandan",
    "斑斓": "pandan",
    "班兰": "pandan",
    "cocoa": "cocoa",
    "可可": "cocoa",
    "巧克力": "cocoa",
}

FILLING_ALIAS_MAP: dict[str, str] = {
    "strawberry": "strawberry",
    "草莓": "strawberry",
    "红颜草莓": "strawberry",
    "mango": "mango",
    "芒果": "mango",
    "green_grape": "green_grape",
    "青提": "green_grape",
    "晴王": "green_grape",
    "white_peach": "white_peach",
    "白桃": "white_peach",
    "乌龙": "white_peach",
    "黄桃": "white_peach",
    "blueberry_jam": "blueberry_jam",
    "蓝莓": "blueberry_jam",
    "蓝莓酱": "blueberry_jam",
    "durian": "durian",
    "榴莲": "durian",
    "taro_paste": "taro_paste",
    "芋泥": "taro_paste",
    "荔浦芋泥": "taro_paste",
    "creme_brulee": "creme_brulee",
    "烤布蕾": "creme_brulee",
    "布蕾": "creme_brulee",
    "matcha_ganache": "matcha_ganache",
    "抹茶": "matcha_ganache",
    "小山园": "matcha_ganache",
    "抹茶流心": "matcha_ganache",
    "pistachio_cream": "pistachio_cream",
    "开心果": "pistachio_cream",
    "开心果酱": "pistachio_cream",
    "sea_salt_caramel": "sea_salt_caramel",
    "焦糖": "sea_salt_caramel",
    "太妃": "sea_salt_caramel",
    "海盐焦糖": "sea_salt_caramel",
    "pull_mochi": "pull_mochi",
    "麻薯": "pull_mochi",
    "白玉麻薯": "pull_mochi",
    "salted_yolk_floss": "salted_yolk_floss",
    "咸蛋黄": "salted_yolk_floss",
    "肉松": "salted_yolk_floss",
    "oreo_valrhona": "oreo_valrhona",
    "奥利奥": "oreo_valrhona",
    "脆珠": "oreo_valrhona",
    "hazelnut_crunch": "hazelnut_crunch",
    "榛子": "hazelnut_crunch",
    "榛子薄脆": "hazelnut_crunch",
    "法芙娜榛子": "hazelnut_crunch",
    "grape_boba": "grape_boba",
    "葡萄脆啵啵": "grape_boba",
    "脆啵啵": "grape_boba",
    "波波": "grape_boba",
}

ADDON_ALIAS_MAP: dict[str, str] = {
    "extra_fruit": "extra_fruit",
    "水果加量": "extra_fruit",
    "顶部水果": "extra_fruit",
    "草莓蓝莓瀑布": "extra_fruit",
    "ribbon_bow": "ribbon_bow",
    "丝绒蝴蝶结": "ribbon_bow",
    "蝴蝶结": "ribbon_bow",
    "丝带": "ribbon_bow",
    "crown_topper": "crown_topper",
    "珍珠皇冠": "crown_topper",
    "皇冠": "crown_topper",
    "number_candle": "number_candle",
    "数字蜡烛": "number_candle",
    "蜡烛": "number_candle",
    "macaron_ring": "macaron_ring",
    "马卡龙": "macaron_ring",
    "马卡龙围边": "macaron_ring",
}

FROSTING_ALIAS_MAP: dict[str, str] = {
    "ivory": "ivory",
    "象牙白": "ivory",
    "白色": "ivory",
    "奶白": "ivory",
    "sakura_pink": "sakura_pink",
    "樱花粉": "sakura_pink",
    "粉色": "sakura_pink",
    "butter_yellow": "butter_yellow",
    "鹅蛋黄": "butter_yellow",
    "黄色": "butter_yellow",
    "mint_sage": "mint_sage",
    "鼠尾草绿": "mint_sage",
    "浅绿": "mint_sage",
    "cocoa_milk": "cocoa_milk",
    "奶咖": "cocoa_milk",
    "可可色": "cocoa_milk",
}

SLOT_ALIAS_MAP: dict[str, str] = {
    "上午": DELIVERY_SLOTS[0],
    "早上": DELIVERY_SLOTS[0],
    "下午": DELIVERY_SLOTS[1],
    "晚上": DELIVERY_SLOTS[2],
    "傍晚": DELIVERY_SLOTS[2],
}


def _normalize_sponge(raw: str) -> str:
    key = (raw or "original").strip()
    if key in SPONGE_RULES:
        return key
    for alias, code in SPONGE_ALIAS_MAP.items():
        if alias in key:
            return code
    return "original"


def _normalize_fillings(raw_list: list[str] | None, preset_code: str | None = None) -> list[str]:
    if not raw_list and preset_code and preset_code in PRESET_COMBO_MAP:
        return list(PRESET_COMBO_MAP[preset_code]["fillings"])
    result: list[str] = []
    for raw in raw_list or []:
        key = str(raw).strip()
        if not key:
            continue
        if key in FILLING_RULES:
            result.append(key)
        elif key in FILLING_ALIAS_MAP:
            result.append(FILLING_ALIAS_MAP[key])
        else:
            # 优先长别名匹配（避免“奥利奥碎+法芙娜脆豆”被短词误匹配）
            matched = next(
                (code for alias, code in sorted(FILLING_ALIAS_MAP.items(), key=lambda kv: -len(kv[0])) if alias in key),
                None,
            )
            result.append(matched or key)
    return result or ["strawberry", "taro_paste"]


def _normalize_addons(addons: list[str] | None) -> list[str]:
    result: list[str] = []
    for raw in addons or []:
        key = str(raw).strip()
        if not key:
            continue
        if key in ADDON_RULES:
            result.append(key)
        elif key in ADDON_ALIAS_MAP:
            result.append(ADDON_ALIAS_MAP[key])
        else:
            matched = next((code for alias, code in ADDON_ALIAS_MAP.items() if alias in key), None)
            result.append(matched or key)
    return list(dict.fromkeys(result))


def _normalize_frosting(raw: str) -> str:
    key = (raw or "ivory").strip()
    if key in FROSTING_COLORS:
        return key
    for alias, code in FROSTING_ALIAS_MAP.items():
        if alias in key:
            return code
    return "ivory"


def _normalize_slot(raw: str) -> str:
    key = (raw or "").strip()
    if key in DELIVERY_SLOTS:
        return key
    for alias, full_slot in SLOT_ALIAS_MAP.items():
        if alias in key:
            return full_slot
    return DELIVERY_SLOTS[1]


def _normalize_delivery_type(raw: str) -> str:
    key = (raw or "pickup").strip().lower()
    if key in ("delivery_3km", "delivery_6km", "delivery_far", "pickup"):
        return key
    if "超6" in key or "闪送" in key or "远" in key or "到付" in key:
        return "delivery_far"
    if any(w in key for w in ("6公里", "5公里", "4公里", "3-6", "3~6", "跨区")):
        return "delivery_6km"
    if key in ("campus_delivery", "delivery") or any(w in key for w in ("配送", "送", "外卖", "校门", "3公里")):
        return "delivery_3km"
    return "pickup"


def _normalize_height(raw: str, fillings_count: int = 2) -> str:
    key = (raw or "").strip().lower()
    if key == "tall" or "加高" in key or "三层" in key or "3层" in key or fillings_count >= 3:
        return "tall"
    return "standard"


def _normalize_cream_flavor(raw: str) -> str:
    key = (raw or "classic_milk").strip()
    if "伯爵" in key or "红茶" in key or key == "earl_grey":
        return "earl_grey"
    if "茉莉" in key or "龙井" in key or key == "jasmine_longjing":
        return "jasmine_longjing"
    if "黑巧" in key or "可可" in key or "巧克力" in key or key == "valrhona_cocoa":
        return "valrhona_cocoa"
    if "开心果" in key or key == "pistachio_cream_base":
        return "pistachio_cream_base"
    return "classic_milk"


def _normalize_sweetness(raw: str) -> str:
    key = (raw or "less_50").strip()
    if "3分" in key or "微糖" in key or "控糖" in key or key == "light_30":
        return "light_30"
    if "标准" in key or key == "standard":
        return "standard"
    return "less_50"


def _ensure_ready_db() -> None:
    init_db()
    if not list_orders(limit=1):
        seed_demo_data(reset=True)


def _find_active_order_id(customer_name: str) -> tuple[str, dict[str, Any] | None]:
    """按称呼精确查找进行中的订单；不唯一或只是近似时返回候选，由店主确认单号，绝不替店主猜。"""
    name = customer_name.strip()
    active = [
        o
        for o in list_orders(query=name, limit=300)
        if name in o["customer_name"] and o["status"] not in ("completed", "cancelled")
    ]
    exact = [o for o in active if o["customer_name"] == name]
    if len(exact) == 1:
        return exact[0]["id"], None
    candidates = exact or active
    if not candidates:
        return "", {"ok": False, "error": f"没有找到「{name}」进行中的订单，请核对称呼或提供单号"}
    return "", {
        "ok": False,
        "error": f"「{name}」对应 {len(candidates)} 个进行中的订单，请让店主确认后用 order_id 重试，不要自行选择",
        "candidates": [
            {
                "order_id": o["id"],
                "customer_name": o["customer_name"],
                "phone_tail": o["customer_phone_tail"],
                "delivery_date": o["delivery_date"],
                "delivery_slot": o["delivery_slot"],
                "cake": f"{o['size_inch']}寸 {o['flavor_name']}",
                "balance_due": o["balance_due"],
            }
            for o in candidates
        ],
    }


def _to_json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2)


mcp = _MCPServerBase(
    name="bakedesk",
    instructions=(
        "你是校园私房定制蛋糕工作室「焙单助手 BakeDesk Atelier」的智能排单与备料管家。"
        "支持常规双层（2层夹心）与韩式加高三层（Tall Cake，3层夹心）；4款现烤戚风胚（日式原味/茉莉伯爵茶香/鲜榨斑斓/法芙娜黑巧可可）；"
        "16款自由夹心（鲜果：红颜草莓/大台农鲜芒果/晴王无籽青提/白桃乌龙果肉/鲜蓝莓+手作果酱/手剥金枕榴莲；"
        "流心奶冻：低糖荔浦芋泥/香草籽烤布蕾/小山园抹茶流心/意式开心果酱(含坚果)/海盐太妃焦糖奶冻；"
        "脆爽麻薯：拉丝白玉麻薯/咸蛋黄海苔肉松/奥利奥碎+法芙娜脆珠/法芙娜榛子巧克力薄脆(含坚果)/紫葡萄寒天脆啵啵）；"
        "5款100%动物奶油基底口味（经典原味/伯爵红茶/茉莉龙井/法芙娜黑巧/意式开心果）与3档甜度（标准低甜/5分减糖/3分微糖）；"
        "交付区分到店自提免费与同城专送（3公里内免配送费/3-6公里+8元/超6公里闪送实付）。"
        "收到顾客杂乱私信口语时，严格按以下规则编排工具："
        "1) 先调用 check_capacity_and_stock（传入 delivery_date 与 delivery_slot）核查全天及单时段是否爆单、以及叠加本单后的原料缺口；若单时段已满则主动推荐该日其他有空位时段；"
        "2) 再调用 calculate_cake_quote 精准算价与高危过敏冲突校验；若发现过敏冲突（如坚果过敏误选开心果/榛子薄脆），绝不强行落单，立刻拦截并给出零冲突的相似口感替代建议；若返回 allergy_manual_check，必须先提醒店主人工确认；"
        "3) 确认无冲突且地址齐全后，调用 manage_cake_order(action='create') 落单写入共享 SQLite；"
        "4) 推进进度调用 manage_cake_order(action='update_status')；同城专送单推进到 ready（发车配送）前须先收齐 70% 尾款，若店主已收到转账，先调用 manage_cake_order(action='confirm_balance') 核收尾款（或 confirm_deposit 核收定金）再推进状态；"
        "5) 晚间盘点采购与防损耗调用 get_restock_and_ops_brief，重点报出精确克数/个数的采购清单（金额仅作参考估算），并结合返回的 perishable_idle_alerts（近两日零消耗的易腐生鲜余料）为店主生成可直接发小红书/朋友圈的明日特价切块清仓或优先推销话术。"
    ),
)


@mcp.tool(
    name="check_capacity_and_stock",
    description=(
        "核查指定日期及具体交付时段（上午/下午/晚上）是否爆单，并按层高、戚风胚、1-3层自由夹心、奶油口味与配件折算 BOM，核对冰箱存货是否充足。"
    ),
)
def tool_check_capacity_and_stock(
    delivery_date: str,
    size_inch: int = 6,
    cake_height: str = "standard",
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    cream_flavor: str = "classic_milk",
    addons: list[str] | None = None,
    preset_code: str = "",
    delivery_slot: str = "",
) -> str:
    _ensure_ready_db()
    try:
        sp = _normalize_sponge(sponge_code)
        fl = _normalize_fillings(fillings, preset_code or None)
        ht = _normalize_height(cake_height, len(fl))
        norm_slot = _normalize_slot(delivery_slot) if (delivery_slot or "").strip() else None
        res = svc_check_capacity_and_stock(
            delivery_date=delivery_date.strip(),
            size_inch=int(size_inch),
            cake_height=ht,
            sponge_code=sp,
            fillings=fl,
            cream_flavor=_normalize_cream_flavor(cream_flavor),
            addons=_normalize_addons(addons),
            delivery_slot=norm_slot,
        )
        return _to_json({"ok": True, **res})
    except Exception as exc:
        return _to_json({"ok": False, "error": str(exc)})


@mcp.tool(
    name="calculate_cake_quote",
    description=(
        "根据标准价目表精准计算总价、30%定金与耗材 BOM（支持常规双层/韩式加高三层 + 4款戚风胚 + 16款自由夹心按尺寸阶梯加价 + 5款奶油口味 + 配件 + 配送费），并逐层校验高危过敏冲突。"
    ),
)
def tool_calculate_cake_quote(
    size_inch: int = 6,
    cake_height: str = "standard",
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    cream_flavor: str = "classic_milk",
    sweetness: str = "less_50",
    addons: list[str] | None = None,
    delivery_type: str = "pickup",
    allergies: str = "",
    preset_code: str = "",
) -> str:
    _ensure_ready_db()
    try:
        sp = _normalize_sponge(sponge_code)
        fl = _normalize_fillings(fillings, preset_code or None)
        ht = _normalize_height(cake_height, len(fl))
        res = calculate_quote(
            size_inch=int(size_inch),
            cake_height=ht,
            sponge_code=sp,
            fillings=fl,
            cream_flavor=_normalize_cream_flavor(cream_flavor),
            sweetness=_normalize_sweetness(sweetness),
            addons=_normalize_addons(addons),
            delivery_type=_normalize_delivery_type(delivery_type),
            allergies=allergies or "",
        )
        return _to_json({"ok": True, **res})
    except Exception as exc:
        return _to_json({"ok": False, "error": str(exc)})


@mcp.tool(
    name="manage_cake_order",
    description=(
        "统一读写定制蛋糕排单台账（与网页看板实时共用同一 SQLite）。"
        "action='create'：落单写入 source='mcp_dm'（支持 sponge_code 胚体 + fillings 1-3层自由夹心）；"
        "action='update_status'：更新订单进度（accepted/prepping/making/ready/completed/cancelled），首次备料自动扣料；配送单推至 ready 须先核收尾款；"
        "action='confirm_deposit' / 'confirm_balance'：一句话按单号或昵称核收 30% 定金或 70% 尾款（全款结清并解锁发车）；"
        "action='query'：按单号/昵称/日期查询订单。"
    ),
)
def tool_manage_cake_order(
    action: str,
    order_id: str = "",
    customer_name: str = "",
    customer_phone_tail: str = "0000",
    delivery_date: str = "",
    delivery_slot: str = "下午 14:00-17:00",
    delivery_type: str = "pickup",
    delivery_address: str = "",
    size_inch: int = 6,
    cake_height: str = "standard",
    sponge_code: str = "original",
    fillings: list[str] | None = None,
    cream_flavor: str = "classic_milk",
    sweetness: str = "less_50",
    preset_code: str = "",
    frosting_color: str = "ivory",
    addons: list[str] | None = None,
    card_text: str = "",
    allergies: str = "",
    notes: str = "",
    new_status: str = "",
    status_note: str = "",
) -> str:
    _ensure_ready_db()
    act = (action or "").strip().lower()
    try:
        if act == "create":
            d_str = delivery_date.strip() or (date.today() + timedelta(days=1)).isoformat()
            dtype = _normalize_delivery_type(delivery_type)
            sp = _normalize_sponge(sponge_code)
            fl = _normalize_fillings(fillings, preset_code or None)
            ht = _normalize_height(cake_height, len(fl))
            created = create_order(
                customer_name=customer_name or "私信顾客",
                customer_phone_tail=customer_phone_tail or "0000",
                delivery_date=d_str,
                delivery_slot=_normalize_slot(delivery_slot),
                delivery_type=dtype,
                delivery_address=(delivery_address or "").strip(),
                size_inch=int(size_inch),
                cake_height=ht,
                sponge_code=sp,
                fillings=fl,
                cream_flavor=_normalize_cream_flavor(cream_flavor),
                sweetness=_normalize_sweetness(sweetness),
                preset_code=preset_code or None,
                frosting_color=_normalize_frosting(frosting_color),
                addons=_normalize_addons(addons),
                card_text=card_text or "",
                allergies=allergies or "",
                notes=notes or "由 MCP 智能体解析私信录单",
                source="mcp_dm",
            )
            return _to_json(
                {
                    "ok": True,
                    "action": "create",
                    "message": f"已成功落单 {created['id']}（请将此专属单号发给顾客查进度），刷新网页看板实时可见！",
                    "order": created,
                }
            )

        if act == "update_status":
            target_id = order_id.strip()
            if not target_id and customer_name.strip():
                target_id, problem = _find_active_order_id(customer_name)
                if problem:
                    return _to_json(problem)
            if not target_id:
                return _to_json({"ok": False, "error": "更新状态需要提供 order_id 或 customer_name"})

            updated = update_order_status(
                order_id=target_id,
                new_status=new_status.strip(),
                operator="MCP智能体",
                note=status_note or "",
            )
            return _to_json(
                {
                    "ok": True,
                    "action": "update_status",
                    "message": f"订单 {updated['id']}（{updated['customer_name']}）已更新为「{updated['status_label']}」，顾客端进度条已同步！",
                    "order_id": updated["id"],
                    "status": updated["status"],
                    "status_label": updated["status_label"],
                    "deducted_ingredients": updated.get("deducted_ingredients", []),
                }
            )

        if act in ("confirm_deposit", "confirm_balance"):
            target_id = order_id.strip()
            if not target_id and customer_name.strip():
                target_id, problem = _find_active_order_id(customer_name)
                if problem:
                    return _to_json(problem)
            if not target_id:
                return _to_json({"ok": False, "error": "核收款项需要提供 order_id 或 customer_name"})

            if act == "confirm_deposit":
                updated = confirm_order_deposit(target_id, confirmed=True, operator="MCP智能体")
                msg = f"订单 {updated['id']}（{updated['customer_name']}）已核收 30% 定金 ¥{updated['deposit_paid']}，档期已稳妥锁定！"
            else:
                updated = confirm_order_balance(target_id, confirmed=True, operator="MCP智能体")
                msg = f"订单 {updated['id']}（{updated['customer_name']}）已核收 70% 尾款 ¥{updated['balance_due']}（全款 ¥{updated['total_price']} 结清），可立即安排发车交付！"
            return _to_json(
                {
                    "ok": True,
                    "action": act,
                    "message": msg,
                    "order_id": updated["id"],
                    "deposit_confirmed": updated["deposit_confirmed"],
                    "balance_confirmed": updated["balance_confirmed"],
                    "total_price": updated["total_price"],
                }
            )

        if act == "query":
            q = order_id.strip() or customer_name.strip() or None
            orders = list_orders(
                delivery_date=delivery_date.strip() or None,
                status=new_status.strip() or None,
                query=q,
                limit=20,
            )
            return _to_json({"ok": True, "action": "query", "count": len(orders), "orders": orders})

        return _to_json(
            {
                "ok": False,
                "error": f"未知 action：{action}，可选：create / update_status / confirm_deposit / confirm_balance / query",
            }
        )
    except Exception as exc:
        return _to_json({"ok": False, "error": str(exc)})


@mcp.tool(
    name="get_restock_and_ops_brief",
    description=(
        "扫描指定日期（默认明天）及未来 days_ahead 天内的待制作自由混搭订单，按配方 BOM 精确核算冰箱原料缺口（精确克数/个数）"
        "与近两日零消耗的易腐生鲜临期余料（perishable_idle_alerts），同时输出当日分时段制作排程简报。"
    ),
)
def tool_get_restock_and_ops_brief(
    target_date: str = "",
    days_ahead: int = 2,
) -> str:
    _ensure_ready_db()
    try:
        brief = get_ops_and_restock_brief(
            target_date=target_date.strip() or None,
            days_ahead=max(1, min(int(days_ahead), 7)),
        )
        return _to_json({"ok": True, **brief})
    except Exception as exc:
        return _to_json({"ok": False, "error": str(exc)})


if __name__ == "__main__":
    mcp.run(transport="stdio")
