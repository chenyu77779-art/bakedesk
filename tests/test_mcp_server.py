"""本地 stdio MCP 服务全链路集成测试。

通过验证 4 个单职责工具注册、自然语言别名容错、多步调用链（查档期 -> 算价 -> 落单 -> 改进度 -> 出补料简报），
并确认 MCP 写入的数据可立即被共享 SQLite 业务层与 Web API 读到。
"""

from __future__ import annotations

import asyncio
import json
import os
from datetime import date, timedelta

import pytest

from backend.seed_data import seed_demo_data
from backend.service import get_order_detail


def test_mcp_four_tools_registered():
    """验证 MCPServer 精确暴露 4 个单职责工具。"""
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
    """模拟豆包工作/WorkBuddy 收到小红书私信口语后连续调用 4 个 MCP 工具，并验证共享数据库实时生效。"""
    db_file = tmp_path / "mcp_shared.db"
    anchor = date.today()
    seed_demo_data(db_path=db_file, reset=True, anchor_date=anchor)

    # 让 backend.config 与 backend.db 均指向临时共享测试库
    monkeypatch.setattr("backend.config.DEFAULT_DB_PATH", db_file)
    monkeypatch.setattr("backend.db.DEFAULT_DB_PATH", db_file)

    from mcp_server.server import (
        tool_calculate_cake_quote,
        tool_check_capacity_and_stock,
        tool_get_restock_and_ops_brief,
        tool_manage_cake_order,
    )

    target_day = (anchor + timedelta(days=3)).isoformat()

    # Step 1: 查档期与存货（故意传中文别名测试容错）
    r1 = json.loads(
        tool_check_capacity_and_stock(
            delivery_date=target_day,
            size_inch=6,
            flavor_code="草莓麻薯",
            addons=["丝绒蝴蝶结", "数字蜡烛"],
        )
    )
    assert r1["ok"] is True
    assert r1["can_accept_order"] is True

    # Step 2: 精准算价（6寸158 + 草莓麻薯18 + 蝴蝶结12 + 蜡烛6 + 校门配送8 = 202）
    r2 = json.loads(
        tool_calculate_cake_quote(
            size_inch=6,
            flavor_code="草莓麻薯",
            addons=["丝绒蝴蝶结", "数字蜡烛"],
            delivery_type="校门口配送",
            allergies="坚果过敏，少糖",
        )
    )
    assert r2["ok"] is True
    assert r2["total_price"] == 202.0
    assert r2["deposit_required"] == 60.0
    assert r2["allergy_conflict_warning"] is None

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
            flavor_code="草莓麻薯",
            frosting_color="樱花粉",
            addons=["丝绒蝴蝶结", "数字蜡烛"],
            card_text="小雨20岁快乐",
            allergies="坚果过敏，少糖",
        )
    )
    assert r3["ok"] is True
    created_id = r3["order"]["id"]
    assert r3["order"]["source"] == "mcp_dm"
    assert r3["order"]["frosting_color"] == "sakura_pink"

    # Step 4: 通过顾客昵称语音推进进度 -> 首次备料自动扣料并同步进度时间轴
    r4 = json.loads(
        tool_manage_cake_order(
            action="update_status",
            customer_name="小雨",
            new_status="prepping",
            status_note="已核对坚果过敏，开始烤6寸戚风胚",
        )
    )
    assert r4["ok"] is True
    assert r4["order_id"] == created_id
    assert r4["status"] == "prepping"
    assert len(r4["deducted_ingredients"]) >= 5

    # 验证 Web 端共享数据层立即读到由 MCP 智能体更新的时间轴记录
    web_view = get_order_detail(created_id, db_path=db_file)
    assert web_view["status"] == "prepping"
    assert web_view["events"][-1]["operator"] == "MCP智能体"
    assert "坚果过敏" in web_view["events"][-1]["detail"]

    # Step 5: 夜间出补料与排程简报
    r5 = json.loads(tool_get_restock_and_ops_brief(target_date=(anchor + timedelta(days=1)).isoformat(), days_ahead=2))
    assert r5["ok"] is True
    assert r5["restock_summary"]["critical_count"] >= 3
