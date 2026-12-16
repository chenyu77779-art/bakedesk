"""焙单助手（BakeDesk）全局配置、主流网红私房价目表与原料 BOM 配方规则。

参考小红书/抖音校园私房定制蛋糕热门用料，所有价格、产能点数与耗材用量均在此集中配置，
确保 Web 看板与本地 MCP 服务零算术幻觉。
"""

from __future__ import annotations

import os
from pathlib import Path

# 项目根目录与数据库路径（支持通过环境变量覆盖，便于单元测试与多环境部署）
PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
DEFAULT_DB_PATH = Path(os.environ.get("BAKEDESK_DB_PATH", str(DATA_DIR / "bakedesk.db")))

# 默认每日最大产能点数（私房手艺人日均极限约 5 个标准 6 寸定制蛋糕）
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

# 奶油外衣免费调色（韩系 ins 热门色系）
FROSTING_COLORS: dict[str, dict] = {
    "ivory": {"name": "原味象牙白", "hex_top": "#FFFDF9", "hex_side": "#F8EFE4", "stroke": "#EAD9C7"},
    "sakura_pink": {"name": "少女樱花粉", "hex_top": "#FFEBF0", "hex_side": "#FAD2DC", "stroke": "#EEB4C3"},
    "butter_yellow": {"name": "复古鹅蛋黄", "hex_top": "#FFF8DB", "hex_side": "#FBEAA8", "stroke": "#EBD17C"},
    "mint_sage": {"name": "清新鼠尾草绿", "hex_top": "#EAF5EC", "hex_side": "#CFE6D4", "stroke": "#AECFB5"},
    "cocoa_milk": {"name": "焦糖可可奶咖", "hex_top": "#F2E2D4", "hex_side": "#DFC0A8", "stroke": "#C69E81"},
}

# 6 款当下小红书/抖音主流爆款私房定制夹心口味（以 6 寸为 1.0 基准，按 fruit_scale 缩放）
FLAVOR_RULES: dict[str, dict] = {
    "strawberry_mochi": {
        "name": "红颜草莓麻薯",
        "tag": "TOP1 爆款",
        "extra_price": 18.0,
        "desc": "当季红颜草莓 + 手作拉丝白玉麻薯 + 动物淡奶油",
        "ingredients_base": {"strawberry": 180, "mochi": 90},
    },
    "taro_boba": {
        "name": "手捣荔浦芋泥紫米",
        "tag": "低甜绵密",
        "extra_price": 20.0,
        "desc": "鲜蒸荔浦芋泥 + 软糯血糯米 + 淡奶油",
        "ingredients_base": {"taro_paste": 170, "purple_rice": 90},
    },
    "mango_sago": {
        "name": "杨枝甘露爆珠芒果",
        "tag": "清爽不腻",
        "extra_price": 18.0,
        "desc": "大台农鲜芒果丁 + 寒天晶球爆珠 + 轻盈奶油",
        "ingredients_base": {"mango": 180, "crystal_boba": 60},
    },
    "oreo_salted": {
        "name": "海盐奥利奥脆珠",
        "tag": "咸甜人气",
        "extra_price": 15.0,
        "desc": "法国海盐咸奶油 + 奥利奥饼干碎 + 巧克力脆珠",
        "ingredients_base": {"oreo_crumb": 110},
    },
    "pistachio_berry": {
        "name": "意式开心果树莓（含坚果）",
        "tag": "网红顶流",
        "extra_price": 28.0,
        "desc": "意式烘烤开心果酱 + 酸甜树莓果茸（含坚果，过敏慎选）",
        "contains_nuts": True,
        "ingredients_base": {"pistachio_paste": 85, "strawberry": 80},
    },
    "matcha_chestnut": {
        "name": "宇治抹茶栗子奶冻",
        "tag": "秋冬限定",
        "extra_price": 24.0,
        "desc": "五十铃宇治抹茶奶油 + 糖渍板栗仁 + 嫩滑奶冻",
        "ingredients_base": {"matcha_powder": 18, "chestnut": 100},
    },
}

