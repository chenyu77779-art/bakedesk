"""焙单助手（BakeDesk Atelier）全局配置：4款现烤风味胚、16款2026热门自由双层夹心与6款零踩雷特调。

融合减糖茶香、开心果/抹茶流心、芋泥拉丝麻薯等当下年轻群体热门私房口味，
全部价格（含按尺寸阶梯加价）、产能点数、过敏原属性与 BOM 原料用量集中定义，零算术幻觉。
"""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = PROJECT_ROOT / "data"
DEFAULT_DB_PATH = Path(os.environ.get("BAKEDESK_DB_PATH", str(DATA_DIR / "bakedesk.db")))

DEFAULT_DAILY_MAX_CAPACITY = 5.0
DEFAULT_SLOT_MAX_CAPACITY = 2.5

# 各交付时段起始小时（用于识别“今日已过/已截单”时段，避免当天临时下过去时段的单）
SLOT_CUTOFF_HOURS: dict[str, int] = {
    "上午 10:00-12:00": 10,
    "下午 14:00-17:00": 14,
    "晚上 18:00-20:30": 18,
}

# 尺寸基础价（曲阜高校周边动物奶油私房亲民定价）、实物参照、产能占用与包装规格
SIZE_RULES: dict[int, dict] = {
    4: {
        "label": "4寸迷你（1-2人）",
        "size_ref": "Ø10cm · 巴掌大小 · 1-2人",
        "base_price": 58.0,
        "capacity_cost": 0.5,
        "cream_g": 160,
        "box_code": "box_4",
        "fruit_scale": 0.65,
    },
    6: {
        "label": "6寸经典（3-5人）",
        "size_ref": "Ø15cm · 约手机长 · 3-5人",
        "base_price": 108.0,
        "capacity_cost": 1.0,
        "cream_g": 280,
        "box_code": "box_6",
        "fruit_scale": 1.0,
    },
    8: {
        "label": "8寸派对（6-10人）",
        "size_ref": "Ø20cm · 约半张A4 · 6-10人",
        "base_price": 168.0,
        "capacity_cost": 1.5,
        "cream_g": 420,
        "box_code": "box_8",
        "fruit_scale": 1.45,
    },
}

# 蛋糕层高设定（常规双层夹心 vs 小红书最火韩式加高三层 Tall Cake）
CAKE_HEIGHT_RULES: dict[str, dict] = {
    "standard": {
        "name": "常规经典（3层胚 · 2层夹心）",
        "short_name": "常规双层",
        "max_fillings": 2,
        "extra_price": 0.0,
        "capacity_extra": 0.0,
        "cream_multiplier": 1.0,
        "desc": "高度约 9–10cm · 经典黄金比例，性价比首选",
    },
    "tall": {
        "name": "韩式加高（4层胚 · 3层夹心）",
        "short_name": "韩式加高3层",
        "max_fillings": 3,
        "extra_price": 18.0,
        "capacity_extra": 0.3,
        "cream_multiplier": 1.28,
        "desc": "高度约 13–15cm · 小红书修长高颜值款，3层口感交响",
    },
}

# 奶油基底口味（100% 动物淡奶油调制）
CREAM_FLAVOR_RULES: dict[str, dict] = {
    "classic_milk": {
        "name": "经典原味动物奶油",
        "extra_price": 0.0,
        "desc": "蓝风车/铁塔纯动物奶油，轻盈奶香百搭",
        "contains_nuts": False,
        "allergen_tag": "",
    },
    "earl_grey": {
        "name": "伯爵红茶奶油",
        "extra_price": 6.0,
        "desc": "斯里兰卡伯爵茶萃打发，清雅复古不腻",
        "contains_nuts": False,
        "allergen_tag": "matcha",
    },
    "jasmine_longjing": {
        "name": "茉莉龙井茶奶油",
        "extra_price": 6.0,
        "desc": "东方花茶幽香，减糖控甜党人气 TOP1",
        "contains_nuts": False,
        "allergen_tag": "matcha",
    },
    "valrhona_cocoa": {
        "name": "法芙娜黑巧奶油",
        "extra_price": 8.0,
        "desc": "70% 黑巧微苦丝滑，巧克力控必选",
        "contains_nuts": False,
        "allergen_tag": "",
    },
    "pistachio_cream_base": {
        "name": "意式开心果奶油（含坚果）",
        "extra_price": 12.0,
        "desc": "烘烤开心果酱融入奶油（坚果过敏慎选）",
        "contains_nuts": True,
        "allergen_tag": "nuts",
    },
}

