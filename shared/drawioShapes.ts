// draw.io shapes (a cell style + size) -> SVG, pure. Plain stencils go through drawStencil; the composite
// shapes that most icon libraries use (an icon stencil drawn on a tile) are ported from draw.io's
// shapes/mxAWS4.js, mxCisco19.js, mxCiscoSafe.js and mxKubernetes.js (jgraph/drawio, Apache-2.0).
import { SvgCanvas, drawStencil, safeColor, type ShapeContext, type StencilRegistry } from "./drawioStencils";

export type DrawioStyle = Record<string, string>;

/** Parse a draw.io style string ("a=1;b;c=x") into key/values (a bare word becomes `shape`-less key ""). */
export function parseDrawioStyle(s: string): DrawioStyle {
  const out: DrawioStyle = {};
  for (const part of s.split(";")) {
    if (!part) continue;
    const k = part.indexOf("=");
    if (k < 0) out[part] = "";
    else out[part.slice(0, k)] = part.slice(k + 1);
  }
  return out;
}

export interface RenderedShape {
  svg: string;
  /** Size of the drawn box (the SVG may be slightly larger when strokes overhang). */
  w: number;
  h: number;
}

/** draw.io's networks2 icon without a background is its stencil drawn plainly. */
export function normalizeDrawioStyle(style: DrawioStyle): DrawioStyle {
  const shape = (style.shape ?? "").toLowerCase();
  if (shape === "mxgraph.networks2.icon" && style.network2Icon && (style.network2bgFillColor ?? "none") === "none") {
    return { ...style, shape: style.network2Icon };
  }
  return style;
}

/** Shapes drawn by a composite renderer here (other `mxgraph.*` shapes must be stencils). */
export const COMPOSITE_SHAPES = new Set([
  "mxgraph.aws4.resourceicon",
  "mxgraph.aws4.producticon",
  "mxgraph.cisco19.rect",
  "mxgraph.cisco_safe.compositeicon",
  "mxgraph.kubernetes.icon2",
]);

/** The stencils a composite style draws (its inner icon and frame), so packs can skip listing them twice. */
export function innerStencils(input: DrawioStyle): string[] {
  const style = normalizeDrawioStyle(input);
  const shape = (style.shape ?? "").toLowerCase();
  switch (shape) {
    case "mxgraph.aws4.resourceicon":
      return style.resIcon ? [style.resIcon] : [];
    case "mxgraph.aws4.producticon":
      return style.prIcon ? [style.prIcon] : [];
    case "mxgraph.cisco19.rect":
      return [`mxgraph.cisco19.${style.prIcon ?? "l2_switch"}`, cisco19Background(style.prIcon ?? "l2_switch") ?? ""].filter(Boolean);
    case "mxgraph.cisco_safe.compositeicon":
      return [style.resIcon, style.bgIcon].filter((x): x is string => !!x && x.startsWith("mxgraph."));
    case "mxgraph.kubernetes.icon2":
      return ["mxgraph.kubernetes.frame", ...(style.prIcon ? [`mxgraph.kubernetes2.${style.prIcon}`] : [])];
    default:
      return [];
  }
}

const color = (v: string | undefined, d: string | null): string | null => {
  if (v === undefined || v === "" || v === "default") return d;
  return safeColor(v);
};

/** Can this style be drawn (plain stencil or a known composite whose icon exists)? */
export function canRender(registry: StencilRegistry, input: DrawioStyle): boolean {
  const style = normalizeDrawioStyle(input);
  const shape = (style.shape ?? "").toLowerCase();
  if (COMPOSITE_SHAPES.has(shape)) {
    const inner = innerStencils(style);
    const icon = shape === "mxgraph.kubernetes.icon2" ? inner[1] : shape === "mxgraph.cisco19.rect" ? inner[0] : inner[0];
    return !!icon && !!registry.get(icon);
  }
  return !!registry.get(shape);
}

/**
 * Draw a draw.io cell style at w x h. Returns null when the shape is unknown. `aspect=fixed` styles keep
 * the stencil's proportions (as draw.io does when the cell is resized).
 */
