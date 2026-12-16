"""焙单助手（BakeDesk）本地 stdio MCP 服务。

与 FastAPI Web 看板共用同一份 SQLite 数据库（data/bakedesk.db），
对外提供 4 个职责单一的工具，适配豆包工作 / WorkBuddy 桌面端自定义连接器：
  1. check_capacity_and_stock   - 查当日产能防爆单 + 查原料存货缺口
  2. calculate_cake_quote       - 按标准价目表精准算价 + 过敏冲突校验
  3. manage_cake_order          - 私信口语落单 / 更新制作进度 / 查询订单
  4. get_restock_and_ops_brief  - 汇总 BOM 采购补货清单、高危忌口与每日排程简报
"""

from __future__ import annotations

import json
import sys
from datetime import date, timedelta
from pathlib import Path
from typing import Any

# 确保无论从哪个工作目录由宿主拉起，都能正确导入项目 backend 模块
PROJECT_ROOT = Path(__file__).resolve().parent.parent
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

try:
    from mcp.server.mcpserver import MCPServer as _MCPServerBase
except ImportError:  # 兼容 mcp 1.x 环境
    from mcp.server.fastmcp import FastMCP as _MCPServerBase  # type: ignore

from backend.config import ADDON_RULES, DELIVERY_SLOTS, FLAVOR_RULES, FROSTING_COLORS
from backend.db import init_db
from backend.seed_data import seed_demo_data
from backend.service import (
    calculate_quote,
    check_capacity_and_stock as svc_check_capacity_and_stock,
    create_order,
    get_ops_and_restock_brief,
    list_orders,
    update_order_status,
)

# 智能体自然语言别名容错映射（提升豆包工作 / WorkBuddy 解析口语调用时的命中率）
FLAVOR_ALIAS_MAP: dict[str, str] = {
    "strawberry_mochi": "strawberry_mochi",
    "红颜草莓麻薯": "strawberry_mochi",
    "草莓麻薯": "strawberry_mochi",
    "草莓奶油": "strawberry_mochi",
    "草莓": "strawberry_mochi",
    "taro_boba": "taro_boba",
    "手捣荔浦芋泥紫米": "taro_boba",
    "荔浦芋泥": "taro_boba",
    "芋泥紫米": "taro_boba",
    "芋泥": "taro_boba",
    "mango_sago": "mango_sago",
    "杨枝甘露爆珠芒果": "mango_sago",
    "杨枝甘露": "mango_sago",
    "芒果": "mango_sago",
    "oreo_salted": "oreo_salted",
    "海盐奥利奥脆珠": "oreo_salted",
    "奥利奥": "oreo_salted",
    "海盐奥利奥": "oreo_salted",
    "pistachio_berry": "pistachio_berry",
    "意式开心果树莓": "pistachio_berry",
    "开心果树莓": "pistachio_berry",
    "开心果": "pistachio_berry",
    "matcha_chestnut": "matcha_chestnut",
    "宇治抹茶栗子奶冻": "matcha_chestnut",
    "抹茶栗子": "matcha_chestnut",
    "抹茶": "matcha_chestnut",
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
    "原味象牙白": "ivory",
    "白色": "ivory",
    "奶白": "ivory",
    "sakura_pink": "sakura_pink",
    "少女樱花粉": "sakura_pink",
    "粉色": "sakura_pink",
    "樱花粉": "sakura_pink",
    "butter_yellow": "butter_yellow",
    "复古鹅蛋黄": "butter_yellow",
    "鹅蛋黄": "butter_yellow",
    "黄色": "butter_yellow",
    "mint_sage": "mint_sage",
    "清新鼠尾草绿": "mint_sage",
    "浅绿": "mint_sage",
    "绿色": "mint_sage",
    "cocoa_milk": "cocoa_milk",
    "焦糖可可奶咖": "cocoa_milk",
    "奶咖": "cocoa_milk",
    "棕色": "cocoa_milk",
}

SLOT_ALIAS_MAP: dict[str, str] = {
    "上午": DELIVERY_SLOTS[0],
    "早上": DELIVERY_SLOTS[0],
    "下午": DELIVERY_SLOTS[1],
    "晚上": DELIVERY_SLOTS[2],
    "傍晚": DELIVERY_SLOTS[2],
}


def _normalize_flavor(raw: str) -> str:
    key = raw.strip()
    if key in FLAVOR_RULES:
        return key
    if key in FLAVOR_ALIAS_MAP:
        return FLAVOR_ALIAS_MAP[key]
    for alias, code in FLAVOR_ALIAS_MAP.items():
        if alias in key:
            return code
    return key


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
    if key in ("campus_delivery", "delivery") or any(w in key for w in ("配送", "送", "外卖", "校门")):
        return "campus_delivery"
    return "pickup"


def _ensure_ready_db() -> None:
    init_db()
    if not list_orders(limit=1):
        seed_demo_data(reset=True)


def _to_json(data: Any) -> str:
    return json.dumps(data, ensure_ascii=False, indent=2)


mcp = _MCPServerBase(
    name="bakedesk",
    instructions=(
        "你是校园私房定制蛋糕店「焙单助手 BakeDesk」的智能排单与备料管家。"
        "当用户发来抖音/小红书/微信私信里的定制口语时，请严格按顺序调用工具："
        "1) 先调用 check_capacity_and_stock 核查档期是否会爆单及冰箱原料是否充足；"
        "2) 再调用 calculate_cake_quote 获取代码精确报价、定金及过敏冲突检查（绝不自行心算价格）；"
        "3) 确认可接单且无过敏冲突后，调用 manage_cake_order(action='create') 落单写入共享数据库；"
        "4) 当店主推进进度或询问明天买什么原料时，分别调用 manage_cake_order(action='update_status') 或 get_restock_and_ops_brief。"
    ),
)