# 甜度选项（免费可选）
SWEETNESS_RULES: dict[str, dict] = {
    "standard": {"name": "标准低甜", "desc": "私房默认减糖配方"},
    "less_50": {"name": "5分减糖（推荐）", "desc": "清甜顺口不腻"},
    "light_30": {"name": "3分微糖", "desc": "控糖/送长辈首选"},
}

# 4 款新鲜现烤风味戚风胚（零冷冻胚，自带专属烘烤色系）
SPONGE_RULES: dict[str, dict] = {
    "original": {
        "name": "日式原味戚风胚",
        "extra_price": 0.0,
        "desc": "蛋奶原香 · 湿润松软百搭（默认）",
        "hex_top": "#FBE3B6",
        "hex_side_a": "#F8DB9F",
        "hex_side_b": "#E4B265",
        "stroke": "#D69E4E",
        "speckle": "#C98F3E",
        "ingredient_code": "sponge_original",
    },
    "jasmine_tea": {
        "name": "茉莉伯爵茶香胚",
        "extra_price": 6.0,
        "desc": "清雅花茶细碎 · 减糖解腻首选",
        "hex_top": "#E6D2B2",
        "hex_side_a": "#D7BB93",
        "hex_side_b": "#B9966D",
        "stroke": "#9D7A53",
        "speckle": "#6D4F34",
        "allergen_tags": ["matcha"],
        "ingredient_code": "sponge_jasmine_tea",
    },
    "pandan": {
        "name": "鲜榨斑斓戚风胚",
        "extra_price": 6.0,
        "desc": "东南亚鲜叶清香 · 高颜值清新绿",
        "hex_top": "#C4DF8B",
        "hex_side_a": "#A6CA69",
        "hex_side_b": "#7EA345",
        "stroke": "#698B36",
        "speckle": "#56752A",
        "ingredient_code": "sponge_pandan",
    },
    "cocoa": {
        "name": "法芙娜黑巧可可胚",
        "extra_price": 6.0,
        "desc": "醇厚微苦法芙娜 · 高级暗黑感",
        "hex_top": "#A3785E",
        "hex_side_a": "#8A5D46",
        "hex_side_b": "#67402D",
        "stroke": "#523020",
        "speckle": "#3B2115",
        "ingredient_code": "sponge_cocoa",
    },
}