export function renderDrawioShape(registry: StencilRegistry, input: DrawioStyle, w: number, h: number): RenderedShape | null {
  const style = normalizeDrawioStyle(input);
  if (!(w > 0) || !(h > 0)) return null;
  const shapeName = (style.shape ?? "").toLowerCase();
  const fill = color(style.fillColor, "#ffffff");
  const stroke = color(style.strokeColor, "#000000");
  const ctx: ShapeContext = { style, fill, stroke, registry };
  const c = new SvgCanvas();
  const opacity = style.opacity != null ? Number(style.opacity) / 100 : 1;
  if (opacity < 1 && opacity >= 0) c.setAlpha(opacity);

  const prepare = () => {
    const grad = color(style.gradientColor, null);
    if (fill && grad) c.setGradient(fill, grad, style.gradientDirection ?? "south");
    else c.setFillColor(fill);
    c.setStrokeColor(stroke);
    c.setStrokeWidth(Number(style.strokeWidth ?? 1) || 1);
    if (style.dashed === "1") {
      c.setDashed(true);
      if (style.dashPattern) c.setDashPattern(style.dashPattern);
    }
  };

  let outW = w;
  let outH = h;
  switch (shapeName) {
    case "mxgraph.aws4.resourceicon": {
      const icon = registry.get(style.resIcon);
      if (!icon) return null;
      prepare();
      c.rect(0, 0, w, h);
      c.fill();
      c.setFillColor(stroke ?? "#000000");
      c.setStrokeColor(null);
      drawStencil(c, ctx, icon, w * 0.1, h * 0.1, w * 0.8, h * 0.8);
      break;
    }
    case "mxgraph.aws4.producticon": {
      // The cell is the icon plus room for the label below; only the square tile is drawn here.
      const icon = registry.get(style.prIcon);
      if (!icon) return null;
      const ind = 1;
      outH = w;
      c.setFillColor(stroke);
      c.rect(0, 0, w, w);
      c.fill();
      const grad = color(style.gradientColor, null);
      if (fill && grad) c.setGradient(fill, grad, style.gradientDirection ?? "south");
      else c.setFillColor(fill);
      c.rect(ind, ind, w - 2 * ind, w - 2 * ind);
      c.fill();
      c.setFillColor(stroke);
      c.setStrokeColor(null);
      drawStencil(c, ctx, icon, ind + w * 0.15, ind + w * 0.15, w * 0.7 - 2 * ind, w * 0.7 - 2 * ind);
      break;
    }
    case "mxgraph.cisco19.rect":
      if (!cisco19(c, ctx, registry, style, w, h, fill, stroke)) return null;
      break;
    case "mxgraph.cisco_safe.compositeicon":
      if (!ciscoSafe(c, ctx, registry, style, w, h, fill, stroke)) return null;
      break;
    case "mxgraph.kubernetes.icon2":
      if (!kubernetesIcon2(c, ctx, registry, style, w, h, fill, stroke)) return null;
      break;
    default: {
      const st = registry.get(shapeName);
      if (!st) return null;
      prepare();
      drawStencil(c, ctx, st, 0, 0, w, h);
    }
  }
  if (c.empty) return null;
  return { svg: c.toSvg(outW, outH), w: outW, h: outH };
}

// ---------- Cisco 19 ----------

const CISCO19_CIRCLE = new Set([
  "router",
  "csr_1000v",
  "wireless_router",
  "l3_modular3",
  "ucs_express",
  "router_with_voice",
  "router_with_firewall",
  "netflow_router",
  "secure_router",
  "ip_telephone_router",
  "asr_9000",
  "clock",
  "vbond",
  "vmanage",
  "vsmart",
  "vts2",
]);
const CISCO19_BG: Array<[string, string[]]> = [
  ["bg2", ["l2_modular", "l3_modular", "6500_vss", "nexus_9500", "nexus_7k"]],
  ["bg3", ["l2_switch_with_dual_supervisor", "l3_switch_with_dual_supervisor"]],
  ["bg4", ["l2_modular2"]],
  ["bg5", ["l3_modular2", "6500_vss2", "hypervisor", "collab1"]],
  [
    "bg6",
    (
      "content_router router_with_firewall2 netflow_router2 nam_virtual_service_blade ucs_5108_blade_chassis storage nexus_1kv_vsm nexus_1k nexus_1010 " +
      "wireless_lan_controller primary_codec virtual_desktop_service video_gateway video_analytics telepresence_exchange meeting_scheduling_and_management_server " +
      "content_recording_streaming_server communications_manager cisco_unified_presence_service cisco_unified_contact_center_enterprise_and_hosted h323 monitor " +
      "telepresence_endpoint_twin_data_display operations_manager transcoder contact_center_express ip_ip_gateway shield set_top da_encoder ad_encoder da_decoder " +
      "ad_decoder acs email_security vpn_concentrator ssl_terminator cisco_security_manager web_security nac_appliance ironport ips_ids firewall asa_5500 " +
      "flow_collector load_balancer web_application_firewall analysis_correlation flow_analytics virtual_private_network2 web_security_services " +
      "web_security_services2 virtual_private_network_connector"
    )
      .split(" ")
      .concat(["dual mode access point"]),
  ],
  ["bg7", ["asr_1000"]],
  ["bg8", ["fibre_channel_director_mds_9000", "fibre_channel_fabric_switch"]],
  ["bg9", ["ucs_c_series_server"]],
  ["bg10", ["immersive_telepresence_endpoint"]],
];

