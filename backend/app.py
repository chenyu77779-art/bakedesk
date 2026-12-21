"""焙单助手（BakeDesk）FastAPI Web 服务。

提供顾客自助定制下单、快递式进度查询、商家排单推进、原料库存与自动补料预警等 REST API，
并直接托管移动端优先（Mobile-First）的类小程序 H5 网页。
"""

from __future__ import annotations

import base64
from contextlib import asynccontextmanager
import re
from datetime import datetime
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import DATA_DIR, PROJECT_ROOT
from .db import init_db
from .seed_data import seed_demo_data
from .service import (
    attach_order_photo,
    calculate_quote,
    check_capacity_and_stock,
    check_daily_capacity,
    confirm_order_balance,
    confirm_order_deposit,
    confirm_order_photo,
    confirm_order_quote,
    create_message,
    create_order,
    create_or_update_review,
    get_calendar_capacity,
    get_catalog,
    get_dashboard_summary,
    get_inventory_and_shortage_report,
    get_ops_and_restock_brief,
    get_order_detail,
    list_merchant_message_threads,
    list_orders,
    list_public_reviews,
    list_reviews_with_ai_digest,
    list_thread_messages,
    reply_to_review,
    restock_ingredient,
    track_customer_orders,
    update_order_status,
)

FRONTEND_DIR = PROJECT_ROOT / "frontend"
UPLOADS_DIR = DATA_DIR / "uploads"
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

@asynccontextmanager
async def _lifespan(_app: FastAPI):
    """服务启动时确保数据库初始化；若为空库则自动灌入 30 天脱敏演示数据。"""
    init_db()
    existing = list_orders(limit=1)
    if not existing:
        seed_demo_data(reset=True)
    yield


