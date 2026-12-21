"""SQLite 数据库连接与表结构管理。

启用 WAL 模式与 busy_timeout，保证本地 Web 看板与 stdio MCP 服务并发访问安全不锁库。
"""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterator

from .config import DEFAULT_DB_PATH, INGREDIENT_CATALOG


def now_str() -> str:
    """返回本地时间标准字符串（YYYY-MM-DD HH:MM:SS）。"""
    return datetime.now().strftime("%Y-%m-%d %H:%M:%S")


def get_connection(db_path: Path | str | None = None) -> sqlite3.Connection:
    """获取配置好 Row 工厂与并发参数的 SQLite 连接。"""
    target = Path(db_path) if db_path else DEFAULT_DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA busy_timeout=5000;")
    return conn


@contextmanager
def db_session(db_path: Path | str | None = None) -> Iterator[sqlite3.Connection]:
    """带自动提交/回滚的数据库上下文管理器。"""
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ingredients (
    code TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    unit TEXT NOT NULL,
    stock_qty REAL NOT NULL DEFAULT 0,
    safety_threshold REAL NOT NULL DEFAULT 0,
    unit_cost REAL NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_capacity (
    date TEXT PRIMARY KEY,
    max_points REAL NOT NULL,
    note TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS orders (
    id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL,
    customer_phone_tail TEXT NOT NULL DEFAULT '0000',
    source TEXT NOT NULL DEFAULT 'web_customer',
    delivery_date TEXT NOT NULL,
    delivery_slot TEXT NOT NULL,
    delivery_type TEXT NOT NULL,
    delivery_address TEXT NOT NULL DEFAULT '',
    size_inch INTEGER NOT NULL,
    cake_height TEXT NOT NULL DEFAULT 'standard',
    sponge_code TEXT NOT NULL DEFAULT 'original',
    sponge_name TEXT NOT NULL DEFAULT '原味戚风胚',
    fillings_json TEXT NOT NULL DEFAULT '[]',
    cream_flavor TEXT NOT NULL DEFAULT 'classic_milk',
    sweetness TEXT NOT NULL DEFAULT 'less_50',
    flavor_code TEXT NOT NULL DEFAULT 'custom',
    flavor_name TEXT NOT NULL DEFAULT '',
    frosting_color TEXT NOT NULL DEFAULT 'ivory',
    addons_json TEXT NOT NULL DEFAULT '[]',
    card_text TEXT NOT NULL DEFAULT '',
    allergies TEXT NOT NULL DEFAULT '',
    has_allergy_alert INTEGER NOT NULL DEFAULT 0,
    capacity_cost REAL NOT NULL,
    total_price REAL NOT NULL,
    deposit_paid REAL NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'accepted',
    stock_deducted INTEGER NOT NULL DEFAULT 0,
    payment_method TEXT NOT NULL DEFAULT 'wechat',
    deposit_confirmed INTEGER NOT NULL DEFAULT 0,
    balance_confirmed INTEGER NOT NULL DEFAULT 0,
    reference_photo_url TEXT NOT NULL DEFAULT '',
    needs_quote_confirm INTEGER NOT NULL DEFAULT 0,
    custom_art_fee REAL NOT NULL DEFAULT 0,
    quote_confirmed INTEGER NOT NULL DEFAULT 1,
    candle_number TEXT NOT NULL DEFAULT '',
    finished_photo_url TEXT NOT NULL DEFAULT '',
    photo_confirmed_at TEXT NOT NULL DEFAULT '',
    notes TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_orders_delivery_date ON orders(delivery_date);
CREATE INDEX IF NOT EXISTS idx_orders_status ON orders(status);

CREATE TABLE IF NOT EXISTS order_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL,
    status TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '',
    operator TEXT NOT NULL DEFAULT '系统',
    created_at TEXT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_order_events_order_id ON order_events(order_id);

CREATE TABLE IF NOT EXISTS inventory_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ingredient_code TEXT NOT NULL,
    change_qty REAL NOT NULL,
    reason TEXT NOT NULL,
    order_id TEXT DEFAULT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (ingredient_code) REFERENCES ingredients(code) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS order_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thread_key TEXT NOT NULL,
    order_id TEXT NOT NULL DEFAULT '',
    customer_name TEXT NOT NULL DEFAULT '顾客',
    sender_role TEXT NOT NULL,
    content TEXT NOT NULL,
    image_url TEXT NOT NULL DEFAULT '',
    is_read_by_merchant INTEGER NOT NULL DEFAULT 0,
    is_read_by_customer INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_order_messages_thread ON order_messages(thread_key);
CREATE INDEX IF NOT EXISTS idx_order_messages_order ON order_messages(order_id);

CREATE TABLE IF NOT EXISTS order_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    order_id TEXT NOT NULL UNIQUE,
    customer_name TEXT NOT NULL,
    is_anonymous INTEGER NOT NULL DEFAULT 0,
    rating INTEGER NOT NULL,
    taste_rating INTEGER NOT NULL DEFAULT 5,
    visual_rating INTEGER NOT NULL DEFAULT 5,
    delivery_rating INTEGER NOT NULL DEFAULT 5,
    tags_json TEXT NOT NULL DEFAULT '[]',
    comment TEXT NOT NULL DEFAULT '',
    photo_url TEXT NOT NULL DEFAULT '',
    sentiment TEXT NOT NULL DEFAULT 'positive',
    needs_attention INTEGER NOT NULL DEFAULT 0,
    ai_summary TEXT NOT NULL DEFAULT '',
    ai_actions_json TEXT NOT NULL DEFAULT '[]',
    ai_source TEXT NOT NULL DEFAULT 'local_ai',
    merchant_reply TEXT NOT NULL DEFAULT '',
    reply_by TEXT NOT NULL DEFAULT '',
    merchant_replied_at TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_order_reviews_attention ON order_reviews(needs_attention);
"""


def init_db(db_path: Path | str | None = None) -> Path:
    """初始化表结构并确保所有基础原料记录存在（含轻量字段迁移兼容）。"""
    target = Path(db_path) if db_path else DEFAULT_DB_PATH
    with db_session(target) as conn:
        conn.executescript(SCHEMA_SQL)
        # 兼容旧库平滑补齐新增字段
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(orders)").fetchall()}
        if "frosting_color" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN frosting_color TEXT NOT NULL DEFAULT 'ivory'")
        if "finished_photo_url" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN finished_photo_url TEXT NOT NULL DEFAULT ''")
        if "reference_photo_url" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN reference_photo_url TEXT NOT NULL DEFAULT ''")
        if "sponge_code" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN sponge_code TEXT NOT NULL DEFAULT 'original'")
        if "sponge_name" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN sponge_name TEXT NOT NULL DEFAULT '原味戚风胚'")
        if "fillings_json" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN fillings_json TEXT NOT NULL DEFAULT '[]'")
        if "cake_height" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN cake_height TEXT NOT NULL DEFAULT 'standard'")
        if "cream_flavor" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN cream_flavor TEXT NOT NULL DEFAULT 'classic_milk'")
        if "sweetness" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN sweetness TEXT NOT NULL DEFAULT 'less_50'")
        if "payment_method" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN payment_method TEXT NOT NULL DEFAULT 'wechat'")
        if "deposit_confirmed" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN deposit_confirmed INTEGER NOT NULL DEFAULT 0")
        if "balance_confirmed" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN balance_confirmed INTEGER NOT NULL DEFAULT 0")
            conn.execute("UPDATE orders SET balance_confirmed = 1 WHERE status IN ('ready', 'completed')")
        if "needs_quote_confirm" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN needs_quote_confirm INTEGER NOT NULL DEFAULT 0")
        if "custom_art_fee" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN custom_art_fee REAL NOT NULL DEFAULT 0")
        if "quote_confirmed" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN quote_confirmed INTEGER NOT NULL DEFAULT 1")
        if "candle_number" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN candle_number TEXT NOT NULL DEFAULT ''")
        if "photo_confirmed_at" not in cols:
            conn.execute("ALTER TABLE orders ADD COLUMN photo_confirmed_at TEXT NOT NULL DEFAULT ''")

        msg_cols = {r["name"] for r in conn.execute("PRAGMA table_info(order_messages)").fetchall()}
        if "image_url" not in msg_cols:
            conn.execute("ALTER TABLE order_messages ADD COLUMN image_url TEXT NOT NULL DEFAULT ''")

        rev_cols = {r["name"] for r in conn.execute("PRAGMA table_info(order_reviews)").fetchall()}
        if "reply_by" not in rev_cols:
            conn.execute("ALTER TABLE order_reviews ADD COLUMN reply_by TEXT NOT NULL DEFAULT ''")
        if "photo_url" not in rev_cols:
            conn.execute("ALTER TABLE order_reviews ADD COLUMN photo_url TEXT NOT NULL DEFAULT ''")
        ts = now_str()
        for item in INGREDIENT_CATALOG:
            conn.execute(
                """
                INSERT OR IGNORE INTO ingredients
                    (code, name, unit, stock_qty, safety_threshold, unit_cost, updated_at)
                VALUES (?, ?, ?, 0, ?, ?, ?)
                """,
                (
                    item["code"],
                    item["name"],
                    item["unit"],
                    item["safety_threshold"],
                    item["unit_cost"],
                    ts,
                ),
            )
    return target