# 主流网红 DIY 颜值配件规则
ADDON_RULES: dict[str, dict] = {
    "extra_fruit": {
        "name": "顶部草莓蓝莓瀑布",
        "price": 18.0,
        "ingredients": {"strawberry": 90},
    },
    "ribbon_bow": {
        "name": "丝绒蝴蝶结飘带装饰",
        "price": 12.0,
        "ingredients": {"ribbon_set": 1},
    },
    "crown_topper": {
        "name": "复古珍珠小皇冠",
        "price": 15.0,
        "ingredients": {"crown_topper": 1},
    },
    "number_candle": {
        "name": "韩系ins金色数字蜡烛",
        "price": 6.0,
        "ingredients": {"candle_set": 1},
    },
    "macaron_ring": {
        "name": "法式马卡龙/珍珠糖围边",
        "price": 16.0,
        "ingredients": {"macaron": 3},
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

# 原料主目录定义（主流私房优质原料、安全库存与参考采购单价）
INGREDIENT_CATALOG: list[dict] = [
    {"code": "cream", "name": "动物淡奶油（蓝风车/铁塔）", "unit": "g", "safety_threshold": 500, "unit_cost": 0.052},
    {"code": "strawberry", "name": "新鲜红颜草莓", "unit": "g", "safety_threshold": 300, "unit_cost": 0.065},
    {"code": "mochi", "name": "手作拉丝白玉麻薯", "unit": "g", "safety_threshold": 180, "unit_cost": 0.032},
    {"code": "taro_paste", "name": "手捣荔浦芋泥", "unit": "g", "safety_threshold": 250, "unit_cost": 0.035},
    {"code": "purple_rice", "name": "软糯血糯米", "unit": "g", "safety_threshold": 150, "unit_cost": 0.025},
    {"code": "mango", "name": "大台农鲜芒果", "unit": "g", "safety_threshold": 250, "unit_cost": 0.038},
    {"code": "crystal_boba", "name": "寒天晶球爆珠", "unit": "g", "safety_threshold": 120, "unit_cost": 0.03},
    {"code": "oreo_crumb", "name": "奥利奥碎与巧克力脆珠", "unit": "g", "safety_threshold": 160, "unit_cost": 0.045},
    {"code": "pistachio_paste", "name": "意式烘烤开心果酱", "unit": "g", "safety_threshold": 120, "unit_cost": 0.18},
    {"code": "matcha_powder", "name": "五十铃宇治抹茶粉", "unit": "g", "safety_threshold": 40, "unit_cost": 0.55},
    {"code": "chestnut", "name": "糖渍板栗仁", "unit": "g", "safety_threshold": 180, "unit_cost": 0.06},
    {"code": "sponge_4", "name": "4寸松软戚风胚", "unit": "个", "safety_threshold": 2, "unit_cost": 8.0},
    {"code": "sponge_6", "name": "6寸松软戚风胚", "unit": "个", "safety_threshold": 3, "unit_cost": 14.0},
    {"code": "sponge_8", "name": "8寸松软戚风胚", "unit": "个", "safety_threshold": 2, "unit_cost": 22.0},
    {"code": "box_4", "name": "4寸高透手提蛋糕盒", "unit": "套", "safety_threshold": 3, "unit_cost": 4.8},
    {"code": "box_6", "name": "6寸高透手提蛋糕盒", "unit": "套", "safety_threshold": 4, "unit_cost": 6.8},
    {"code": "box_8", "name": "8寸高透手提蛋糕盒", "unit": "套", "safety_threshold": 2, "unit_cost": 9.5},
    {"code": "candle_set", "name": "ins金色数字蜡烛", "unit": "套", "safety_threshold": 4, "unit_cost": 2.0},
    {"code": "crown_topper", "name": "复古珍珠小皇冠", "unit": "个", "safety_threshold": 3, "unit_cost": 4.5},
    {"code": "ribbon_set", "name": "丝绒蝴蝶结飘带组", "unit": "套", "safety_threshold": 4, "unit_cost": 2.5},
    {"code": "macaron", "name": "法式马卡龙（装饰用）", "unit": "颗", "safety_threshold": 6, "unit_cost": 2.8},
]

# 订单状态机（顺序即淘宝快递式进度条节点）
ORDER_STATUS_FLOW: list[dict] = [
    {"code": "accepted", "label": "已接单", "desc": "店主已确认档期、色系与忌口备注，等待备料"},
    {"code": "prepping", "label": "备料中", "desc": "已核对原料并进入烤胚、洗果与打发淡奶油环节"},
    {"code": "making", "label": "裱花制作中", "desc": "正在夹心组装、抹面调色与手写贺卡装饰"},
    {"code": "ready", "label": "待自提/配送中", "desc": "蛋糕已定型冷藏并装入高透礼盒，等待交付"},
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