@mcp.tool(
    name="check_capacity_and_stock",
    description=(
        "核查指定日期是否还有足够产能接单（防爆单），并叠加本单配方 BOM 核对冰箱现有原料存货是否够用。"
        "可选尺寸：4 / 6 / 8 寸；口味支持编码或中文（红颜草莓麻薯/手捣荔浦芋泥紫米/杨枝甘露爆珠芒果/海盐奥利奥脆珠/意式开心果树莓/宇治抹茶栗子奶冻）。"
    ),
)
def tool_check_capacity_and_stock(
    delivery_date: str,
    size_inch: int = 6,
    flavor_code: str = "strawberry_mochi",
    addons: list[str] | None = None,
) -> str:
    """检查档期防爆单与原料存货充足度。"""
    _ensure_ready_db()
    try:
        res = svc_check_capacity_and_stock(
            delivery_date=delivery_date.strip(),
            size_inch=int(size_inch),
            flavor_code=_normalize_flavor(flavor_code),
            addons=_normalize_addons(addons),
        )
        return _to_json({"ok": True, **res})
    except Exception as exc:
        return _to_json({"ok": False, "error": str(exc)})


@mcp.tool(
    name="calculate_cake_quote",
    description=(
        "根据标准价目表精准计算定制蛋糕总价、30%定金、尾款与耗材 BOM，并自动校验高危过敏冲突。"
        "交付方式 delivery_type 支持 pickup（工作室自提）或 campus_delivery（校门口冷链配送+8元）。"
    ),
)
def tool_calculate_cake_quote(
    size_inch: int = 6,
    flavor_code: str = "strawberry_mochi",
    addons: list[str] | None = None,
    delivery_type: str = "pickup",
    allergies: str = "",
) -> str:
    """精准算价与过敏冲突拦截校验。"""
    _ensure_ready_db()
    try:
        res = calculate_quote(
            size_inch=int(size_inch),
            flavor_code=_normalize_flavor(flavor_code),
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
        "action='create'：从私信口语落单（强制防爆单与过敏校验，写入 source='mcp_dm'）；"
        "action='update_status'：更新订单进度（accepted/prepping/making/ready/completed/cancelled），首次进入 prepping 自动扣减库存，并同步顾客端快递进度条；"
        "action='query'：按单号、顾客称呼、日期或状态查询订单。"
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
    flavor_code: str = "strawberry_mochi",
    frosting_color: str = "ivory",
    addons: list[str] | None = None,
    card_text: str = "",
    allergies: str = "",
    notes: str = "",
    new_status: str = "",
    status_note: str = "",
) -> str:
    """创建定制单、推进订单状态或查询台账。"""
    _ensure_ready_db()
    act = (action or "").strip().lower()
    try:
        if act == "create":
            d_str = delivery_date.strip() or (date.today() + timedelta(days=1)).isoformat()
            dtype = _normalize_delivery_type(delivery_type)
            created = create_order(
                customer_name=customer_name or "私信顾客",
                customer_phone_tail=customer_phone_tail or "0000",
                delivery_date=d_str,
                delivery_slot=_normalize_slot(delivery_slot),
                delivery_type=dtype,
                delivery_address=delivery_address or ("西门保安亭" if dtype == "campus_delivery" else ""),
                size_inch=int(size_inch),
                flavor_code=_normalize_flavor(flavor_code),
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
                    "message": f"已成功落单 {created['id']}，刷新网页看板与顾客进度页即可实时查看！",
                    "order": created,
                }
            )

        if act == "update_status":
            target_id = order_id.strip()
            # 支持店主只说顾客名字（如“把小鹿那单改成制作中”）自动匹配最近活跃订单
            if not target_id and customer_name.strip():
                matched = list_orders(query=customer_name.strip(), limit=5)
                active = [o for o in matched if o["status"] not in ("completed", "cancelled")]
                pick = active[0] if active else (matched[0] if matched else None)
                if not pick:
                    return _to_json({"ok": False, "error": f"未找到与「{customer_name}」相关的订单"})
                target_id = pick["id"]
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

        if act == "query":
            q = order_id.strip() or customer_name.strip() or None
            orders = list_orders(
                delivery_date=delivery_date.strip() or None,
                status=new_status.strip() or None,
                query=q,
                limit=20,
            )
            return _to_json({"ok": True, "action": "query", "count": len(orders), "orders": orders})

        return _to_json({"ok": False, "error": f"未知 action：{action}，可选：create / update_status / query"})
    except Exception as exc:
        return _to_json({"ok": False, "error": str(exc)})


@mcp.tool(
    name="get_restock_and_ops_brief",
    description=(
        "扫描指定日期（默认明天）及未来 days_ahead 天内的待制作订单，按配方 BOM 精确核算冰箱原料缺口，"
        "输出可直接采购的补货清单（含克数/个数与预计采购费用）、高危忌口红名单与分时段制作排程简报。"
    ),
)
def tool_get_restock_and_ops_brief(
    target_date: str = "",
    days_ahead: int = 2,
) -> str:
    """输出原料补货采购清单、高危忌口与每日制作排程简报。"""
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
