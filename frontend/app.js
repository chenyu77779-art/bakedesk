/**
 * 焙单助手 BakeDesk Atelier 前端交互逻辑（纯净高效版）
 * - 顾客端：小程序左专栏6分区导航 + 常规双层/韩式加高三层 + 16款自由夹心 + 5款奶油口味与甜度
 *          + 主动「🎂 看蛋糕」纯净预览（零打断弹窗）+ 上传参考样式网图 + 不土味祝福语灵感 + 隐私隔离查单
 * - 商家端：聚焦式按时段分组排单（默认今日待做、细节折叠防杂乱）+ 一键复制通知话术
 *          + 药丸百分比水位胶囊墙 + 顾客参考图与成品拍立得打卡对比闭环
 */

const state = {
  role: "customer",
  custTab: "order",
  merchTab: "orders",
  diySection: "presets", // presets | base | fillings | cream | notes | checkout
  catalog: null,
  calendar: [],
  summary: null,
  inventoryReport: null,
  showAllPills: false,
  showAllInvLogs: false,
  invCategory: "need_restock",
  invCategoryTouched: false,
  fillingCategory: "鲜果",
  creamSubTab: "flavor", // flavor | color | addon
  activeFillingSlot: 0,
  form: {
    delivery_date: "",
    delivery_slot: "下午 14:00-17:00",
    delivery_type: "pickup",
    size_inch: 6,
    cake_height: "standard",
    sponge_code: "original",
    fillings: ["", ""],
    cream_flavor: "classic_milk",
    sweetness: "less_50",
    preset_code: "",
    frosting_color: "ivory",
    addons: [],
    card_text: "",
    allergies: "",
    reference_image_data_url: "",
    payment_method: "wechat",
    hasCoated: false,
  },
  isCutaway: false,
  latestQuote: null,
  merchDateFilter: "today_todo", // today_todo | tomorrow | later | allergy | done
  expandedOrderIds: new Set(),
  expandedOrderChats: new Set(),
  editingReplyReviewIds: new Set(),
  reviewFilter: "all", // all | attention | positive
  msgFilter: "all", // all | unread | pre_sale | order
  msgThreads: [],
  selectedThreadKey: "",
  preChatDraftPhoto: "",
  merchChatDraftPhoto: "",
  orderChatDraftPhotos: {},
  reviewOrder: null,
  reviewDraft: {
    rating: 5,
    taste_rating: 5,
    visual_rating: 5,
    delivery_rating: 5,
    tags: [],
  },
  lastCreatedOrder: null,
  trackMode: "order_id",
  activeTrackParams: null,
  restockTarget: null,
  restockMode: "add", // add | sub
  photoUploadOrder: null,
  photoDraftDataUrl: "",
  inspireCursor: { bestie: 0, love: 0, grad: 0 },
};

const INSPIRE_TEXTS = {
  bestie: [
    "岁岁常欢愉，万事皆胜意",
    "Happy 20th · 闪闪发光",
    "祝你自由，祝你热烈",
    "永远明媚，永远被爱",
  ],
  love: [
    "今朝微醺，来日方长",
    "满眼星河，皆是你",
    "又是一年，偏爱给你",
    "与你并肩，岁岁年年",
  ],
  grad: [
    "前程似锦，一举上岸",
    "顶峰相见，未来可期",
    "答辩顺利，鲜花满路",
    "奔赴山海，保持热爱",
  ],
};

const MY_ORDERS_STORAGE_KEY = "bakedesk_my_order_ids_v1";
const PRECHAT_KEY_STORAGE = "bakedesk_prechat_thread_v1";
const PRECHAT_NAME_STORAGE = "bakedesk_prechat_name_v1";
const IMPROVE_TAGS_SET = new Set(["略偏甜腻", "奶油微化", "配饰移位", "写字一般", "配送偏慢", "水果偏酸", "胚体偏干"]);
const REVIEW_MOOD_TEXT = {
  5: "非常满意",
  4: "比较满意",
  3: "一般，有待改进",
  2: "不太满意",
  1: "很不满意",
};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg, type = "info") {
  const wrap = $("toastContainer");
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  wrap.appendChild(el);
  setTimeout(() => {
    el.style.opacity = "0";
    el.style.transform = "translateY(-6px)";
    el.style.transition = "all 0.2s ease";
    setTimeout(() => el.remove(), 220);
  }, 3200);
}

async function apiFetch(url, options = {}) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json", ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.detail || `请求失败（${res.status}）`);
  }
  return data;
}

function formatDateOffset(offsetDays) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function getWeekdayLabel(isoDate) {
  if (isoDate === formatDateOffset(0)) return "今天";
  if (isoDate === formatDateOffset(1)) return "明天";
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  return names[new Date(`${isoDate}T00:00:00`).getDay()];
}

function getMyLocalOrderIds() {
  try {
    const list = JSON.parse(localStorage.getItem(MY_ORDERS_STORAGE_KEY) || "[]");
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveMyLocalOrderId(orderId) {
  const list = getMyLocalOrderIds().filter((id) => id !== orderId);
  list.unshift(orderId);
  try {
    localStorage.setItem(MY_ORDERS_STORAGE_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    // 忽略无痕模式限制
  }
}

function clearMyLocalOrderIds() {
  try {
    localStorage.removeItem(MY_ORDERS_STORAGE_KEY);
  } catch {
    // 忽略
  }
}

function getMaxLayers() {
  return state.form.cake_height === "tall" ? 3 : 2;
}

function getSelectedFillingsList() {
  return state.form.fillings.slice(0, getMaxLayers()).filter(Boolean);
}

function isDeliveryOrder(deliveryType) {
  return Boolean(deliveryType && deliveryType !== "pickup");
}

function buildDirectTrackUrl(orderId) {
  return `${window.location.origin}/?mode=customer&track=${encodeURIComponent(orderId)}`;
}

function switchCreamSubTab(tabName) {
  state.creamSubTab = tabName;
  document.querySelectorAll("#creamCatTabs [data-ccat]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.ccat === tabName);
  });
  document.querySelectorAll("[data-cream-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.creamPanel === tabName);
  });
}

// ---------------- 手机端主动预览弹窗（仅用户点击「🎂 看蛋糕」时打开） ----------------
function openCakePreviewModal() {
  $("diyStageColumn").classList.add("spotlight-open");
}

function closeCakePreviewModal() {
  $("diyStageColumn").classList.remove("spotlight-open");
}

// ---------------- 左侧 6 分区专栏切换与徽章同步 ----------------
function switchDiySection(secName) {
  state.diySection = secName;
  document.querySelectorAll("#diySidebarNav [data-diy-sec]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.diySec === secName);
  });
  document.querySelectorAll(".diy-section-panels [data-sec-panel]").forEach((panel) => {
    panel.classList.toggle("active", panel.dataset.secPanel === secName);
  });
}

function updateSidebarNavBadges() {
  const maxL = getMaxLayers();
  const filledCount = getSelectedFillingsList().length;
  $("navMetaBase").textContent = `${state.form.size_inch}寸·${maxL}层`;
  $("navMetaFillings").textContent = `${filledCount}/${maxL}层`;

  const cfObj = state.catalog?.cream_flavors.find((c) => c.code === state.form.cream_flavor);
  const shortCf = (cfObj?.name || "原味").replace(/动物奶油|茶奶油|奶油|（含坚果）/g, "").slice(0, 4);
  $("navMetaCream").textContent = state.form.addons.length ? `${shortCf}+${state.form.addons.length}` : shortCf;

  const hasRef = Boolean(state.form.reference_image_data_url);
  const hasCard = Boolean(state.form.card_text.trim());
  const hasAllergy = Boolean(state.form.allergies.trim());
  $("navMetaNotes").textContent = hasRef ? "有参考图" : hasAllergy ? "有忌口" : hasCard ? "已写字" : "写字/传图";

  const custName = $("inputCustomerName")?.value.trim();
  $("navMetaCheckout").textContent = state.form.delivery_date
    ? custName
      ? "可提交"
      : state.form.delivery_date.slice(5)
    : "待填";
}

// ---------------- 纯净静态实时蛋糕 SVG 渲染（随选随更新，无多余跳动动画） ----------------
function updateHeightVisuals() {
  const isTall = state.form.cake_height === "tall";
  $("diyCakeSvg").classList.toggle("tall-mode", isTall);
  $("cakeTallExtraGroup").classList.toggle("hidden", !isTall);
}

function updateSpongeVisuals() {
  const sp = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code) || {
    hex_top: "#FBE3B6",
    hex_side_a: "#F8DB9F",
    hex_side_b: "#E4B265",
    stroke: "#D69E4E",
    speckle: "#C98F3E",
  };
  $("spongeStopA").setAttribute("stop-color", sp.hex_side_a);
  $("spongeStopB").setAttribute("stop-color", sp.hex_side_b);
  document.querySelectorAll(".sponge-side").forEach((el) => el.setAttribute("stroke", sp.stroke));
  document.querySelectorAll(".sponge-top").forEach((el) => {
    el.setAttribute("fill", sp.hex_top);
    el.setAttribute("stroke", sp.stroke);
  });
  document.querySelectorAll(".sponge-speckle").forEach((el) => el.setAttribute("fill", sp.speckle));
  if (!state.form.hasCoated) {
    $("cakeTopSurface").setAttribute("fill", sp.hex_top);
    $("cakeTopSurface").setAttribute("stroke", sp.stroke);
  }
}

function getFillingSvgAtY(fillingCode, baseY) {
  if (!fillingCode) return "";
  const fl = state.catalog?.fillings.find((f) => f.code === fillingCode);
  const col = fl?.color || "#E63946";

  if (fillingCode === "strawberry") {
    return `
      <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="71" ry="9" fill="#FFF7F4" stroke="#F4D3D3" stroke-width="1"/>
      <path class="filling-piece" d="M 97 ${baseY} Q 105 ${baseY - 11} 113 ${baseY} Q 105 ${baseY + 7} 97 ${baseY} Z" fill="#E63946"/>
      <path class="filling-piece" d="M 131 ${baseY + 2} Q 140 ${baseY - 10} 149 ${baseY + 2} Q 140 ${baseY + 9} 131 ${baseY + 2} Z" fill="#EF476F"/>
      <path class="filling-piece" d="M 169 ${baseY + 2} Q 178 ${baseY - 10} 187 ${baseY + 2} Q 178 ${baseY + 9} 169 ${baseY + 2} Z" fill="#E63946"/>
      <path class="filling-piece" d="M 204 ${baseY - 1} Q 212 ${baseY - 11} 220 ${baseY - 1} Q 212 ${baseY + 7} 204 ${baseY - 1} Z" fill="#EF476F"/>
    `;
  }
  if (fillingCode === "mango" || fillingCode === "white_peach") {
    const c1 = fillingCode === "mango" ? "#FFB703" : "#FFB5C5";
    const c2 = fillingCode === "mango" ? "#FB8500" : "#F28BA8";
    const bg = fillingCode === "mango" ? "#FFF2C2" : "#FFF0F4";
    return `
      <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="71" ry="9" fill="${bg}"/>
      <rect class="filling-piece" x="98" y="${baseY - 6}" width="16" height="10" rx="3.5" fill="${c1}"/>
      <rect class="filling-piece" x="128" y="${baseY - 4}" width="17" height="10" rx="3.5" fill="${c2}"/>
      <rect class="filling-piece" x="160" y="${baseY - 5}" width="17" height="10" rx="3.5" fill="${c1}"/>
      <rect class="filling-piece" x="195" y="${baseY - 6}" width="16" height="10" rx="3.5" fill="${c2}"/>
    `;
  }
  if (fillingCode === "green_grape") {
    return `
      <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="71" ry="9" fill="#F1FAEC"/>
      <ellipse class="filling-piece" cx="108" cy="${baseY}" rx="9" ry="6" fill="#90BE6D" stroke="#6E9E4C" stroke-width="1"/>
      <ellipse class="filling-piece" cx="138" cy="${baseY + 2}" rx="10" ry="6.2" fill="#A7D184" stroke="#6E9E4C" stroke-width="1"/>
      <ellipse class="filling-piece" cx="172" cy="${baseY + 2}" rx="10" ry="6.2" fill="#90BE6D" stroke="#6E9E4C" stroke-width="1"/>
      <ellipse class="filling-piece" cx="204" cy="${baseY}" rx="9" ry="6" fill="#A7D184" stroke="#6E9E4C" stroke-width="1"/>
    `;
  }
  if (fillingCode === "blueberry_jam" || fillingCode === "grape_boba") {
    const dotCol = fillingCode === "blueberry_jam" ? "#3F3D85" : "#A348A6";
    const bgCol = fillingCode === "blueberry_jam" ? "#CFCFF0" : "#F3D9F4";
    return `
      <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="71" ry="9" fill="${bgCol}"/>
      <circle class="filling-piece" cx="104" cy="${baseY}" r="5.5" fill="${dotCol}"/>
      <circle class="filling-piece" cx="125" cy="${baseY + 2}" r="5" fill="${dotCol}" opacity="0.88"/>
      <circle class="filling-piece" cx="148" cy="${baseY + 1}" r="5.8" fill="${dotCol}"/>
      <circle class="filling-piece" cx="172" cy="${baseY + 2}" r="5.2" fill="${dotCol}" opacity="0.9"/>
      <circle class="filling-piece" cx="195" cy="${baseY + 1}" r="5.5" fill="${dotCol}"/>
      <circle class="filling-piece" cx="214" cy="${baseY - 1}" r="4.8" fill="${dotCol}" opacity="0.85"/>
    `;
  }
  if (fillingCode === "pull_mochi") {
    return `
      <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="71" ry="9.5" fill="#FFFDFB" stroke="#E5D6C8" stroke-width="1.2"/>
      <ellipse class="filling-piece" cx="118" cy="${baseY + 1}" rx="18" ry="5.5" fill="#FFFFFF" stroke="#E0CFC0" stroke-width="1"/>
      <ellipse class="filling-piece" cx="162" cy="${baseY + 2}" rx="20" ry="6" fill="#FFFFFF" stroke="#E0CFC0" stroke-width="1"/>
      <ellipse class="filling-piece" cx="202" cy="${baseY + 1}" rx="16" ry="5.5" fill="#FFFFFF" stroke="#E0CFC0" stroke-width="1"/>
    `;
  }
  if (fillingCode === "oreo_valrhona" || fillingCode === "hazelnut_crunch" || fillingCode === "salted_yolk_floss") {
    const cMain = col;
    const cSub = fillingCode === "oreo_valrhona" ? "#1E1816" : fillingCode === "hazelnut_crunch" ? "#543018" : "#F3B63F";
    return `
      <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="71" ry="9" fill="${cMain}" opacity="0.28"/>
      <circle class="filling-piece" cx="105" cy="${baseY}" r="5.5" fill="${cMain}"/>
      <rect class="filling-piece" x="122" y="${baseY - 4}" width="11" height="8" rx="3" fill="${cSub}"/>
      <circle class="filling-piece" cx="152" cy="${baseY + 2}" r="6" fill="${cMain}"/>
      <rect class="filling-piece" x="172" y="${baseY - 4}" width="12" height="8" rx="3" fill="${cSub}"/>
      <circle class="filling-piece" cx="204" cy="${baseY}" r="5.8" fill="${cMain}"/>
    `;
  }

  return `
    <ellipse class="filling-piece" cx="160" cy="${baseY}" rx="72" ry="9.5" fill="${col}" stroke="rgba(0,0,0,0.12)" stroke-width="1"/>
    <path class="filling-piece" d="M 94 ${baseY} Q 116 ${baseY + 8} 138 ${baseY} Q 160 ${baseY + 8} 182 ${baseY} Q 204 ${baseY + 8} 226 ${baseY}" fill="none" stroke="rgba(255,255,255,0.52)" stroke-width="3.2" stroke-linecap="round"/>
  `;
}

function syncCakePreviewSvg() {
  const maxL = getMaxLayers();
  $("cakeFillingLayer1").innerHTML = getFillingSvgAtY(state.form.fillings[0], 204);
  $("cakeFillingLayer2").innerHTML = getFillingSvgAtY(state.form.fillings[1], 171);
  $("cakeFillingLayer3").innerHTML = maxL === 3 ? getFillingSvgAtY(state.form.fillings[2], 139) : "";

  if (getSelectedFillingsList().length >= maxL) {
    state.form.hasCoated = true;
  }
  updateHeightVisuals();
  updateSpongeVisuals();
  updateFrostingVisuals();
  renderCakeAddonsSvg();
  updateCakePlaqueAndHeader();
}

function updateFrostingVisuals() {
  const coat = $("cakeFrostingCoat");
  const topSurf = $("cakeTopSurface");
  const piping = $("cakeCreamPiping");
  const colors = state.catalog?.frosting_colors || [];
  const chosen = colors.find((c) => c.code === state.form.frosting_color) || {
    hex_top: "#FFFDF9",
    hex_side: "#F8EFE4",
    stroke: "#EAD9C7",
  };

  if (!state.form.hasCoated) {
    coat.classList.add("uncoated");
    piping.classList.add("uncoated");
    updateSpongeVisuals();
    return;
  }

  coat.classList.remove("uncoated");
  piping.classList.remove("uncoated");
  coat.setAttribute("fill", chosen.hex_side);
  coat.setAttribute("stroke", chosen.stroke);
  topSurf.setAttribute("fill", chosen.hex_top);
  topSurf.setAttribute("stroke", chosen.stroke);
  piping.setAttribute("fill", chosen.hex_top);
  piping.setAttribute("stroke", chosen.stroke);
}