/** The background stencil a Cisco 19 icon sits on (null for circle / ACI backgrounds). */
export function cisco19Background(prIcon: string): string | null {
  if (CISCO19_CIRCLE.has(prIcon) || prIcon === "aci" || prIcon === "aci2") return null;
  for (const [bg, list] of CISCO19_BG) if (list.includes(prIcon)) return `mxgraph.cisco19.${bg}`;
  return "mxgraph.cisco19.bg1";
}

function cisco19(
  c: SvgCanvas,
  ctx: ShapeContext,
  reg: StencilRegistry,
  style: DrawioStyle,
  w: number,
  h: number,
  fill: string | null,
  stroke: string | null,
): boolean {
  const prIcon = style.prIcon ?? "l2_switch";
  const icon = reg.get(`mxgraph.cisco19.${prIcon}`);
  if (!icon) return false;
  c.setFillColor(fill);
  c.setStrokeColor(stroke);
  if (CISCO19_CIRCLE.has(prIcon)) {
    if (prIcon === "wireless_router") c.ellipse(0, h * 0.17, w, h * 0.83);
    else c.ellipse(0, 0, w, h);
    c.fill();
  } else if (prIcon === "aci" || prIcon === "aci2") {
    const frame = reg.get("mxgraph.cisco19.acibg");
    if (frame) drawStencil(c, ctx, frame, w * 0.195, h * 0.195, w * 0.61, h * 0.61);
  } else {
    const frame = reg.get(cisco19Background(prIcon));
    if (frame) drawStencil(c, ctx, frame, 0, 0, w, h);
  }
  c.setFillColor(stroke);
  drawStencil(c, ctx, icon, 0, 0, w, h);
  return true;
}

// ---------- Cisco SAFE ----------

const SAFE_ELLIPSES: Record<string, [number, number, number, number]> = {
  threat1: [0.18, 0.16, 0.66, 0.65],
  threat2: [0.01, 0.01, 0.98, 0.6],
  threat3: [0.18, 0.2, 0.64, 0.79],
  threat4: [0.09, 0.03, 0.82, 0.77],
  threat5: [0.16, 0.01, 0.67, 0.72],
};
const GENERIC_APPLIANCE = "mxgraph.cisco_safe.architecture.generic_appliance";

function ciscoSafe(
  c: SvgCanvas,
  ctx: ShapeContext,
  reg: StencilRegistry,
  style: DrawioStyle,
  w: number,
  h: number,
  fill: string | null,
  stroke: string | null,
): boolean {
  const bgIcon = style.bgIcon ?? "";
  const icon = reg.get(style.resIcon);
  if (!icon) return false;
  const iconFill = color(style.fillColor, null);
  const bgStroke = color(style.strokeColor, null);
  c.setFillColor(fill);
  c.setStrokeColor(stroke);
  if (bgIcon !== GENERIC_APPLIANCE) drawStencil(c, ctx, icon, 0, 0, w, h);
  c.setFillColor(bgStroke);
  c.setStrokeColor(null);
  if (bgIcon === "ellipse") {
    if (w < 100) c.ellipse(w * 0.01, h * 0.01, w * 0.98, h * 0.98);
    else c.ellipse(1, 1, w - 2, h - 2);
    c.fill();
  } else if (SAFE_ELLIPSES[bgIcon]) {
    const [x, y, ew, eh] = SAFE_ELLIPSES[bgIcon];
    c.ellipse(w * x, h * y, w * ew, h * eh);
    c.fill();
  } else if (bgIcon === GENERIC_APPLIANCE) {
    c.setFillColor(color(style.bgColor, "#C2E0AE"));
    c.begin();
    c.moveTo(0, h * 0.3);
    c.arcTo(w * 0.3, h * 0.3, 0, 0, 1, w * 0.3, 0);
    c.lineTo(w * 0.7, 0);
    c.arcTo(w * 0.3, h * 0.3, 0, 0, 1, w, h * 0.3);
    c.lineTo(w, h * 0.7);
    c.arcTo(w * 0.3, h * 0.3, 0, 0, 1, w * 0.7, h);
    c.lineTo(w * 0.3, h);
    c.arcTo(w * 0.3, h * 0.3, 0, 0, 1, 0, h * 0.7);
    c.close();
    c.fill();
    c.setFillColor(bgStroke);
    const frame = reg.get(GENERIC_APPLIANCE);
    if (frame) drawStencil(c, ctx, frame, w * 0.26, h * 0.26, w * 0.48, h * 0.48);
    c.save();
    c.setAlpha(0.5);
    c.setFillColor(color(style.bgDotColor, "#ffffff"));
    for (const [x, y] of [
      [0.105, 0.48],
      [0.855, 0.48],
      [0.48, 0.105],
      [0.48, 0.855],
      [0.17, 0.17],
      [0.79, 0.17],
      [0.79, 0.79],
      [0.17, 0.79],
    ]) {
      c.ellipse(w * x, h * y, w * 0.04, h * 0.04);
      c.fill();
    }
    c.restore();
  } else {
    const bg = reg.get(bgIcon);
    if (bg) {
      if (w < 100) drawStencil(c, ctx, bg, w * 0.01, h * 0.01, w * 0.98, h * 0.98);
      else drawStencil(c, ctx, bg, 1, 1, w - 2, h - 2);
    }
  }
  c.setFillColor(iconFill);
  if (bgIcon === GENERIC_APPLIANCE) drawStencil(c, ctx, icon, w * 0.25, h * 0.25, w * 0.5, h * 0.5);
  else drawStencil(c, ctx, icon, 0, 0, w, h);
  return true;
}

