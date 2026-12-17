/**
 * 焙单助手 BakeDesk 前端交互逻辑
 * - 顾客端：互动 DIY 蛋糕工坊（掀盖塞夹心/ins奶油调色/配饰飘落动画）+ 防爆单日历 + 精准算价 + 快递式进度追踪
 * - 商家端：排单看板 + 一键推进状态（首次备料自动扣料）+ BOM 原料缺口采购预警 + 每日简报
 */

const state = {
  role: "customer",          // customer | merchant
  custTab: "order",          // order | track
  merchTab: "orders",        // orders | inventory | brief
  catalog: null,
  calendar: [],
  summary: null,
  inventoryReport: null,
  // DIY 定制表单状态（初始为未选夹心的纯毛坯状态，点选夹心即触发掀盖塞料动画！）
  form: {
    delivery_date: "",
    delivery_slot: "下午 14:00-17:00",
    delivery_type: "pickup",
    size_inch: 6,
    flavor_code: "",         // 空字符串表示当前为纯毛坯戚风胚，触发用户主动选夹心体验
    frosting_color: "ivory",
    addons: [],
    card_text: "",
    allergies: "",
    hasCoated: false,        // 选过夹心或涂过奶油外衣后变为 true
  },
  isPeeking: false,
  latestQuote: null,
  merchDateFilter: "upcoming",
  lastCreatedOrderId: "",
  trackMode: "order_id",
  activeTrackParams: null,
  restockTarget: null,
  photoUploadOrder: null,
  photoDraftDataUrl: "",
};

const MY_ORDERS_STORAGE_KEY = "bakedesk_my_order_ids_v1";

function getMyLocalOrderIds() {
  try {
    const raw = localStorage.getItem(MY_ORDERS_STORAGE_KEY);
    const list = JSON.parse(raw || "[]");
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
    // 忽略隐私模式下 localStorage 不可写
  }
}

function clearMyLocalOrderIds() {
  try {
    localStorage.removeItem(MY_ORDERS_STORAGE_KEY);
  } catch {
    // 忽略
  }
}

let lidAnimTimer = null;
let replayTimers = [];

// 灵气星光与糖粉微粒子绽放特效（选夹心/调奶油色/落配饰/重播大片时触发）
function spawnCakeSparkles(count = 10, palette = ["✦", "✧", "✨", "·"]) {
  const layer = $("sparkleLayer");
  if (!layer) return;
  const colors = ["#d89b48", "#e57a65", "#f3c969", "#c95736", "#d68ba0"];
  for (let i = 0; i < count; i++) {
    const el = document.createElement("span");
    el.className = "sparkle-particle";
    el.textContent = palette[i % palette.length];
    el.style.left = `${22 + Math.random() * 56}%`;
    el.style.top = `${26 + Math.random() * 44}%`;
    el.style.color = colors[i % colors.length];
    el.style.animationDelay = `${Math.round(Math.random() * 180)}ms`;
    el.style.setProperty("--dx-mid", `${Math.round((Math.random() - 0.5) * 32)}px`);
    el.style.setProperty("--dx-end", `${Math.round((Math.random() - 0.5) * 62)}px`);
    layer.appendChild(el);
    setTimeout(() => el.remove(), 1150);
  }
}

function triggerFrostingSwirl() {
  const svg = $("diyCakeSvg");
  svg.classList.remove("frosting-swirl");
  void svg.offsetWidth;
  svg.classList.add("frosting-swirl");
  spawnCakeSparkles(8, ["✦", "✧", "✨"]);
}

function replayCeremonyCraft() {
  replayTimers.forEach((t) => clearTimeout(t));
  replayTimers = [];

  if (!state.form.flavor_code) {
    // 若还是纯毛坯，友好帮用户先试演一次 TOP1 爆款「红颜草莓麻薯」
    const defaultFl = state.catalog?.flavors?.[0];
    if (defaultFl) {
      state.form.flavor_code = defaultFl.code;
      renderCatalogOptions();
      refreshQuoteAndGuard();
    }
  }
  const flObj = state.catalog?.flavors?.find((f) => f.code === state.form.flavor_code);
  const savedAddons = [...state.form.addons];

  // Step 0: 先回到纯毛坯戚风状态
  state.form.hasCoated = false;
  $("cakeFillingLayer").innerHTML = "";
  ["addonFruitLayer", "addonMacaronLayer", "addonCrownLayer", "addonCandleLayer", "addonRibbonLayer"].forEach(
    (id) => ($(id).innerHTML = "")
  );
  updateFrostingVisuals();
  $("cakeActionCaption").textContent = "🎬 仪式感重播：松软毛坯戚风胚就位...";

  // Step 1: 掀盖塞夹心 + 灵气星光
  replayTimers.push(
    setTimeout(() => {
      playStuffFillingAnimation(state.form.flavor_code, flObj?.name || "定制夹心");
    }, 360)
  );

  // Step 2: 奶油抹面微光扫色
  replayTimers.push(
    setTimeout(() => {
      triggerFrostingSwirl();
      const cObj = state.catalog?.frosting_colors?.find((c) => c.code === state.form.frosting_color);
      $("cakeActionCaption").textContent = `🎨 温柔抹上「${cObj?.name || "动物淡奶油"}」外衣...`;
    }, 1360)
  );

  // Step 3: 配饰逐一飘落 + 终场仪式星光
  replayTimers.push(
    setTimeout(() => {
      state.form.addons = savedAddons;
      renderCakeAddonsSvg();
      spawnCakeSparkles(14, ["✨", "✦", "✧", "★"]);
      updateCakePlaqueAndHeader();
      $("cakeActionCaption").textContent = "✨ 专属定制蛋糕出炉！录屏分享给好友超有仪式感";
    }, 1880)
  );
}

// ---------------- 工具函数 ----------------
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
  const today = formatDateOffset(0);
  const tomorrow = formatDateOffset(1);
  if (isoDate === today) return "今天";
  if (isoDate === tomorrow) return "明天";
  const names = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const dt = new Date(`${isoDate}T00:00:00`);
  return names[dt.getDay()];
}