# 16 款 2026 小红书潮流私房自由搭配夹心（两层夹心任选 2 层，支持按尺寸阶梯加价）
FILLING_RULES: dict[str, dict] = {
    # --- 清新鲜果 ---
    "strawberry": {
        "name": "红颜草莓",
        "category": "鲜果",
        "desc": "当季现切红颜草莓片",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#E63946",
        "allergen_tag": "strawberry",
        "ingredients_base": {"strawberry": 120},
    },
    "mango": {
        "name": "大台农鲜芒果",
        "category": "鲜果",
        "desc": "金黄香甜大块鲜切芒丁",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#FFB703",
        "allergen_tag": "mango",
        "ingredients_base": {"mango": 115},
    },
    "green_grape": {
        "name": "晴王无籽青提",
        "category": "鲜果",
        "desc": "爆汁脆甜翡翠青提鲜切",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#90BE6D",
        "allergen_tag": "",
        "allergen_tags": ["grape"],
        "ingredients_base": {"green_grape": 110},
    },
    "white_peach": {
        "name": "白桃乌龙果肉",
        "category": "鲜果",
        "desc": "清爽花果茶浸白桃丁",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#F7A8B8",
        "allergen_tag": "peach",
        "ingredients_base": {"white_peach": 110},
    },
    "blueberry_jam": {
        "name": "鲜蓝莓+手作果酱",
        "category": "鲜果",
        "desc": "爆汁蓝莓配现熬微酸果酱",
        "extra_by_size": {4: 6.0, 6: 10.0, 8: 16.0},
        "color": "#4A4E91",
        "allergen_tag": "",
        "allergen_tags": ["blueberry"],
        "ingredients_base": {"blueberry": 110},
    },
    "durian": {
        "name": "手剥金枕榴莲",
        "category": "鲜果",
        "desc": "绵密厚肉纯金枕果泥",
        "extra_by_size": {4: 8.0, 6: 15.0, 8: 22.0},
        "color": "#EED27E",
        "allergen_tag": "durian",
        "ingredients_base": {"durian": 120},
    },
    # --- 绵密流心 & 奶冻 ---
    "taro_paste": {
        "name": "低糖手捣荔浦芋泥",
        "category": "绵密流心",
        "desc": "鲜蒸软糯低糖淡紫芋泥",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#B895DC",
        "allergen_tag": "",
        "ingredients_base": {"taro_paste": 130},
    },
    "creme_brulee": {
        "name": "香草籽焦糖烤布蕾",
        "category": "绵密流心",
        "desc": "法式香草荚嫩滑布蕾冻",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#F3C669",
        "allergen_tag": "",
        "ingredients_base": {"brulee_mix": 120},
    },
    "matcha_ganache": {
        "name": "小山园若竹抹茶流心",
        "category": "绵密流心",
        "desc": "微苦回甘日式浓抹流心冻",
        "extra_by_size": {4: 5.0, 6: 8.0, 8: 12.0},
        "color": "#5F8D4E",
        "allergen_tag": "matcha",
        "ingredients_base": {"matcha_powder": 14},
    },
    "pistachio_cream": {
        "name": "意式开心果酱（含坚果）",
        "category": "绵密流心",
        "desc": "顶流烘烤开心果浓酱（坚果过敏慎选）",
        "extra_by_size": {4: 8.0, 6: 14.0, 8: 20.0},
        "color": "#8BBF6B",
        "contains_nuts": True,
        "allergen_tag": "nuts",
        "ingredients_base": {"pistachio_paste": 80},
    },
    "sea_salt_caramel": {
        "name": "海盐太妃焦糖奶冻",
        "category": "绵密流心",
        "desc": "复古老钱风咸甜焦糖奶冻",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#C98542",
        "allergen_tag": "",
        "ingredients_base": {"caramel_sauce": 85},
    },
    # --- 脆爽 & 糯叽叽 ---
    "pull_mochi": {
        "name": "拉丝白玉麻薯",
        "category": "脆爽麻薯",
        "desc": "手作Q弹糯叽叽奶香麻薯",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#F7EFE8",
        "allergen_tag": "",
        "ingredients_base": {"mochi": 90},
    },
    "salted_yolk_floss": {
        "name": "咸蛋黄海苔肉松",
        "category": "脆爽麻薯",
        "desc": "沙沙咸蛋黄配海苔酥肉松",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#D98A2B",
        "allergen_tag": "pork_floss",
        "ingredients_base": {"pork_floss": 70},
    },
    "oreo_valrhona": {
        "name": "奥利奥碎+法芙娜脆珠",
        "category": "脆爽麻薯",
        "desc": "咔滋黑巧威化脆珠+奥利奥",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#382C28",
        "allergen_tag": "",
        "ingredients_base": {"oreo_crumb": 75, "choco_pearls": 35},
    },
    "hazelnut_crunch": {
        "name": "法芙娜榛子巧克力薄脆（含坚果）",
        "category": "脆爽麻薯",
        "desc": "焦香榛子可可脆片（坚果过敏慎选）",
        "extra_by_size": {4: 6.0, 6: 10.0, 8: 16.0},
        "color": "#7A4A28",
        "contains_nuts": True,
        "allergen_tag": "nuts",
        "ingredients_base": {"hazelnut_crunch": 85},
    },
    "grape_boba": {
        "name": "紫葡萄寒天脆啵啵",
        "category": "脆爽麻薯",
        "desc": "晶莹弹牙多肉葡萄爆珠",
        "extra_by_size": {4: 0.0, 6: 0.0, 8: 0.0},
        "color": "#A348A6",
        "allergen_tag": "",
        "allergen_tags": ["grape"],
        "ingredients_base": {"grape_boba": 85},
    },
}