function renderCakeAddonsSvg() {
  const addons = new Set(state.form.addons);

  $("addonFruitLayer").innerHTML = addons.has("extra_fruit")
    ? `
      <g class="addon-pop">
        <path d="M 118 132 Q 126 116 134 132 Q 126 139 118 132 Z" fill="#E63946"/>
        <path d="M 123 121 L 126 125 L 129 121 Z" fill="#2A9D8F"/>
        <path d="M 148 129 Q 158 112 168 129 Q 158 137 148 129 Z" fill="#D62828"/>
        <path d="M 155 117 L 158 122 L 161 117 Z" fill="#2A9D8F"/>
        <path d="M 184 132 Q 192 116 200 132 Q 192 139 184 132 Z" fill="#E63946"/>
        <path d="M 189 121 L 192 125 L 195 121 Z" fill="#2A9D8F"/>
        <circle cx="140" cy="134" r="5" fill="#3D405B"/>
        <circle cx="176" cy="134" r="5" fill="#3D405B"/>
      </g>
    `
    : "";

  $("addonMacaronLayer").innerHTML = addons.has("macaron_ring")
    ? `
      <g class="addon-pop">
        <ellipse cx="102" cy="139" rx="9" ry="5.5" fill="#FFB5C2" stroke="#E891A1" stroke-width="1"/>
        <line x1="94" y1="139" x2="110" y2="139" stroke="#FFF" stroke-width="1.6"/>
        <ellipse cx="218" cy="139" rx="9" ry="5.5" fill="#FDE49B" stroke="#E4C16B" stroke-width="1"/>
        <line x1="210" y1="139" x2="226" y2="139" stroke="#FFF" stroke-width="1.6"/>
        <ellipse cx="160" cy="147" rx="9" ry="5" fill="#BCE3C5" stroke="#8FBF9B" stroke-width="1"/>
        <line x1="152" y1="147" x2="168" y2="147" stroke="#FFF" stroke-width="1.6"/>
      </g>
    `
    : "";

  $("addonCrownLayer").innerHTML = addons.has("crown_topper")
    ? `
      <g class="addon-pop">
        <path d="M 138 124 L 143 100 L 154 114 L 160 95 L 166 114 L 177 100 L 182 124 Z"
              fill="#F3C969" stroke="#C89226" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="143" cy="99" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="160" cy="94" r="3.6" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="177" cy="99" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <rect x="137" y="122" width="46" height="5" rx="2.5" fill="#E3B146" stroke="#C89226" stroke-width="1"/>
      </g>
    `
    : "";

  const candleX = addons.has("crown_topper") ? 198 : 160;
  $("addonCandleLayer").innerHTML = addons.has("number_candle")
    ? `
      <g class="addon-pop">
        <rect x="${candleX - 3.5}" y="94" width="7" height="35" rx="3" fill="#F8D277" stroke="#C99228" stroke-width="1.2"/>
        <line x1="${candleX - 3}" y1="102" x2="${candleX + 3}" y2="106" stroke="#FFF4D1" stroke-width="1.4"/>
        <line x1="${candleX - 3}" y1="112" x2="${candleX + 3}" y2="116" stroke="#FFF4D1" stroke-width="1.4"/>
        <path d="M ${candleX} 79 Q ${candleX + 6} 88 ${candleX} 93 Q ${candleX - 6} 88 ${candleX} 79 Z" fill="#FF9F1C"/>
        <path d="M ${candleX} 84 Q ${candleX + 3} 89 ${candleX} 92 Q ${candleX - 3} 89 ${candleX} 84 Z" fill="#FFF3B0"/>
      </g>
    `
    : "";

  $("addonRibbonLayer").innerHTML = addons.has("ribbon_bow")
    ? `
      <g class="addon-pop">
        <path d="M 86 223 Q 160 237 234 223" fill="none" stroke="#9B2226" stroke-width="5.5" stroke-linecap="round"/>
        <path d="M 160 229 Q 142 219 138 232 Q 144 241 160 231 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 160 229 Q 178 219 182 232 Q 176 241 160 231 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 157 232 L 146 250 L 154 248 L 160 234 Z" fill="#9B2226"/>
        <path d="M 163 232 L 174 250 L 166 248 L 160 234 Z" fill="#9B2226"/>
        <circle cx="160" cy="230" r="4" fill="#D43D42" stroke="#7A181B" stroke-width="1.2"/>
      </g>
    `
    : "";
}

function getOrCreatePreChatKey() {
  try {
    let key = localStorage.getItem(PRECHAT_KEY_STORAGE);
    if (!key) {
      key = `PRE-${Math.random().toString(36).slice(2, 10).toUpperCase()}`;
      localStorage.setItem(PRECHAT_KEY_STORAGE, key);
    }
    return key;
  } catch {
    return "PRE-LOCAL01";
  }
}

function estimateVisualUnits(str) {
  let u = 0;
  for (const ch of str) {
    u += ch.charCodeAt(0) > 127 ? 1 : 0.56;
  }
  return u;
}

function splitPlaqueTextTwoLines(text) {
  const clean = text.trim();
  if (estimateVisualUnits(clean) <= 7.2) {
    return [clean];
  }
  // 优先按中间附近的标点/空格自然断行（如「岁岁常欢愉，万事皆胜意」）
  const mid = clean.length / 2;
  let bestIdx = -1;
  let bestDist = 999;
  for (let i = 1; i < clean.length - 1; i++) {
    if ("，,· 、！!—-/|".includes(clean[i])) {
      const dist = Math.abs(i - mid);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
  }
  let line1 = "";
  let line2 = "";
  if (bestIdx > 0 && bestIdx <= 10 && clean.length - bestIdx - 1 <= 10) {
    line1 = clean.slice(0, bestIdx).trim();
    line2 = clean.slice(bestIdx + 1).trim();
  } else {
    const cut = Math.ceil(clean.length / 2);
    line1 = clean.slice(0, cut).trim();
    line2 = clean.slice(cut).trim();
  }
  const clipLine = (s) => {
    let out = "";
    let u = 0;
    for (const ch of s) {
      const w = ch.charCodeAt(0) > 127 ? 1 : 0.56;
      if (u + w > 8.2) return `${out}…`;
      out += ch;
      u += w;
    }
    return out;
  };
  return [clipLine(line1), clipLine(line2)];
}

function updateCakePlaqueAndHeader() {
  const cardText = state.form.card_text.trim();
  const plaque = $("cakeCardPlaque");
  const rect = $("cakeCardPlaqueRect");
  const t1 = $("cakeCardTextSvg");
  const t2 = $("cakeCardTextSvg2");
  if (cardText) {
    plaque.classList.remove("hidden");
    const lines = splitPlaqueTextTwoLines(cardText);
    if (lines.length === 1) {
      const u = estimateVisualUnits(lines[0]);
      const w = Math.max(82, Math.min(138, Math.round(u * 12.2 + 22)));
      rect.setAttribute("x", String(160 - w / 2));
      rect.setAttribute("y", "211");
      rect.setAttribute("width", String(w));
      rect.setAttribute("height", "24");
      t1.setAttribute("y", "226.5");
      t1.setAttribute("font-size", "10");
      t1.textContent = lines[0];
      t2.classList.add("hidden");
      t2.textContent = "";
    } else {
      const maxU = Math.max(estimateVisualUnits(lines[0]), estimateVisualUnits(lines[1]));
      const w = Math.max(96, Math.min(142, Math.round(maxU * 10.6 + 24)));
      rect.setAttribute("x", String(160 - w / 2));
      rect.setAttribute("y", "204");
      rect.setAttribute("width", String(w));
      rect.setAttribute("height", "34");
      t1.setAttribute("y", "218");
      t1.setAttribute("font-size", "9");
      t1.textContent = lines[0];
      t2.classList.remove("hidden");
      t2.setAttribute("y", "231");
      t2.setAttribute("font-size", "9");
      t2.textContent = lines[1];
    }
  } else {
    plaque.classList.add("hidden");
  }

  const htTag = state.form.cake_height === "tall" ? "韩式加高3层" : "常规双层";
  const spObj = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code);
  const fList = getSelectedFillingsList().map(
    (code) => state.catalog?.fillings.find((f) => f.code === code)?.name || code
  );
  if (fList.length) {
    $("diyLiveSpec").textContent = `${state.form.size_inch}寸${htTag} · ${spObj?.name || ""}`;
    $("diyEyebrowText").textContent = `夹心：${fList.join(" + ")}`;
    $("cakeActionCaption").textContent = state.isCutaway
      ? `🔪 切面透视 · ${getMaxLayers() + 1}层胚 + ${fList.length}层夹心`
      : "实时效果预览 · 点右上角可切面看夹心";
  } else {
    $("diyLiveSpec").textContent = `${state.form.size_inch}寸${htTag} · ${spObj?.name || "毛坯戚风胚"}`;
    $("diyEyebrowText").textContent = "蛋糕实时预览 · 100% 动物淡奶油";
    $("cakeActionCaption").textContent = "实时效果预览 · 选好夹心与外衣自动同步";
  }

  const svg = $("diyCakeSvg");
  svg.classList.remove("size-4", "size-6", "size-8");
  svg.classList.add(`size-${state.form.size_inch}`);
  updateSidebarNavBadges();
}

// ---------------- 顾客端 6 分区选项渲染 ----------------
function setCakeHeightMode(heightCode) {
  state.form.cake_height = heightCode === "tall" ? "tall" : "standard";
  const maxL = getMaxLayers();
  if (maxL === 3 && state.form.fillings.length < 3) {
    state.form.fillings.push("");
  } else if (maxL === 2 && state.form.fillings.length > 2) {
    state.form.fillings = state.form.fillings.slice(0, 2);
  }
  if (state.activeFillingSlot >= maxL) {
    state.activeFillingSlot = maxL - 1;
  }
  syncCakePreviewSvg();
  renderCatalogOptions();
  renderCalendar();
  refreshQuoteAndGuard();
}

function applyPresetCombo(preset) {
  state.form.preset_code = preset.code;
  state.form.cake_height = preset.cake_height || "standard";
  const maxL = getMaxLayers();
  state.form.sponge_code = preset.sponge_code;
  state.form.fillings = Array.from({ length: maxL }, (_, i) => preset.fillings[i] || "");
  state.form.cream_flavor = preset.cream_flavor || "classic_milk";
  state.form.sweetness = preset.sweetness || "less_50";
  state.form.frosting_color = preset.frosting_color || "ivory";
  state.form.hasCoated = true;
  state.activeFillingSlot = maxL - 1;
  syncCakePreviewSvg();
  renderCatalogOptions();
  renderCalendar();
  refreshQuoteAndGuard();
  showToast(`已套用「${preset.name}」配方，可继续微调或去填日期下单！`, "success");
}

function renderFillingSlotsBar() {
  const maxL = getMaxLayers();
  const bar = $("fillingSlotsBar");
  $("fillingRuleHint").textContent = maxL === 3 ? "韩式加高 · 任选 3 层夹心" : "常规经典 · 任选 2 层夹心";

  const layerLabels = ["第 1 层（下层）", "第 2 层（中层）", "第 3 层（加高上层）"];
  bar.innerHTML = Array.from({ length: maxL }, (_, idx) => {
    const code = state.form.fillings[idx];
    const obj = state.catalog?.fillings.find((f) => f.code === code);
    const activeCls = state.activeFillingSlot === idx ? "active" : "";
    const filledCls = obj ? "filled" : "";
    const extra = obj ? Number(obj.extra_by_size?.[state.form.size_inch] || 0) : 0;
    return `
      <button type="button" class="slot-box ${activeCls} ${filledCls}" data-slot-idx="${idx}">
        <span class="slot-tag">${layerLabels[idx]}</span>
        <strong>
          ${
            obj
              ? `<span class="filling-dot" style="background:${obj.color}"></span>${escapeHtml(obj.name)}${extra > 0 ? ` (+¥${extra})` : ""}`
              : "点下方选料填入"
          }
        </strong>
      </button>`;
  }).join("");

  bar.querySelectorAll("[data-slot-idx]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.activeFillingSlot = Number(btn.dataset.slotIdx);
      renderFillingSlotsBar();
    });
  });
}

function renderCalendar() {
  const grid = $("calendarGrid");
  if (!state.calendar.length) {
    grid.innerHTML = `<div class="empty-state">暂无可预约档期</div>`;
    return;
  }
  const szCap = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch)?.capacity_cost ?? 1.0;
  const htExtra = state.catalog?.heights.find((h) => h.code === state.form.cake_height)?.capacity_extra ?? 0.0;
  const needed = Number((szCap + htExtra).toFixed(2));

  if (!state.form.delivery_date) {
    const firstOk = state.calendar.find((d) => d.remaining_points + 1e-9 >= needed);
    if (firstOk) state.form.delivery_date = firstOk.date;
  }

  // 彻底去书面化：顾客只看到「可约 / 快约满 / 仅可约4寸 / 已约满」
  grid.innerHTML = state.calendar
    .map((day) => {
      const canFit = day.remaining_points + 1e-9 >= needed;
      const isFull = !canFit;
      const cls = ["cal-day-btn", isFull ? "full" : day.load_level, state.form.delivery_date === day.date ? "selected" : ""]
        .filter(Boolean)
        .join(" ");
      let capText = "可约";
      if (isFull) {
        capText = day.remaining_points >= 0.5 ? "仅可约4寸" : "已约满";
      } else if (day.load_level === "tight") {
        capText = "快约满";
      }
      return `
        <button type="button" class="${cls}" data-pick-date="${day.date}" ${isFull ? "disabled" : ""}>
          <span class="cal-weekday">${getWeekdayLabel(day.date)}</span>
          <span class="cal-md">${day.date.slice(5)}</span>
          <span class="cal-cap ${isFull ? "full" : day.load_level}">${capText}</span>
        </button>`;
    })
    .join("");

  grid.querySelectorAll("[data-pick-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_date = btn.dataset.pickDate;
      renderCalendar();
      updateSidebarNavBadges();
      refreshQuoteAndGuard();
    });
  });
  updateSidebarNavBadges();
}

function renderCatalogOptions() {
  const cat = state.catalog;
  if (!cat) return;

  // 1. 主理人搭配 6 款（附对应食材实拍迷你圆图，精致克制）
  $("presetGrid").innerHTML = cat.presets
    .map((p) => {
      const spImg = cat.sponges.find((s) => s.code === p.sponge_code)?.image;
      const flImgs = (p.fillings || [])
        .map((code) => cat.fillings.find((f) => f.code === code)?.image)
        .filter(Boolean);
      const thumbs = [spImg, ...flImgs].filter(Boolean).slice(0, 4);
      return `
      <button type="button" class="preset-card ${state.form.preset_code === p.code ? "selected" : ""}" data-preset="${p.code}">
        <div class="preset-thumb-strip">
          <div class="preset-thumbs">
            ${thumbs.map((src) => `<img class="preset-mini-img" src="${src}" alt="" loading="lazy" />`).join("")}
          </div>
          <span class="opt-tag ${p.badge.includes("坚果") ? "nut" : ""}">${escapeHtml(p.badge)}</span>
        </div>
        <div class="preset-title-row">
          <span class="preset-name">${escapeHtml(p.name)}</span>
        </div>
        <span class="opt-desc">${escapeHtml(p.desc)}</span>
      </button>`;
    })
    .join("");
  $("presetGrid").querySelectorAll("[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const p = cat.presets.find((x) => x.code === btn.dataset.preset);
      if (p) applyPresetCombo(p);
    });
  });

  // 2. 尺寸选择
  $("sizeGrid").innerHTML = cat.sizes
    .map(
      (sz) => `
      <button type="button" class="opt-card ${state.form.size_inch === sz.size_inch ? "selected" : ""}" data-size="${sz.size_inch}">
        <div class="opt-title-row">
          <span class="opt-title">${sz.size_inch}寸</span>
          <span class="opt-price">¥${sz.base_price}</span>
        </div>
        <span class="opt-desc">${escapeHtml(sz.label.replace(/^\d寸/, ""))}</span>
      </button>`
    )
    .join("");
  $("sizeGrid").querySelectorAll("[data-size]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.size_inch = Number(btn.dataset.size);
      syncCakePreviewSvg();
      renderCatalogOptions();
      renderCalendar();
      refreshQuoteAndGuard();
    });
  });

  // 3. 层高选择
  $("heightGrid").innerHTML = cat.heights
    .map(
      (h) => `
      <button type="button" class="opt-card ${state.form.cake_height === h.code ? "selected" : ""}" data-height="${h.code}">
        <div class="opt-title-row">
          <span class="opt-title">${escapeHtml(h.short_name)}</span>
          <span class="opt-price">${h.extra_price > 0 ? `+¥${h.extra_price}` : "默认"}</span>
        </div>
        <span class="opt-desc">${escapeHtml(h.desc)}</span>
      </button>`
    )
    .join("");
  $("heightGrid").querySelectorAll("[data-height]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.preset_code = "";
      setCakeHeightMode(btn.dataset.height);
    });
  });

  // 4. 4 款现烤风味胚（配真实戚风胚微距实拍图）
  $("spongeGrid").innerHTML = cat.sponges
    .map(
      (sp) => `
      <button type="button" class="opt-card photo-card ${state.form.sponge_code === sp.code ? "selected" : ""}" data-sponge="${sp.code}">
        <div class="ing-thumb-wrap round">
          <img class="ing-thumb" src="${escapeHtml(sp.image)}" alt="${escapeHtml(sp.name)}" loading="lazy" />
        </div>
        <div class="photo-card-body">
          <div class="opt-title-row">
            <span class="opt-title">${escapeHtml(sp.name)}</span>
            <span class="opt-price">${sp.extra_price > 0 ? `+¥${sp.extra_price}` : "默认"}</span>
          </div>
          <span class="opt-desc">${escapeHtml(sp.desc)}</span>
        </div>
      </button>`
    )
    .join("");
  $("spongeGrid").querySelectorAll("[data-sponge]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.sponge_code = btn.dataset.sponge;
      state.form.preset_code = "";
      syncCakePreviewSvg();
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 5. 16 款自由夹心（按 3 个独立分类展示，配暖白底圆形微距实拍小图）
  renderFillingSlotsBar();
  const maxL = getMaxLayers();
  const activeFillings = state.form.fillings.slice(0, maxL);
  const visibleFillings = cat.fillings.filter((f) => f.category === state.fillingCategory);

  $("fillingGrid").innerHTML = visibleFillings
    .map((fl) => {
      const extra = Number(fl.extra_by_size?.[state.form.size_inch] || 0);
      const hitLayers = activeFillings
        .map((code, i) => (code === fl.code ? `第${i + 1}层` : ""))
        .filter(Boolean);
      const selected = hitLayers.length > 0;
      return `
        <button type="button" class="opt-card photo-card ${selected ? "selected" : ""}" data-filling="${fl.code}">
          <div class="ing-thumb-wrap round">
            <img class="ing-thumb" src="${escapeHtml(fl.image)}" alt="${escapeHtml(fl.name)}" loading="lazy" />
          </div>
          <div class="photo-card-body">
            <div class="opt-title-row">
              <span class="opt-title">${escapeHtml(fl.name)}</span>
              <span class="opt-price">${extra > 0 ? `+¥${extra}` : "免费选"}</span>
            </div>
            <span class="opt-desc">${escapeHtml(fl.desc)}</span>
            ${
              hitLayers.length || fl.contains_nuts
                ? `<div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:2px;">
                    ${hitLayers.length ? `<span class="opt-tag">${hitLayers.join("+")}</span>` : ""}
                    ${fl.contains_nuts ? `<span class="opt-tag nut">含坚果</span>` : ""}
                  </div>`
                : ""
            }
          </div>
        </button>`;
    })
    .join("");

  $("fillingGrid").querySelectorAll("[data-filling]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.filling;
      const targetSlot = state.activeFillingSlot;
      state.form.fillings[targetSlot] = code;
      state.form.preset_code = "";
      const nextEmpty = state.form.fillings.slice(0, maxL).findIndex((x) => !x);
      state.activeFillingSlot = nextEmpty >= 0 ? nextEmpty : (targetSlot + 1) % maxL;
      syncCakePreviewSvg();
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 6. 5 款奶油基底口味（带奶花实拍小图）
  $("creamFlavorGrid").innerHTML = cat.cream_flavors
    .map(
      (cf) => `
      <button type="button" class="opt-card photo-card ${state.form.cream_flavor === cf.code ? "selected" : ""}" data-cream-flavor="${cf.code}">
        <div class="ing-thumb-wrap round">
          <img class="ing-thumb" src="${escapeHtml(cf.image)}" alt="${escapeHtml(cf.name)}" loading="lazy" />
        </div>
        <div class="photo-card-body">
          <div class="opt-title-row">
            <span class="opt-title">${escapeHtml(cf.name)}</span>
            <span class="opt-price">${cf.extra_price > 0 ? `+¥${cf.extra_price}` : "默认"}</span>
          </div>
          <span class="opt-desc">${escapeHtml(cf.desc)}</span>
          ${cf.contains_nuts ? `<span class="opt-tag nut">含坚果</span>` : ""}
        </div>
      </button>`
    )
    .join("");
  $("creamFlavorGrid").querySelectorAll("[data-cream-flavor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.cream_flavor = btn.dataset.creamFlavor;
      state.form.hasCoated = true;
      syncCakePreviewSvg();
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 7. 甜度
  $("sweetnessPills").innerHTML = cat.sweetness_options
    .map(
      (sw) => `
      <button type="button" class="pill-btn ${state.form.sweetness === sw.code ? "selected" : ""}" data-sweetness="${sw.code}">
        ${escapeHtml(sw.name)}
      </button>`
    )
    .join("");
  $("sweetnessPills").querySelectorAll("[data-sweetness]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.sweetness = btn.dataset.sweetness;
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 8. 奶油外衣色系
  $("frostingColorRow").innerHTML = cat.frosting_colors
    .map(
      (c) => `
      <button type="button" class="swatch-btn ${state.form.frosting_color === c.code ? "selected" : ""}" data-frosting="${c.code}">
        <span class="swatch-dot" style="background:${c.hex_side}"></span>
        <span>${escapeHtml(c.name)}</span>
      </button>`
    )
    .join("");
  $("frostingColorRow").querySelectorAll("[data-frosting]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.frosting_color = btn.dataset.frosting;
      state.form.hasCoated = true;
      syncCakePreviewSvg();
      renderCatalogOptions();
    });
  });

  // 9. DIY 装饰配件（带实拍小图 + 计数角标）
  $("creamAddonTabCount").textContent = state.form.addons.length ? `(${state.form.addons.length})` : "";
  $("addonGrid").innerHTML = cat.addons
    .map((ad) => {
      const picked = state.form.addons.includes(ad.code);
      return `
        <button type="button" class="opt-card photo-card ${picked ? "selected" : ""}" data-addon="${ad.code}">
          <div class="ing-thumb-wrap">
            <img class="ing-thumb" src="${escapeHtml(ad.image)}" alt="${escapeHtml(ad.name)}" loading="lazy" />
          </div>
          <div class="photo-card-body">
            <div class="opt-title-row">
              <span class="opt-title">${picked ? "✓ " : ""}${escapeHtml(ad.name)}</span>
              <span class="opt-price">+¥${ad.price}</span>
            </div>
            <span class="opt-desc">${picked ? "已加入装点" : "点选添加"}</span>
          </div>
        </button>`;
    })
    .join("");
  $("addonGrid").querySelectorAll("[data-addon]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.addon;
      const idx = state.form.addons.indexOf(code);
      if (idx >= 0) {
        state.form.addons.splice(idx, 1);
      } else {
        state.form.addons.push(code);
        state.form.hasCoated = true;
      }
      syncCakePreviewSvg();
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 10. 交付时段 & 真实私房蛋糕交付方式（到店自提 vs 同城专送 3 档距离）
  $("slotPills").innerHTML = cat.delivery_slots
    .map(
      (slot) => `
      <button type="button" class="pill-btn ${state.form.delivery_slot === slot ? "selected" : ""}" data-slot="${escapeHtml(slot)}">
        ${escapeHtml(slot)}
      </button>`
    )
    .join("");
  $("slotPills").querySelectorAll("[data-slot]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_slot = btn.dataset.slot;
      renderCatalogOptions();
    });
  });

  const isDeliv = isDeliveryOrder(state.form.delivery_type);
  document.querySelectorAll("#deliveryModeTabs [data-dmode]").forEach((btn) => {
    btn.classList.toggle("selected", (btn.dataset.dmode === "delivery") === isDeliv);
  });
  $("pickupHintBox").classList.toggle("hidden", isDeliv);
  $("addressFieldWrap").classList.toggle("hidden", !isDeliv);

  const deliveryTiers = cat.delivery_types.filter((dt) => dt.requires_address);
  $("deliveryTierPills").innerHTML = deliveryTiers
    .map((dt) => {
      const label =
        dt.code === "delivery_3km" ? "3公里内" : dt.code === "delivery_6km" ? "3–6公里" : "超出6公里";
      return `
      <button type="button" class="delivery-tier-btn ${state.form.delivery_type === dt.code ? "selected" : ""}" data-dtier="${dt.code}">
        <strong>${label}</strong>
        <span class="tier-badge">${escapeHtml(dt.badge || (dt.fee > 0 ? `+¥${dt.fee}` : "免配送费"))}</span>
      </button>`;
    })
    .join("");
  $("deliveryTierPills").querySelectorAll("[data-dtier]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_type = btn.dataset.dtier;
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  const activeTierObj = deliveryTiers.find((d) => d.code === state.form.delivery_type);
  if (activeTierObj) {
    $("deliveryTierHint").textContent = `${activeTierObj.desc}；建议将送达时间选在开吃前 1–2 小时。`;
  }

  updateSidebarNavBadges();
}