// ---------------- DIY 互动蛋糕工坊 SVG 动画引擎 ----------------
function getFlavorFillingSvg(flavorCode) {
  // 根据不同主流网红夹心绘制鲜活、可“落入毛坯夹层”的 SVG 果粒与酱料
  if (flavorCode === "strawberry_mochi") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="153" rx="71" ry="12" fill="#FFF7F2" stroke="#F6D5D5" stroke-width="1.2"/>
      <ellipse class="filling-piece" style="animation-delay:50ms" cx="115" cy="154" rx="14" ry="7" fill="#FFFDFC" stroke="#E9D8CE" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:90ms" cx="152" cy="156" rx="16" ry="7.5" fill="#FFFDFC" stroke="#E9D8CE" stroke-width="1"/>
      <ellipse class="filling-piece" style="animation-delay:130ms" cx="195" cy="154" rx="15" ry="7" fill="#FFFDFC" stroke="#E9D8CE" stroke-width="1"/>
      <path class="filling-piece" style="animation-delay:70ms" d="M 96 151 Q 104 139 112 151 Q 104 160 96 151 Z" fill="#E63946"/>
      <path class="filling-piece" style="animation-delay:120ms" d="M 130 153 Q 139 140 148 153 Q 139 162 130 153 Z" fill="#EF476F"/>
      <path class="filling-piece" style="animation-delay:160ms" d="M 168 153 Q 177 140 186 153 Q 177 162 168 153 Z" fill="#E63946"/>
      <path class="filling-piece" style="animation-delay:200ms" d="M 205 150 Q 213 139 221 150 Q 213 159 205 150 Z" fill="#EF476F"/>
    `;
  }
  if (flavorCode === "taro_boba") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="153" rx="72" ry="12" fill="#C9A7EB" stroke="#B28CD9" stroke-width="1.2"/>
      <path class="filling-piece" style="animation-delay:60ms" d="M 92 152 Q 112 162 132 153 Q 155 163 178 153 Q 204 162 228 151" fill="none" stroke="#DFC7F7" stroke-width="4" stroke-linecap="round"/>
      <circle class="filling-piece" style="animation-delay:100ms" cx="110" cy="154" r="4.5" fill="#5D3A6A"/>
      <circle class="filling-piece" style="animation-delay:130ms" cx="136" cy="157" r="4" fill="#4A2B55"/>
      <circle class="filling-piece" style="animation-delay:160ms" cx="164" cy="156" r="4.8" fill="#5D3A6A"/>
      <circle class="filling-piece" style="animation-delay:190ms" cx="190" cy="157" r="4" fill="#4A2B55"/>
      <circle class="filling-piece" style="animation-delay:220ms" cx="212" cy="153" r="4.2" fill="#5D3A6A"/>
    `;
  }
  if (flavorCode === "mango_sago") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="153" rx="71" ry="12" fill="#FFE8A3" stroke="#F4C44E" stroke-width="1.2"/>
      <rect class="filling-piece" style="animation-delay:60ms" x="98" y="146" width="16" height="12" rx="4" fill="#FFB703" transform="rotate(-8 106 152)"/>
      <rect class="filling-piece" style="animation-delay:100ms" x="128" y="148" width="18" height="12" rx="4" fill="#FFA200" transform="rotate(6 137 154)"/>
      <rect class="filling-piece" style="animation-delay:140ms" x="160" y="147" width="18" height="12" rx="4" fill="#FFB703" transform="rotate(-5 169 153)"/>
      <rect class="filling-piece" style="animation-delay:180ms" x="196" y="146" width="16" height="12" rx="4" fill="#FFA200" transform="rotate(8 204 152)"/>
      <circle class="filling-piece" style="animation-delay:120ms" cx="120" cy="156" r="3.5" fill="#FFFDF5" opacity="0.9"/>
      <circle class="filling-piece" style="animation-delay:170ms" cx="152" cy="157" r="3.5" fill="#FFFDF5" opacity="0.9"/>
      <circle class="filling-piece" style="animation-delay:210ms" cx="187" cy="156" r="3.5" fill="#FFFDF5" opacity="0.9"/>
    `;
  }
  if (flavorCode === "oreo_salted") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="153" rx="71" ry="12" fill="#EFEBE6" stroke="#CFC6BC" stroke-width="1.2"/>
      <circle class="filling-piece" style="animation-delay:60ms" cx="105" cy="152" r="7" fill="#2F2623"/>
      <circle class="filling-piece" style="animation-delay:100ms" cx="132" cy="156" r="6" fill="#3E322E"/>
      <circle class="filling-piece" style="animation-delay:130ms" cx="160" cy="154" r="7.5" fill="#261F1C"/>
      <circle class="filling-piece" style="animation-delay:160ms" cx="188" cy="156" r="6" fill="#3E322E"/>
      <circle class="filling-piece" style="animation-delay:190ms" cx="212" cy="152" r="6.5" fill="#2F2623"/>
      <circle class="filling-piece" style="animation-delay:210ms" cx="147" cy="151" r="2.8" fill="#B68A5A"/>
      <circle class="filling-piece" style="animation-delay:230ms" cx="176" cy="151" r="2.8" fill="#B68A5A"/>
    `;
  }
  if (flavorCode === "pistachio_berry") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="153" rx="72" ry="12" fill="#9BC97B" stroke="#75A956" stroke-width="1.2"/>
      <path class="filling-piece" style="animation-delay:70ms" d="M 96 153 Q 116 144 136 154 Q 160 163 184 154 Q 204 146 224 153" fill="none" stroke="#C9184A" stroke-width="5" stroke-linecap="round"/>
      <circle class="filling-piece" style="animation-delay:110ms" cx="112" cy="154" r="4.5" fill="#A4133C"/>
      <circle class="filling-piece" style="animation-delay:150ms" cx="158" cy="156" r="5" fill="#C9184A"/>
      <circle class="filling-piece" style="animation-delay:190ms" cx="204" cy="154" r="4.5" fill="#A4133C"/>
    `;
  }
  if (flavorCode === "matcha_chestnut") {
    return `
      <ellipse class="filling-piece" style="animation-delay:0ms" cx="160" cy="153" rx="72" ry="12" fill="#7EA96B" stroke="#5D874B" stroke-width="1.2"/>
      <ellipse class="filling-piece" style="animation-delay:70ms" cx="108" cy="153" rx="9" ry="6" fill="#C68634"/>
      <ellipse class="filling-piece" style="animation-delay:110ms" cx="140" cy="156" rx="10" ry="6.5" fill="#B57526"/>
      <ellipse class="filling-piece" style="animation-delay:150ms" cx="176" cy="156" rx="10" ry="6.5" fill="#C68634"/>
      <ellipse class="filling-piece" style="animation-delay:190ms" cx="208" cy="153" rx="9" ry="6" fill="#B57526"/>
    `;
  }
  return "";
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
    topSurf.setAttribute("fill", "#FBE2B4");
    topSurf.setAttribute("stroke", "#E2B26B");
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

function playStuffFillingAnimation(flavorCode, flavorName) {
  const svg = $("diyCakeSvg");
  const fillingLayer = $("cakeFillingLayer");
  const caption = $("cakeActionCaption");

  clearTimeout(lidAnimTimer);
  state.isPeeking = false;
  $("btnPeekFilling").classList.remove("peeking");
  $("btnPeekFilling").textContent = "👀 掀开看夹心";

  // 第 1 步：掀开上层毛坯蛋糕胚
  svg.classList.remove("lid-bounce");
  svg.classList.add("lid-open");
  caption.textContent = `🥣 掀开毛坯胚，正在塞入「${flavorName}」夹心...`;

  // 第 2 步：夹心从空中“噗通”掉入毛坯夹层 + 绽放灵气星光
  setTimeout(() => {
    fillingLayer.innerHTML = getFlavorFillingSvg(flavorCode);
    spawnCakeSparkles(10, ["✦", "✧", "✨"]);
  }, 190);

  // 第 3 步：上层盖回轻压回弹 + 披上所选奶油外衣
  lidAnimTimer = setTimeout(() => {
    svg.classList.remove("lid-open");
    svg.classList.add("lid-bounce");
    state.form.hasCoated = true;
    updateFrostingVisuals();
    spawnCakeSparkles(7, ["✧", "✨"]);
    caption.textContent = `✨ 「${flavorName}」已塞满夹层！点右上角可重播制作或掀开欣赏`;
  }, 820);
}

function renderCakeAddonsSvg() {
  const addons = new Set(state.form.addons);

  // 顶部草莓蓝莓瀑布
  $("addonFruitLayer").innerHTML = addons.has("extra_fruit")
    ? `
      <g class="addon-pop" style="animation-delay:0ms">
        <path d="M 118 106 Q 126 90 134 106 Q 126 113 118 106 Z" fill="#E63946"/>
        <path d="M 123 95 L 126 99 L 129 95 Z" fill="#2A9D8F"/>
      </g>
      <g class="addon-pop" style="animation-delay:70ms">
        <path d="M 148 103 Q 158 86 168 103 Q 158 111 148 103 Z" fill="#D62828"/>
        <path d="M 155 91 L 158 96 L 161 91 Z" fill="#2A9D8F"/>
      </g>
      <g class="addon-pop" style="animation-delay:140ms">
        <path d="M 184 106 Q 192 90 200 106 Q 192 113 184 106 Z" fill="#E63946"/>
        <path d="M 189 95 L 192 99 L 195 95 Z" fill="#2A9D8F"/>
      </g>
      <circle class="addon-pop" style="animation-delay:180ms" cx="140" cy="108" r="5" fill="#3D405B"/>
      <circle class="addon-pop" style="animation-delay:210ms" cx="176" cy="108" r="5" fill="#3D405B"/>
      <circle class="addon-pop" style="animation-delay:240ms" cx="110" cy="110" r="4.2" fill="#4A4E69"/>
    `
    : "";

  // 法式马卡龙/珍珠糖围边
  $("addonMacaronLayer").innerHTML = addons.has("macaron_ring")
    ? `
      <g class="addon-pop" style="animation-delay:0ms">
        <ellipse cx="102" cy="113" rx="9" ry="5.5" fill="#FFB5C2" stroke="#E891A1" stroke-width="1"/>
        <line x1="94" y1="113" x2="110" y2="113" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <g class="addon-pop" style="animation-delay:80ms">
        <ellipse cx="218" cy="113" rx="9" ry="5.5" fill="#FDE49B" stroke="#E4C16B" stroke-width="1"/>
        <line x1="210" y1="113" x2="226" y2="113" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <g class="addon-pop" style="animation-delay:140ms">
        <ellipse cx="160" cy="121" rx="9" ry="5" fill="#BCE3C5" stroke="#8FBF9B" stroke-width="1"/>
        <line x1="152" y1="121" x2="168" y2="121" stroke="#FFF" stroke-width="1.6"/>
      </g>
      <circle class="addon-pop" style="animation-delay:170ms" cx="130" cy="120" r="2.6" fill="#FFF7E8" stroke="#E5C89F"/>
      <circle class="addon-pop" style="animation-delay:200ms" cx="190" cy="120" r="2.6" fill="#FFF7E8" stroke="#E5C89F"/>
    `
    : "";

  // 复古珍珠小皇冠
  $("addonCrownLayer").innerHTML = addons.has("crown_topper")
    ? `
      <g class="addon-pop">
        <path d="M 138 98 L 143 74 L 154 88 L 160 69 L 166 88 L 177 74 L 182 98 Z"
              fill="#F3C969" stroke="#C89226" stroke-width="1.8" stroke-linejoin="round"/>
        <circle cx="143" cy="73" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="160" cy="68" r="3.6" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <circle cx="177" cy="73" r="3" fill="#FFFDF7" stroke="#D19D32" stroke-width="1"/>
        <rect x="137" y="96" width="46" height="5" rx="2.5" fill="#E3B146" stroke="#C89226" stroke-width="1"/>
      </g>
    `
    : "";

  // 韩系 ins 金色数字蜡烛
  const candleX = addons.has("crown_topper") ? 198 : 160;
  $("addonCandleLayer").innerHTML = addons.has("number_candle")
    ? `
      <g class="addon-pop">
        <rect x="${candleX - 3.5}" y="68" width="7" height="35" rx="3" fill="#F8D277" stroke="#C99228" stroke-width="1.2"/>
        <line x1="${candleX - 3}" y1="76" x2="${candleX + 3}" y2="80" stroke="#FFF4D1" stroke-width="1.4"/>
        <line x1="${candleX - 3}" y1="86" x2="${candleX + 3}" y2="90" stroke="#FFF4D1" stroke-width="1.4"/>
        <path class="candle-flame" d="M ${candleX} 53 Q ${candleX + 6} 62 ${candleX} 67 Q ${candleX - 6} 62 ${candleX} 53 Z" fill="#FF9F1C"/>
        <path class="candle-flame" d="M ${candleX} 58 Q ${candleX + 3} 63 ${candleX} 66 Q ${candleX - 3} 63 ${candleX} 58 Z" fill="#FFF3B0"/>
      </g>
    `
    : "";

  // 丝绒蝴蝶结飘带装饰（小红书爆款！）
  $("addonRibbonLayer").innerHTML = addons.has("ribbon_bow")
    ? `
      <g class="addon-pop">
        <path d="M 86 184 Q 160 198 234 184" fill="none" stroke="#9B2226" stroke-width="6" stroke-linecap="round"/>
        <path d="M 160 190 Q 142 180 138 193 Q 144 202 160 192 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 160 190 Q 178 180 182 193 Q 176 202 160 192 Z" fill="#B52A2E" stroke="#7A181B" stroke-width="1.2"/>
        <path d="M 157 193 L 146 212 L 154 210 L 160 195 Z" fill="#9B2226"/>
        <path d="M 163 193 L 174 212 L 166 210 L 160 195 Z" fill="#9B2226"/>
        <circle cx="160" cy="191" r="4" fill="#D43D42" stroke="#7A181B" stroke-width="1.2"/>
      </g>
    `
    : "";
}

function updateCakePlaqueAndHeader() {
  const cardText = state.form.card_text.trim();
  const plaque = $("cakeCardPlaque");
  if (cardText) {
    plaque.classList.remove("hidden");
    const clipped = cardText.length > 12 ? `${cardText.slice(0, 11)}…` : cardText;
    $("cakeCardTextSvg").textContent = clipped;
  } else {
    plaque.classList.add("hidden");
  }

  const sizeObj = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch);
  const flavorObj = state.catalog?.flavors.find((f) => f.code === state.form.flavor_code);
  const colorObj = state.catalog?.frosting_colors.find((c) => c.code === state.form.frosting_color);

  if (flavorObj) {
    $("diyLiveSpec").textContent = `${sizeObj?.size_inch || 6}寸 · ${flavorObj.name} · ${colorObj?.name || ""}`;
  } else {
    $("diyLiveSpec").textContent = `${sizeObj?.size_inch || 6}寸毛坯戚风胚 · 请点选夹心塞入`;
  }

  const svg = $("diyCakeSvg");
  svg.classList.remove("size-4", "size-6", "size-8");
  svg.classList.add(`size-${state.form.size_inch}`);
}

// ---------------- 顾客端表单渲染与实时算价 ----------------
function renderCalendar() {
  const grid = $("calendarGrid");
  if (!state.calendar.length) {
    grid.innerHTML = `<div class="empty-state">暂无可预约档期</div>`;
    return;
  }
  const needed = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch)?.capacity_cost ?? 1.0;

  // 若未选日期，自动选中第一个放得下当前尺寸的日期
  if (!state.form.delivery_date) {
    const firstOk = state.calendar.find((d) => d.remaining_points + 1e-9 >= needed);
    if (firstOk) state.form.delivery_date = firstOk.date;
  }

  grid.innerHTML = state.calendar
    .map((day) => {
      const canFit = day.remaining_points + 1e-9 >= needed;
      const isFull = !canFit;
      const cls = [
        "cal-day-btn",
        isFull ? "full" : day.load_level,
        state.form.delivery_date === day.date ? "selected" : "",
      ]
        .filter(Boolean)
        .join(" ");
      const capText = isFull
        ? day.remaining_points <= 0
          ? "已满载"
          : `仅剩${day.remaining_points}点`
        : `剩 ${day.remaining_points} 点`;
      return `
        <button type="button" class="${cls}" data-pick-date="${day.date}" ${isFull ? "disabled" : ""}>
          <span class="cal-weekday">${getWeekdayLabel(day.date)}</span>
          <span class="cal-md">${day.date.slice(5)}</span>
          <span class="cal-cap ${isFull ? "full" : day.load_level}">${capText}</span>
        </button>
      `;
    })
    .join("");

  grid.querySelectorAll("[data-pick-date]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_date = btn.dataset.pickDate;
      renderCalendar();
      refreshQuoteAndGuard();
    });
  });
}

function renderCatalogOptions() {
  const cat = state.catalog;
  if (!cat) return;

  // 交付时段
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

  // 交付方式
  $("deliveryTypePills").innerHTML = cat.delivery_types
    .map(
      (dt) => `
      <button type="button" class="pill-btn ${state.form.delivery_type === dt.code ? "selected" : ""}" data-dtype="${dt.code}">
        ${escapeHtml(dt.name)}${dt.fee > 0 ? ` (+¥${dt.fee})` : " (免费)"}
      </button>`
    )
    .join("");
  $("deliveryTypePills").querySelectorAll("[data-dtype]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.delivery_type = btn.dataset.dtype;
      $("addressFieldWrap").classList.toggle("hidden", state.form.delivery_type !== "campus_delivery");
      renderCatalogOptions();
      refreshQuoteAndGuard();
    });
  });

  // 尺寸卡片
  $("sizeGrid").innerHTML = cat.sizes
    .map(
      (sz) => `
      <button type="button" class="opt-card ${state.form.size_inch === sz.size_inch ? "selected" : ""}" data-size="${sz.size_inch}">
        <div class="opt-title-row">
          <span class="opt-title">${sz.size_inch}寸</span>
          <span class="opt-price">¥${sz.base_price}</span>
        </div>
        <span class="opt-desc">${escapeHtml(sz.label.replace(/^\d寸/, ""))} · 占${sz.capacity_cost}产能点</span>
      </button>`
    )
    .join("");
  $("sizeGrid").querySelectorAll("[data-size]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.form.size_inch = Number(btn.dataset.size);
      updateCakePlaqueAndHeader();
      renderCatalogOptions();
      renderCalendar();
      refreshQuoteAndGuard();
      $("cakeActionCaption").textContent = `📏 已切换为 ${state.form.size_inch} 寸戚风胚大小`;
    });
  });

  // 6 款主流网红夹心卡片
  $("flavorGrid").innerHTML = cat.flavors
    .map(
      (fl) => `
      <button type="button" class="opt-card ${state.form.flavor_code === fl.code ? "selected" : ""}" data-flavor="${fl.code}">
        <div class="opt-title-row">
          <span class="opt-title">${escapeHtml(fl.name)}</span>
          <span class="opt-price">+¥${fl.extra_price}</span>
        </div>
        <span class="opt-desc">${escapeHtml(fl.desc)}</span>
        ${
          fl.contains_nuts
            ? `<span class="opt-tag nut">🥜 含坚果</span>`
            : fl.tag
            ? `<span class="opt-tag">${escapeHtml(fl.tag)}</span>`
            : ""
        }
      </button>`
    )
    .join("");
  $("flavorGrid").querySelectorAll("[data-flavor]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const code = btn.dataset.flavor;
      const flObj = cat.flavors.find((f) => f.code === code);
      state.form.flavor_code = code;
      renderCatalogOptions();
      updateCakePlaqueAndHeader();
      playStuffFillingAnimation(code, flObj?.name || "");
      refreshQuoteAndGuard();
    });
  });

  // 奶油抹面色系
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
      updateFrostingVisuals();
      triggerFrostingSwirl();
      updateCakePlaqueAndHeader();
      renderCatalogOptions();
      const cObj = cat.frosting_colors.find((c) => c.code === state.form.frosting_color);
      $("cakeActionCaption").textContent = `🎨 奶油外衣已调色为「${cObj?.name || ""}」`;
    });
  });

  // DIY 配件多选卡片
  $("addonGrid").innerHTML = cat.addons
    .map((ad) => {
      const picked = state.form.addons.includes(ad.code);
      return `
        <button type="button" class="opt-card ${picked ? "selected" : ""}" data-addon="${ad.code}">
          <div class="opt-title-row">
            <span class="opt-title">${picked ? "✓ " : "+ "}${escapeHtml(ad.name)}</span>
            <span class="opt-price">+¥${ad.price}</span>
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
        updateFrostingVisuals();
        spawnCakeSparkles(9, ["✨", "✦", "✧"]);
      }
      renderCatalogOptions();
      renderCakeAddonsSvg();
      refreshQuoteAndGuard();
    });
  });
}