# 6 款「主理人搭配 · 回头客常订组合」（点选后仍可自由调整任意一层）
PRESET_COMBOS: list[dict] = [
    {
        "code": "preset_matcha_crisp",
        "name": "小山园抹茶脆珠",
        "badge": "人气第一",
        "desc": "常规双层 · 茉莉茶胚 · 抹茶流心 + 奥利奥脆珠",
        "cake_height": "standard",
        "sponge_code": "jasmine_tea",
        "fillings": ["matcha_ganache", "oreo_valrhona"],
        "cream_flavor": "jasmine_longjing",
        "sweetness": "less_50",
        "frosting_color": "mint_sage",
    },
    {
        "code": "preset_taro_mochi_tall",
        "name": "加高三层芋泥麻薯大满贯",
        "badge": "加高 · 复购款",
        "desc": "韩式加高3层 · 原味胚 · 芋泥 + 白玉麻薯 + 咸蛋黄肉松",
        "cake_height": "tall",
        "sponge_code": "original",
        "fillings": ["taro_paste", "pull_mochi", "salted_yolk_floss"],
        "cream_flavor": "classic_milk",
        "sweetness": "less_50",
        "frosting_color": "ivory",
    },
    {
        "code": "preset_peach_grape",
        "name": "白桃乌龙晴王青提",
        "badge": "清爽低甜",
        "desc": "常规双层 · 茉莉茶胚 · 白桃乌龙 + 晴王青提",
        "cake_height": "standard",
        "sponge_code": "jasmine_tea",
        "fillings": ["white_peach", "green_grape"],
        "cream_flavor": "jasmine_longjing",
        "sweetness": "light_30",
        "frosting_color": "sakura_pink",
    },
    {
        "code": "preset_pistachio_berry_tall",
        "name": "加高开心果莓果三重奏",
        "badge": "加高 · 含坚果",
        "desc": "韩式加高3层 · 斑斓胚 · 开心果酱 + 红颜草莓 + 烤布蕾",
        "cake_height": "tall",
        "sponge_code": "pandan",
        "fillings": ["pistachio_cream", "strawberry", "creme_brulee"],
        "cream_flavor": "classic_milk",
        "sweetness": "less_50",
        "frosting_color": "mint_sage",
    },
    {
        "code": "preset_caramel_hazelnut",
        "name": "海盐焦糖榛子薄脆",
        "badge": "微苦 · 含坚果",
        "desc": "常规双层 · 法芙娜可可胚 · 海盐焦糖奶冻 + 榛子薄脆",
        "cake_height": "standard",
        "sponge_code": "cocoa",
        "fillings": ["sea_salt_caramel", "hazelnut_crunch"],
        "cream_flavor": "valrhona_cocoa",
        "sweetness": "less_50",
        "frosting_color": "cocoa_milk",
    },
    {
        "code": "preset_pandan_mango_tall",
        "name": "加高斑斓杨枝甘露",
        "badge": "加高 · 果香款",
        "desc": "韩式加高3层 · 斑斓胚 · 鲜芒果 + 葡萄脆啵啵 + 烤布蕾",
        "cake_height": "tall",
        "sponge_code": "pandan",
        "fillings": ["mango", "grape_boba", "creme_brulee"],
        "cream_flavor": "classic_milk",
        "sweetness": "less_50",
        "frosting_color": "butter_yellow",
    },
]