async function refreshQuoteAndGuard() {
  const guardEl = $("formGuardAlert");
  const ribbonEl = $("diyAllergyRibbon");
  const stageCard = $("diyStageCard");
  const submitBtn = $("btnSubmitOrder");

  const allergyText = state.form.allergies.trim();
  if (allergyText) {
    ribbonEl.classList.remove("hidden", "conflict");
    ribbonEl.textContent = `🛡️ 已记录严格忌口：${allergyText}`;
  } else {
    ribbonEl.classList.add("hidden");
  }

  const chosenFillings = getSelectedFillingsList();
  if (!chosenFillings.length) {
    const baseSize = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch);
    const spObj = state.catalog?.sponges.find((s) => s.code === state.form.sponge_code);
    const htObj = state.catalog?.heights.find((h) => h.code === state.form.cake_height);
    const startPrice = (baseSize?.base_price || 158) + (spObj?.extra_price || 0) + (htObj?.extra_price || 0);
    $("quoteTotalPrice").textContent = `${startPrice}起`;
    $("quoteDepositTag").textContent = "请选夹心";
    $("quoteBreakdownText").textContent = "选一款热门特调或进「自选夹心」自由搭配";
    guardEl.classList.add("hidden");
    stageCard.classList.remove("danger-flash");
    submitBtn.disabled = false;
    return;
  }

  try {
    const quote = await apiFetch("/api/quote", {
      method: "POST",
      body: JSON.stringify({
        size_inch: state.form.size_inch,
        cake_height: state.form.cake_height,
        sponge_code: state.form.sponge_code,
        fillings: chosenFillings,
        cream_flavor: state.form.cream_flavor,
        sweetness: state.form.sweetness,
        addons: state.form.addons,
        delivery_type: state.form.delivery_type,
        allergies: allergyText,
      }),
    });
    state.latestQuote = quote;
    $("quoteTotalPrice").textContent = quote.total_price.toFixed(0);
    $("quoteDepositTag").textContent = `定金 ¥${quote.deposit_required.toFixed(0)}`;
    const bd = quote.breakdown;
    const parts = [`${quote.size_inch}寸 ¥${bd.base_price}`];
    if (bd.height_extra > 0) parts.push(`加高 +¥${bd.height_extra}`);
    if (bd.sponge_extra > 0) parts.push(`风味胚 +¥${bd.sponge_extra}`);
    if (bd.fillings_extra > 0) parts.push(`特选夹心 +¥${bd.fillings_extra}`);
    if (bd.cream_extra > 0) parts.push(`特调奶油 +¥${bd.cream_extra}`);
    if (bd.addons_total > 0) parts.push(`配件 +¥${bd.addons_total}`);
    if (bd.delivery_fee > 0) parts.push(`专送 +¥${bd.delivery_fee}`);
    else if (quote.delivery_type === "delivery_3km") parts.push("3公里内免配送费");
    else if (quote.delivery_type === "delivery_far") parts.push("闪送运费按实际另结");
    $("quoteBreakdownText").textContent = parts.join(" · ");

    const pickedDay = state.calendar.find((d) => d.date === state.form.delivery_date);
    let blockMsg = quote.allergy_conflict_warning || "";
    if (!blockMsg && pickedDay && pickedDay.remaining_points + 1e-9 < quote.capacity_cost) {
      blockMsg =
        pickedDay.remaining_points >= 0.5
          ? `${pickedDay.date} 当天快约满啦，仅剩 4 寸迷你款空位，建议换一天预约或改选 4 寸哦～`
          : `${pickedDay.date} 当天手作档期已约满，请换其他可约日期哦～`;
    }

    if (blockMsg) {
      guardEl.textContent = `🚨 ${blockMsg}`;
      guardEl.classList.remove("hidden");
      stageCard.classList.add("danger-flash");
      if (quote.allergy_conflict_warning) {
        ribbonEl.classList.remove("hidden");
        ribbonEl.classList.add("conflict");
        ribbonEl.textContent = `⚠️ ${quote.allergy_conflict_warning}`;
        showToast(quote.allergy_conflict_warning, "error");
      }
      submitBtn.disabled = true;
    } else {
      guardEl.classList.add("hidden");
      stageCard.classList.remove("danger-flash");
      submitBtn.disabled = false;
    }
  } catch (err) {
    showToast(err.message, "error");
  }
}

async function handleCustomerSubmit(e) {
  e.preventDefault();
  const maxL = getMaxLayers();
  const chosenFillings = getSelectedFillingsList();
  if (!chosenFillings.length) {
    showToast("请至少选择 1 层夹心，或点「热门特调」一键抄作业 🍓", "warn");
    switchDiySection("fillings");
    return;
  }
  // 堵漏防吃亏：选了韩式加高3层但还没填满3层夹心时友好引导
  if (state.form.cake_height === "tall" && chosenFillings.length < maxL) {
    if (confirm(`你选了韩式加高款（含 ${maxL} 层夹心），目前只选了 ${chosenFillings.length} 层，是否先去补满第 ${chosenFillings.length + 1} 层夹心不吃亏？`)) {
      switchDiySection("fillings");
      return;
    }
  }
  if (!state.form.delivery_date) {
    showToast("请选择一个可预约的取货/配送日期", "warn");
    switchDiySection("checkout");
    return;
  }
  const customerName = $("inputCustomerName").value.trim();
  if (!customerName) {
    showToast("请先填写你的称呼或昵称再提交定制单哦", "warn");
    switchDiySection("checkout");
    setTimeout(() => $("inputCustomerName").focus(), 100);
    return;
  }
  const deliveryAddress = $("inputAddress").value.trim();
  if (isDeliveryOrder(state.form.delivery_type) && !deliveryAddress) {
    showToast("选择同城专送时请填写详细收货地址", "warn");
    switchDiySection("checkout");
    setTimeout(() => $("inputAddress").focus(), 100);
    return;
  }

  const btn = $("btnSubmitOrder");
  btn.disabled = true;
  btn.textContent = "提交中...";
  try {
    const created = await apiFetch("/api/orders", {
      method: "POST",
      body: JSON.stringify({
        customer_name: customerName,
        customer_phone_tail: $("inputPhoneTail").value.trim() || "0000",
        delivery_date: state.form.delivery_date,
        delivery_slot: state.form.delivery_slot,
        delivery_type: state.form.delivery_type,
        delivery_address: deliveryAddress,
        size_inch: state.form.size_inch,
        cake_height: state.form.cake_height,
        sponge_code: state.form.sponge_code,
        fillings: chosenFillings,
        cream_flavor: state.form.cream_flavor,
        sweetness: state.form.sweetness,
        preset_code: state.form.preset_code || null,
        frosting_color: state.form.frosting_color,
        addons: state.form.addons,
        card_text: $("inputCardText").value.trim(),
        allergies: $("inputAllergies").value.trim(),
        reference_image_data_url: state.form.reference_image_data_url || "",
        payment_method: state.form.payment_method || "wechat",
        notes: $("inputNotes").value.trim(),
        source: "web_customer",
      }),
    });

    closeCakePreviewModal();
    state.lastCreatedOrder = created;
    saveMyLocalOrderId(created.id);
    $("modalOrderId").textContent = created.id;
    $("modalOrderSummary").innerHTML = `
      <div><strong>定制配方：</strong>${created.size_inch}寸 ${escapeHtml(created.flavor_name)}</div>
      <div><strong>奶油甜度：</strong>${escapeHtml(created.cream_flavor_name)} · ${escapeHtml(created.frosting_color_name)} · ${escapeHtml(created.sweetness_name)}</div>
      <div><strong>交付方式：</strong>${created.delivery_date} ${escapeHtml(created.delivery_slot)}（${escapeHtml(created.delivery_type_name)}${created.delivery_address ? ` · ${escapeHtml(created.delivery_address)}` : ""}）</div>
      <div><strong>金额确认：</strong>总价 ¥${created.total_price}（定金 ¥${created.deposit_paid}${created.delivery_type === "delivery_far" ? " · 闪送费另结" : ""}）</div>
      ${created.reference_photo_url ? `<div><strong>参考样式图：</strong>已附带上传给店主 🖼️</div>` : ""}
      ${created.allergies ? `<div class="text-danger"><strong>严格忌口：</strong>${escapeHtml(created.allergies)}</div>` : ""}
    `;
    $("modalDepositCard").innerHTML = `
      <div>
        <div style="font-weight:800;color:var(--text);margin-bottom:3px;">预约定金核对（${escapeHtml(created.payment_method_name)}）</div>
        <div>应付 30% 定金：<strong style="color:var(--primary);font-size:14px;">¥${created.deposit_paid}</strong></div>
        <div class="muted-text" style="font-size:11.5px;">剩余尾款 ¥${created.balance_due} 取货/送达时付清 · 复制下方凭证发店主确认锁单</div>
      </div>
      <div class="deposit-qr-mock">
        <strong style="font-size:12px;color:var(--primary);">${created.payment_method === "alipay" ? "支付宝" : "微信"}</strong>
        <span>定金核对<br/>演示占位</span>
      </div>
    `;
    $("orderSuccessModal").classList.remove("hidden");
    showToast(`下单成功！专属订单号 ${created.id}`, "success");
    await syncAllData(true);
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "立即提交定制单";
  }
}

// ---------------- 顾客端：严格隐私隔离的本人制作进度查询 ----------------
function renderMyLocalOrdersBar() {
  const ids = getMyLocalOrderIds();
  const wrap = $("myLocalOrdersWrap");
  const btns = $("myLocalOrderButtons");
  if (!ids.length) {
    wrap.classList.add("hidden");
    btns.innerHTML = "";
    return;
  }
  wrap.classList.remove("hidden");
  btns.innerHTML = ids
    .map((id) => `<button type="button" class="chip-btn" data-my-order-id="${escapeHtml(id)}">🎂 ${escapeHtml(id)}</button>`)
    .join("");
  btns.querySelectorAll("[data-my-order-id]").forEach((btn) => {
    btn.addEventListener("click", () => {
      switchTrackMode("order_id");
      $("inputTrackOrderId").value = btn.dataset.myOrderId;
      trackCustomerOrder({ order_id: btn.dataset.myOrderId });
    });
  });
}

function switchTrackMode(mode) {
  state.trackMode = mode;
  $("btnTrackModeId").classList.toggle("active", mode === "order_id");
  $("btnTrackModeVerify").classList.toggle("active", mode === "verify");
  $("trackModeIdBox").classList.toggle("hidden", mode !== "order_id");
  $("trackModeVerifyBox").classList.toggle("hidden", mode !== "verify");
}