async function refreshQuoteAndGuard() {
  const guardEl = $("formGuardAlert");
  const ribbonEl = $("diyAllergyRibbon");
  const stageCard = $("diyStageCard");
  const submitBtn = $("btnSubmitOrder");

  // 忌口安心贴纸更新
  const allergyText = state.form.allergies.trim();
  if (allergyText) {
    ribbonEl.classList.remove("hidden", "conflict");
    ribbonEl.textContent = `🛡️ 忌口已锁定（商家端自动标红）：${allergyText}`;
  } else {
    ribbonEl.classList.add("hidden");
  }

  // 如果还没选夹心（毛坯状态）
  if (!state.form.flavor_code) {
    const baseSize = state.catalog?.sizes.find((s) => s.size_inch === state.form.size_inch);
    $("quoteTotalPrice").textContent = baseSize ? `${baseSize.base_price}起` : "--";
    $("quoteDepositTag").textContent = "请先选夹心";
    $("quoteBreakdownText").textContent = "点选上方任意一款网红夹心，立刻塞入毛坯胚并实时精准核价";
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
        flavor_code: state.form.flavor_code,
        addons: state.form.addons,
        delivery_type: state.form.delivery_type,
        allergies: allergyText,
      }),
    });
    state.latestQuote = quote;
    $("quoteTotalPrice").textContent = quote.total_price.toFixed(0);
    $("quoteDepositTag").textContent = `定金 ¥${quote.deposit_required.toFixed(0)}`;
    const bd = quote.breakdown;
    const parts = [`${quote.size_inch}寸 ¥${bd.base_price}`, `夹心 +¥${bd.flavor_extra}`];
    if (bd.addons_total > 0) parts.push(`配件 +¥${bd.addons_total}`);
    if (bd.delivery_fee > 0) parts.push(`配送 +¥${bd.delivery_fee}`);
    $("quoteBreakdownText").textContent = parts.join(" · ");

    // 检查当前所选日期是否放得下该尺寸
    const pickedDay = state.calendar.find((d) => d.date === state.form.delivery_date);
    let blockMsg = quote.allergy_conflict_warning || "";
    if (!blockMsg && pickedDay && pickedDay.remaining_points + 1e-9 < quote.capacity_cost) {
      blockMsg = `防爆单提醒：${pickedDay.date} 仅剩 ${pickedDay.remaining_points} 产能点，无法承接 ${quote.size_inch} 寸蛋糕（需 ${quote.capacity_cost} 点），请改选其他日期。`;
    }

    if (blockMsg) {
      guardEl.textContent = `🚨 ${blockMsg}`;
      guardEl.classList.remove("hidden");
      stageCard.classList.add("danger-flash");
      if (quote.allergy_conflict_warning) {
        ribbonEl.classList.remove("hidden");
        ribbonEl.classList.add("conflict");
        ribbonEl.textContent = `⚠️ ${quote.allergy_conflict_warning}`;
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
  if (!state.form.flavor_code) {
    showToast("请先挑选一款网红夹心塞进蛋糕哦 🍓", "warn");
    $("flavorGrid").scrollIntoView({ behavior: "smooth", block: "center" });
    return;
  }
  if (!state.form.delivery_date) {
    showToast("请选择一个有余量的取货/配送日期", "warn");
    return;
  }
  const customerName = $("inputCustomerName").value.trim();
  if (!customerName) {
    showToast("请填写你的称呼或昵称", "warn");
    $("inputCustomerName").focus();
    return;
  }
  const deliveryAddress = $("inputAddress").value.trim();
  if (state.form.delivery_type === "campus_delivery" && !deliveryAddress) {
    showToast("选择校门口配送时请填写配送地点", "warn");
    $("inputAddress").focus();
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
        flavor_code: state.form.flavor_code,
        frosting_color: state.form.frosting_color,
        addons: state.form.addons,
        card_text: $("inputCardText").value.trim(),
        allergies: $("inputAllergies").value.trim(),
        notes: $("inputNotes").value.trim(),
        source: "web_customer",
      }),
    });

    state.lastCreatedOrderId = created.id;
    saveMyLocalOrderId(created.id);
    $("modalOrderId").textContent = created.id;
    $("modalOrderSummary").innerHTML = `
      <div><strong>定制内容：</strong>${created.size_inch}寸 ${escapeHtml(created.flavor_name)}（${escapeHtml(created.frosting_color_name)}）</div>
      <div><strong>交付时间：</strong>${created.delivery_date} ${escapeHtml(created.delivery_slot)}</div>
      <div><strong>金额确认：</strong>总价 ¥${created.total_price}（定金 ¥${created.deposit_paid}）</div>
      ${created.allergies ? `<div class="text-danger"><strong>已红标忌口：</strong>${escapeHtml(created.allergies)}</div>` : ""}
    `;
    $("orderSuccessModal").classList.remove("hidden");
    showToast(`下单成功！订单号 ${created.id}`, "success");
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
    .map(
      (id) =>
        `<button type="button" class="chip-btn" data-my-order-id="${escapeHtml(id)}">🎂 ${escapeHtml(id)}</button>`
    )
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

        const polaroidHtml = o.finished_photo_url
          ? `
            <div class="polaroid-wrap">
              <div class="polaroid-card" data-open-lightbox="${escapeHtml(o.finished_photo_url)}" data-caption="${escapeHtml(o.card_text || `${o.size_inch}寸 ${o.flavor_name}`)} · ${escapeHtml(o.delivery_date)}">
                <div class="polaroid-tape"></div>
                <img class="polaroid-img" src="${escapeHtml(o.finished_photo_url)}" alt="新鲜出炉成品实拍" />
                <div class="polaroid-caption">📸 出炉实拍 · ${escapeHtml(o.card_text || o.flavor_name)}</div>
                <div class="polaroid-sub">BakeDesk Atelier · 点击查看大图</div>
              </div>
            </div>`
          : "";

        return `
          <div class="track-card">
            <div class="track-header">
              <div class="track-mini-cake">
                <div class="mini-cake-swatch" style="background:${escapeHtml(o.frosting_hex || "#FFFDF9")}">🎂</div>
                <div>
                  <div class="track-id">${escapeHtml(o.id)} · ${escapeHtml(o.customer_name)}</div>
                  <div class="track-spec">
                    ${o.size_inch}寸 ${escapeHtml(o.flavor_name)} · ${escapeHtml(o.frosting_color_name)}
                    ${o.addon_names?.length ? ` · 加${escapeHtml(o.addon_names.join("、"))}` : ""}
                  </div>
                  <div class="track-spec">
                    交付：${o.delivery_date} ${escapeHtml(o.delivery_slot)}（${escapeHtml(o.delivery_type_name)}${o.delivery_address ? `：${escapeHtml(o.delivery_address)}` : ""}）
                  </div>
                </div>
              </div>
              <span class="status-badge ${o.status}">${escapeHtml(o.status_label)}</span>
            </div>
            ${o.card_text ? `<div class="card-text-box" style="margin-top:10px;">✍️ 贺卡写字：「${escapeHtml(o.card_text)}」</div>` : ""}
            ${o.allergies ? `<div class="allergy-banner" style="margin-top:8px;">🚨 忌口备注（已通知后厨）：${escapeHtml(o.allergies)}</div>` : ""}
            ${polaroidHtml}
            ${stepperHtml}
            <div class="timeline-list">${timelineHtml}</div>
          </div>`;
      })
      .join("");

    container.querySelectorAll("[data-open-lightbox]").forEach((card) => {
      card.addEventListener("click", () => {
        openLightbox(card.dataset.openLightbox, card.dataset.caption);
      });
    });
  } catch (err) {
    container.innerHTML = `<div class="empty-state">查询失败：${escapeHtml(err.message)}</div>`;
  }
}