PRESET_COMBO_MAP: dict[str, dict] = {p["code"]: p for p in PRESET_COMBOS}

# 奶油外衣免费调色（韩系 ins 热门色系）
FROSTING_COLORS: dict[str, dict] = {
    "ivory": {"name": "原味象牙白", "hex_top": "#FFFDF9", "hex_side": "#F8EFE4", "stroke": "#EAD9C7"},
    "sakura_pink": {"name": "少女樱花粉", "hex_top": "#FFEBF0", "hex_side": "#FAD2DC", "stroke": "#EEB4C3"},
    "butter_yellow": {"name": "复古鹅蛋黄", "hex_top": "#FFF8DB", "hex_side": "#FBEAA8", "stroke": "#EBD17C"},
    "mint_sage": {"name": "清新鼠尾草绿", "hex_top": "#EAF5EC", "hex_side": "#CFE6D4", "stroke": "#AECFB5"},
    "cocoa_milk": {"name": "焦糖可可奶咖", "hex_top": "#F2E2D4", "hex_side": "#DFC0A8", "stroke": "#C69E81"},
}

# 主流网红 DIY 颜值配件规则（校园亲民价）
ADDON_RULES: dict[str, dict] = {
    "extra_fruit": {
        "name": "顶部草莓蓝莓瀑布",
        "price": 12.0,
        "allergen_tags": ["strawberry", "blueberry"],
        "ingredients": {"strawberry": 80, "blueberry": 40},
    },
    "ribbon_bow": {
        "name": "丝绒蝴蝶结飘带装饰",
        "price": 8.0,
        "ingredients": {"ribbon_set": 1},
    },
    "crown_topper": {
        "name": "复古珍珠小皇冠",
        "price": 10.0,
        "ingredients": {"crown_topper": 1},
    },
    "number_candle": {
        "name": "韩系ins金色数字蜡烛",
        "price": 3.0,
        "ingredients": {"candle_set": 1},
    },
    "macaron_ring": {
        "name": "法式马卡龙/珍珠糖围边",
        "price": 10.0,
        "allergen_tags": ["nuts"],  # 马卡龙壳通常用杏仁粉制作
        "ingredients": {"macaron": 3},
    },
}

DELIVERY_RULES: dict[str, dict] = {
    "pickup": {
        "name": "到店自提",
        "short_name": "到店自提",
        "fee": 0.0,
        "requires_address": False,
        "badge": "推荐 · 免费",
        "desc": "工作室自提 · 下单后发精准定位，建议平放平稳拿取",
    },
    "delivery_3km": {
        "name": "同城专送（3公里内）",
        "short_name": "3公里内免配送费",
        "fee": 0.0,
        "requires_address": True,
        "badge": "免配送费",
        "desc": "周边 3 公里内一对一保冰专送免运费",
    },
    "delivery_6km": {
        "name": "同城专送（3–6公里）",
        "short_name": "3–6公里专送",
        "fee": 8.0,
        "requires_address": True,
        "badge": "+¥8",
        "desc": "3–6 公里同城专送补贴价，一对一保冰防晃",
    },
    "delivery_far": {
        "name": "同城闪送（超6公里）",
        "short_name": "超6公里闪送实付",
        "fee": 0.0,
        "requires_address": True,
        "badge": "运费实结",
        "desc": "超出 6 公里按同城闪送实时跑腿费多退少补（暂不计入本单蛋糕价）",
    },
}

# 兼容旧版 campus_delivery 编码，保证历史单据平稳读取
DELIVERY_LEGACY_ALIAS: dict[str, str] = {
    "campus_delivery": "delivery_3km",
}

DELIVERY_SLOTS: list[str] = [
    "上午 10:00-12:00",
    "下午 14:00-17:00",
    "晚上 18:00-20:30",
]