async function trackCustomerOrder(paramsObj) {
  const container = $("trackResultContainer");
  const urlParams = new URLSearchParams();

  if (paramsObj?.order_id) {
    urlParams.set("order_id", paramsObj.order_id.trim().toUpperCase());
  } else if (paramsObj?.customer_name || paramsObj?.phone_tail) {
    const nm = (paramsObj.customer_name || "").trim();
    const tail = (paramsObj.phone_tail || "").replace(/\D/g, "");
    if (!nm || tail.length !== 4) {
      showToast("请同时填写下单称呼与 4 位手机尾号进行身份核验", "warn");
      return;
    }
    urlParams.set("customer_name", nm);
    urlParams.set("phone_tail", tail);
  } else {
    showToast("请输入完整订单号，或切换为「称呼 + 4位尾号」查询", "warn");
    return;
  }

  state.activeTrackParams = paramsObj;
  container.innerHTML = `<div class="skeleton-row">正在核验凭证并加载你的制作进度...</div>`;
  try {
    const orders = await apiFetch(`/api/customer/track?${urlParams.toString()}`);
    if (!orders.length) {
      container.innerHTML = `
        <div class="empty-state">
          <div class="empty-emoji">🔒</div>
          <p>未匹配到你的定制订单。请确认输入了<strong>完整专属订单号</strong>，或称呼与 4 位手机尾号完全一致。</p>
        </div>`;
      return;
    }

    const flow = state.catalog?.status_flow || [];
    container.innerHTML = orders
      .map((o) => {
        const currentIdx = flow.findIndex((s) => s.code === o.status);
        const stepperHtml =
          o.status === "cancelled"
            ? `<div class="allergy-banner" style="margin:12px 0;">该订单已取消，释放当日档期</div>`
            : `<div class="stepper-track">
                ${flow
                  .map((step, idx) => {
                    const cls = idx < currentIdx ? "done" : idx === currentIdx ? "current" : "";
                    return `
                      <div class="stepper-node ${cls}">
                        <div class="step-circle">${idx < currentIdx ? "✓" : idx + 1}</div>
                        <div class="step-label">${escapeHtml(step.label)}</div>
                      </div>`;
                  })
                  .join("")}
               </div>`;

        const eventsDesc = [...(o.events || [])].reverse();
        const timelineHtml = eventsDesc
          .map((ev) => {
            const isMcp = String(ev.operator || "").includes("MCP");
            return `
              <div class="timeline-item">
                <div class="tl-head">
                  <strong>${escapeHtml(ev.title)}</strong>
                  <span class="op-badge ${isMcp ? "mcp" : ""}">${isMcp ? "🤖 " : ""}${escapeHtml(ev.operator)}</span>
                  <span class="tl-time">${escapeHtml(ev.created_at)}</span>
                </div>
                <div class="tl-detail">${escapeHtml(ev.detail)}</div>
              </div>`;
          })
          .join("");

        const refPhotoHtml = o.reference_photo_url
          ? `<div class="ref-photo-inline" style="margin-top:8px;">
               <img src="${escapeHtml(o.reference_photo_url)}" alt="我上传的参考样式图" data-open-lightbox="${escapeHtml(o.reference_photo_url)}" data-caption="我上传的参考样式图" />
               <span>🖼️ 已附带参考样式图给店主（点击查看大图）</span>
             </div>`
          : "";

        const polaroidHtml = o.finished_photo_url
          ? `
            <div class="polaroid-wrap">
              <div class="polaroid-card" data-open-lightbox="${escapeHtml(o.finished_photo_url)}" data-caption="${escapeHtml(o.card_text || o.flavor_name)} · ${escapeHtml(o.delivery_date)}">
                <div class="polaroid-tape"></div>
                <img class="polaroid-img" src="${escapeHtml(o.finished_photo_url)}" alt="新鲜出炉成品实拍" />
                <div class="polaroid-caption">📸 出炉实拍 · ${escapeHtml(o.card_text || o.flavor_name)}</div>
                <div class="polaroid-sub">BakeDesk Atelier · 点击查看大图</div>
              </div>
            </div>`
          : "";

        const msgsHtml = (o.messages || []).length
          ? `<div class="chat-bubble-list" style="max-height:175px;">
              ${o.messages.map((m) => renderChatBubbleHtml(m, false)).join("")}
            </div>`
          : `<div class="muted-text" style="font-size:12px;">有配色调整、提前取货等需求，可发文字或照片直接留言店主。</div>`;

        const draftImg = state.orderChatDraftPhotos[o.id] || "";
        const chatOpen = state.expandedOrderChats.has(o.id) || (o.messages || []).length > 0;
        const orderChatHtml = `
          <div class="order-chat-box">
            <div class="order-chat-head">
              <span>💬 订单定制留言（${(o.messages || []).length} 条）</span>
              <button type="button" class="expand-toggle-btn" data-toggle-order-chat="${escapeHtml(o.id)}">${chatOpen ? "收起 ▴" : "展开留言 ▾"}</button>
            </div>
            <div class="${chatOpen ? "" : "hidden"}">
              ${msgsHtml}
              ${
                draftImg
                  ? `<div class="chat-draft-photo">
                      <img src="${draftImg}" alt="待发图" />
                      <span>已选附图</span>
                      <button type="button" class="cancel-mini-btn" data-clear-order-chat-img="${escapeHtml(o.id)}">移除</button>
                    </div>`
                  : ""
              }
              <div class="chat-send-row">
                <input type="file" accept="image/png,image/jpeg,image/webp" class="hidden" data-order-msg-file="${escapeHtml(o.id)}" />
                <button type="button" class="ghost-btn" style="padding:6px 8px;font-size:12px;" data-pick-order-msg-img="${escapeHtml(o.id)}" title="发一张参考图给店主">🖼️</button>
                <input type="text" class="text-input compact" data-order-msg-input="${escapeHtml(o.id)}" placeholder="给店主留言或点左侧传图..." maxlength="200" />
                <button type="button" class="secondary-cta" style="padding:7px 12px;font-size:12px;white-space:nowrap;" data-send-order-msg="${escapeHtml(o.id)}" data-cust-name="${escapeHtml(o.customer_name)}">发送</button>
              </div>
            </div>
          </div>`;

        let reviewSectionHtml = "";
        if (o.status === "completed") {
          if (o.review) {
            const rv = o.review;
            const starsStr = "★".repeat(rv.rating) + "☆".repeat(5 - rv.rating);
            const replyLabel = rv.reply_by === "ai_auto" ? "✨ 店铺自动回复：" : "👩‍🍳 店主回复：";
            reviewSectionHtml = `
              <div class="submitted-review-box">
                <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <strong>⭐ 我的收货评价：<span style="color:#e99a1e;">${starsStr}</span>（${rv.rating}.0分）</strong>
                  <button type="button" class="ghost-btn" style="padding:3px 9px;font-size:11.5px;" data-open-review="${escapeHtml(o.id)}">修改评价</button>
                </div>
                <div class="muted-text" style="font-size:11.5px;">口味 ${rv.taste_rating}★ · 颜值 ${rv.visual_rating}★ · 配送包装 ${rv.delivery_rating}★</div>
                ${
                  rv.tags?.length
                    ? `<div>${rv.tags.map((t) => `<span class="review-tag-pill ${IMPROVE_TAGS_SET.has(t) ? "warn" : ""}">${escapeHtml(t)}</span>`).join("")}</div>`
                    : ""
                }
                ${rv.comment ? `<div>${escapeHtml(rv.comment)}</div>` : ""}
                ${
                  rv.merchant_reply
                    ? `<div class="merchant-reply-quote"><strong>${replyLabel}</strong>${escapeHtml(rv.merchant_reply)}</div>`
                    : `<div class="muted-text" style="font-size:11.5px;">已优先提醒店主查看并亲自回复你的改进意见</div>`
                }
              </div>`;
          } else {
            reviewSectionHtml = `
              <div class="review-cta-strip">
                <div>
                  <strong style="font-size:13px;color:var(--text);">🎂 蛋糕已送达完成，来打个分或提点建议吧</strong>
                  <div class="muted-text" style="font-size:11.5px;">你的真实评价将直接同步给店主持续改进</div>
                </div>
                <button type="button" class="primary-cta" style="padding:8px 14px;font-size:12.5px;" data-open-review="${escapeHtml(o.id)}">⭐ 确认收货并评价</button>
              </div>`;
          }
        }

        return `
          <div class="track-card">
            <div class="track-header">
              <div class="track-mini-cake">
                <div class="mini-cake-swatch" style="background:${escapeHtml(o.frosting_hex || "#FFFDF9")}">🎂</div>
                <div>
                  <div class="track-id">${escapeHtml(o.id)} · ${escapeHtml(o.customer_name)}</div>
                  <div class="track-spec">
                    ${o.size_inch}寸 ${escapeHtml(o.flavor_name)} · ${escapeHtml(o.cream_flavor_name || "")} · ${escapeHtml(o.sweetness_name || "")}
                  </div>
                  <div class="track-spec">
                    交付：${o.delivery_date} ${escapeHtml(o.delivery_slot)}（${escapeHtml(o.delivery_type_name)}${o.delivery_address ? `：${escapeHtml(o.delivery_address)}` : ""}）
                  </div>
                </div>
              </div>
              <div style="display:flex;flex-direction:column;align-items:flex-end;gap:4px;">
                <span class="status-badge ${o.status}">${escapeHtml(o.status_label)}</span>
                <span class="deposit-pill ${o.deposit_confirmed ? "paid" : "unpaid"}">
                  ${o.deposit_confirmed ? `✓ 已核定金 ¥${o.deposit_paid}` : `待核定金 ¥${o.deposit_paid}（${escapeHtml(o.payment_method_name || "微信")}）`}
                </span>
              </div>
            </div>
            ${o.card_text ? `<div class="card-text-box" style="margin-top:10px;">✍️ 贺卡写字：「${escapeHtml(o.card_text)}」</div>` : ""}
            ${o.allergies ? `<div class="allergy-banner" style="margin-top:8px;">🚨 严格忌口：${escapeHtml(o.allergies)}</div>` : ""}
            ${o.notes ? `<div class="muted-text" style="margin-top:6px;font-size:12px;">📝 常规备注：${escapeHtml(o.notes)}</div>` : ""}
            ${refPhotoHtml}
            ${polaroidHtml}
            ${stepperHtml}
            ${reviewSectionHtml}
            ${orderChatHtml}
            <div class="timeline-list" style="margin-top:14px;">${timelineHtml}</div>
          </div>`;
      })
      .join("");

    container.querySelectorAll("[data-open-lightbox]").forEach((el) => {
      el.addEventListener("click", () => openLightbox(el.dataset.openLightbox, el.dataset.caption));
    });

    container.querySelectorAll("[data-toggle-order-chat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const oid = btn.dataset.toggleOrderChat;
        if (state.expandedOrderChats.has(oid)) state.expandedOrderChats.delete(oid);
        else state.expandedOrderChats.add(oid);
        trackCustomerOrder(state.activeTrackParams);
      });
    });

    container.querySelectorAll("[data-pick-order-msg-img]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const fileInput = container.querySelector(`[data-order-msg-file="${btn.dataset.pickOrderMsgImg}"]`);
        fileInput?.click();
      });
    });

    container.querySelectorAll("[data-order-msg-file]").forEach((inp) => {
      inp.addEventListener("change", async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const oid = inp.dataset.orderMsgFile;
        try {
          state.orderChatDraftPhotos[oid] = await compressImageFileToDataUrl(file);
          state.expandedOrderChats.add(oid);
          trackCustomerOrder(state.activeTrackParams);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });

    container.querySelectorAll("[data-clear-order-chat-img]").forEach((btn) => {
      btn.addEventListener("click", () => {
        delete state.orderChatDraftPhotos[btn.dataset.clearOrderChatImg];
        trackCustomerOrder(state.activeTrackParams);
      });
    });

    container.querySelectorAll("[data-send-order-msg]").forEach((btn) => {
      const sendHandler = async () => {
        const oid = btn.dataset.sendOrderMsg;
        const input = container.querySelector(`[data-order-msg-input="${oid}"]`);
        const content = input?.value.trim() || "";
        const imgUrl = state.orderChatDraftPhotos[oid] || "";
        if (!content && !imgUrl) {
          showToast("请输入留言内容或上传一张参考图", "warn");
          return;
        }
        btn.disabled = true;
        try {
          await apiFetch("/api/messages", {
            method: "POST",
            body: JSON.stringify({
              order_id: oid,
              thread_key: oid,
              customer_name: btn.dataset.custName || "顾客",
              sender_role: "customer",
              content,
              image_data_url: imgUrl,
            }),
          });
          delete state.orderChatDraftPhotos[oid];
          state.expandedOrderChats.add(oid);
          showToast("💬 留言已发送给店主！", "success");
          await trackCustomerOrder(state.activeTrackParams);
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      };
      btn.addEventListener("click", sendHandler);
      const input = container.querySelector(`[data-order-msg-input="${btn.dataset.sendOrderMsg}"]`);
      input?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          sendHandler();
        }
      });
    });

    container.querySelectorAll("[data-open-review]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = orders.find((x) => x.id === btn.dataset.openReview);
        if (found) openReviewModal(found);
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="empty-state">查询失败：${escapeHtml(err.message)}</div>`;
  }
}

// ---------------- 商家端：通俗档期 KPI、聚焦按时段分组排单、药丸水位胶囊墙 ----------------
function computeStockPercent(ing) {
  const fullRef = Math.max(ing.needed_qty + ing.safety_threshold, ing.safety_threshold * 2.2, 1);
  const pct = Math.round((ing.stock_qty / fullRef) * 100);
  return Math.max(4, Math.min(100, pct));
}

function renderMerchantSummary() {
  const s = state.summary;
  if (!s) return;

  const tc = s.today_capacity;
  $("kpiTodayCap").textContent = `已接 ${tc.order_count} 单`;
  $("kpiTodayCapBar").style.width = `${tc.load_percent ?? Math.min(100, Math.round(tc.usage_ratio * 100))}%`;
  $("kpiTodayCapBar").className = `progress-fill ${tc.load_level === "full" ? "danger" : tc.load_level === "tight" ? "warn" : ""}`;
  $("kpiTodayOrders").textContent = `${tc.human_slot_hint || tc.load_label} · 负荷 ${tc.load_percent ?? Math.round(tc.usage_ratio * 100)}%`;

  const mc = s.tomorrow_capacity;
  $("kpiTomorrowCap").textContent = `已约 ${mc.order_count} 单`;
  $("kpiTomorrowCapBar").style.width = `${mc.load_percent ?? Math.min(100, Math.round(mc.usage_ratio * 100))}%`;
  $("kpiTomorrowCapBar").className = `progress-fill ${mc.load_level === "full" ? "danger" : mc.load_level === "tight" ? "warn" : ""}`;
  $("kpiTomorrowStatus").textContent = `${mc.load_label} · ${mc.human_slot_hint || ""}`;

  // 顶部第 3 张 KPI 卡：评价与差评预警（点击直达「⭐ 评价」独立页）
  const attCnt = Number(s.attention_reviews_count || 0);
  const unrepliedAtt = Number(s.unreplied_attention_reviews_count ?? attCnt);
  const unreadMsg = Number(s.unread_messages_count || 0);
  const avgStar = Number(s.avg_rating || 5.0).toFixed(1);
  const fbScoreEl = $("kpiFeedbackScore");
  fbScoreEl.textContent = `★${avgStar}`;
  fbScoreEl.className = `kpi-value ${unrepliedAtt > 0 ? "text-danger" : ""}`;

  $("kpiFeedbackSub").textContent =
    unrepliedAtt > 0
      ? `⚠️ ${unrepliedAtt} 条差评待你亲自回 · 点击处理`
      : attCnt > 0
      ? `⚠️ ${attCnt} 条差评已回 · 点击看 AI 复盘`
      : `共 ${s.total_reviews || 0} 条评价 · 零差评 ✓`;

  $("kpiShortageCount").textContent = String(s.critical_shortages);
  $("kpiRestockCost").textContent =
    s.critical_shortages > 0
      ? `预计采买 ¥${s.estimated_purchase_cost} · 点去看红药丸`
      : s.low_stock_items > 0
      ? `${s.low_stock_items} 项原料偏低，点击查看`
      : "冰箱原料药丸均为绿色充足 ✓";

  // 独立红点角标：留言红点 vs 评价差评红点
  const msgBadge = $("msgTabBadge");
  if (unreadMsg > 0) {
    msgBadge.textContent = String(unreadMsg);
    msgBadge.classList.remove("hidden");
  } else {
    msgBadge.classList.add("hidden");
  }

  const revBadge = $("revTabBadge");
  if (unrepliedAtt > 0) {
    revBadge.textContent = String(unrepliedAtt);
    revBadge.classList.remove("hidden");
  } else {
    revBadge.classList.add("hidden");
  }

  const badge = $("merchantAlertBadge");
  const invBadge = $("invTabBadge");
  const topAlerts = Number(s.critical_shortages || 0) + unreadMsg + unrepliedAtt;
  if (topAlerts > 0) {
    badge.textContent = String(topAlerts);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }
  if (s.critical_shortages > 0) {
    invBadge.textContent = String(s.critical_shortages);
    invBadge.classList.remove("hidden");
  } else {
    invBadge.classList.add("hidden");
  }
}

const NEXT_STATUS_ACTION = {
  accepted: { next: "prepping", label: "▶ 开始备料" },
  prepping: { next: "making", label: "▶ 进入裱花" },
  making: { next: "ready", label: "▶ 打包待交付" },
  ready: { next: "completed", label: "✓ 确认送达" },
};

function buildCustomerNotifyText(o) {
  const deliveryHint = isDeliveryOrder(o.delivery_type)
    ? `预计 ${o.delivery_date} ${o.delivery_slot} 专送到「${o.delivery_address}」`
    : `请于 ${o.delivery_date} ${o.delivery_slot} 来工作室自提`;
  const photoHint = o.finished_photo_url
    ? "刚上传了高清出炉实拍图，点下方专属链接直接就能看到拍立得成品照和实时进度（不用输尾号）～"
    : "点下方专属链接就能随时免输尾号查看实时制作进度～";
  const directUrl = buildDirectTrackUrl(o.id);
  return `宝～你的 ${o.size_inch}寸 ${o.flavor_name} 蛋糕目前状态已是【${o.status_label}】啦！${deliveryHint}。${photoHint}\n专属进度链接：${directUrl}（单号：${o.id}）🎂`;
}

function renderSlimOrderCard(o) {
  const isMcp = o.source === "mcp_dm";
  const nextAction = NEXT_STATUS_ACTION[o.status];
  const expanded = state.expandedOrderIds.has(o.id);
  return `
    <article class="order-card slim ${o.has_allergy_alert ? "has-allergy" : ""}">
      <!-- 第 1 行：称呼、来源、有参考图提示与当前状态 -->
      <div class="order-card-top">
        <div class="order-card-summary-meta">
          <strong style="color:var(--text);font-size:14px;">${escapeHtml(o.customer_name)}</strong>
          <span class="source-badge ${isMcp ? "mcp" : ""}">${isMcp ? "🤖 私信AI单" : "📱 小程序"}</span>
          ${
            o.reference_photo_url
              ? `<button type="button" class="ref-thumb-chip" data-open-lightbox="${escapeHtml(o.reference_photo_url)}" data-caption="${escapeHtml(o.customer_name)} 的参考样式图">🖼️ 看参考图</button>`
              : ""
          }
          ${
            o.finished_photo_url
              ? `<button type="button" class="ref-thumb-chip" style="background:#ebfaf1;color:#15794a;border-color:#bce5cd;" data-open-lightbox="${escapeHtml(o.finished_photo_url)}" data-caption="${escapeHtml(o.id)} 出炉成品实拍">📸 已拍成品</button>`
              : ""
          }
          ${
            o.unread_msg_count > 0
              ? `<button type="button" class="ref-thumb-chip" style="background:#fdebe6;color:#c23b22;border-color:#f2b6a6;" data-goto-msg-thread="${escapeHtml(o.id)}">💬 ${o.unread_msg_count}条新留言</button>`
              : ""
          }
          ${
            o.status !== "cancelled"
              ? `<span class="deposit-pill ${o.deposit_confirmed ? "paid" : "unpaid"}">${o.deposit_confirmed ? "已收定金" : "待核定金"}</span>`
              : ""
          }
        </div>
        <span class="status-badge ${o.status}">${escapeHtml(o.status_label)}</span>
      </div>

      <!-- 第 2 行：一眼看懂做什么蛋糕 -->
      <div class="order-cake-line">
        <span class="color-dot-sm" style="background:${escapeHtml(o.frosting_hex || "#FFFDF9")}" title="外衣：${escapeHtml(o.frosting_color_name)}"></span>
        <span>${o.size_inch}寸 ${escapeHtml(o.flavor_name)}</span>
      </div>

      <!-- 第 3 行：仅当有高危忌口或写字牌时展示最关键提醒，其余全部收纳进详情 -->
      ${o.allergies ? `<div class="allergy-banner">🚨 高危忌口：${escapeHtml(o.allergies)}</div>` : ""}
      ${o.card_text ? `<div class="card-text-box">✍️ 写字：「${escapeHtml(o.card_text)}」</div>` : ""}

      <!-- 按需展开的完整详情抽屉（避免默认刷屏杂乱） -->
      <div class="order-details-drawer ${expanded ? "" : "hidden"}">
        <div>单号：<strong>${escapeHtml(o.id)}</strong> · 尾号 ${escapeHtml(o.customer_phone_tail)} · ¥${o.total_price}（${escapeHtml(o.payment_method_name || "微信转账")}定金 ¥${o.deposit_paid} · 尾款 ¥${o.balance_due ?? (o.total_price - o.deposit_paid)}）</div>
        <div>📅 ${o.delivery_date}（${getWeekdayLabel(o.delivery_date)}）${escapeHtml(o.delivery_slot)} · ${escapeHtml(o.delivery_type_name)}${o.delivery_address ? `（${escapeHtml(o.delivery_address)}）` : ""}</div>
        <div>🍦 ${escapeHtml(o.cream_flavor_name || "原味动物奶油")} · 外衣${escapeHtml(o.frosting_color_name)} · ${escapeHtml(o.sweetness_name || "5分减糖")}${o.addon_names?.length ? ` · 配件：${escapeHtml(o.addon_names.join("、"))}` : ""}</div>
        ${o.notes ? `<div>💬 顾客备注：${escapeHtml(o.notes)}</div>` : ""}
        ${
          o.reference_photo_url
            ? `<div class="ref-photo-inline">
                 <img src="${escapeHtml(o.reference_photo_url)}" alt="参考图" data-open-lightbox="${escapeHtml(o.reference_photo_url)}" data-caption="${escapeHtml(o.customer_name)} 上传的参考样式图" />
                 <span>🖼️ 顾客上传的参考样式图（点击看大图）</span>
               </div>`
            : ""
        }
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px;">
          ${
            o.status !== "cancelled"
              ? `<button type="button" class="${o.deposit_confirmed ? "ghost-btn" : "secondary-cta"}" style="padding:5px 10px;font-size:12px;" data-toggle-deposit="${o.id}" data-cur-dep="${o.deposit_confirmed ? "1" : "0"}">${o.deposit_confirmed ? "✓ 已收定金（点撤销）" : `💰 标记已收定金 ¥${o.deposit_paid}`}</button>`
              : ""
          }
          <button type="button" class="notify-copy-btn" data-copy-notify-id="${o.id}">💬 复制微信通知话术</button>
          ${
            o.status !== "cancelled"
              ? `<button type="button" class="photo-mini-btn" data-upload-photo-id="${o.id}">${o.finished_photo_url ? "📷 换成品照" : "📸 传成品照打卡"}</button>`
              : ""
          }
          ${
            o.status !== "completed" && o.status !== "cancelled"
              ? `<button type="button" class="cancel-mini-btn" data-cancel-id="${o.id}">取消释放档期</button>`
              : ""
          }
        </div>
      </div>

      <!-- 底部精简操作栏：左展开细节，右直接点当前主动作 -->
      <div class="order-card-foot">
        <button type="button" class="expand-toggle-btn" data-toggle-expand="${o.id}">
          ${expanded ? "收起详情 ▴" : "展开详情 / 通知 ▾"}
        </button>
        <div class="order-actions">
          ${
            (o.status === "making" || o.status === "ready") && !o.finished_photo_url
              ? `<button type="button" class="photo-mini-btn" data-upload-photo-id="${o.id}">📸 传成品照</button>`
              : ""
          }
          ${
            nextAction
              ? `<button type="button" class="advance-btn" data-advance-id="${o.id}" data-next-status="${nextAction.next}">${nextAction.label}</button>`
              : ""
          }
        </div>
      </div>
    </article>`;
}

async function loadMerchantOrders() {
  const listEl = $("merchOrderList");
  const focusStrip = $("kitchenFocusStrip");
  const params = new URLSearchParams();
  const statusVal = $("selectMerchStatus").value;
  const searchVal = $("inputMerchSearch").value.trim();
  const todayStr = formatDateOffset(0);
  const tomorrowStr = formatDateOffset(1);

  if (state.merchDateFilter === "today_todo") params.set("delivery_date", todayStr);
  else if (state.merchDateFilter === "tomorrow") params.set("delivery_date", tomorrowStr);
  else if (state.merchDateFilter === "allergy") params.set("allergy_only", "true");

  if (statusVal && statusVal !== "all") params.set("status", statusVal);
  if (searchVal) params.set("q", searchVal);

  try {
    let orders = await apiFetch(`/api/orders?${params.toString()}`);

    // 按清晰工作流视角精准过滤，不把未来几天和已完成混成一锅粥！
    if (state.merchDateFilter === "today_todo") {
      if (statusVal === "all") {
        orders = orders.filter((o) => o.status !== "completed" && o.status !== "cancelled");
      }
    } else if (state.merchDateFilter === "later") {
      orders = orders.filter((o) => o.delivery_date > tomorrowStr && o.status !== "cancelled");
      orders.sort((a, b) => (a.delivery_date + a.delivery_slot).localeCompare(b.delivery_date + b.delivery_slot));
    } else if (state.merchDateFilter === "allergy") {
      orders = orders.filter((o) => o.delivery_date >= todayStr && o.status !== "completed" && o.status !== "cancelled");
      orders.sort((a, b) => (a.delivery_date + a.delivery_slot).localeCompare(b.delivery_date + b.delivery_slot));
    } else if (state.merchDateFilter === "done") {
      orders = orders.filter((o) => o.status === "completed" || o.status === "cancelled");
    }

    // 顶部后厨防出错重点速览条
    if (orders.length > 0 && state.merchDateFilter !== "done") {
      const allergyCnt = orders.filter((o) => o.has_allergy_alert).length;
      const refCnt = orders.filter((o) => o.reference_photo_url).length;
      const cardCnt = orders.filter((o) => o.card_text).length;
      focusStrip.classList.remove("hidden");
      focusStrip.innerHTML = `
        <span>👩‍🍳 当前视图共 <strong>${orders.length}</strong> 单 · 写字牌 <strong>${cardCnt}</strong> 单 · 附参考网图 <strong>${refCnt}</strong> 单 · <strong class="text-danger">高危忌口 ${allergyCnt} 单</strong></span>
        <span class="muted-text" style="font-size:11.5px;">默认折叠次要信息，点卡片左下角按需展开</span>`;
    } else {
      focusStrip.classList.add("hidden");
    }

    if (!orders.length) {
      const emptyTips = {
        today_todo: "🎉 今日手头待做订单已全部清空！可以切到「📅 明日排单」提前看明天备料。",
        tomorrow: "明日暂无排单。",
        later: "后天及以后暂无预约单。",
        allergy: "当前未完成订单中没有高危忌口单。",
        done: "暂无已完成历史记录。",
      };
      listEl.innerHTML = `<div class="empty-state"><div class="empty-emoji">✨</div><p>${emptyTips[state.merchDateFilter] || "当前筛选下没有订单"}</p></div>`;
      return;
    }

    // 按「日期 + 交付时段」清晰分桶展示，绝不杂乱！
    const groupMap = new Map();
    orders.forEach((o) => {
      const gKey =
        state.merchDateFilter === "today_todo" || state.merchDateFilter === "tomorrow"
          ? `⏰ ${o.delivery_slot}`
          : `📅 ${o.delivery_date}（${getWeekdayLabel(o.delivery_date)}）· ${o.delivery_slot}`;
      if (!groupMap.has(gKey)) groupMap.set(gKey, []);
      groupMap.get(gKey).push(o);
    });

    listEl.innerHTML = Array.from(groupMap.entries())
      .map(
        ([groupTitle, groupOrders]) => `
        <section class="slot-section-block">
          <div class="slot-section-title">
            <span>${escapeHtml(groupTitle)}</span>
            <span class="hint-pill">${groupOrders.length} 单</span>
          </div>
          <div class="slot-cards-grid">
            ${groupOrders.map(renderSlimOrderCard).join("")}
          </div>
        </section>`
      )
      .join("");

    // 绑定卡片交互事件
    listEl.querySelectorAll("[data-toggle-expand]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const oid = btn.dataset.toggleExpand;
        if (state.expandedOrderIds.has(oid)) state.expandedOrderIds.delete(oid);
        else state.expandedOrderIds.add(oid);
        loadMerchantOrders();
      });
    });

    listEl.querySelectorAll("[data-advance-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.advanceId;
        const nextSt = btn.dataset.nextStatus;
        btn.disabled = true;
        try {
          const updated = await apiFetch(`/api/orders/${oid}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: nextSt, operator: "店主手动" }),
          });
          let msg = `订单 ${oid} 已推进至「${updated.status_label}」，顾客进度条已同步！`;
          if (updated.deducted_ingredients?.length) {
            msg += `（已自动扣减 ${updated.deducted_ingredients.length} 项原料库存）`;
          }
          showToast(msg, "success");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      });
    });

    listEl.querySelectorAll("[data-copy-notify-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const found = orders.find((x) => x.id === btn.dataset.copyNotifyId);
        if (!found) return;
        const text = buildCustomerNotifyText(found);
        try {
          await navigator.clipboard.writeText(text);
          showToast("💬 温柔通知话术已复制，直接去微信粘贴发给顾客吧！", "success");
        } catch {
          showToast("复制失败，请手动复制单号", "warn");
        }
      });
    });

    listEl.querySelectorAll("[data-upload-photo-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const found = orders.find((x) => x.id === btn.dataset.uploadPhotoId);
        if (found) openPhotoUploadModal(found);
      });
    });

    listEl.querySelectorAll("[data-open-lightbox]").forEach((el) => {
      el.addEventListener("click", () => openLightbox(el.dataset.openLightbox, el.dataset.caption));
    });

    listEl.querySelectorAll("[data-goto-msg-thread]").forEach((el) => {
      el.addEventListener("click", () => {
        state.selectedThreadKey = el.dataset.gotoMsgThread;
        switchMerchTab("messages");
      });
    });

    listEl.querySelectorAll("[data-toggle-deposit]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.toggleDeposit;
        const nextConfirmed = btn.dataset.curDep !== "1";
        btn.disabled = true;
        try {
          await apiFetch(`/api/orders/${oid}/deposit`, {
            method: "PATCH",
            body: JSON.stringify({ confirmed: nextConfirmed, operator: "店主手动" }),
          });
          showToast(nextConfirmed ? `💰 订单 ${oid} 已标记收到 30% 定金！` : `已重置 ${oid} 定金核对状态`, "success");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      });
    });

    listEl.querySelectorAll("[data-cancel-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.cancelId;
        if (!confirm(`确认取消订单 ${oid} 并释放当天档期空位吗？`)) return;
        try {
          await apiFetch(`/api/orders/${oid}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: "cancelled", operator: "店主手动", note: "与顾客协商取消，释放当天档期" }),
          });
          showToast(`订单 ${oid} 已取消并释放档期`, "warn");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
        }
      });
    });
  } catch (err) {
    listEl.innerHTML = `<div class="empty-state">加载订单失败：${escapeHtml(err.message)}</div>`;
  }
}

function updateRestockLivePreview() {
  const ing = state.restockTarget;
  const preview = $("restockLivePreview");
  if (!ing || !preview) return;

  const raw = $("inputRestockQty").value.trim();
  const num = Number(raw);
  if (!raw || Number.isNaN(num) || num <= 0) {
    preview.className = "restock-live-preview";
    preview.textContent = `当前库存 ${ing.stock_qty}${ing.unit}（水位 ${computeStockPercent(ing)}%）· 输入实际数量后实时预览更新结果`;
    return;
  }

  const delta = state.restockMode === "sub" ? -num : num;
  const nextStock = Math.max(0, Number((ing.stock_qty + delta).toFixed(1)));
  const nextPct = computeStockPercent({ ...ing, stock_qty: nextStock });
  const isSub = state.restockMode === "sub";
  preview.className = `restock-live-preview ${isSub || nextStock < ing.needed_qty ? "warn" : ""}`;
  preview.innerHTML = `${isSub ? "盘点扣减" : "采买后"}库存：<strong>${ing.stock_qty}${escapeHtml(ing.unit)} → ${nextStock}${escapeHtml(ing.unit)}</strong> · 预计水位 <strong>${nextPct}%</strong>${
    ing.needed_qty > 0 && nextStock < ing.needed_qty
      ? `（距离待做总需求 ${ing.needed_qty}${escapeHtml(ing.unit)} 还差 ${(ing.needed_qty - nextStock).toFixed(1)}${escapeHtml(ing.unit)}）`
      : " ✓"
  }`;
}

function openRestockModal(ing) {
  if (!ing) return;
  state.restockTarget = ing;
  state.restockMode = "add";

  document.querySelectorAll("#restockModeTabs [data-rmode]").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.rmode === "add");
  });
  $("restockModalTitle").textContent = `记录补货 · ${ing.name}`;
  $("restockModalSub").textContent = `当前库存 ${ing.stock_qty}${ing.unit} · 近两日待做需 ${ing.needed_qty}${ing.unit}${
    ing.recommended_buy_qty > 0 ? ` · 建议至少补 ${ing.recommended_buy_qty}${ing.unit}` : " · 状态健康"
  }`;
  $("restockQtyLabel").textContent = `本次实际采买数量（单位：${ing.unit}）`;
  $("inputRestockQty").value = "";
  $("inputRestockQty").placeholder = `买了多少填多少（如 ${ing.recommended_buy_qty > 0 ? ing.recommended_buy_qty : ing.unit === "g" ? 500 : 5}）`;
  $("inputRestockReason").value = "采购补货入库";

  // 辅助快捷填入小胶囊（只帮填输入框，不自动提交，随时可修改）
  const quickOptions = [];
  if (ing.recommended_buy_qty > 0) {
    quickOptions.push({ qty: ing.recommended_buy_qty, label: `填建议量 (${ing.recommended_buy_qty}${ing.unit})` });
  }
  if (ing.unit === "g") {
    quickOptions.push({ qty: 500, label: "500g (1斤)" });
    quickOptions.push({ qty: 1000, label: "1000g (1盒/大袋)" });
  } else {
    quickOptions.push({ qty: 5, label: `5${ing.unit}` });
    quickOptions.push({ qty: 10, label: `10${ing.unit}` });
  }

  const chipsWrap = $("restockQuickChips");
  chipsWrap.innerHTML = quickOptions
    .map(
      (opt) =>
        `<button type="button" class="chip-btn" data-fill-restock="${opt.qty}">${escapeHtml(opt.label)}</button>`
    )
    .join("");
  chipsWrap.querySelectorAll("[data-fill-restock]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("inputRestockQty").value = btn.dataset.fillRestock;
      updateRestockLivePreview();
      $("inputRestockQty").focus();
    });
  });

  updateRestockLivePreview();
  $("restockModal").classList.remove("hidden");
  setTimeout(() => $("inputRestockQty").focus(), 40);
}

function renderInventoryTableByCategory() {
  const report = state.inventoryReport;
  if (!report) return;

  const needItems = report.ingredients.filter((i) => i.status !== "ok");
  const categories = report.categories || ["乳品与鲜果", "流心与脆脆", "现烤蛋糕胚", "盒与配件"];
  if (!state.invCategoryTouched && state.invCategory === "need_restock" && needItems.length === 0) {
    state.invCategory = categories[0];
  }

  const tabsData = [
    { key: "need_restock", label: `急需补货 (${needItems.length})` },
    ...categories.map((catName) => ({
      key: catName,
      label: `${catName} (${report.ingredients.filter((i) => i.category === catName).length})`,
    })),
  ];

  const tabsEl = $("invCatTabs");
  tabsEl.innerHTML = tabsData
    .map(
      (t) =>
        `<button type="button" class="cat-pill ${state.invCategory === t.key ? "active" : ""}" data-icat="${escapeHtml(t.key)}">${escapeHtml(t.label)}</button>`
    )
    .join("");
  tabsEl.querySelectorAll("[data-icat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.invCategory = btn.dataset.icat;
      state.invCategoryTouched = true;
      renderInventoryTableByCategory();
    });
  });

  const rows =
    state.invCategory === "need_restock"
      ? needItems
      : report.ingredients.filter((i) => i.category === state.invCategory);

  const tbody = $("inventoryTableBody");
  if (!rows.length) {
    tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--text-muted);padding:18px;">当前分类下全部库存充足，暂无急需补货项 ✓</td></tr>`;
    return;
  }

  tbody.innerHTML = rows
    .map((ing) => {
      const pct = computeStockPercent(ing);
      const lvl = ing.status === "critical" ? "critical" : ing.status === "low" || pct < 45 ? "low" : "ok";
      return `
        <tr>
          <td><strong>${escapeHtml(ing.name)}</strong></td>
          <td>
            <span class="mini-pill-bar">
              <span class="mini-pill-track"><span class="mini-pill-fill ${lvl}" style="width:${pct}%"></span></span>
              <strong style="font-size:12px;">${pct}%</strong>
            </span>
          </td>
          <td>${ing.stock_qty} ${escapeHtml(ing.unit)}</td>
          <td>${ing.needed_qty} ${escapeHtml(ing.unit)}</td>
          <td><span class="inv-pill ${ing.status}">${escapeHtml(ing.status_label)}</span></td>
          <td>
            <button type="button" class="ghost-btn" style="padding:4px 10px;font-size:12px;" data-open-restock="${ing.code}">
              + 填补货
            </button>
          </td>
        </tr>`;
    })
    .join("");

  tbody.querySelectorAll("[data-open-restock]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = report.ingredients.find((x) => x.code === btn.dataset.openRestock);
      if (target) openRestockModal(target);
    });
  });
}