app = FastAPI(
    title="焙单助手 BakeDesk API",
    description="校园私房定制蛋糕点单进度追踪 + 商家排单防爆单与原料缺口补货预警系统",
    version="1.0.0",
    lifespan=_lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def disable_static_cache(request, call_next):
    """禁用 HTML 与静态资源浏览器强缓存，确保迭代更新后普通刷新即刻生效。"""
    response = await call_next(request)
    if request.url.path == "/" or (
        request.url.path.startswith("/static/") and not request.url.path.startswith("/static/assets/")
    ):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
    elif request.url.path.startswith("/static/assets/"):
        response.headers["Cache-Control"] = "public, max-age=86400"
    return response


class QuoteRequest(BaseModel):
    size_inch: int = Field(..., description="蛋糕尺寸：4 / 6 / 8")
    cake_height: str = Field(default="standard", description="standard(双层) / tall(韩式加高三层)")
    sponge_code: str = Field(default="original", description="戚风胚编码")
    fillings: list[str] = Field(default_factory=list, description="1-3层自由搭配夹心编码")
    cream_flavor: str = Field(default="classic_milk", description="奶油基底口味")
    sweetness: str = Field(default="less_50", description="甜度")
    preset_code: str | None = Field(default=None, description="可选热门特调编码")
    addons: list[str] = Field(default_factory=list, description="可选加料编码列表")
    delivery_type: str = Field(
        default="pickup", description="交付方式：pickup / delivery_3km / delivery_6km / delivery_far"
    )
    allergies: str = Field(default="", description="忌口或过敏原备注")


class CreateOrderRequest(BaseModel):
    customer_name: str = Field(..., min_length=1, max_length=30)
    customer_phone_tail: str = Field(default="0000", max_length=11)
    delivery_date: str = Field(..., description="YYYY-MM-DD")
    delivery_slot: str = Field(..., description="交付时段")
    delivery_type: str = Field(default="pickup")
    delivery_address: str = Field(default="", max_length=100)
    size_inch: int = Field(..., description="4 / 6 / 8")
    cake_height: str = Field(default="standard")
    sponge_code: str = Field(default="original")
    fillings: list[str] = Field(default_factory=list)
    cream_flavor: str = Field(default="classic_milk")
    sweetness: str = Field(default="less_50")
    preset_code: str | None = Field(default=None)
    frosting_color: str = Field(default="ivory", description="奶油抹面色系")
    addons: list[str] = Field(default_factory=list)
    card_text: str = Field(default="", max_length=60)
    allergies: str = Field(default="", max_length=100)
    reference_image_data_url: str = Field(default="", description="顾客可选上传的参考样式图 Base64 DataURL")
    candle_number: str = Field(default="", max_length=12, description="选配数字蜡烛时填写的具体数字（如 20）")
    payment_method: str = Field(default="wechat", description="定金支付方式：wechat / alipay")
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


class UploadPhotoRequest(BaseModel):
    image_data_url: str = Field(..., description="前端压缩后的 data:image/...;base64,... 图片数据")
    note: str = Field(default="新鲜出炉成品拍照打卡，期待你的好评！", max_length=160)


class ConfirmDepositRequest(BaseModel):
    confirmed: bool = Field(default=True)
    operator: str = Field(default="店主手动")


class ConfirmQuoteRequest(BaseModel):
    art_fee: float = Field(..., ge=0, le=2000, description="造型/手绘工费（元）")
    note: str = Field(default="", max_length=120, description="核价说明")
    operator: str = Field(default="店主核价")


class CreateMessageRequest(BaseModel):
    thread_key: str = Field(default="", max_length=60)
    order_id: str = Field(default="", max_length=40)
    customer_name: str = Field(default="顾客", max_length=30)
    sender_role: str = Field(..., description="customer / merchant")
    content: str = Field(default="", max_length=300)
    image_data_url: str = Field(default="", description="可选留言附图 Base64 DataURL")


class CreateReviewRequest(BaseModel):
    rating: int = Field(..., ge=1, le=5)
    taste_rating: int = Field(default=5, ge=1, le=5)
    visual_rating: int = Field(default=5, ge=1, le=5)
    delivery_rating: int = Field(default=5, ge=1, le=5)
    tags: list[str] = Field(default_factory=list)
    comment: str = Field(default="", max_length=300)
    is_anonymous: bool = Field(default=False)
    photo_data_url: str = Field(default="", description="顾客可选上传的收货买家秀实拍图 Base64 DataURL")


class ReplyReviewRequest(BaseModel):
    reply_text: str = Field(..., min_length=1, max_length=300)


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
    cake_height: str = Query(default="standard"),
    delivery_slot: str | None = Query(default=None),
) -> dict[str, Any]:
    try:
        return check_daily_capacity(
            delivery_date=delivery_date,
            size_inch=size_inch,
            cake_height=cake_height,
            delivery_slot=delivery_slot,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/quote")
def api_quote(payload: QuoteRequest) -> dict[str, Any]:
    try:
        return calculate_quote(
            size_inch=payload.size_inch,
            cake_height=payload.cake_height,
            sponge_code=payload.sponge_code,
            fillings=payload.fillings,
            cream_flavor=payload.cream_flavor,
            sweetness=payload.sweetness,
            preset_code=payload.preset_code,
            addons=payload.addons,
            delivery_type=payload.delivery_type,
            allergies=payload.allergies,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/check-capacity-stock")
def api_check_capacity_stock(
    payload: QuoteRequest,
    delivery_date: str = Query(...),
    delivery_slot: str | None = Query(default=None),
) -> dict[str, Any]:
    try:
        return check_capacity_and_stock(
            delivery_date=delivery_date,
            size_inch=payload.size_inch,
            cake_height=payload.cake_height,
            sponge_code=payload.sponge_code,
            fillings=payload.fillings,
            cream_flavor=payload.cream_flavor,
            preset_code=payload.preset_code,
            addons=payload.addons,
            delivery_slot=delivery_slot,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/customer/track")
def api_customer_track(
    order_id: str = Query(default="", description="完整专属订单号（精确匹配）"),
    customer_name: str = Query(default="", description="下单称呼（需与4位尾号同时匹配）"),
    phone_tail: str = Query(default="", description="4位手机尾号"),
) -> list[dict[str, Any]]:
    """顾客端专用隐私隔离查单接口，严禁模糊遍历他人订单。"""
    try:
        return track_customer_orders(
            order_id=order_id,
            customer_name=customer_name,
            phone_tail=phone_tail,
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


def _save_base64_image(image_data_url: str, prefix: str) -> str:
    """校验并落盘前端压缩的 Base64 DataURL 图片到 data/uploads/，返回相对 URL。"""
    match = re.match(r"^data:image/(png|jpeg|jpg|webp);base64,(.+)$", image_data_url.strip(), re.DOTALL)
    if not match:
        raise HTTPException(status_code=400, detail="仅支持 PNG / JPG / WebP 格式图片")
    ext = "jpg" if match.group(1) in ("jpeg", "jpg") else match.group(1)
    try:
        raw_bytes = base64.b64decode(match.group(2), validate=True)
    except Exception as exc:
        raise HTTPException(status_code=400, detail="图片编码解析失败") from exc
    if len(raw_bytes) > 3 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="图片体积超过 3MB，请压缩后上传")

    safe_prefix = re.sub(r"[^A-Za-z0-9_-]", "", prefix)
    ts_tag = datetime.now().strftime("%Y%m%d%H%M%S%f")[:18]
    filename = f"{safe_prefix}_{ts_tag}.{ext}"
    UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
    (UPLOADS_DIR / filename).write_bytes(raw_bytes)
    return f"/uploads/{filename}"


@app.post("/api/orders", status_code=201)
def api_create_order(payload: CreateOrderRequest) -> dict[str, Any]:
    ref_photo_url = ""
    if payload.reference_image_data_url.strip():
        ref_photo_url = _save_base64_image(payload.reference_image_data_url, f"REF_{payload.delivery_date}")
    try:
        return create_order(
            customer_name=payload.customer_name,
            customer_phone_tail=payload.customer_phone_tail,
            delivery_date=payload.delivery_date,
            delivery_slot=payload.delivery_slot,
            delivery_type=payload.delivery_type,
            delivery_address=payload.delivery_address,
            size_inch=payload.size_inch,
            cake_height=payload.cake_height,
            sponge_code=payload.sponge_code,
            fillings=payload.fillings,
            cream_flavor=payload.cream_flavor,
            sweetness=payload.sweetness,
            preset_code=payload.preset_code,
            frosting_color=payload.frosting_color,
            addons=payload.addons,
            card_text=payload.card_text,
            allergies=payload.allergies,
            reference_photo_url=ref_photo_url,
            candle_number=payload.candle_number,
            payment_method=payload.payment_method,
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


@app.patch("/api/orders/{order_id}/quote")
def api_confirm_quote(order_id: str, payload: ConfirmQuoteRequest) -> dict[str, Any]:
    """商家看完参考样式图后确认造型/手绘工费，自动重算最终总价与 30% 定金。"""
    try:
        return confirm_order_quote(
            order_id=order_id,
            art_fee=payload.art_fee,
            note=payload.note,
            operator=payload.operator,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/orders/{order_id}/deposit")
def api_confirm_deposit(order_id: str, payload: ConfirmDepositRequest) -> dict[str, Any]:
    """商家一键核对/标记已收到顾客 30% 定金。"""
    try:
        return confirm_order_deposit(
            order_id=order_id,
            confirmed=payload.confirmed,
            operator=payload.operator,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.patch("/api/orders/{order_id}/balance")
def api_confirm_balance(order_id: str, payload: ConfirmDepositRequest) -> dict[str, Any]:
    """商家一键核对/标记已收齐顾客 70% 尾款（收齐后方可发车配送）。"""
    try:
        return confirm_order_balance(
            order_id=order_id,
            confirmed=payload.confirmed,
            operator=payload.operator,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/orders/{order_id}/photo")
def api_upload_order_photo(order_id: str, payload: UploadPhotoRequest) -> dict[str, Any]:
    """接收商家上传的成品拍照打卡图（Base64 DataURL），校验格式落盘至 data/uploads/ 并写入订单。"""
    photo_url = _save_base64_image(payload.image_data_url, order_id.strip().upper())
    try:
        return attach_order_photo(order_id=order_id, photo_url=photo_url, note=payload.note)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/orders/{order_id}/confirm-photo")
def api_confirm_order_photo(order_id: str) -> dict[str, Any]:
    """顾客查看出炉实拍图后确认颜值与写字无误，同意发车/自提。"""
    try:
        return confirm_order_photo(order_id=order_id)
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


# ==================== 双向留言（售前咨询 + 单内沟通）与收货评价 AI 提炼 API ====================

@app.get("/api/messages/thread")
def api_thread_messages(
    thread_key: str = Query(..., min_length=1),
    mark_read_for: str = Query(default=""),
) -> list[dict[str, Any]]:
    try:
        return list_thread_messages(thread_key=thread_key, mark_read_for=mark_read_for)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/merchant/messages")
def api_merchant_messages() -> list[dict[str, Any]]:
    return list_merchant_message_threads()


@app.post("/api/messages", status_code=201)
def api_create_message(payload: CreateMessageRequest) -> dict[str, Any]:
    msg_img_url = ""
    if payload.image_data_url.strip():
        msg_img_url = _save_base64_image(payload.image_data_url, "MSG")
    try:
        return create_message(
            thread_key=payload.thread_key or payload.order_id,
            sender_role=payload.sender_role,
            content=payload.content,
            customer_name=payload.customer_name,
            order_id=payload.order_id,
            image_url=msg_img_url,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/orders/{order_id}/review", status_code=201)
def api_submit_review(order_id: str, payload: CreateReviewRequest) -> dict[str, Any]:
    photo_url = ""
    if payload.photo_data_url.strip():
        photo_url = _save_base64_image(payload.photo_data_url, f"REV_{order_id.strip().upper()}")
    try:
        return create_or_update_review(
            order_id=order_id,
            rating=payload.rating,
            taste_rating=payload.taste_rating,
            visual_rating=payload.visual_rating,
            delivery_rating=payload.delivery_rating,
            tags=payload.tags,
            comment=payload.comment,
            is_anonymous=payload.is_anonymous,
            photo_url=photo_url,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.get("/api/public/reviews")
def api_public_reviews(limit: int = Query(default=12, ge=1, le=30)) -> dict[str, Any]:
    """顾客端脱敏口碑摘要与实评展示接口。"""
    return list_public_reviews(limit=limit)


@app.get("/api/reviews")
def api_list_reviews(filter_type: str = Query(default="all")) -> dict[str, Any]:
    return list_reviews_with_ai_digest(filter_type=filter_type)


@app.post("/api/reviews/{review_id}/reply")
def api_reply_review(review_id: int, payload: ReplyReviewRequest) -> dict[str, Any]:
    try:
        return reply_to_review(review_id=review_id, reply_text=payload.reply_text)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/demo/reset")
def api_reset_demo() -> dict[str, Any]:
    """一键重置 30 天脱敏模拟数据（便于录屏与答辩前还原初始状态）。"""
    return seed_demo_data(reset=True)


# 静态前端与成品打卡图挂载
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")
if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    index_file = FRONTEND_DIR / "index.html"
    if not index_file.exists():
        raise HTTPException(status_code=404, detail="前端页面尚未构建")
    return FileResponse(str(index_file))