DEPOSIT_RATE = 0.30

INGREDIENT_CATEGORIES: list[str] = [
    "乳品与鲜果",
    "流心与脆脆",
    "现烤蛋糕胚",
    "盒与配件",
]

# 原料主目录定义（覆盖全部 4 款现烤风味胚 + 16 款自由夹心 + 包装配件，按 4 类清晰收纳）
# perishable_days > 0 表示短期易腐生鲜（用于零负担识别“库存偏多但未来 48h 零消耗”的临期损耗风险）
INGREDIENT_CATALOG: list[dict] = [
    {"code": "cream", "name": "动物淡奶油（蓝风车/铁塔）", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 500, "unit_cost": 0.052, "perishable_days": 2},
    {"code": "strawberry", "name": "新鲜红颜草莓", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 300, "unit_cost": 0.065, "perishable_days": 2},
    {"code": "mango", "name": "大台农鲜芒果", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 250, "unit_cost": 0.038, "perishable_days": 2},
    {"code": "green_grape", "name": "晴王无籽青提", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 220, "unit_cost": 0.055, "perishable_days": 3},
    {"code": "white_peach", "name": "白桃乌龙蜜桃果肉", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 200, "unit_cost": 0.042, "perishable_days": 2},
    {"code": "blueberry", "name": "新鲜蓝莓与手作果酱", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 200, "unit_cost": 0.095, "perishable_days": 3},
    {"code": "durian", "name": "手剥金枕榴莲果肉", "category": "乳品与鲜果", "unit": "g", "safety_threshold": 200, "unit_cost": 0.14, "perishable_days": 2},
    {"code": "taro_paste", "name": "低糖手捣荔浦芋泥", "category": "流心与脆脆", "unit": "g", "safety_threshold": 250, "unit_cost": 0.035, "perishable_days": 0},
    {"code": "brulee_mix", "name": "香草籽法式烤布蕾液", "category": "流心与脆脆", "unit": "g", "safety_threshold": 220, "unit_cost": 0.042, "perishable_days": 0},
    {"code": "matcha_powder", "name": "小山园若竹抹茶粉", "category": "流心与脆脆", "unit": "g", "safety_threshold": 30, "unit_cost": 0.62, "perishable_days": 0},
    {"code": "pistachio_paste", "name": "意式烘烤开心果酱", "category": "流心与脆脆", "unit": "g", "safety_threshold": 150, "unit_cost": 0.18, "perishable_days": 0},
    {"code": "caramel_sauce", "name": "海盐太妃焦糖奶冻液", "category": "流心与脆脆", "unit": "g", "safety_threshold": 180, "unit_cost": 0.048, "perishable_days": 0},
    {"code": "mochi", "name": "手作拉丝白玉麻薯", "category": "流心与脆脆", "unit": "g", "safety_threshold": 180, "unit_cost": 0.032, "perishable_days": 0},
    {"code": "pork_floss", "name": "咸蛋黄海苔酥肉松", "category": "流心与脆脆", "unit": "g", "safety_threshold": 130, "unit_cost": 0.072, "perishable_days": 0},
    {"code": "choco_pearls", "name": "法芙娜薄脆巧克力珠", "category": "流心与脆脆", "unit": "g", "safety_threshold": 140, "unit_cost": 0.11, "perishable_days": 0},
    {"code": "oreo_crumb", "name": "奥利奥饼干碎", "category": "流心与脆脆", "unit": "g", "safety_threshold": 150, "unit_cost": 0.042, "perishable_days": 0},
    {"code": "hazelnut_crunch", "name": "法芙娜榛子巧克力薄脆", "category": "流心与脆脆", "unit": "g", "safety_threshold": 150, "unit_cost": 0.16, "perishable_days": 0},
    {"code": "grape_boba", "name": "紫葡萄寒天脆啵啵", "category": "流心与脆脆", "unit": "g", "safety_threshold": 160, "unit_cost": 0.032, "perishable_days": 0},
    {"code": "sponge_original", "name": "日式原味现烤戚风胚", "category": "现烤蛋糕胚", "unit": "个", "safety_threshold": 3, "unit_cost": 12.0, "perishable_days": 2},
    {"code": "sponge_jasmine_tea", "name": "茉莉伯爵茶香现烤胚", "category": "现烤蛋糕胚", "unit": "个", "safety_threshold": 2, "unit_cost": 15.0, "perishable_days": 2},
    {"code": "sponge_pandan", "name": "鲜榨斑斓现烤戚风胚", "category": "现烤蛋糕胚", "unit": "个", "safety_threshold": 2, "unit_cost": 15.0, "perishable_days": 2},
    {"code": "sponge_cocoa", "name": "法芙娜可可现烤戚风胚", "category": "现烤蛋糕胚", "unit": "个", "safety_threshold": 2, "unit_cost": 16.0, "perishable_days": 2},
    {"code": "box_4", "name": "4寸高透手提蛋糕盒", "category": "盒与配件", "unit": "套", "safety_threshold": 3, "unit_cost": 4.8, "perishable_days": 0},
    {"code": "box_6", "name": "6寸高透手提蛋糕盒", "category": "盒与配件", "unit": "套", "safety_threshold": 4, "unit_cost": 6.8, "perishable_days": 0},
    {"code": "box_8", "name": "8寸高透手提蛋糕盒", "category": "盒与配件", "unit": "套", "safety_threshold": 2, "unit_cost": 9.5, "perishable_days": 0},
    {"code": "candle_set", "name": "ins金色数字蜡烛", "category": "盒与配件", "unit": "套", "safety_threshold": 4, "unit_cost": 2.0, "perishable_days": 0},
    {"code": "crown_topper", "name": "复古珍珠小皇冠", "category": "盒与配件", "unit": "个", "safety_threshold": 3, "unit_cost": 4.5, "perishable_days": 0},
    {"code": "ribbon_set", "name": "丝绒蝴蝶结飘带组", "category": "盒与配件", "unit": "套", "safety_threshold": 4, "unit_cost": 2.5, "perishable_days": 0},
    {"code": "macaron", "name": "法式马卡龙（装饰用）", "category": "盒与配件", "unit": "颗", "safety_threshold": 6, "unit_cost": 2.8, "perishable_days": 0},
]