function renderInventoryLogs() {
  const logs = state.inventoryReport?.recent_logs || [];
  const toggleBtn = $("btnToggleInvLogs");
  if (logs.length > 5) {
    toggleBtn.classList.remove("hidden");
    toggleBtn.textContent = state.showAllInvLogs ? "收起流水 ▴" : `展开全部 (${logs.length}) ▾`;
  } else {
    toggleBtn.classList.add("hidden");
  }

  const visible = state.showAllInvLogs ? logs : logs.slice(0, 5);
  $("inventoryLogsList").innerHTML = visible.length
    ? visible
        .map(
          (l) => `
          <div class="log-row">
            <span><strong>${escapeHtml(l.ingredient_name)}</strong> · ${escapeHtml(l.reason)}</span>
            <span>
              <span class="${l.change_qty >= 0 ? "qty-plus" : "qty-minus"}">${l.change_qty >= 0 ? "+" : ""}${l.change_qty}${escapeHtml(l.unit)}</span>
              <span class="muted-text" style="margin-left:8px;">${escapeHtml(l.created_at)}</span>
            </span>
          </div>`
        )
        .join("")
    : `<div class="muted-text">暂无库存变动流水</div>`;
}

async function loadMerchantInventory() {
  try {
    const report = await apiFetch(`/api/inventory?target_date=${formatDateOffset(0)}&days_ahead=2`);
    state.inventoryReport = report;
    $("restockWindowDesc").textContent =
      `统计窗口 ${report.window_start} ~ ${report.window_end}（${report.pending_orders_count} 笔待备料单）· 红药丸急需补货（${report.critical_count} 项），预计采买合计 ¥${report.estimated_purchase_cost}`;

    const hero = $("restockHeroBox");
    hero.classList.toggle("all-ok", report.critical_count === 0 && report.low_count === 0);

    const pillItems = state.showAllPills
      ? report.ingredients
      : report.ingredients.filter((i) => i.status !== "ok" || i.needed_qty > 0).slice(0, 12);
    const displayPills = pillItems.length ? pillItems : report.ingredients.slice(0, 8);

    $("btnToggleAllPills").textContent = state.showAllPills
      ? "只看重点与预警原料"
      : `展开全部原料 (${report.ingredients.length})`;

    const pillGrid = $("pillGaugeGrid");
    pillGrid.innerHTML = displayPills
      .map((ing) => {
        const pct = computeStockPercent(ing);
        const level = ing.status === "critical" ? "critical" : ing.status === "low" || pct < 45 ? "low" : "ok";
        const statusShort =
          ing.status === "critical"
            ? `🚨 缺 ${ing.shortage_qty}${ing.unit} · 快补货`
            : ing.status === "low"
            ? `⚠️ 偏低建议补`
            : `✓ 充足`;
        return `
          <div class="pill-gauge-card ${level}">
            <div class="pill-gauge-top">
              <span class="pill-gauge-name">${escapeHtml(ing.name)}</span>
              <span class="muted-text" style="font-size:11.5px;">现 ${ing.stock_qty}${escapeHtml(ing.unit)} / 需 ${ing.needed_qty}${escapeHtml(ing.unit)}</span>
            </div>
            <div class="pill-capsule ${level}" title="剩余水位 ${pct}%">
              <div class="pill-fill ${level}" style="width:${pct}%"></div>
              <span class="pill-capsule-pct">剩 ${pct}%</span>
              <span class="pill-capsule-status ${level}">${statusShort}</span>
            </div>
            <div class="pill-gauge-foot">
              <span class="muted-text">
                ${
                  ing.recommended_buy_qty > 0
                    ? `建议补 <strong style="color:var(--primary)">+${ing.recommended_buy_qty}${escapeHtml(ing.unit)}</strong> (≈¥${ing.estimated_cost})`
                    : `安全线 ${ing.safety_threshold}${escapeHtml(ing.unit)} · 状态健康`
                }
              </span>
              <button type="button" class="${level === "critical" ? "advance-btn" : "ghost-btn"}" style="padding:5px 10px;font-size:11.5px;"
                data-pill-restock="${ing.code}">
                + 记录补货
              </button>
            </div>
          </div>`;
      })
      .join("");

    pillGrid.querySelectorAll("[data-pill-restock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = report.ingredients.find((x) => x.code === btn.dataset.pillRestock);
        if (target) openRestockModal(target);
      });
    });

    renderInventoryTableByCategory();
    renderInventoryLogs();
  } catch (err) {
    showToast(`加载库存失败：${err.message}`, "error");
  }
}