// ---------- Kubernetes ----------

/** Icon box per prIcon as [left of centre, top, width, height] in units of the icon size (mxKubernetes.js). */
const K8S_BOXES: Record<string, [number, number, number, number]> = {
  cm: [0.3, 0.25, 0.6, 0.5],
  c_role: [0.25, 0.2, 0.5, 0.6],
  crb: [0.25, 0.3, 0.5, 0.3],
  crd: [0.25, 0.2, 0.6, 0.6],
  deploy: [0.27, 0.25, 0.6, 0.55],
  hpa: [0.4, 0.1, 0.8, 0.8],
};
const K8S_LABELLED = new Set(
  "api c_c_m cm c_m c_role control_plane crb crd cronjob deploy ds ep etcd group hpa ing job k_proxy kubelet limits netpol node ns pod psp pv pvc quota rb role rs sa sc sched secret sts svc user vol".split(
    " ",
  ),
);

function kubernetesIcon2(
  c: SvgCanvas,
  ctx: ShapeContext,
  reg: StencilRegistry,
  style: DrawioStyle,
  w: number,
  h: number,
  fill: string | null,
  stroke: string | null,
): boolean {
  const prIcon = style.prIcon ?? "";
  const icon = reg.get(`mxgraph.kubernetes2.${prIcon}`);
  const frame = reg.get("mxgraph.kubernetes.frame");
  if (!icon || !frame) return false;
  const strokeColor = color(style.strokeColor, "#ffffff");
  void stroke;
  c.setStrokeColor(null);
  c.setFillColor(strokeColor);
  drawStencil(c, ctx, frame, 0, 0, w, h);
  c.setFillColor(fill);
  drawStencil(c, ctx, frame, w * 0.03, h * 0.03, w * 0.94, h * 0.94);
  c.setFillColor(strokeColor);
  c.setFontColor(strokeColor);
  c.setFontSize(Math.min(w, h) * 0.2);
  const hasLabel = style.kubernetesLabel === "1";
  let w2 = Math.min(w, h);
  let h2 = w2;
  if (hasLabel) {
    w2 *= 0.8;
    h2 = w2 * 0.9;
  }
  if (K8S_LABELLED.has(prIcon)) {
    const [l, t, bw, bh] = K8S_BOXES[prIcon] ?? [0.3, 0.2, 0.6, 0.6];
    drawStencil(c, ctx, icon, w * 0.5 - w2 * l, h * t, w2 * bw, h2 * bh);
    if (hasLabel) {
      if (prIcon === "control_plane") {
        c.setFontSize(Math.min(w, h) * 0.12);
        c.text(w * 0.5, h * 0.78, "control\nplane", "center", "middle");
      } else c.text(w * 0.5, h * 0.75, prIcon.replace(/_/g, "-"), "center", "middle");
    }
  } else drawStencil(c, ctx, icon, w * 0.2, h * 0.2, w * 0.6, h * 0.6);
  return true;
}
