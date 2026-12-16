"""焙单助手（BakeDesk）全局配置、标准价目表与原料 BOM 配方规则。

所有确定性价格、产能点数与耗材用量均在此集中配置，确保零算术幻觉。
"""

from __future__ import annotations

import os
from pathlib import Path

# 项目根目录与数据库路径（支持通过环境变量覆盖，便于单元测试与多环境部署）
PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
DEFAULT_DB_PATH = Path(os.environ.get("BAKEDESK_DB_PATH", str(DATA_DIR / "bakedesk.db")))

# 默认每日最大产能点数（私房一人日均极限约 5 个标准 6 寸蛋糕）
DEFAULT_DAILY_MAX_CAPACITY = 5.0

# 尺寸基础价、产能占用与包装规格
SIZE_RULES: dict[int, dict] = {
    4: {
        "label": "4寸迷你（1-2人）",
        "base_price": 88.0,
        "capacity_cost": 0.5,
        "cream_g": 160,
        "sponge_code": "sponge_4",
        "box_code": "box_4",
        "fruit_scale": 0.6,
    },
    6: {
        "label": "6寸经典（3-5人）",
        "base_price": 158.0,
        "capacity_cost": 1.0,
        "cream_g": 280,
        "sponge_code": "sponge_6",
        "box_code": "box_6",
        "fruit_scale": 1.0,
    },
    8: {
        "label": "8寸派对（6-10人）",
        "base_price": 238.0,
        "capacity_cost": 1.5,
        "cream_g": 420,
        "sponge_code": "sponge_8",
        "box_code": "box_8",
        "fruit_scale": 1.5,
    },
}

# 口味夹心价目与基础原料消耗（以 6 寸为 1.0 基准，按 fruit_scale 自动缩放）
FLAVOR_RULES: dict[str, dict] = {
    "strawberry_cream": {
        "name": "鲜草莓奶油",
        "extra_price": 15.0,
        "desc": "当季红颜草莓夹心 + 动物淡奶油",
        "ingredients_base": {"strawberry": 180},
    },
    "strawberry_taro": {
        "name": "草莓芋泥啵啵",
        "extra_price": 22.0,
        "desc": "手作荔浦芋泥 + 新鲜草莓双拼夹心",
        "ingredients_base": {"strawberry": 120, "taro_paste": 150},
    },
    "mango_pomelo": {
        "name": "杨枝甘露芒果",
        "extra_price": 18.0,
        "desc": "大台农芒果丁 + 奶香奶油",
        "ingredients_base": {"mango": 180},
    },
    "oreo_sea_salt": {
        "name": "海盐奥利奥脆脆",
        "extra_price": 12.0,
        "desc": "咸甜奥利奥饼干碎 + 轻盈奶油",
        "ingredients_base": {"oreo_crumb": 100},
    },
    "pistachio_berry": {
        "name": "开心果树莓（含坚果）",
        "extra_price": 28.0,
        "desc": "意式开心果酱夹心（含坚果成分，过敏慎选）",
        "contains_nuts": True,
        "ingredients_base": {"pistachio_paste": 80, "strawberry": 80},
    },
}

# 可选加料/插件规则
ADDON_RULES: dict[str, dict] = {
    "extra_fruit": {
        "name": "顶部水果加量",
        "price": 18.0,
        "ingredients": {"strawberry": 80},
    },
    "number_candle": {
        "name": "金色数字蜡烛",
        "price": 6.0,
        "ingredients": {"candle_set": 1},
    },
    "crown_topper": {
        "name": "复古珍珠皇冠插件",
        "price": 15.0,
        "ingredients": {"crown_topper": 1},
    },
    "custom_ribbon": {
        "name": "蝴蝶结丝带礼盒包装",
        "price": 10.0,
        "ingredients": {"ribbon_set": 1},
    },
}

# 交付方式与配送费
DELIVERY_RULES: dict[str, dict] = {
    "pickup": {"name": "工作室自提", "fee": 0.0},
    "campus_delivery": {"name": "校门口冷链配送", "fee": 8.0},
}