async function loadMerchantBrief() {
  const dateInput = $("inputBriefDate");
  if (!dateInput.value) dateInput.value = formatDateOffset(1);
  const target = dateInput.value;
  const box = $("briefContentBox");
  box.innerHTML = `<div class="skeleton-row">正在汇总 ${target} 的排程与备料简报...</div>`;
  try {
    const b = await apiFetch(`/api/brief?target_date=${target}&days_ahead=1`);
    const slotsHtml = Object.entries(b.schedule_by_slot)
      .map(
        ([slot, list]) => `
        <div class="slot-group-card">
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <strong>⏰ ${escapeHtml(slot)}</strong>
            <span class="hint-pill">${list.length} 单</span>
          </div>
          ${
            list.length
              ? list
                  .map(
                    (o) => `
                    <div class="slot-order-row">
                      <div style="display:flex;justify-content:space-between;">
                        <strong>${escapeHtml(o.customer_name)} · ${escapeHtml(o.cake)}</strong>
                        <span>${escapeHtml(o.status)}</span>
                      </div>
                      <div class="muted-text">${escapeHtml(o.delivery_type)}${o.delivery_address ? `（${escapeHtml(o.delivery_address)}）` : ""}${o.card_text ? ` · 写字「${escapeHtml(o.card_text)}」` : ""}</div>
                      ${o.allergies ? `<div class="text-danger" style="font-size:12px;font-weight:700;margin-top:2px;">⚠️ 忌口：${escapeHtml(o.allergies)}</div>` : ""}
                    </div>`
                  )
                  .join("")
              : `<div class="muted-text" style="margin-top:6px;">该时段暂无排单</div>`
          }
        </div>`
      )
      .join("");

    const restockHtml = b.restock_summary.purchase_list.length
      ? b.restock_summary.purchase_list
          .map(
            (p) => `
            <div class="log-row">
              <span><strong>${escapeHtml(p.name)}</strong>（现${p.current_stock}${p.unit} / 需${p.needed_qty}${p.unit}）</span>
              <span class="text-danger" style="font-weight:800;">建议买 ${p.recommended_buy_qty}${p.unit}</span>
            </div>`
          )
          .join("")
      : `<div class="muted-text">当日待做订单原料全部充足 ✓</div>`;

    box.innerHTML = `
      <div class="brief-grid">
        <div>
          <div class="form-card">
            <h3>🗓️ ${b.target_date} 分时段制作排程（共 ${b.total_orders} 单 · 预计营收 ¥${b.total_revenue_expected}）</h3>
            <p class="muted-text" style="margin:4px 0 10px;">当日接单负荷：${b.capacity.load_percent ?? Math.round(b.capacity.usage_ratio * 100)}%（${escapeHtml(b.capacity.load_label)} · ${escapeHtml(b.capacity.human_slot_hint || "")}）</p>
            ${slotsHtml}
          </div>
        </div>
        <div>
          <div class="form-card">
            <h3>🚨 当日高危忌口红名单（${b.allergy_alerts_count} 单）</h3>
            <div style="margin-top:10px;display:flex;flex-direction:column;gap:8px;">
              ${
                b.allergy_alerts.length
                  ? b.allergy_alerts
                      .map(
                        (a) => `
                        <div class="allergy-banner">
                          ${escapeHtml(a.order_id)} · ${escapeHtml(a.customer_name)}（${escapeHtml(a.cake)}）<br/>
                          忌口：${escapeHtml(a.allergies)}
                        </div>`
                      )
                      .join("")
                  : `<div class="muted-text">当日暂无特殊过敏/忌口备注</div>`
              }
            </div>
          </div>
          <div class="form-card">
            <h3>🛒 当日 BOM 备料补货清单（约 ¥${b.restock_summary.estimated_purchase_cost}）</h3>
            <div class="logs-list" style="margin-top:10px;">${restockHtml}</div>
          </div>
        </div>
      </div>`;
  } catch (err) {
    box.innerHTML = `<div class="empty-state">加载简报失败：${escapeHtml(err.message)}</div>`;
  }
}

// ---------------- 成品拍照打卡弹窗 & 灯箱 & 图片压缩 ----------------
function openLightbox(src, caption) {
  $("lightboxImg").src = src;
  $("lightboxCaption").textContent = caption || "图片预览";
  $("photoLightbox").classList.remove("hidden");
}

function openPhotoUploadModal(order) {
  state.photoUploadOrder = order;
  state.photoDraftDataUrl = "";
  $("photoModalTitle").textContent = `📸 成品拍照打卡 · ${order.id}`;
  $("photoModalSub").textContent = `${order.customer_name} 的 ${order.size_inch}寸 ${order.flavor_name}（${order.frosting_color_name}）`;
  $("photoPreviewFrame").innerHTML = order.finished_photo_url
    ? `<img src="${escapeHtml(order.finished_photo_url)}" alt="当前已上传成品图" />`
    : `<span class="muted-text">尚未选择照片，可上传相册实拍或一键生成本单拍立得演示图</span>`;
  $("btnConfirmPhoto").disabled = true;
  $("inputPhotoFile").value = "";
  $("photoUploadModal").classList.remove("hidden");
}

function compressImageFileToDataUrl(file, maxEdge = 900, quality = 0.84) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        let { width, height } = img;
        if (width > maxEdge || height > maxEdge) {
          const ratio = Math.min(maxEdge / width, maxEdge / height);
          width = Math.round(width * ratio);
          height = Math.round(height * ratio);
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        canvas.getContext("2d").drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => reject(new Error("图片读取失败"));
      img.src = reader.result;
    };
    reader.onerror = () => reject(new Error("文件读取失败"));
    reader.readAsDataURL(file);
  });
}