// ---------------- 商家端：经营总览、排单推进、存货补料与简报 ----------------
function renderMerchantSummary() {
  const s = state.summary;
  if (!s) return;

  const tc = s.today_capacity;
  $("kpiTodayCap").textContent = `${tc.used_points} / ${tc.max_points} 点`;
  const tPct = Math.min(100, Math.round(tc.usage_ratio * 100));
  $("kpiTodayCapBar").style.width = `${tPct}%`;
  $("kpiTodayCapBar").className = `progress-fill ${tc.load_level === "full" ? "danger" : tc.load_level === "tight" ? "warn" : ""}`;
  $("kpiTodayOrders").textContent = `今日有效 ${s.today_orders} 单 · 近30天营收 ¥${s.recent_30d_revenue}`;

  const mc = s.tomorrow_capacity;
  $("kpiTomorrowCap").textContent = `${mc.used_points} / ${mc.max_points} 点`;
  const mPct = Math.min(100, Math.round(mc.usage_ratio * 100));
  $("kpiTomorrowCapBar").style.width = `${mPct}%`;
  $("kpiTomorrowCapBar").className = `progress-fill ${mc.load_level === "full" ? "danger" : mc.load_level === "tight" ? "warn" : ""}`;
  $("kpiTomorrowStatus").textContent = `${mc.load_label}（${mc.order_count} 单待制作）`;

  $("kpiAllergyCount").textContent = String(s.pending_allergy_alerts);
  $("kpiShortageCount").textContent = String(s.critical_shortages);
  $("kpiRestockCost").textContent =
    s.critical_shortages > 0
      ? `预计采购 ¥${s.estimated_purchase_cost} · 点击去补料`
      : s.low_stock_items > 0
      ? `${s.low_stock_items} 项库存偏低，点击查看`
      : "当前冰箱库存充足 ✓";

  // 顶部与 Tab 红色提醒角标
  const badge = $("merchantAlertBadge");
  const invBadge = $("invTabBadge");
  if (s.critical_shortages > 0) {
    badge.textContent = String(s.critical_shortages);
    badge.classList.remove("hidden");
    invBadge.textContent = String(s.critical_shortages);
    invBadge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
    invBadge.classList.add("hidden");
  }
}