# 交付时段
DELIVERY_SLOTS: list[str] = [
    "上午 10:00-12:00",
    "下午 14:00-17:00",
    "晚上 18:00-20:30",
]

# 定金比例（30%，向下取整到元）
DEPOSIT_RATE = 0.30

# 原料主目录定义（初始安全库存与参考采购单价）
INGREDIENT_CATALOG: list[dict] = [
    {"code": "cream", "name": "动物淡奶油", "unit": "g", "safety_threshold": 500, "unit_cost": 0.045},
    {"code": "strawberry", "name": "新鲜红颜草莓", "unit": "g", "safety_threshold": 300, "unit_cost": 0.06},
    {"code": "mango", "name": "台农鲜芒果", "unit": "g", "safety_threshold": 250, "unit_cost": 0.035},
    {"code": "taro_paste", "name": "手作荔浦芋泥", "unit": "g", "safety_threshold": 250, "unit_cost": 0.03},
    {"code": "oreo_crumb", "name": "奥利奥饼干碎", "unit": "g", "safety_threshold": 150, "unit_cost": 0.04},
    {"code": "pistachio_paste", "name": "意式开心果酱", "unit": "g", "safety_threshold": 120, "unit_cost": 0.16},
    {"code": "sponge_4", "name": "4寸戚风蛋糕胚", "unit": "个", "safety_threshold": 2, "unit_cost": 8.0},
    {"code": "sponge_6", "name": "6寸戚风蛋糕胚", "unit": "个", "safety_threshold": 3, "unit_cost": 14.0},
    {"code": "sponge_8", "name": "8寸戚风蛋糕胚", "unit": "个", "safety_threshold": 2, "unit_cost": 22.0},
    {"code": "box_4", "name": "4寸透明手提盒", "unit": "套", "safety_threshold": 3, "unit_cost": 4.5},
    {"code": "box_6", "name": "6寸透明手提盒", "unit": "套", "safety_threshold": 4, "unit_cost": 6.5},
    {"code": "box_8", "name": "8寸透明手提盒", "unit": "套", "safety_threshold": 2, "unit_cost": 9.0},
    {"code": "candle_set", "name": "金色数字蜡烛", "unit": "套", "safety_threshold": 4, "unit_cost": 1.8},
    {"code": "crown_topper", "name": "珍珠皇冠插件", "unit": "个", "safety_threshold": 3, "unit_cost": 4.0},
    {"code": "ribbon_set", "name": "蝴蝶结礼盒丝带", "unit": "条", "safety_threshold": 4, "unit_cost": 1.5},
]

# 订单状态机（顺序即淘宝快递式进度条节点）
ORDER_STATUS_FLOW: list[dict] = [
    {"code": "accepted", "label": "已接单", "desc": "店主已确认档期与忌口备注，等待备料"},
    {"code": "prepping", "label": "备料中", "desc": "已核对原料并进入烘烤/洗果备料环节"},
    {"code": "making", "label": "裱花制作中", "desc": "正在抹面裱花与手写贺卡装饰"},
    {"code": "ready", "label": "待自提/配送中", "desc": "蛋糕已冷藏打包完成，等待交付"},
    {"code": "completed", "label": "已送达完成", "desc": "蛋糕已顺利签收，祝生日快乐"},
]

ORDER_STATUS_MAP: dict[str, dict] = {
    **{item["code"]: item for item in ORDER_STATUS_FLOW},
    "cancelled": {"code": "cancelled", "label": "已取消", "desc": "订单已取消，释放当日产能"},
}

# 进入以下状态时视为已领用原料并扣减实际库存
STOCK_DEDUCTED_STATUSES = {"prepping", "making", "ready", "completed"}
# 计入当日产能占用的有效状态
ACTIVE_CAPACITY_STATUSES = {"accepted", "prepping", "making", "ready", "completed"}
