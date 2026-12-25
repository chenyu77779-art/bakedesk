"""本地 stdio MCP 服务全链路集成测试（4款风味胚 + 16款双层自由夹心中文别名解析与多步联调）。"""

from __future__ import annotations

import asyncio
import json
from datetime import date, timedelta

from backend.seed_data import seed_demo_data
from backend.service import get_order_detail


def test_mcp_four_tools_registered():
    from mcp_server.server import mcp

    tools = asyncio.run(mcp.list_tools())
    names = {t.name for t in tools}
    assert names == {
        "check_capacity_and_stock",
        "calculate_cake_quote",
        "manage_cake_order",
        "get_restock_and_ops_brief",
    }


def test_mcp_multistep_workflow_shared_sqlite(tmp_path, monkeypatch):
    """模拟豆包工作/WorkBuddy 解析小红书自由混搭私信，连调 4 个 MCP 工具并写入共享 SQLite。"""
    db_file = tmp_path / "mcp_shared.db"
    anchor = date.today()
    seed_demo_data(db_path=db_file, reset=True, anchor_date=anchor)

    monkeypatch.setattr("backend.config.DEFAULT_DB_PATH", db_file)
    monkeypatch.setattr("backend.db.DEFAULT_DB_PATH", db_file)

    from mcp_server.server import (
        tool_calculate_cake_quote,
        tool_check_capacity_and_stock,
        tool_get_restock_and_ops_brief,
        tool_manage_cake_order,
    )

    target_day = (anchor + timedelta(days=3)).isoformat()

    # Step 1: 查档期与库存（含时段防爆核查，中文别名：斑斓胚 + [芒果, 芋泥]）
    r1 = json.loads(
        tool_check_capacity_and_stock(
            delivery_date=target_day,
            delivery_slot="下午",
            size_inch=6,
            sponge_code="斑斓",
            fillings=["芒果", "芋泥"],
            addons=["丝绒蝴蝶结", "数字蜡烛"],
        )
    )
    assert r1["ok"] is True
    assert r1["can_accept_order"] is True
    assert r1["capacity"]["requested_slot"] == "下午 14:00-17:00"

    # Step 2: 精准算价（6寸108 + 斑斓胚6 + 芒果0 + 芋泥0 + 蝴蝶结8 + 蜡烛3 + 3公里内免配送费0 = 125）
    r2 = json.loads(
        tool_calculate_cake_quote(
            size_inch=6,
            sponge_code="斑斓",
            fillings=["芒果", "芋泥"],
            addons=["丝绒蝴蝶结", "数字蜡烛"],
            delivery_type="3公里内配送",
            allergies="坚果过敏，少糖",
        )
    )
    assert r2["ok"] is True
    assert r2["total_price"] == 125.0
    assert r2["deposit_required"] == 37.0
    assert r2["allergy_conflict_warning"] is None

    r2_far = json.loads(
        tool_calculate_cake_quote(
            size_inch=6,
            sponge_code="斑斓",
            fillings=["芒果", "芋泥"],
            addons=["丝绒蝴蝶结", "数字蜡烛"],
            delivery_type="3-6公里专送",
        )
    )
    assert r2_far["total_price"] == 133.0

    # Step 3: 落单写入共享 SQLite
    r3 = json.loads(
        tool_manage_cake_order(
            action="create",
            customer_name="小雨",
            customer_phone_tail="6789",
            delivery_date=target_day,
            delivery_slot="下午",
            delivery_type="配送",
            delivery_address="西门保安亭",
            size_inch=6,
            sponge_code="斑斓",
            fillings=["芒果", "芋泥"],
            frosting_color="樱花粉",
            addons=["丝绒蝴蝶结", "数字蜡烛"],
            card_text="小雨20岁快乐",
            allergies="坚果过敏，少糖",
        )
    )
    assert r3["ok"] is True
    created_id = r3["order"]["id"]
    assert r3["order"]["source"] == "mcp_dm"
    assert r3["order"]["sponge_code"] == "pandan"
    assert r3["order"]["fillings"] == ["mango", "taro_paste"]

    # Step 4: 语音按昵称推进进度 -> 首次备料自动扣料
    r4 = json.loads(
        tool_manage_cake_order(
            action="update_status",
            customer_name="小雨",
            new_status="prepping",
            status_note="已核对坚果过敏，开始现烤斑斓胚",
        )
    )
    assert r4["ok"] is True
    assert r4["order_id"] == created_id
    assert len(r4["deducted_ingredients"]) >= 6

    web_view = get_order_detail(created_id, db_path=db_file)
    assert web_view["status"] == "prepping"
    assert web_view["events"][-1]["operator"] == "MCP智能体"

    # Step 4.5: MCP 语音尝试发车被尾款拦截 -> 一句话核收尾款 -> 成功发车（ready）
    r_block = json.loads(
        tool_manage_cake_order(action="update_status", customer_name="小雨", new_status="ready")
    )
    assert r_block["ok"] is False and "尾款未结清拦截" in r_block["error"]

    r_bal = json.loads(tool_manage_cake_order(action="confirm_balance", customer_name="小雨"))
    assert r_bal["ok"] is True and r_bal["balance_confirmed"] is True

    r_ready = json.loads(
        tool_manage_cake_order(action="update_status", customer_name="小雨", new_status="ready")
    )
    assert r_ready["ok"] is True and r_ready["status"] == "ready"

    # Step 5: 夜间出补料、易腐临期余料与排程简报
    r5 = json.loads(tool_get_restock_and_ops_brief(target_date=(anchor + timedelta(days=1)).isoformat(), days_ahead=1))
    assert r5["ok"] is True
    assert r5["restock_summary"]["critical_count"] >= 3
    assert r5["restock_summary"]["perishable_idle_count"] >= 1


def test_mcp_same_name_requires_owner_choice(tmp_path, monkeypatch):
    """重名或近似称呼时返回候选，不替店主选单收款。"""
    db_file = tmp_path / "mcp_same_name.db"
    anchor = date.today()
    seed_demo_data(db_path=db_file, reset=True, anchor_date=anchor)
    monkeypatch.setattr("backend.config.DEFAULT_DB_PATH", db_file)
    monkeypatch.setattr("backend.db.DEFAULT_DB_PATH", db_file)
    from mcp_server.server import tool_manage_cake_order

    def call(**kwargs):
        return json.loads(tool_manage_cake_order(**kwargs))

    ids = [
        call(
            action="create",
            customer_name="王同学",
            delivery_date=(anchor + timedelta(days=offset)).isoformat(),
            size_inch=4,
            fillings=["芋泥"],
        )["order"]["id"]
        for offset in (5, 6)
    ]
    dup = call(action="confirm_balance", customer_name="王同学")
    assert dup["ok"] is False
    assert {c["order_id"] for c in dup["candidates"]} == set(ids)
    assert all(not get_order_detail(i, db_path=db_file)["balance_confirmed"] for i in ids)
    assert call(action="confirm_balance", customer_name="草莓")["ok"] is False
    assert call(action="confirm_balance", order_id=ids[0])["balance_confirmed"] is True