const NEXT_STATUS_ACTION = {
  accepted: { next: "prepping", label: "▶ 开始备料（自动扣库存）" },
  prepping: { next: "making", label: "▶ 进入裱花制作" },
  making: { next: "ready", label: "▶ 冷藏打包待交付" },
  ready: { next: "completed", label: "✓ 确认送达完成" },
};

async function loadMerchantOrders() {
  const listEl = $("merchOrderList");
  const params = new URLSearchParams();
  const statusVal = $("selectMerchStatus").value;
  const searchVal = $("inputMerchSearch").value.trim();
  const allergyOnly = $("chkAllergyOnly").checked;

  if (state.merchDateFilter === "today") params.set("delivery_date", formatDateOffset(0));
  else if (state.merchDateFilter === "tomorrow") params.set("delivery_date", formatDateOffset(1));
  else if (state.merchDateFilter === "day2") params.set("delivery_date", formatDateOffset(2));
  if (statusVal && statusVal !== "all") params.set("status", statusVal);
  if (searchVal) params.set("q", searchVal);
  if (allergyOnly) params.set("allergy_only", "true");

  try {
    let orders = await apiFetch(`/api/orders?${params.toString()}`);
    if (state.merchDateFilter === "upcoming") {
      const todayStr = formatDateOffset(0);
      orders = orders.filter((o) => o.delivery_date >= todayStr);
      orders.sort((a, b) => (a.delivery_date + a.delivery_slot).localeCompare(b.delivery_date + b.delivery_slot));
    }

    if (!orders.length) {
      listEl.innerHTML = `
        <div class="empty-state" style="grid-column:1/-1;">
          <div class="empty-emoji">📋</div>
          <p>当前筛选条件下没有订单</p>
        </div>`;
      return;
    }

    listEl.innerHTML = orders
      .map((o) => {
        const isMcp = o.source === "mcp_dm";
        const nextAction = NEXT_STATUS_ACTION[o.status];
        return `
          <article class="order-card ${o.has_allergy_alert ? "has-allergy" : ""}">
            <div class="order-card-top">
              <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">
                <span class="order-id-tag">${escapeHtml(o.id)}</span>
                <span class="source-badge ${isMcp ? "mcp" : ""}">${isMcp ? "🤖 MCP私信录单" : "📱 小程序下单"}</span>
              </div>
              <span class="status-badge ${o.status}">${escapeHtml(o.status_label)}</span>
            </div>

            <div class="order-cake-line">
              <span class="color-dot-sm" style="background:${escapeHtml(o.frosting_hex || "#FFFDF9")}" title="外衣：${escapeHtml(o.frosting_color_name)}"></span>
              <span>${o.size_inch}寸 ${escapeHtml(o.flavor_name)}</span>
            </div>

            <div class="order-meta-grid">
              <div>📅 <strong>${o.delivery_date}</strong>（${getWeekdayLabel(o.delivery_date)}）${escapeHtml(o.delivery_slot)}</div>
              <div>👤 ${escapeHtml(o.customer_name)}（尾号 ${escapeHtml(o.customer_phone_tail)}）· ${escapeHtml(o.delivery_type_name)}${o.delivery_address ? ` · ${escapeHtml(o.delivery_address)}` : ""}</div>
              <div>🎨 外衣：${escapeHtml(o.frosting_color_name)}${o.addon_names?.length ? ` · 配件：${escapeHtml(o.addon_names.join("、"))}` : ""}</div>
              ${o.notes ? `<div>💬 备注：${escapeHtml(o.notes)}</div>` : ""}
            </div>

            ${o.card_text ? `<div class="card-text-box">✍️ 写字：「${escapeHtml(o.card_text)}」</div>` : ""}
            ${o.allergies ? `<div class="allergy-banner">🚨 高危忌口：${escapeHtml(o.allergies)}</div>` : ""}
            ${
              o.finished_photo_url
                ? `<div class="merchant-photo-strip">
                     <img src="${escapeHtml(o.finished_photo_url)}" alt="成品图" data-open-lightbox="${escapeHtml(o.finished_photo_url)}" data-caption="${escapeHtml(o.id)} 成品出炉打卡" />
                     <span>📸 已上传成品拍照打卡（顾客进度页可见）</span>
                   </div>`
                : ""
            }

            <div class="order-card-foot">
              <div class="order-price-info">¥${o.total_price} <span class="muted-text">(定金¥${o.deposit_paid})</span></div>
              <div class="order-actions">
                ${
                  o.status !== "cancelled"
                    ? `<button type="button" class="photo-mini-btn" data-upload-photo-id="${o.id}">${o.finished_photo_url ? "📷 换成品照" : "📸 传成品照"}</button>`
                    : ""
                }
                ${
                  nextAction
                    ? `<button type="button" class="advance-btn" data-advance-id="${o.id}" data-next-status="${nextAction.next}">${nextAction.label}</button>`
                    : ""
                }
                ${
                  o.status !== "completed" && o.status !== "cancelled"
                    ? `<button type="button" class="cancel-mini-btn" data-cancel-id="${o.id}">取消</button>`
                    : ""
                }
              </div>
            </div>
          </article>`;
      })
      .join("");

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

    listEl.querySelectorAll("[data-upload-photo-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const oid = btn.dataset.uploadPhotoId;
        const found = orders.find((x) => x.id === oid);
        if (found) openPhotoUploadModal(found);
      });
    });

    listEl.querySelectorAll("[data-open-lightbox]").forEach((img) => {
      img.addEventListener("click", () => {
        openLightbox(img.dataset.openLightbox, img.dataset.caption);
      });
    });

    listEl.querySelectorAll("[data-cancel-id]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const oid = btn.dataset.cancelId;
        if (!confirm(`确认取消订单 ${oid} 并释放当日产能吗？`)) return;
        try {
          await apiFetch(`/api/orders/${oid}/status`, {
            method: "PATCH",
            body: JSON.stringify({ status: "cancelled", operator: "店主手动", note: "与顾客协商取消，释放产能" }),
          });
          showToast(`订单 ${oid} 已取消`, "warn");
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

async function loadMerchantInventory() {
  try {
    const report = await apiFetch(`/api/inventory?target_date=${formatDateOffset(0)}&days_ahead=2`);
    state.inventoryReport = report;
    $("restockWindowDesc").textContent = `统计窗口 ${report.window_start} ~ ${report.window_end}（共 ${report.pending_orders_count} 笔待备料订单）· 预计采购合计 ¥${report.estimated_purchase_cost}`;

    const hero = $("restockHeroBox");
    const cards = $("purchaseListCards");
    if (!report.purchase_list.length) {
      hero.classList.add("all-ok");
      cards.innerHTML = `<div class="empty-state" style="grid-column:1/-1;border-style:solid;border-color:#b7e4ca;">🎉 未来 2 天所有原料库存充足，无需紧急补货！</div>`;
    } else {
      hero.classList.remove("all-ok");
      cards.innerHTML = report.purchase_list
        .map(
          (item) => `
          <div class="purchase-card ${item.status}">
            <div class="purchase-card-head">
              <strong>${escapeHtml(item.name)}</strong>
              <span class="inv-pill ${item.status}">${item.shortage_qty > 0 ? `缺 ${item.shortage_qty}${item.unit}` : "偏低"}</span>
            </div>
            <div class="muted-text">
              冰箱现有 <strong>${item.current_stock}${item.unit}</strong> · 待做需 <strong>${item.needed_qty}${item.unit}</strong>
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-top:4px;">
              <span style="font-size:12.5px;font-weight:700;color:var(--primary);">建议买 ${item.recommended_buy_qty}${item.unit} (≈¥${item.estimated_cost})</span>
              <button type="button" class="advance-btn" data-quick-restock="${item.code}" data-qty="${item.recommended_buy_qty}" data-name="${escapeHtml(item.name)}">+ 一键入库</button>
            </div>
          </div>`
        )
        .join("");

      cards.querySelectorAll("[data-quick-restock]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          const code = btn.dataset.quickRestock;
          const qty = Number(btn.dataset.qty);
          const name = btn.dataset.name;
          btn.disabled = true;
          try {
            await apiFetch("/api/inventory/restock", {
              method: "POST",
              body: JSON.stringify({ ingredient_code: code, add_qty: qty, reason: "按预警清单一键采购入库" }),
            });
            showToast(`✅ ${name} 已入库 +${qty}，缺口已实时更新！`, "success");
            await syncAllData(true);
          } catch (err) {
            showToast(err.message, "error");
            btn.disabled = false;
          }
        });
      });
    }

    // 完整原料台账表格
    $("inventoryTableBody").innerHTML = report.ingredients
      .map(
        (ing) => `
        <tr>
          <td><strong>${escapeHtml(ing.name)}</strong></td>
          <td>${ing.stock_qty} ${escapeHtml(ing.unit)}</td>
          <td>${ing.needed_qty} ${escapeHtml(ing.unit)}</td>
          <td class="${ing.after_orders_qty < 0 ? "text-danger" : ""}" style="font-weight:700;">
            ${ing.after_orders_qty >= 0 ? ing.after_orders_qty : `缺 ${Math.abs(ing.after_orders_qty)}`} ${escapeHtml(ing.unit)}
          </td>
          <td><span class="inv-pill ${ing.status}">${escapeHtml(ing.status_label)}</span></td>
          <td>
            <button type="button" class="ghost-btn" style="padding:4px 9px;font-size:12px;"
              data-open-restock="${ing.code}" data-name="${escapeHtml(ing.name)}"
              data-unit="${escapeHtml(ing.unit)}" data-suggest="${ing.recommended_buy_qty || 200}">
              + 补货
            </button>
          </td>
        </tr>`
      )
      .join("");

    $("inventoryTableBody").querySelectorAll("[data-open-restock]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.restockTarget = {
          code: btn.dataset.openRestock,
          name: btn.dataset.name,
          unit: btn.dataset.unit,
        };
        $("restockModalTitle").textContent = `采购入库 · ${btn.dataset.name}`;
        $("restockModalSub").textContent = `单位：${btn.dataset.unit}（输入正数入库，负数盘亏调整）`;
        $("inputRestockQty").value = btn.dataset.suggest;
        $("restockModal").classList.remove("hidden");
      });
    });

    // 库存变动流水
    $("inventoryLogsList").innerHTML = report.recent_logs.length
      ? report.recent_logs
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
            <p class="muted-text" style="margin:4px 0 10px;">产能占用：${b.capacity.used_points} / ${b.capacity.max_points} 点（${escapeHtml(b.capacity.load_label)}）</p>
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