function generateAtelierDemoPhoto(order) {
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");

  const bg = ctx.createRadialGradient(360, 220, 40, 360, 270, 440);
  bg.addColorStop(0, "#FFFDF9");
  bg.addColorStop(0.65, "#F9EFE4");
  bg.addColorStop(1, "#ECD8C4");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 540);
  ctx.strokeStyle = "rgba(189, 148, 106, 0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, 680, 500);

  ctx.fillStyle = "#A9784B";
  ctx.font = "italic 600 18px Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText("BAKEDESK ATELIER · FRESHLY HANDCRAFTED", 360, 62);

  ctx.fillStyle = "rgba(122, 75, 42, 0.14)";
  ctx.beginPath();
  ctx.ellipse(360, 415, 195, 34, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = "#FFFFFF";
  ctx.strokeStyle = "#E1C8B0";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(360, 402, 188, 32, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const isTall = order.cake_height === "tall";
  const topY = isTall ? 196 : 232;
  ctx.fillStyle = order.frosting_hex || "#F8EFE4";
  ctx.strokeStyle = "#DCC2AB";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(222, topY);
  ctx.lineTo(222, 378);
  ctx.quadraticCurveTo(360, 416, 498, 378);
  ctx.lineTo(498, topY);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.ellipse(360, topY, 138, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 11; i++) {
    const angle = (Math.PI * i) / 10;
    const px = 360 - Math.cos(angle) * 124;
    const py = topY - Math.sin(angle) * 20;
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#FFF9F2";
    ctx.fill();
    ctx.strokeStyle = "#E8D5C3";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  [
    [300, topY - 10, "#E63946"],
    [340, topY - 18, "#D62828"],
    [382, topY - 16, "#E63946"],
    [420, topY - 8, "#EF476F"],
  ].forEach(([bx, by, col]) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(bx, by, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2A9D8F";
    ctx.beginPath();
    ctx.arc(bx, by - 13, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  ctx.strokeStyle = "#9B2226";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(222, 344);
  ctx.quadraticCurveTo(360, 376, 498, 344);
  ctx.stroke();

  const plaqueText = order.card_text || `${order.customer_name} 定制快乐`;
  ctx.fillStyle = "#5A3320";
  ctx.strokeStyle = "#F4D39E";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.roundRect(245, 290, 230, 44, 12);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = "#FFF4DE";
  ctx.font = "bold 20px 'Microsoft YaHei', sans-serif";
  ctx.fillText(plaqueText.slice(0, 14), 360, 319);

  ctx.fillStyle = "#5A3B28";
  ctx.font = "bold 19px 'Songti SC', 'Microsoft YaHei', serif";
  ctx.fillText(`${order.size_inch}寸 ${order.flavor_name}`.slice(0, 28), 360, 468);
  ctx.fillStyle = "#9B7B62";
  ctx.font = "15px Georgia, sans-serif";
  ctx.fillText(`Order ${order.id}  |  ${order.delivery_date} Freshly Baked`, 360, 496);

  return canvas.toDataURL("image/jpeg", 0.88);
}

// ---------------- 聊天气泡渲染（支持点击放大图片）、售前传图留言、双栏收件箱 & 极简评价页 ----------------
function renderChatBubbleHtml(m, isMerchantView = false) {
  const senderLabel =
    m.sender_role === "merchant"
      ? isMerchantView
        ? "👩‍🍳 我（店主）"
        : "👩‍🍳 店主回复"
      : `🙂 ${escapeHtml(m.customer_name || "顾客")}`;
  const imgHtml = m.image_url
    ? `<img class="chat-bubble-img" src="${escapeHtml(m.image_url)}" alt="留言参考图" data-open-lightbox="${escapeHtml(m.image_url)}" data-caption="${escapeHtml(m.customer_name || "顾客")} 发送的参考图" />`
    : "";
  return `
    <div class="chat-bubble ${m.sender_role}">
      <span class="chat-bubble-meta">${senderLabel} · ${escapeHtml((m.created_at || "").slice(5, 16))}</span>
      ${m.content ? `<span>${escapeHtml(m.content)}</span>` : ""}
      ${imgHtml}
    </div>`;
}

function renderPreChatDraftUi() {
  const hasImg = Boolean(state.preChatDraftPhoto);
  $("preChatDraftPhotoWrap").classList.toggle("hidden", !hasImg);
  if (hasImg) $("preChatDraftPhotoImg").src = state.preChatDraftPhoto;
}

function renderMerchChatDraftUi() {
  const hasImg = Boolean(state.merchChatDraftPhoto);
  $("merchChatDraftPhotoWrap").classList.toggle("hidden", !hasImg);
  if (hasImg) $("merchChatDraftPhotoImg").src = state.merchChatDraftPhoto;
}

async function loadPreChatMessages() {
  const key = getOrCreatePreChatKey();
  const listEl = $("preChatMsgList");
  try {
    const msgs = await apiFetch(`/api/messages/thread?thread_key=${encodeURIComponent(key)}&mark_read_for=customer`);
    if (!msgs.length) {
      listEl.innerHTML = `<div class="muted-text" style="font-size:12px;text-align:center;padding:16px 6px;">还没有留言记录，可直接发文字或点左下角 🖼️ 甩一张参考图问店主～</div>`;
      return;
    }
    listEl.innerHTML = msgs.map((m) => renderChatBubbleHtml(m, false)).join("");
    listEl.querySelectorAll("[data-open-lightbox]").forEach((el) => {
      el.addEventListener("click", () => openLightbox(el.dataset.openLightbox, el.dataset.caption));
    });
    listEl.scrollTop = listEl.scrollHeight;
  } catch (err) {
    listEl.innerHTML = `<div class="muted-text">加载失败：${escapeHtml(err.message)}</div>`;
  }
}

async function openPreChatModal() {
  try {
    const savedName = localStorage.getItem(PRECHAT_NAME_STORAGE) || $("inputCustomerName")?.value.trim() || "";
    if (savedName && !$("inputPreChatName").value.trim()) {
      $("inputPreChatName").value = savedName;
    }
  } catch {
    // 忽略
  }
  renderPreChatDraftUi();
  $("preChatModal").classList.remove("hidden");
  await loadPreChatMessages();
  setTimeout(() => $("inputPreChatText").focus(), 40);
}

async function sendPreChatMessage() {
  const content = $("inputPreChatText").value.trim();
  const imgData = state.preChatDraftPhoto || "";
  if (!content && !imgData) {
    showToast("请先输入咨询内容或上传一张参考照片", "warn");
    return;
  }
  const cname = $("inputPreChatName").value.trim() || $("inputCustomerName")?.value.trim() || "匿名咨询顾客";
  try {
    localStorage.setItem(PRECHAT_NAME_STORAGE, cname);
  } catch {
    // 忽略
  }
  const btn = $("btnSendPreChat");
  btn.disabled = true;
  try {
    await apiFetch("/api/messages", {
      method: "POST",
      body: JSON.stringify({
        thread_key: getOrCreatePreChatKey(),
        order_id: "",
        customer_name: cname,
        sender_role: "customer",
        content,
        image_data_url: imgData,
      }),
    });
    $("inputPreChatText").value = "";
    state.preChatDraftPhoto = "";
    $("inputPreChatPhoto").value = "";
    renderPreChatDraftUi();
    showToast("💬 留言已发给店主，回复后会同步显示在这里！", "success");
    await loadPreChatMessages();
    await syncAllData(true);
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

function renderReviewStarPickers() {
  const groups = [
    { id: "revStarOverall", key: "rating" },
    { id: "revStarTaste", key: "taste_rating" },
    { id: "revStarVisual", key: "visual_rating" },
    { id: "revStarDelivery", key: "delivery_rating" },
  ];
  groups.forEach(({ id, key }) => {
    const wrap = $(id);
    const cur = state.reviewDraft[key] || 5;
    wrap.innerHTML = [1, 2, 3, 4, 5]
      .map(
        (n) =>
          `<button type="button" class="star-btn ${n <= cur ? "lit" : ""}" data-star-val="${n}" aria-label="${n}星">★</button>`
      )
      .join("");
    wrap.querySelectorAll("[data-star-val]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.reviewDraft[key] = Number(btn.dataset.starVal);
        renderReviewStarPickers();
      });
    });
  });
  $("revMoodLabel").textContent = REVIEW_MOOD_TEXT[state.reviewDraft.rating] || "非常满意";
}

function syncReviewTagStyles() {
  const selected = new Set(state.reviewDraft.tags);
  document.querySelectorAll("#reviewTagGroup [data-rev-tag]").forEach((btn) => {
    btn.classList.toggle("active-chip", selected.has(btn.dataset.revTag));
  });
}

function openReviewModal(order) {
  state.reviewOrder = order;
  const existing = order.review;
  state.reviewDraft = {
    rating: existing?.rating || 5,
    taste_rating: existing?.taste_rating || 5,
    visual_rating: existing?.visual_rating || 5,
    delivery_rating: existing?.delivery_rating || 5,
    tags: existing?.tags ? [...existing.tags] : [],
  };
  $("reviewModalTitle").textContent = existing ? "⭐ 修改收货评价" : "⭐ 确认收货并评价";
  $("reviewModalSub").textContent = `${order.id} · ${order.size_inch}寸 ${order.flavor_name}`;
  $("inputReviewComment").value = existing?.comment || "";
  $("chkReviewAnon").checked = Boolean(existing?.is_anonymous);
  renderReviewStarPickers();
  syncReviewTagStyles();
  $("reviewModal").classList.remove("hidden");
}

// 商家独立页 1：「💬 留言」微信式双栏收件箱
function renderMerchantThreadSidebar() {
  const sidebar = $("msgThreadSidebar");
  const q = ($("inputMsgSearch")?.value || "").trim().toLowerCase();
  const filtered = state.msgThreads.filter((t) => {
    if (state.msgFilter === "unread" && t.unread_count <= 0) return false;
    if (state.msgFilter === "pre_sale" && t.thread_type !== "pre_sale") return false;
    if (state.msgFilter === "order" && t.thread_type !== "order") return false;
    if (q && !`${t.customer_name} ${t.order_id} ${t.last_message}`.toLowerCase().includes(q)) return false;
    return true;
  });

  if (!filtered.length) {
    sidebar.innerHTML = `<div class="muted-text" style="text-align:center;padding:24px 8px;font-size:12.5px;">当前筛选下暂无会话</div>`;
    return;
  }

  if (!state.selectedThreadKey || !filtered.some((t) => t.thread_key === state.selectedThreadKey)) {
    state.selectedThreadKey = filtered[0].thread_key;
  }

  sidebar.innerHTML = filtered
    .map(
      (t) => `
      <button type="button" class="inbox-thread-item ${state.selectedThreadKey === t.thread_key ? "active" : ""} ${t.unread_count > 0 ? "unread" : ""}" data-select-thread="${escapeHtml(t.thread_key)}">
        <div class="inbox-item-top">
          <div style="display:flex;align-items:center;gap:5px;min-width:0;">
            <strong style="font-size:13px;">${escapeHtml(t.customer_name)}</strong>
            <span class="hint-pill" style="font-size:10px;padding:1px 6px;">${t.thread_type === "order" ? "订单" : "售前"}</span>
          </div>
          ${t.unread_count > 0 ? `<span class="unread-pill">${t.unread_count}</span>` : `<span class="muted-text" style="font-size:10.5px;">${escapeHtml(t.last_time.slice(5, 16))}</span>`}
        </div>
        <div class="inbox-item-preview">${escapeHtml(t.last_message || "[参考图片]")}</div>
      </button>`
    )
    .join("");

  sidebar.querySelectorAll("[data-select-thread]").forEach((btn) => {
    btn.addEventListener("click", () => selectMerchantThread(btn.dataset.selectThread));
  });
}

async function selectMerchantThread(tkey) {
  state.selectedThreadKey = tkey;
  const thread = state.msgThreads.find((t) => t.thread_key === tkey);
  const headEl = $("msgChatHeader");
  const histEl = $("msgChatHistory");
  const replyInp = $("inputMerchChatReply");
  const sendBtn = $("btnSendMerchChatReply");

  if (!thread) {
    headEl.innerHTML = `<strong>请选择左侧一位顾客会话</strong>`;
    histEl.innerHTML = `<div class="empty-state" style="padding:32px 12px;">暂无选中会话</div>`;
    replyInp.disabled = true;
    sendBtn.disabled = true;
    return;
  }

  // 若该会话含未读消息，点开即标记商家已读并刷新角标
  if (thread.unread_count > 0) {
    try {
      const freshMsgs = await apiFetch(`/api/messages/thread?thread_key=${encodeURIComponent(tkey)}&mark_read_for=merchant`);
      thread.messages = freshMsgs;
      thread.unread_count = 0;
      const summary = await apiFetch("/api/summary");
      state.summary = summary;
      renderMerchantSummary();
    } catch {
      // 忽略网络抖动
    }
  }

  renderMerchantThreadSidebar();
  headEl.innerHTML = `
    <div>
      <strong style="font-size:14.5px;">${escapeHtml(thread.customer_name)}</strong>
      <span class="hint-pill" style="margin-left:6px;">${thread.thread_type === "order" ? `📦 ${escapeHtml(thread.order_id)}` : "💬 下单前咨询"}</span>
    </div>
    <span class="muted-text" style="font-size:12px;">${escapeHtml(thread.order_summary)}</span>
  `;
  histEl.innerHTML = thread.messages.map((m) => renderChatBubbleHtml(m, true)).join("");
  histEl.querySelectorAll("[data-open-lightbox]").forEach((el) => {
    el.addEventListener("click", () => openLightbox(el.dataset.openLightbox, el.dataset.caption));
  });
  histEl.scrollTop = histEl.scrollHeight;
  replyInp.disabled = false;
  sendBtn.disabled = false;
  replyInp.placeholder = `回复 ${thread.customer_name}（回车发送，点左侧 🖼️ 可附图）...`;
}

async function loadMerchantMessages() {
  try {
    state.msgThreads = await apiFetch("/api/merchant/messages");
    renderMerchantThreadSidebar();
    if (state.selectedThreadKey) {
      await selectMerchantThread(state.selectedThreadKey);
    } else {
      $("msgChatHeader").innerHTML = `<strong>暂无顾客留言</strong>`;
      $("msgChatHistory").innerHTML = `<div class="empty-state" style="padding:32px 12px;">顾客发来售前咨询或单内留言后，会第一时间出现在这里</div>`;
      $("inputMerchChatReply").disabled = true;
      $("btnSendMerchChatReply").disabled = true;
    }
  } catch (err) {
    $("msgThreadSidebar").innerHTML = `<div class="empty-state">加载失败：${escapeHtml(err.message)}</div>`;
  }
}

async function sendMerchantChatReply() {
  const tkey = state.selectedThreadKey;
  const thread = state.msgThreads.find((t) => t.thread_key === tkey);
  if (!thread) return;
  const content = $("inputMerchChatReply").value.trim();
  const imgData = state.merchChatDraftPhoto || "";
  if (!content && !imgData) {
    showToast("请输入回复内容或选择一张图片", "warn");
    return;
  }
  const btn = $("btnSendMerchChatReply");
  btn.disabled = true;
  try {
    await apiFetch("/api/messages", {
      method: "POST",
      body: JSON.stringify({
        thread_key: tkey,
        order_id: thread.order_id || "",
        customer_name: thread.customer_name,
        sender_role: "merchant",
        content,
        image_data_url: imgData,
      }),
    });
    $("inputMerchChatReply").value = "";
    state.merchChatDraftPhoto = "";
    $("inputMerchChatPhoto").value = "";
    renderMerchChatDraftUi();
    showToast("已回复顾客，消息已同步至顾客端！", "success");
    await loadMerchantMessages();
    const summary = await apiFetch("/api/summary");
    state.summary = summary;
    renderMerchantSummary();
  } catch (err) {
    showToast(err.message, "error");
  } finally {
    btn.disabled = false;
  }
}

// 商家独立页 2：「⭐ 评价口碑」（顶部极简 3 行 AI 差评复盘 + 直接展示原评价 + 好评 AI 自动回复）
async function loadMerchantReviews() {
  const digestEl = $("aiShopDigestBox");
  const revListEl = $("merchReviewsList");
  try {
    const bundle = await apiFetch(`/api/reviews?filter_type=${encodeURIComponent(state.reviewFilter)}`);
    const dg = bundle.ai_shop_digest;
    const stats = bundle.stats;

    digestEl.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;">
        <strong>✨ AI 近期差评复盘</strong>
        <span class="hint-pill">${escapeHtml(dg.headline)}</span>
      </div>
      <ul class="ai-digest-compact-list">
        ${(dg.top_actions || []).map((a) => `<li>${escapeHtml(a)}</li>`).join("")}
      </ul>
    `;

    const reviews = bundle.reviews || [];
    if (!reviews.length) {
      revListEl.innerHTML = `<div class="empty-state" style="padding:20px;">当前筛选下暂无评价记录</div>`;
      return;
    }

    revListEl.innerHTML = reviews
      .map((rv) => {
        const stars = "★".repeat(rv.rating) + "☆".repeat(5 - rv.rating);
        const isEditing = state.editingReplyReviewIds.has(rv.id);
        const statusBadge = rv.needs_attention
          ? rv.merchant_reply
            ? `<span class="opt-tag">差评已回</span>`
            : `<span class="opt-tag nut">⚠️ 差评待回</span>`
          : `<span class="opt-tag">好评</span>`;

        let replyBlockHtml = "";
        if (rv.merchant_reply && !isEditing) {
          if (rv.reply_by === "ai_auto") {
            replyBlockHtml = `
              <div class="ai-auto-reply-box">
                <div class="ai-reply-head">
                  <strong>✨ AI 自动回评</strong>
                  <button type="button" class="expand-toggle-btn" style="font-size:11.5px;" data-edit-rev-reply="${rv.id}">编辑</button>
                </div>
                <div>${escapeHtml(rv.merchant_reply)}</div>
              </div>`;
          } else {
            replyBlockHtml = `
              <div class="merchant-reply-quote">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <strong>👩‍🍳 店主已回评</strong>
                  <button type="button" class="expand-toggle-btn" style="font-size:11.5px;" data-edit-rev-reply="${rv.id}">修改</button>
                </div>
                <div style="margin-top:2px;">${escapeHtml(rv.merchant_reply)}</div>
              </div>`;
          }
        } else {
          replyBlockHtml = `
            <div class="chat-send-row" style="margin-top:2px;">
              <input type="text" class="text-input compact" data-rev-reply-input="${rv.id}" value="${escapeHtml(rv.merchant_reply || "")}" placeholder="${rv.needs_attention ? "差评需你亲自回复致歉或说明改进..." : "修改回复内容..."}" maxlength="200" />
              <button type="button" class="${rv.needs_attention ? "primary-cta" : "secondary-cta"}" style="padding:6px 12px;font-size:12px;white-space:nowrap;" data-rev-reply-btn="${rv.id}">回评</button>
            </div>`;
        }

        return `
          <article class="review-wall-card ${rv.needs_attention ? "attention" : ""}">
            <div class="review-card-head">
              <div>
                <strong>${escapeHtml(rv.display_name)}</strong>
                <span class="muted-text" style="font-size:11.5px;margin-left:6px;">${escapeHtml(rv.cake_summary)}</span>
                <div class="review-sub-scores">${escapeHtml(rv.order_id)} · 口味 ${rv.taste_rating}★ · 颜值 ${rv.visual_rating}★ · 配送 ${rv.delivery_rating}★</div>
              </div>
              <div style="text-align:right;flex-shrink:0;">
                <div style="color:#e99a1e;font-size:13.5px;letter-spacing:1px;">${stars}</div>
                ${statusBadge}
              </div>
            </div>

            ${
              rv.tags?.length
                ? `<div>${rv.tags.map((t) => `<span class="review-tag-pill ${IMPROVE_TAGS_SET.has(t) ? "warn" : ""}">${escapeHtml(t)}</span>`).join("")}</div>`
                : ""
            }
            <div class="review-comment-plain">${escapeHtml(rv.comment || "（顾客仅打星，未填写文字）")}</div>
            ${replyBlockHtml}
          </article>`;
      })
      .join("");

    revListEl.querySelectorAll("[data-edit-rev-reply]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.editingReplyReviewIds.add(Number(btn.dataset.editRevReply));
        loadMerchantReviews();
      });
    });

    revListEl.querySelectorAll("[data-rev-reply-btn]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const rid = Number(btn.dataset.revReplyBtn);
        const inp = revListEl.querySelector(`[data-rev-reply-input="${rid}"]`);
        const text = inp?.value.trim() || "";
        if (!text) {
          showToast("请先填写回复内容", "warn");
          return;
        }
        btn.disabled = true;
        try {
          await apiFetch(`/api/reviews/${rid}/reply`, {
            method: "POST",
            body: JSON.stringify({ reply_text: text }),
          });
          state.editingReplyReviewIds.delete(rid);
          showToast("回评已保存并同步到顾客进度页！", "success");
          await syncAllData(true);
        } catch (err) {
          showToast(err.message, "error");
          btn.disabled = false;
        }
      });
    });
  } catch (err) {
    revListEl.innerHTML = `<div class="empty-state">加载失败：${escapeHtml(err.message)}</div>`;
  }
}

// ---------------- 视角切换与全局数据同步 ----------------
function switchRole(role) {
  state.role = role;
  $("btnRoleCustomer").classList.toggle("active", role === "customer");
  $("btnRoleMerchant").classList.toggle("active", role === "merchant");
  $("viewCustomer").classList.toggle("active", role === "customer");
  $("viewMerchant").classList.toggle("active", role === "merchant");
  if (role === "merchant") {
    closeCakePreviewModal();
    loadMerchantOrders();
    loadMerchantInventory();
    if (state.merchTab === "messages") loadMerchantMessages();
    if (state.merchTab === "reviews") loadMerchantReviews();
    if (state.merchTab === "brief") loadMerchantBrief();
  }
}

function switchCustTab(tab) {
  state.custTab = tab;
  $("tabCustOrder").classList.toggle("active", tab === "order");
  $("tabCustTrack").classList.toggle("active", tab === "track");
  $("custPanelOrder").classList.toggle("active", tab === "order");
  $("custPanelTrack").classList.toggle("active", tab === "track");
  if (tab === "track") {
    closeCakePreviewModal();
    renderMyLocalOrdersBar();
    const myIds = getMyLocalOrderIds();
    if (!state.activeTrackParams && myIds.length > 0) {
      $("inputTrackOrderId").value = myIds[0];
      trackCustomerOrder({ order_id: myIds[0] });
    }
  }
}

function switchMerchTab(tab) {
  state.merchTab = tab;
  $("tabMerchOrders").classList.toggle("active", tab === "orders");
  $("tabMerchInventory").classList.toggle("active", tab === "inventory");
  $("tabMerchMessages").classList.toggle("active", tab === "messages");
  $("tabMerchReviews").classList.toggle("active", tab === "reviews");
  $("tabMerchBrief").classList.toggle("active", tab === "brief");
  $("merchPanelOrders").classList.toggle("active", tab === "orders");
  $("merchPanelInventory").classList.toggle("active", tab === "inventory");
  $("merchPanelMessages").classList.toggle("active", tab === "messages");
  $("merchPanelReviews").classList.toggle("active", tab === "reviews");
  $("merchPanelBrief").classList.toggle("active", tab === "brief");
  if (tab === "orders") loadMerchantOrders();
  if (tab === "inventory") loadMerchantInventory();
  if (tab === "messages") loadMerchantMessages();
  if (tab === "reviews") loadMerchantReviews();
  if (tab === "brief") loadMerchantBrief();
}

async function syncAllData(silent = false) {
  const syncBtn = $("btnGlobalSync");
  syncBtn.classList.add("spinning");
  try {
    const [calendar, summary] = await Promise.all([
      apiFetch("/api/capacity/calendar?days=7"),
      apiFetch("/api/summary"),
    ]);
    state.calendar = calendar;
    state.summary = summary;
    renderCalendar();
    renderMerchantSummary();
    await refreshQuoteAndGuard();

    if (state.role === "merchant") {
      if (state.merchTab === "orders") await loadMerchantOrders();
      if (state.merchTab === "inventory") await loadMerchantInventory();
      if (state.merchTab === "messages") await loadMerchantMessages();
      if (state.merchTab === "reviews") await loadMerchantReviews();
      if (state.merchTab === "brief") await loadMerchantBrief();
    } else if (state.custTab === "track") {
      renderMyLocalOrdersBar();
      if (state.activeTrackParams) await trackCustomerOrder(state.activeTrackParams);
    }
    if (!silent) showToast("已同步最新数据库状态（含 MCP 变更）", "success");
  } catch (err) {
    if (!silent) showToast(`同步失败：${err.message}`, "error");
  } finally {
    syncBtn.classList.remove("spinning");
  }
}

// ---------------- 初始化与事件绑定 ----------------
async function bootstrap() {
  const urlMode = new URLSearchParams(window.location.search).get("mode");
  if (urlMode === "customer") {
    const roleSwitchEl = document.querySelector(".role-switch");
    if (roleSwitchEl) roleSwitchEl.classList.add("hidden");
  }

  $("btnRoleCustomer").addEventListener("click", () => switchRole("customer"));
  $("btnRoleMerchant").addEventListener("click", () => switchRole("merchant"));
  $("btnGlobalSync").addEventListener("click", () => syncAllData(false));

  $("tabCustOrder").addEventListener("click", () => switchCustTab("order"));
  $("tabCustTrack").addEventListener("click", () => switchCustTab("track"));

  // 手机端保留纯净「🎂 看蛋糕」主动查看按钮
  $("btnOpenMobileStage").addEventListener("click", () => {
    switchCustTab("order");
    openCakePreviewModal();
  });
  $("spotlightBackdrop").addEventListener("click", closeCakePreviewModal);
  $("btnCloseSpotlight").addEventListener("click", closeCakePreviewModal);

  // 左侧 6 分区专栏 & 下一步按钮
  document.querySelectorAll("#diySidebarNav [data-diy-sec]").forEach((btn) => {
    btn.addEventListener("click", () => switchDiySection(btn.dataset.diySec));
  });
  document.querySelectorAll("[data-goto-sec]").forEach((btn) => {
    btn.addEventListener("click", () => switchDiySection(btn.dataset.gotoSec));
  });

  // 切面透视切换
  $("btnPeekFilling").addEventListener("click", () => {
    state.isCutaway = !state.isCutaway;
    $("diyCakeSvg").classList.toggle("cutaway-mode", state.isCutaway);
    $("btnPeekFilling").classList.toggle("peeking", state.isCutaway);
    $("btnPeekFilling").textContent = state.isCutaway ? "🎂 还原外观" : "🔪 切面";
    updateCakePlaqueAndHeader();
  });

  // 16 款夹心 3 分类切换
  $("fillingCatTabs").querySelectorAll("[data-fcat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.fillingCategory = btn.dataset.fcat;
      $("fillingCatTabs").querySelectorAll("[data-fcat]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderCatalogOptions();
    });
  });

  // 奶油与装饰 3 分类切换
  $("creamCatTabs").querySelectorAll("[data-ccat]").forEach((btn) => {
    btn.addEventListener("click", () => switchCreamSubTab(btn.dataset.ccat));
  });

  // 交付方式主切换（到店自提 vs 同城专送）
  document.querySelectorAll("#deliveryModeTabs [data-dmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (btn.dataset.dmode === "pickup") {
        state.form.delivery_type = "pickup";
      } else if (!isDeliveryOrder(state.form.delivery_type)) {
        state.form.delivery_type = "delivery_3km";
      }
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 定金支付方式切换（微信转账 vs 支付宝转账）
  document.querySelectorAll("#paymentMethodTabs [data-pmethod]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.payment_method = btn.dataset.pmethod;
      document.querySelectorAll("#paymentMethodTabs [data-pmethod]").forEach((b) =>
        b.classList.toggle("selected", b.dataset.pmethod === state.form.payment_method)
      );
    });
  });

  // 贺卡不土味灵感语一键填入
  document.querySelectorAll("[data-inspire-cat]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cat = btn.dataset.inspireCat;
      const pool = INSPIRE_TEXTS[cat] || [];
      if (!pool.length) return;
      const idx = state.inspireCursor[cat] % pool.length;
      state.inspireCursor[cat] += 1;
      $("inputCardText").value = pool[idx];
      state.form.card_text = pool[idx];
      updateCakePlaqueAndHeader();
    });
  });

  // 顾客参考样式图（网图）上传与清理
  function renderRefPhotoUi() {
    const hasImg = Boolean(state.form.reference_image_data_url);
    $("refPhotoEmpty").classList.toggle("hidden", hasImg);
    $("refPhotoPreviewWrap").classList.toggle("hidden", !hasImg);
    if (hasImg) $("refPhotoPreviewImg").src = state.form.reference_image_data_url;
    updateSidebarNavBadges();
  }

  $("btnPickRefPhoto").addEventListener("click", () => $("inputRefPhotoFile").click());
  $("btnChangeRefPhoto").addEventListener("click", () => $("inputRefPhotoFile").click());
  $("btnClearRefPhoto").addEventListener("click", () => {
    state.form.reference_image_data_url = "";
    $("inputRefPhotoFile").value = "";
    renderRefPhotoUi();
  });
  $("refPhotoPreviewImg").addEventListener("click", () => {
    if (state.form.reference_image_data_url) openLightbox(state.form.reference_image_data_url, "已选参考样式图");
  });
  $("inputRefPhotoFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.form.reference_image_data_url = await compressImageFileToDataUrl(file);
      renderRefPhotoUi();
      showToast("🖼️ 参考样式图已上传，下单后店主可直接查看！", "success");
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  document.querySelectorAll("[data-fill-address]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("inputAddress").value = btn.dataset.fillAddress;
    });
  });

  function syncAllergyChipStyles() {
    const curVal = $("inputAllergies").value.trim();
    document.querySelectorAll("[data-add-allergy]").forEach((chip) => {
      chip.classList.toggle("active-chip", curVal.includes(chip.dataset.addAllergy));
    });
  }

  function syncNoteChipStyles() {
    const curVal = $("inputNotes").value.trim();
    document.querySelectorAll("[data-add-note]").forEach((chip) => {
      chip.classList.toggle("active-chip", curVal.includes(chip.dataset.addNote));
    });
  }

  function resetCustomerFormToBlank() {
    closeCakePreviewModal();
    state.form = {
      delivery_date: "",
      delivery_slot: "下午 14:00-17:00",
      delivery_type: "pickup",
      size_inch: 6,
      cake_height: "standard",
      sponge_code: "original",
      fillings: ["", ""],
      cream_flavor: "classic_milk",
      sweetness: "less_50",
      preset_code: "",
      frosting_color: "ivory",
      addons: [],
      card_text: "",
      allergies: "",
      reference_image_data_url: "",
      hasCoated: false,
    };
    state.activeFillingSlot = 0;
    state.isCutaway = false;
    state.lastCreatedOrder = null;
    state.activeTrackParams = null;
    state.expandedOrderIds.clear();
    clearMyLocalOrderIds();
    renderMyLocalOrdersBar();
    renderRefPhotoUi();
    $("trackResultContainer").innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">🎂</div>
        <p>提交定制单后将自动显示你的专属制作进度；或使用上方凭证查询你的私信定制单</p>
      </div>`;
    $("diyCakeSvg").classList.remove("cutaway-mode", "tall-mode");
    $("inputAddress").value = "";
    $("addressFieldWrap").classList.add("hidden");
    $("inputCardText").value = "";
    $("inputAllergies").value = "";
    $("inputCustomerName").value = "";
    $("inputPhoneTail").value = "";
    $("inputNotes").value = "";
    $("inputRefPhotoFile").value = "";
    $("btnPeekFilling").classList.remove("peeking");
    $("btnPeekFilling").textContent = "🔪 切面";
    syncAllergyChipStyles();
    syncNoteChipStyles();
    syncCakePreviewSvg();
    renderCatalogOptions();
    switchDiySection("presets");
  }

  document.querySelectorAll("[data-add-allergy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.addAllergy;
      const parts = $("inputAllergies")
        .value.split(/[，,、]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const idx = parts.indexOf(tag);
      if (idx >= 0) parts.splice(idx, 1);
      else parts.push(tag);
      $("inputAllergies").value = parts.join("，");
      state.form.allergies = $("inputAllergies").value;
      syncAllergyChipStyles();
      updateSidebarNavBadges();
      refreshQuoteAndGuard();
    });
  });

  document.querySelectorAll("[data-add-note]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.addNote;
      const parts = $("inputNotes")
        .value.split(/[，,、；;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const idx = parts.indexOf(tag);
      if (idx >= 0) parts.splice(idx, 1);
      else parts.push(tag);
      $("inputNotes").value = parts.join("，");
      syncNoteChipStyles();
    });
  });
  $("inputNotes").addEventListener("input", syncNoteChipStyles);

  $("inputCardText").addEventListener("input", (e) => {
    state.form.card_text = e.target.value;
    updateCakePlaqueAndHeader();
  });

  $("inputAllergies").addEventListener("input", (e) => {
    state.form.allergies = e.target.value;
    syncAllergyChipStyles();
    updateSidebarNavBadges();
    refreshQuoteAndGuard();
  });

  $("inputCustomerName").addEventListener("input", updateSidebarNavBadges);
  $("customerOrderForm").addEventListener("submit", handleCustomerSubmit);

  // 下单成功弹窗：复制凭证（附专属免密查单链接）/ 仅复制直链 / 查进度 / 关闭
  $("btnModalCopyReceipt").addEventListener("click", async () => {
    const o = state.lastCreatedOrder;
    if (!o) return;
    const directUrl = buildDirectTrackUrl(o.id);
    const text =
      `【焙单助手 · 定制单凭证】\n` +
      `订单号：${o.id}\n` +
      `定制：${o.size_inch}寸 ${o.flavor_name}（${o.cream_flavor_name} / ${o.frosting_color_name} / ${o.sweetness_name}）\n` +
      `交付：${o.delivery_date} ${o.delivery_slot}（${o.delivery_type_name}${o.delivery_address ? `：${o.delivery_address}` : ""}）\n` +
      `写字：${o.card_text || "无"} | 忌口：${o.allergies || "无"}\n` +
      `总价：¥${o.total_price}（定金 ¥${o.deposit_paid}${o.delivery_type === "delivery_far" ? " · 闪送运费另结" : ""}）\n` +
      `专属免密查单链接：${directUrl}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast("📋 订单凭证与免密查单链接已复制！", "success");
    } catch {
      showToast("复制失败，请截屏保存单号", "warn");
    }
  });
  $("btnModalCopyTrackLink").addEventListener("click", async () => {
    const o = state.lastCreatedOrder;
    if (!o) return;
    const directUrl = buildDirectTrackUrl(o.id);
    try {
      await navigator.clipboard.writeText(directUrl);
      showToast("🔗 专属查单直链已复制，存微信里下次点开免输尾号！", "success");
    } catch {
      showToast("复制失败，请手动复制", "warn");
    }
  });
  $("btnModalClose").addEventListener("click", () => $("orderSuccessModal").classList.add("hidden"));
  $("btnModalTrackNow").addEventListener("click", () => {
    $("orderSuccessModal").classList.add("hidden");
    const oid = state.lastCreatedOrder?.id || "";
    switchCustTab("track");
    switchTrackMode("order_id");
    if (oid) {
      $("inputTrackOrderId").value = oid;
      trackCustomerOrder({ order_id: oid });
    }
  });

  $("btnTrackModeId").addEventListener("click", () => switchTrackMode("order_id"));
  $("btnTrackModeVerify").addEventListener("click", () => switchTrackMode("verify"));
  $("btnTrackSearchId").addEventListener("click", () => trackCustomerOrder({ order_id: $("inputTrackOrderId").value }));
  $("inputTrackOrderId").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      trackCustomerOrder({ order_id: $("inputTrackOrderId").value });
    }
  });
  $("btnTrackSearchVerify").addEventListener("click", () =>
    trackCustomerOrder({ customer_name: $("inputTrackName").value, phone_tail: $("inputTrackTail").value })
  );
  $("inputTrackTail").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      trackCustomerOrder({ customer_name: $("inputTrackName").value, phone_tail: $("inputTrackTail").value });
    }
  });

  // 顾客售前留言弹窗事件（支持传照片）
  $("btnOpenPreChat").addEventListener("click", openPreChatModal);
  $("btnClosePreChat").addEventListener("click", () => $("preChatModal").classList.add("hidden"));
  $("btnPickPreChatPhoto").addEventListener("click", () => $("inputPreChatPhoto").click());
  $("btnClearPreChatPhoto").addEventListener("click", () => {
    state.preChatDraftPhoto = "";
    $("inputPreChatPhoto").value = "";
    renderPreChatDraftUi();
  });
  $("inputPreChatPhoto").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.preChatDraftPhoto = await compressImageFileToDataUrl(file);
      renderPreChatDraftUi();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  $("btnSendPreChat").addEventListener("click", sendPreChatMessage);
  $("inputPreChatText").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendPreChatMessage();
    }
  });
  document.querySelectorAll("[data-prechat-quick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      $("inputPreChatText").value = btn.dataset.prechatQuick;
      $("inputPreChatText").focus();
    });
  });

  // 顾客收货后评价弹窗事件
  $("btnCloseReviewModal").addEventListener("click", () => $("reviewModal").classList.add("hidden"));
  $("btnCancelReview").addEventListener("click", () => $("reviewModal").classList.add("hidden"));
  document.querySelectorAll("#reviewTagGroup [data-rev-tag]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.revTag;
      const idx = state.reviewDraft.tags.indexOf(tag);
      if (idx >= 0) state.reviewDraft.tags.splice(idx, 1);
      else state.reviewDraft.tags.push(tag);
      syncReviewTagStyles();
    });
  });
  $("btnSubmitReview").addEventListener("click", async () => {
    if (!state.reviewOrder) return;
    const btn = $("btnSubmitReview");
    btn.disabled = true;
    btn.textContent = "提交中...";
    try {
      const saved = await apiFetch(`/api/orders/${state.reviewOrder.id}/review`, {
        method: "POST",
        body: JSON.stringify({
          rating: state.reviewDraft.rating,
          taste_rating: state.reviewDraft.taste_rating,
          visual_rating: state.reviewDraft.visual_rating,
          delivery_rating: state.reviewDraft.delivery_rating,
          tags: state.reviewDraft.tags,
          comment: $("inputReviewComment").value.trim(),
          is_anonymous: $("chkReviewAnon").checked,
        }),
      });
      $("reviewModal").classList.add("hidden");
      showToast(
        saved.reply_by === "ai_auto" ? "⭐ 感谢五星好评！店铺已收到你的鼓励 ✨" : "⭐ 感谢真实反馈！已优先标红提醒店主亲自回复处理",
        "success"
      );
      if (state.activeTrackParams) await trackCustomerOrder(state.activeTrackParams);
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "提交评价";
    }
  });

  // 商家端 KPI 跳转与 5 个独立 Tab
  $("kpiFeedbackCard").addEventListener("click", () => switchMerchTab("reviews"));
  $("kpiShortageCard").addEventListener("click", () => switchMerchTab("inventory"));
  $("tabMerchOrders").addEventListener("click", () => switchMerchTab("orders"));
  $("tabMerchInventory").addEventListener("click", () => switchMerchTab("inventory"));
  $("tabMerchMessages").addEventListener("click", () => switchMerchTab("messages"));
  $("tabMerchReviews").addEventListener("click", () => switchMerchTab("reviews"));
  $("tabMerchBrief").addEventListener("click", () => switchMerchTab("brief"));

  // 商家「💬 留言」双栏收件箱筛选、搜索与图文回复
  $("msgFilterTabs").querySelectorAll("[data-mfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.msgFilter = btn.dataset.mfilter;
      $("msgFilterTabs").querySelectorAll("[data-mfilter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      renderMerchantThreadSidebar();
      if (state.selectedThreadKey) selectMerchantThread(state.selectedThreadKey);
    });
  });
  $("inputMsgSearch").addEventListener("input", renderMerchantThreadSidebar);
  $("btnPickMerchChatPhoto").addEventListener("click", () => $("inputMerchChatPhoto").click());
  $("btnClearMerchChatPhoto").addEventListener("click", () => {
    state.merchChatDraftPhoto = "";
    $("inputMerchChatPhoto").value = "";
    renderMerchChatDraftUi();
  });
  $("inputMerchChatPhoto").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      state.merchChatDraftPhoto = await compressImageFileToDataUrl(file);
      renderMerchChatDraftUi();
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  $("btnSendMerchChatReply").addEventListener("click", sendMerchantChatReply);
  $("inputMerchChatReply").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      sendMerchantChatReply();
    }
  });

  // 商家「⭐ 评价」筛选
  $("reviewFilterTabs").querySelectorAll("[data-rfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.reviewFilter = btn.dataset.rfilter;
      $("reviewFilterTabs").querySelectorAll("[data-rfilter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      loadMerchantReviews();
    });
  });

  document.querySelectorAll("#merchDateFilters .filter-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.merchDateFilter = btn.dataset.dateFilter;
      document.querySelectorAll("#merchDateFilters .filter-chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      loadMerchantOrders();
    });
  });

  $("selectMerchStatus").addEventListener("change", loadMerchantOrders);
  $("inputMerchSearch").addEventListener("input", loadMerchantOrders);

  $("btnToggleAllPills").addEventListener("click", () => {
    state.showAllPills = !state.showAllPills;
    loadMerchantInventory();
  });

  $("btnToggleInvLogs").addEventListener("click", () => {
    state.showAllInvLogs = !state.showAllInvLogs;
    renderInventoryLogs();
  });

  $("btnCopyPurchaseList").addEventListener("click", async () => {
    const list = state.inventoryReport?.purchase_list || [];
    if (!list.length) {
      showToast("当前原料全部充足，无需采购", "info");
      return;
    }
    const text =
      `【焙单助手 · 采购补货清单】\n` +
      list.map((i, idx) => `${idx + 1}. ${i.name}：建议买 ${i.recommended_buy_qty}${i.unit}（现有${i.current_stock}，待做需${i.needed_qty}，约¥${i.estimated_cost}）`).join("\n") +
      `\n预计合计：¥${state.inventoryReport.estimated_purchase_cost}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast("采购清单已复制到剪贴板！", "success");
    } catch {
      showToast("复制失败，请手动复制", "warn");
    }
  });

  document.querySelectorAll("#restockModeTabs [data-rmode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.restockMode = btn.dataset.rmode;
      document.querySelectorAll("#restockModeTabs [data-rmode]").forEach((b) =>
        b.classList.toggle("active", b.dataset.rmode === state.restockMode)
      );
      const unit = state.restockTarget?.unit || "";
      $("restockQtyLabel").textContent =
        state.restockMode === "sub"
          ? `本次盘点扣减数量（单位：${unit}）`
          : `本次实际采买数量（单位：${unit}）`;
      $("inputRestockReason").value = state.restockMode === "sub" ? "冰箱盘点损耗扣减" : "采购补货入库";
      updateRestockLivePreview();
    });
  });

  $("inputRestockQty").addEventListener("input", updateRestockLivePreview);
  $("btnCancelRestock").addEventListener("click", () => $("restockModal").classList.add("hidden"));
  $("btnConfirmRestock").addEventListener("click", async () => {
    if (!state.restockTarget) return;
    const rawQty = Number($("inputRestockQty").value);
    if (!rawQty || Number.isNaN(rawQty) || rawQty <= 0) {
      showToast("请输入大于 0 的实际采买或扣减数量", "warn");
      $("inputRestockQty").focus();
      return;
    }
    const signedQty = state.restockMode === "sub" ? -rawQty : rawQty;
    try {
      await apiFetch("/api/inventory/restock", {
        method: "POST",
        body: JSON.stringify({
          ingredient_code: state.restockTarget.code,
          add_qty: signedQty,
          reason: $("inputRestockReason").value.trim() || (signedQty > 0 ? "采购补货入库" : "盘点损耗扣减"),
        }),
      });
      $("restockModal").classList.add("hidden");
      showToast(
        `已记录「${state.restockTarget.name}」${signedQty > 0 ? `+${rawQty}` : `-${rawQty}`}${state.restockTarget.unit}`,
        "success"
      );
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  $("btnPickLocalPhoto").addEventListener("click", () => $("inputPhotoFile").click());
  $("inputPhotoFile").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFileToDataUrl(file);
      state.photoDraftDataUrl = dataUrl;
      $("photoPreviewFrame").innerHTML = `<img src="${dataUrl}" alt="待上传成品预览" />`;
      $("btnConfirmPhoto").disabled = false;
    } catch (err) {
      showToast(err.message, "error");
    }
  });
  $("btnGenDemoPhoto").addEventListener("click", () => {
    if (!state.photoUploadOrder) return;
    const dataUrl = generateAtelierDemoPhoto(state.photoUploadOrder);
    state.photoDraftDataUrl = dataUrl;
    $("photoPreviewFrame").innerHTML = `<img src="${dataUrl}" alt="拍立得成品演示图" />`;
    $("btnConfirmPhoto").disabled = false;
    showToast("已按本单奶油色系与层高生成法式成品打卡图 ✨", "success");
  });
  $("btnCancelPhoto").addEventListener("click", () => $("photoUploadModal").classList.add("hidden"));
  $("btnConfirmPhoto").addEventListener("click", async () => {
    if (!state.photoUploadOrder || !state.photoDraftDataUrl) return;
    const btn = $("btnConfirmPhoto");
    btn.disabled = true;
    btn.textContent = "上传中...";
    try {
      await apiFetch(`/api/orders/${state.photoUploadOrder.id}/photo`, {
        method: "POST",
        body: JSON.stringify({
          image_data_url: state.photoDraftDataUrl,
          note: $("inputPhotoNote").value.trim() || "新鲜出炉成品拍照打卡！",
        }),
      });
      $("photoUploadModal").classList.add("hidden");
      showToast(`📸 订单 ${state.photoUploadOrder.id} 成品照打卡成功，顾客进度页已同步！`, "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    } finally {
      btn.disabled = false;
      btn.textContent = "确认上传打卡";
    }
  });
  $("btnCloseLightbox").addEventListener("click", () => $("photoLightbox").classList.add("hidden"));
  $("photoLightbox").addEventListener("click", (e) => {
    if (e.target === $("photoLightbox")) $("photoLightbox").classList.add("hidden");
  });

  $("btnRefreshBrief").addEventListener("click", loadMerchantBrief);
  $("btnResetDemo").addEventListener("click", async () => {
    if (!confirm("确认重置为初始 30 天脱敏模拟数据吗？（方便录屏演示前还原）")) return;
    try {
      await apiFetch("/api/demo/reset", { method: "POST" });
      resetCustomerFormToBlank();
      showToast("已恢复初始 30 天脱敏演示数据！", "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  try {
    state.catalog = await apiFetch("/api/catalog");
    renderCatalogOptions();
    syncCakePreviewSvg();
    await syncAllData(true);
    renderMyLocalOrdersBar();

    // 专属免密查单链接直达（例如 ?mode=customer&track=BK-20261219-01）
    const urlTrack = new URLSearchParams(window.location.search).get("track")?.trim();
    if (urlTrack) {
      saveMyLocalOrderId(urlTrack.toUpperCase());
      renderMyLocalOrdersBar();
      switchRole("customer");
      switchCustTab("track");
      switchTrackMode("order_id");
      $("inputTrackOrderId").value = urlTrack.toUpperCase();
      await trackCustomerOrder({ order_id: urlTrack.toUpperCase() });
    }
  } catch (err) {
    showToast(`初始化失败：${err.message}`, "error");
  }
}

document.addEventListener("DOMContentLoaded", bootstrap);
