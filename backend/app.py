"""焙单助手（BakeDesk）FastAPI Web 服务。

提供顾客自助定制下单、快递式进度查询、商家排单推进、原料库存与自动补料预警等 REST API，
并直接托管移动端优先（Mobile-First）的类小程序 H5 网页。
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import PROJECT_ROOT
from .db import init_db
from .seed_data import seed_demo_data
from .service import (
    calculate_quote,
    check_capacity_and_stock,
    check_daily_capacity,
    create_order,
    get_calendar_capacity,
    get_catalog,
    get_dashboard_summary,
    get_inventory_and_shortage_report,
    get_ops_and_restock_brief,
    get_order_detail,
    list_orders,
    restock_ingredient,
    update_order_status,
)

FRONTEND_DIR = PROJECT_ROOT / "frontend"

app = FastAPI(
    title="焙单助手 BakeDesk API",
    description="校园私房定制蛋糕点单进度追踪 + 商家排单防爆单与原料缺口补货预警系统",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class QuoteRequest(BaseModel):
    size_inch: int = Field(..., description="蛋糕尺寸：4 / 6 / 8")
    flavor_code: str = Field(..., description="口味编码")
    addons: list[str] = Field(default_factory=list, description="可选加料编码列表")
    delivery_type: str = Field(default="pickup", description="交付方式：pickup / campus_delivery")
    allergies: str = Field(default="", description="忌口或过敏原备注")


class CreateOrderRequest(BaseModel):
    customer_name: str = Field(..., min_length=1, max_length=30)
    customer_phone_tail: str = Field(default="0000", max_length=11)
    delivery_date: str = Field(..., description="YYYY-MM-DD")
    delivery_slot: str = Field(..., description="交付时段")
    delivery_type: str = Field(default="pickup")
    delivery_address: str = Field(default="", max_length=100)
    size_inch: int = Field(..., description="4 / 6 / 8")
    flavor_code: str
    frosting_color: str = Field(default="ivory", description="奶油抹面色系")
    addons: list[str] = Field(default_factory=list)
    card_text: str = Field(default="", max_length=60)
    allergies: str = Field(default="", max_length=100)
    notes: str = Field(default="", max_length=200)
    source: str = Field(default="web_customer")


class UpdateStatusRequest(BaseModel):
    status: str = Field(..., description="目标状态：accepted / prepping / making / ready / completed / cancelled")
    operator: str = Field(default="店主手动")
    note: str = Field(default="", max_length=200)


class RestockRequest(BaseModel):
    ingredient_code: str
    add_qty: float
    reason: str = Field(default="采购入库", max_length=100)


@app.on_event("startup")
def _startup_init() -> None:
    """服务启动时确保数据库初始化；若为空库则自动灌入 30 天脱敏演示数据。"""
    init_db()
    existing = list_orders(limit=1)
    if not existing:
        seed_demo_data(reset=True)


@app.get("/api/health")
def api_health() -> dict[str, str]:
    return {"status": "ok", "service": "bakedesk"}


@app.get("/api/catalog")
def api_catalog() -> dict[str, Any]:
    return get_catalog()


@app.get("/api/summary")
def api_summary() -> dict[str, Any]:
    return get_dashboard_summary()


@app.get("/api/capacity/calendar")
def api_capacity_calendar(
    start_date: str | None = Query(default=None),
    days: int = Query(default=7, ge=1, le=30),
) -> list[dict[str, Any]]:
    try:
        return get_calendar_capacity(start_date=start_date, days=days)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/capacity/check")
def api_capacity_check(
    delivery_date: str = Query(...),
    size_inch: int | None = Query(default=None),
) -> dict[str, Any]:
    try:
        return check_daily_capacity(delivery_date=delivery_date, size_inch=size_inch)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/quote")
def api_quote(payload: QuoteRequest) -> dict[str, Any]:
    try:
        return calculate_quote(
            size_inch=payload.size_inch,
            flavor_code=payload.flavor_code,
            frosting_color=payload.frosting_color,
            addons=payload.addons,
            delivery_type=payload.delivery_type,
            allergies=payload.allergies,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/check-capacity-stock")
def api_check_capacity_stock(payload: QuoteRequest, delivery_date: str = Query(...)) -> dict[str, Any]:
    try:
        return check_capacity_and_stock(
            delivery_date=delivery_date,
            size_inch=payload.size_inch,
            flavor_code=payload.flavor_code,
            frosting_color=payload.frosting_color,
            addons=payload.addons,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/orders")
def api_list_orders(
    delivery_date: str | None = Query(default=None),
    status: str | None = Query(default=None),
    q: str | None = Query(default=None),
    allergy_only: bool = Query(default=False),
    limit: int = Query(default=100, ge=1, le=300),
) -> list[dict[str, Any]]:
    try:
        return list_orders(
            delivery_date=delivery_date,
            status=status,
            query=q,
            allergy_only=allergy_only,
            limit=limit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/orders/{order_id}")
def api_order_detail(order_id: str) -> dict[str, Any]:
    try:
        return get_order_detail(order_id)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/orders", status_code=201)
def api_create_order(payload: CreateOrderRequest) -> dict[str, Any]:
    try:
        return create_order(
            customer_name=payload.customer_name,
            customer_phone_tail=payload.customer_phone_tail,
            delivery_date=payload.delivery_date,
            delivery_slot=payload.delivery_slot,
            delivery_type=payload.delivery_type,
            delivery_address=payload.delivery_address,
            size_inch=payload.size_inch,
            flavor_code=payload.flavor_code,
            frosting_color=payload.frosting_color,
            addons=payload.addons,
            card_text=payload.card_text,
            allergies=payload.allergies,
            notes=payload.notes,
            source=payload.source,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/orders/{order_id}/status")
def api_update_order_status(order_id: str, payload: UpdateStatusRequest) -> dict[str, Any]:
    try:
        return update_order_status(
            order_id=order_id,
            new_status=payload.status,
            operator=payload.operator,
            note=payload.note,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/inventory")
def api_inventory(
    target_date: str | None = Query(default=None),
    days_ahead: int = Query(default=2, ge=1, le=7),
) -> dict[str, Any]:
    try:
        return get_inventory_and_shortage_report(target_date=target_date, days_ahead=days_ahead)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/inventory/restock")
def api_restock(payload: RestockRequest) -> dict[str, Any]:
    try:
        return restock_ingredient(
            ingredient_code=payload.ingredient_code,
            add_qty=payload.add_qty,
            reason=payload.reason,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/brief")
def api_ops_brief(
    target_date: str | None = Query(default=None),
    days_ahead: int = Query(default=2, ge=1, le=7),
) -> dict[str, Any]:
    try:
        return get_ops_and_restock_brief(target_date=target_date, days_ahead=days_ahead)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/demo/reset")
def api_reset_demo() -> dict[str, Any]:
    """一键重置 30 天脱敏模拟数据（便于录屏与答辩前还原初始状态）。"""
    return seed_demo_data(reset=True)


# 静态前端挂载
if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    index_file = FRONTEND_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="前端页面尚未构建")
    return FileResponse(str(index_file))