// ---------------- 视角切换与全局数据同步 ----------------
function switchRole(role) {
  state.role = role;
  $("btnRoleCustomer").classList.toggle("active", role === "customer");
  $("btnRoleMerchant").classList.toggle("active", role === "merchant");
  $("viewCustomer").classList.toggle("active", role === "customer");
  $("viewMerchant").classList.toggle("active", role === "merchant");
  if (role === "merchant") {
    loadMerchantOrders();
    loadMerchantInventory();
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
  $("tabMerchBrief").classList.toggle("active", tab === "brief");
  $("merchPanelOrders").classList.toggle("active", tab === "orders");
  $("merchPanelInventory").classList.toggle("active", tab === "inventory");
  $("merchPanelBrief").classList.toggle("active", tab === "brief");
  if (tab === "orders") loadMerchantOrders();
  if (tab === "inventory") loadMerchantInventory();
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

// ---------------- 商家成品拍照打卡（上传实拍 / 自动生成精致拍立得图）与灯箱 ----------------
function openLightbox(src, caption) {
  $("lightboxImg").src = src;
  $("lightboxCaption").textContent = caption || "新鲜出炉成品实拍";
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
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, width, height);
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
  // 根据订单真实的奶油色系、口味、尺寸与写字，在 Canvas 绘制一张法式暖光私房成品打卡图（用于无真图时快速体验）
  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");

  // 柔和法式桌布与暖阳斜光背景
  const bg = ctx.createRadialGradient(360, 220, 40, 360, 270, 440);
  bg.addColorStop(0, "#FFFDF9");
  bg.addColorStop(0.65, "#F9EFE4");
  bg.addColorStop(1, "#ECD8C4");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 720, 540);

  // 优雅法式细框
  ctx.strokeStyle = "rgba(189, 148, 106, 0.35)";
  ctx.lineWidth = 2;
  ctx.strokeRect(20, 20, 680, 500);

  // 顶部英文小资花体铭文
  ctx.fillStyle = "#A9784B";
  ctx.font = "italic 600 18px Georgia, serif";
  ctx.textAlign = "center";
  ctx.fillText("BAKEDESK ATELIER · FRESHLY HANDCRAFTED", 360, 62);

  // 高脚瓷盘底影与盘面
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

  // 蛋糕主体（应用本单真实奶油外衣色）
  const sideColor = order.frosting_hex || "#F8EFE4";
  ctx.fillStyle = sideColor;
  ctx.strokeStyle = "#DCC2AB";
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(222, 232);
  ctx.lineTo(222, 378);
  ctx.quadraticCurveTo(360, 416, 498, 378);
  ctx.lineTo(498, 232);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  // 顶部奶油椭圆与挤花珍珠边
  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.ellipse(360, 232, 138, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  for (let i = 0; i < 11; i++) {
    const angle = (Math.PI * i) / 10;
    const px = 360 - Math.cos(angle) * 124;
    const py = 232 - Math.sin(angle) * 20;
    ctx.beginPath();
    ctx.arc(px, py, 10, 0, Math.PI * 2);
    ctx.fillStyle = "#FFF9F2";
    ctx.fill();
    ctx.strokeStyle = "#E8D5C3";
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  // 顶部点缀红颜草莓与金色小皇冠质感
  const berries = [
    [300, 222, "#E63946"],
    [340, 214, "#D62828"],
    [382, 216, "#E63946"],
    [420, 224, "#EF476F"],
  ];
  berries.forEach(([bx, by, col]) => {
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(bx, by, 14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2A9D8F";
    ctx.beginPath();
    ctx.arc(bx, by - 13, 5, 0, Math.PI * 2);
    ctx.fill();
  });

  // 丝绒酒红蝴蝶结腰带
  ctx.strokeStyle = "#9B2226";
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.moveTo(222, 344);
  ctx.quadraticCurveTo(360, 376, 498, 344);
  ctx.stroke();

  // 巧克力手写牌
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

  // 底部出炉落款
  ctx.fillStyle = "#5A3B28";
  ctx.font = "bold 21px 'Songti SC', 'Microsoft YaHei', serif";
  ctx.fillText(`${order.size_inch}寸 ${order.flavor_name} · ${order.frosting_color_name}`, 360, 468);
  ctx.fillStyle = "#9B7B62";
  ctx.font = "15px Georgia, sans-serif";
  ctx.fillText(`Order ${order.id}  |  ${order.delivery_date} Freshly Baked`, 360, 496);

  return canvas.toDataURL("image/jpeg", 0.88);
}

// ---------------- 初始化与事件绑定 ----------------
async function bootstrap() {
  // 顶部双视角切换
  $("btnRoleCustomer").addEventListener("click", () => switchRole("customer"));
  $("btnRoleMerchant").addEventListener("click", () => switchRole("merchant"));
  $("btnGlobalSync").addEventListener("click", () => syncAllData(false));

  // 顾客端 Tab
  $("tabCustOrder").addEventListener("click", () => switchCustTab("order"));
  $("tabCustTrack").addEventListener("click", () => switchCustTab("track"));

  // 一键重播仪式感制作大片
  $("btnReplayCraft").addEventListener("click", replayCeremonyCraft);

  // 商家成品拍照打卡弹窗事件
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
    showToast("已按本单奶油色系与贺卡字生成法式成品打卡图 ✨", "success");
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

  // 成品灯箱关闭
  $("btnCloseLightbox").addEventListener("click", () => $("photoLightbox").classList.add("hidden"));
  $("photoLightbox").addEventListener("click", (e) => {
    if (e.target === $("photoLightbox")) $("photoLightbox").classList.add("hidden");
  });

  // DIY 掀开看夹心按钮
  $("btnPeekFilling").addEventListener("click", () => {
    const svg = $("diyCakeSvg");
    state.isPeeking = !state.isPeeking;
    svg.classList.toggle("lid-open", state.isPeeking);
    $("btnPeekFilling").classList.toggle("peeking", state.isPeeking);
    $("btnPeekFilling").textContent = state.isPeeking ? "👇 盖回蛋糕顶" : "👀 掀开看夹心";
    $("cakeActionCaption").textContent = state.isPeeking
      ? state.form.flavor_code
        ? "👀 已掀开上层，清晰看见塞满的网红夹心！"
        : "👀 当前还是纯毛坯戚风胚，快去下方选一款夹心塞进来吧！"
      : "✨ 蛋糕顶已轻轻盖回";
  });

  // 快捷填充地址与忌口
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

  function resetCustomerFormToBlank() {
    clearTimeout(lidAnimTimer);
    replayTimers.forEach((t) => clearTimeout(t));
    replayTimers = [];
    state.form = {
      delivery_date: "",
      delivery_slot: "下午 14:00-17:00",
      delivery_type: "pickup",
      size_inch: 6,
      flavor_code: "",
      frosting_color: "ivory",
      addons: [],
      card_text: "",
      allergies: "",
      hasCoated: false,
    };
    state.isPeeking = false;
    state.lastCreatedOrderId = "";
    state.activeTrackParams = null;
    clearMyLocalOrderIds();
    renderMyLocalOrdersBar();
    $("trackResultContainer").innerHTML = `
      <div class="empty-state">
        <div class="empty-emoji">🎂</div>
        <p>提交定制单后将自动显示你的专属制作进度；或使用上方凭证查询你的私信定制单</p>
      </div>`;
    $("diyCakeSvg").classList.remove("lid-open", "lid-bounce");
    $("cakeFillingLayer").innerHTML = "";
    ["addonFruitLayer", "addonMacaronLayer", "addonCrownLayer", "addonCandleLayer", "addonRibbonLayer"].forEach(
      (id) => ($(id).innerHTML = "")
    );
    $("inputAddress").value = "";
    $("addressFieldWrap").classList.add("hidden");
    $("inputCardText").value = "";
    $("inputAllergies").value = "";
    $("inputCustomerName").value = "";
    $("inputPhoneTail").value = "";
    $("inputNotes").value = "";
    $("btnPeekFilling").classList.remove("peeking");
    $("btnPeekFilling").textContent = "👀 掀开看夹心";
    $("cakeActionCaption").textContent = "当前是松软毛坯戚风胚，点选下方夹心亲手装点吧 ✨";
    syncAllergyChipStyles();
    updateFrostingVisuals();
    updateCakePlaqueAndHeader();
    renderCatalogOptions();
  }

  document.querySelectorAll("[data-add-allergy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.addAllergy;
      const parts = $("inputAllergies")
        .value.split(/[，,、]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const idx = parts.indexOf(tag);
      if (idx >= 0) {
        parts.splice(idx, 1);
      } else {
        parts.push(tag);
      }
      $("inputAllergies").value = parts.join("，");
      state.form.allergies = $("inputAllergies").value;
      syncAllergyChipStyles();
      refreshQuoteAndGuard();
    });
  });

  $("inputCardText").addEventListener("input", (e) => {
    state.form.card_text = e.target.value;
    updateCakePlaqueAndHeader();
  });

  $("inputAllergies").addEventListener("input", (e) => {
    state.form.allergies = e.target.value;
    syncAllergyChipStyles();
    refreshQuoteAndGuard();
  });

  $("customerOrderForm").addEventListener("submit", handleCustomerSubmit);

  // 下单成功弹窗
  $("btnModalClose").addEventListener("click", () => $("orderSuccessModal").classList.add("hidden"));
  $("btnModalTrackNow").addEventListener("click", () => {
    $("orderSuccessModal").classList.add("hidden");
    switchCustTab("track");
    switchTrackMode("order_id");
    $("inputTrackOrderId").value = state.lastCreatedOrderId;
    trackCustomerOrder({ order_id: state.lastCreatedOrderId });
  });

  // 顾客端本人进度查询（完整单号 / 称呼+4位尾号双模式）
  $("btnTrackModeId").addEventListener("click", () => switchTrackMode("order_id"));
  $("btnTrackModeVerify").addEventListener("click", () => switchTrackMode("verify"));
  $("btnTrackSearchId").addEventListener("click", () => {
    trackCustomerOrder({ order_id: $("inputTrackOrderId").value });
  });
  $("inputTrackOrderId").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      trackCustomerOrder({ order_id: $("inputTrackOrderId").value });
    }
  });
  $("btnTrackSearchVerify").addEventListener("click", () => {
    trackCustomerOrder({
      customer_name: $("inputTrackName").value,
      phone_tail: $("inputTrackTail").value,
    });
  });
  $("inputTrackTail").addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      trackCustomerOrder({
        customer_name: $("inputTrackName").value,
        phone_tail: $("inputTrackTail").value,
      });
    }
  });

  // 商家端 KPI 卡片快捷跳转
  $("kpiAllergyCard").addEventListener("click", () => {
    switchMerchTab("orders");
    $("chkAllergyOnly").checked = true;
    state.merchDateFilter = "upcoming";
    document.querySelectorAll("#merchDateFilters .filter-chip").forEach((c) => c.classList.toggle("active", c.dataset.dateFilter === "upcoming"));
    loadMerchantOrders();
  });
  $("kpiShortageCard").addEventListener("click", () => switchMerchTab("inventory"));

  // 商家端 Tab & 筛选器
  $("tabMerchOrders").addEventListener("click", () => switchMerchTab("orders"));
  $("tabMerchInventory").addEventListener("click", () => switchMerchTab("inventory"));
  $("tabMerchBrief").addEventListener("click", () => switchMerchTab("brief"));

  document.querySelectorAll("#merchDateFilters .filter-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.merchDateFilter = btn.dataset.dateFilter;
      document.querySelectorAll("#merchDateFilters .filter-chip").forEach((c) => c.classList.remove("active"));
      btn.classList.add("active");
      loadMerchantOrders();
    });
  });

  $("selectMerchStatus").addEventListener("change", loadMerchantOrders);
  $("chkAllergyOnly").addEventListener("change", loadMerchantOrders);
  $("inputMerchSearch").addEventListener("input", loadMerchantOrders);

  // 复制采购清单
  $("btnCopyPurchaseList").addEventListener("click", async () => {
    const list = state.inventoryReport?.purchase_list || [];
    if (!list.length) {
      showToast("当前原料充足，无需采购", "info");
      return;
    }
    const text =
      `【焙单助手 · 采购补货清单】\n` +
      list.map((i, idx) => `${idx + 1}. ${i.name}：建议买 ${i.recommended_buy_qty}${i.unit}（现有${i.current_stock}，待做需${i.needed_qty}，约¥${i.estimated_cost}）`).join("\n") +
      `\n预计合计：¥${state.inventoryReport.estimated_purchase_cost}`;
    try {
      await navigator.clipboard.writeText(text);
      showToast("采购清单已复制到剪贴板，可直接发微信采购！", "success");
    } catch {
      showToast("复制失败，请手动选中文本", "warn");
    }
  });

  // 自定义补货弹窗
  $("btnCancelRestock").addEventListener("click", () => $("restockModal").classList.add("hidden"));
  $("btnConfirmRestock").addEventListener("click", async () => {
    if (!state.restockTarget) return;
    const qty = Number($("inputRestockQty").value);
    if (!qty || Number.isNaN(qty)) {
      showToast("请输入有效的非零数量", "warn");
      return;
    }
    try {
      await apiFetch("/api/inventory/restock", {
        method: "POST",
        body: JSON.stringify({
          ingredient_code: state.restockTarget.code,
          add_qty: qty,
          reason: $("inputRestockReason").value.trim() || "采购补货入库",
        }),
      });
      $("restockModal").classList.add("hidden");
      showToast(`已更新「${state.restockTarget.name}」库存`, "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // 简报刷新与一键重置演示数据
  $("btnRefreshBrief").addEventListener("click", loadMerchantBrief);
  $("btnResetDemo").addEventListener("click", async () => {
    if (!confirm("确认重置为初始 30 天脱敏模拟数据吗？（方便录屏演示前还原）")) return;
    try {
      await apiFetch("/api/demo/reset", { method: "POST" });
      resetCustomerFormToBlank();
      showToast("已恢复初始 30 天脱敏演示数据与毛坯定制台！", "success");
      await syncAllData(true);
    } catch (err) {
      showToast(err.message, "error");
    }
  });

  // 拉取菜单目录与初始数据
  try {
    state.catalog = await apiFetch("/api/catalog");
    renderCatalogOptions();
    updateFrostingVisuals();
    updateCakePlaqueAndHeader();
    await syncAllData(true);
    renderMyLocalOrdersBar();
  } catch (err) {
    showToast(`初始化失败：${err.message}`, "error");
  }
}

document.addEventListener("DOMContentLoaded", bootstrap);