INGREDIENT_CATEGORY_MAP: dict[str, str] = {item["code"]: item["category"] for item in INGREDIENT_CATALOG}
INGREDIENT_PERISHABLE_MAP: dict[str, int] = {
    item["code"]: int(item.get("perishable_days", 0)) for item in INGREDIENT_CATALOG
}

ORDER_STATUS_FLOW: list[dict] = [
    {"code": "accepted", "label": "已接单", "desc": "店主已确认档期、胚体双层夹心与忌口备注，等待备料"},
    {"code": "prepping", "label": "备料中", "desc": "已核对原料并进入现烤戚风胚、现切鲜果与备料环节"},
    {"code": "making", "label": "裱花制作中", "desc": "正在铺设双层夹心、抹面调色与手写贺卡装饰"},
    {"code": "ready", "label": "待自提/配送中", "desc": "蛋糕已定型冷藏并装入高透礼盒，等待交付"},
    {"code": "completed", "label": "已送达完成", "desc": "蛋糕已顺利签收，祝生日快乐"},
]

ORDER_STATUS_MAP: dict[str, dict] = {
    **{item["code"]: item for item in ORDER_STATUS_FLOW},
    "cancelled": {"code": "cancelled", "label": "已取消", "desc": "订单已取消，释放当日产能"},
}

STOCK_DEDUCTED_STATUSES = {"prepping", "making", "ready", "completed"}
ACTIVE_CAPACITY_STATUSES = {"accepted", "prepping", "making", "ready", "completed"}
