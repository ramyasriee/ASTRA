/**
 * Interactive SVG Network Map & KPI/Inventory Charts (Zero external dependencies)
 */

window.ChainCharts = (function () {
  const SVG_NS = "http://www.w3.org/2000/svg";

  function el(tag, attrs = {}, text = null) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) {
      node.setAttribute(k, String(v));
    }
    if (text !== null) node.textContent = text;
    return node;
  }

  function showTooltip(tooltipEl, wrapEl, evt, html) {
    if (!tooltipEl || !wrapEl) return;
    const rect = wrapEl.getBoundingClientRect();
    tooltipEl.innerHTML = html;
    tooltipEl.classList.remove("hidden");
    const x = Math.min(rect.width - 190, Math.max(8, evt.clientX - rect.left + 12));
    const y = Math.max(8, evt.clientY - rect.top - 14);
    tooltipEl.style.left = `${x}px`;
    tooltipEl.style.top = `${y}px`;
  }

  function hideTooltip(tooltipEl) {
    if (tooltipEl) tooltipEl.classList.add("hidden");
  }

  function renderNetworkMap({ svg, wrap, tooltip, hubs, shipments, onSelectShipment, onSelectHub }) {
    svg.innerHTML = "";
    const hubById = Object.fromEntries(hubs.map((h) => [h.id, h]));

    // Background grid + stylized US continent silhouette
    const defs = el("defs");
    const gridPattern = el("pattern", { id: "mapGrid", width: 40, height: 40, patternUnits: "userSpaceOnUse" });
    gridPattern.appendChild(el("path", { d: "M 40 0 L 0 0 0 40", fill: "none", stroke: "#172033", "stroke-width": 1 }));
    defs.appendChild(gridPattern);
    svg.appendChild(defs);

    svg.appendChild(el("rect", { width: 940, height: 420, rx: 10, fill: "#0a1120" }));
    svg.appendChild(el("rect", { width: 940, height: 420, rx: 10, fill: "url(#mapGrid)" }));

    // Stylized US outline backdrop for spatial context
    const usOutline =
      "M 95,120 L 185,95 L 330,90 L 500,95 L 645,115 L 755,110 L 840,95 L 865,145 L 820,210 L 765,280 L 735,345 L 690,340 L 650,315 L 555,320 L 495,355 L 435,355 L 395,320 L 310,335 L 220,305 L 130,290 L 95,215 Z";
    svg.appendChild(
      el("path", {
        d: usOutline,
        fill: "#0f192d",
        stroke: "#1f2d47",
        "stroke-width": 1.6,
      })
    );

    // Draw active shipment routes
    const activeShipments = shipments.filter((s) => s.stage !== "Delivered");
    activeShipments.forEach((s, idx) => {
      const origin = hubById[s.origin_hub_id];
      const dest = hubById[s.dest_hub_id];
      if (!origin || !dest) return;

      const mx = (origin.map_x + dest.map_x) / 2;
      const curveLift = (idx % 2 === 0 ? -1 : 1) * (28 + (idx % 3) * 14);
      const my = (origin.map_y + dest.map_y) / 2 + curveLift;
      const d = `M ${origin.map_x} ${origin.map_y} Q ${mx} ${my} ${dest.map_x} ${dest.map_y}`;

      const color = s.is_delayed ? "#f43f5e" : s.stage === "Out for Delivery" ? "#10b981" : "#38bdf8";

      // Soft glow underlay
      svg.appendChild(
        el("path", {
          d,
          fill: "none",
          stroke: color,
          "stroke-opacity": 0.16,
          "stroke-width": 5,
        })
      );

      const pathEl = el("path", {
        d,
        class: `route-path ${s.stage !== "Pending Dispatch" ? "animated" : ""}`,
        stroke: color,
        "stroke-width": s.is_delayed ? 2.6 : 2.1,
        "stroke-opacity": 0.9,
      });

      pathEl.addEventListener("mousemove", (evt) => {
        showTooltip(
          tooltip,
          wrap,
          evt,
          `<div class="tt-title">${s.id} • ${s.origin_code} → ${s.dest_code}</div>
           <div>Stage: <strong>${s.stage}</strong> (${s.progress_pct}%)</div>
           <div>Carrier: ${s.carrier} (${s.transport_mode})</div>
           ${s.is_delayed ? `<div style="color:#f43f5e;margin-top:3px">Delayed +${s.delay_hours}h</div>` : ""}`
        );
      });
      pathEl.addEventListener("mouseleave", () => hideTooltip(tooltip));
      pathEl.addEventListener("click", () => onSelectShipment(s.id));
      svg.appendChild(pathEl);

      // Compute quadratic Bezier point at t = progress_pct / 100
      const t = Math.max(0.08, Math.min(0.95, s.progress_pct / 100));
      const bx = (1 - t) * (1 - t) * origin.map_x + 2 * (1 - t) * t * mx + t * t * dest.map_x;
      const by = (1 - t) * (1 - t) * origin.map_y + 2 * (1 - t) * t * my + t * t * dest.map_y;

      const marker = el("circle", {
        cx: bx.toFixed(1),
        cy: by.toFixed(1),
        r: s.is_delayed ? 5.5 : 4.5,
        fill: color,
        stroke: "#080e1a",
        "stroke-width": 1.6,
        style: "cursor:pointer",
      });
      marker.addEventListener("mousemove", (evt) => {
        showTooltip(
          tooltip,
          wrap,
          evt,
          `<div class="tt-title">${s.tracking_code}</div>
           <div>${s.sku_summary}</div>
           <div>Progress: <strong>${s.progress_pct}%</strong></div>`
        );
      });
      marker.addEventListener("mouseleave", () => hideTooltip(tooltip));
      marker.addEventListener("click", () => onSelectShipment(s.id));
      svg.appendChild(marker);
    });

    // Draw hub nodes
    hubs.forEach((hub) => {
      const g = el("g", { class: "hub-node" });
      const utilColor = hub.utilization_pct > 82 ? "#f59e0b" : "#10b981";

      g.appendChild(
        el("circle", {
          cx: hub.map_x,
          cy: hub.map_y,
          r: 18,
          fill: "rgba(56, 189, 248, 0.08)",
          stroke: utilColor,
          "stroke-width": 1.5,
          "stroke-opacity": 0.6,
        })
      );
      g.appendChild(
        el("circle", {
          cx: hub.map_x,
          cy: hub.map_y,
          r: 8.5,
          fill: "#0f172a",
          stroke: "#38bdf8",
          "stroke-width": 2.4,
        })
      );
      g.appendChild(
        el("text", {
          x: hub.map_x,
          y: hub.map_y + 30,
          "text-anchor": "middle",
          fill: "#f1f5f9",
          "font-size": 11.5,
          "font-weight": 700,
        }, hub.code)
      );
      g.appendChild(
        el("text", {
          x: hub.map_x,
          y: hub.map_y + 43,
          "text-anchor": "middle",
          fill: "#94a3b8",
          "font-size": 10,
        }, `${hub.city} (${hub.utilization_pct}%)`)
      );

      g.addEventListener("mousemove", (evt) => {
        showTooltip(
          tooltip,
          wrap,
          evt,
          `<div class="tt-title">${hub.code} — ${hub.name}</div>
           <div>Location: ${hub.city}, ${hub.state}</div>
           <div>Utilization: <strong>${hub.utilization_pct}%</strong> (${hub.used_units.toLocaleString()} / ${hub.capacity_units.toLocaleString()})</div>
           <div>Docks Active: ${hub.active_docks} / ${hub.total_docks}</div>`
        );
      });
      g.addEventListener("mouseleave", () => hideTooltip(tooltip));
      g.addEventListener("click", () => onSelectHub(hub.id));
      svg.appendChild(g);
    });
  }

  function renderTrendChart({ svg, wrap, tooltip, kpiDaily, mode }) {
    svg.innerHTML = "";
    const W = 640;
    const H = 260;
    const pad = { top: 22, right: 44, bottom: 34, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const n = kpiDaily.length;
    if (!n) return;

    // Horizontal grid lines
    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (plotH / 4) * i;
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#1e293b", "stroke-dasharray": "3 3" }));
    }

    if (mode === "volume") {
      const maxVol = Math.max(...kpiDaily.map((d) => Math.max(d.dispatched_count, d.delivered_count)), 70);
      const step = plotW / n;
      const barW = Math.max(6, step * 0.28);

      // Y-axis labels (Left = count, Right = On-time %)
      for (let i = 0; i <= 4; i++) {
        const val = Math.round(maxVol * (1 - i / 4));
        const y = pad.top + (plotH / 4) * i + 4;
        svg.appendChild(el("text", { x: pad.left - 8, y, "text-anchor": "end", fill: "#64748b", "font-size": 10.5 }, val));
        const pctVal = Math.round(100 - i * 5);
        svg.appendChild(el("text", { x: W - pad.right + 8, y, "text-anchor": "start", fill: "#10b981", "font-size": 10.5 }, `${pctVal}%`));
      }

      const linePoints = [];
      kpiDaily.forEach((d, i) => {
        const cx = pad.left + i * step + step / 2;
        const hDisp = (d.dispatched_count / maxVol) * plotH;
        const hDeliv = (d.delivered_count / maxVol) * plotH;

        svg.appendChild(
          el("rect", {
            x: cx - barW - 1,
            y: pad.top + plotH - hDisp,
            width: barW,
            height: hDisp,
            rx: 2,
            fill: "#38bdf8",
            "fill-opacity": 0.78,
          })
        );
        svg.appendChild(
          el("rect", {
            x: cx + 1,
            y: pad.top + plotH - hDeliv,
            width: barW,
            height: hDeliv,
            rx: 2,
            fill: "#818cf8",
            "fill-opacity": 0.85,
          })
        );

        // On-time SLA mapped between 80% and 100%
        const clampedPct = Math.max(80, Math.min(100, d.on_time_pct));
        const py = pad.top + ((100 - clampedPct) / 20) * plotH;
        linePoints.push(`${cx.toFixed(1)},${py.toFixed(1)}`);

        if (i % 2 === 0 || i === n - 1) {
          svg.appendChild(
            el("text", { x: cx, y: H - 10, "text-anchor": "middle", fill: "#64748b", "font-size": 10 }, d.day_label)
          );
        }
      });

      svg.appendChild(
        el("polyline", {
          points: linePoints.join(" "),
          fill: "none",
          stroke: "#10b981",
          "stroke-width": 2.4,
        })
      );

      // Hover points & bands
      kpiDaily.forEach((d, i) => {
        const cx = pad.left + i * step + step / 2;
        const clampedPct = Math.max(80, Math.min(100, d.on_time_pct));
        const py = pad.top + ((100 - clampedPct) / 20) * plotH;
        svg.appendChild(el("circle", { cx, cy: py, r: 3.3, fill: "#10b981", stroke: "#080e1a", "stroke-width": 1.2 }));

        const hit = el("rect", {
          x: pad.left + i * step,
          y: pad.top,
          width: step,
          height: plotH,
          fill: "transparent",
          style: "cursor:crosshair",
        });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${d.day_label}</div>
             <div>Dispatched: <strong style="color:#38bdf8">${d.dispatched_count}</strong></div>
             <div>Delivered: <strong style="color:#818cf8">${d.delivered_count}</strong></div>
             <div>On-Time SLA: <strong style="color:#10b981">${d.on_time_pct}%</strong></div>`
          );
        });
        hit.addEventListener("mouseleave", () => hideTooltip(tooltip));
        svg.appendChild(hit);
      });
    } else {
      // Average Transit Hours mode
      const minH = 16;
      const maxH = 26;
      const step = plotW / n;
      for (let i = 0; i <= 4; i++) {
        const val = (maxH - ((maxH - minH) * i) / 4).toFixed(1);
        const y = pad.top + (plotH / 4) * i + 4;
        svg.appendChild(el("text", { x: pad.left - 8, y, "text-anchor": "end", fill: "#64748b", "font-size": 10.5 }, `${val}h`));
      }

      const pts = kpiDaily.map((d, i) => {
        const cx = pad.left + i * step + step / 2;
        const ratio = Math.max(0, Math.min(1, (d.avg_transit_hrs - minH) / (maxH - minH)));
        const cy = pad.top + plotH - ratio * plotH;
        if (i % 2 === 0 || i === n - 1) {
          svg.appendChild(el("text", { x: cx, y: H - 10, "text-anchor": "middle", fill: "#64748b", "font-size": 10 }, d.day_label));
        }
        return { cx, cy, d };
      });

      const areaD = `M ${pts[0].cx} ${pad.top + plotH} ` + pts.map((p) => `L ${p.cx} ${p.cy}`).join(" ") + ` L ${pts[pts.length - 1].cx} ${pad.top + plotH} Z`;
      svg.appendChild(el("path", { d: areaD, fill: "rgba(245, 158, 11, 0.14)" }));
      svg.appendChild(el("polyline", { points: pts.map((p) => `${p.cx},${p.cy}`).join(" "), fill: "none", stroke: "#f59e0b", "stroke-width": 2.5 }));

      pts.forEach(({ cx, cy, d }) => {
        svg.appendChild(el("circle", { cx, cy, r: 3.6, fill: "#f59e0b", stroke: "#080e1a", "stroke-width": 1.4 }));
        const hit = el("rect", { x: cx - step / 2, y: pad.top, width: step, height: plotH, fill: "transparent", style: "cursor:crosshair" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${d.day_label}</div>
             <div>Avg Transit Time: <strong style="color:#f59e0b">${d.avg_transit_hrs} hrs</strong></div>
             <div>Inventory Turnover: <strong>${d.inventory_turnover}x</strong></div>`
          );
        });
        hit.addEventListener("mouseleave", () => hideTooltip(tooltip));
        svg.appendChild(hit);
      });
    }
  }

  function renderInventoryChart({ svg, wrap, tooltip, hubs, inventory, mode }) {
    svg.innerHTML = "";
    const W = 560;
    const H = 260;
    const pad = { top: 20, right: 24, bottom: 26, left: 74 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    if (mode === "capacity") {
      const rowH = plotH / Math.max(1, hubs.length);
      hubs.forEach((h, idx) => {
        const y = pad.top + idx * rowH + 8;
        const barH = Math.min(22, rowH - 14);
        const hubInv = inventory.filter((i) => i.hub_id === h.id);
        const reserved = hubInv.reduce((acc, i) => acc + i.qty_reserved, 0);
        const onHand = hubInv.reduce((acc, i) => acc + i.qty_on_hand, 0);
        const avail = Math.max(0, onHand - reserved);
        const lowCount = hubInv.filter((i) => i.qty_on_hand < i.reorder_point).length;

        const availW = (avail / h.capacity_units) * plotW;
        const resW = (reserved / h.capacity_units) * plotW;

        svg.appendChild(el("text", { x: pad.left - 10, y: y + barH / 2 + 4, "text-anchor": "end", fill: "#e2e8f0", "font-size": 11.5, "font-weight": 600 }, h.code));
        svg.appendChild(el("rect", { x: pad.left, y, width: plotW, height: barH, rx: 4, fill: "#1e293b" }));
        svg.appendChild(el("rect", { x: pad.left, y, width: availW, height: barH, rx: 4, fill: lowCount > 0 ? "#f59e0b" : "#10b981" }));
        svg.appendChild(el("rect", { x: pad.left + availW, y, width: resW, height: barH, rx: 2, fill: "#38bdf8" }));
        svg.appendChild(el("text", { x: pad.left + plotW - 6, y: y + barH / 2 + 4, "text-anchor": "end", fill: "#cbd5e1", "font-size": 10.5 }, `${h.utilization_pct}%`));

        const hit = el("rect", { x: pad.left, y, width: plotW, height: barH, fill: "transparent", style: "cursor:pointer" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${h.code} — ${h.city}</div>
             <div>Available Stock: <strong>${avail.toLocaleString()}</strong> units</div>
             <div>Reserved for Orders: <strong style="color:#38bdf8">${reserved.toLocaleString()}</strong> units</div>
             <div>Capacity: ${h.capacity_units.toLocaleString()} (${h.utilization_pct}%)</div>
             ${lowCount > 0 ? `<div style="color:#f59e0b;margin-top:3px">${lowCount} SKU below reorder point</div>` : ""}`
          );
        });
        hit.addEventListener("mouseleave", () => hideTooltip(tooltip));
        svg.appendChild(hit);
      });
    } else {
      // Inventory Value by Category
      const catTotals = {};
      inventory.forEach((item) => {
        catTotals[item.category] = (catTotals[item.category] || 0) + item.qty_on_hand * item.unit_cost;
      });
      const entries = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
      const maxVal = Math.max(...entries.map((e) => e[1]), 1);
      const rowH = plotH / Math.max(1, entries.length);
      const colors = ["#38bdf8", "#818cf8", "#10b981", "#f59e0b", "#ec4899"];

      entries.forEach(([cat, val], idx) => {
        const y = pad.top + idx * rowH + 8;
        const barH = Math.min(22, rowH - 14);
        const w = (val / maxVal) * (plotW - 55);
        const color = colors[idx % colors.length];

        svg.appendChild(el("text", { x: pad.left - 10, y: y + barH / 2 + 4, "text-anchor": "end", fill: "#e2e8f0", "font-size": 11 }, cat));
        svg.appendChild(el("rect", { x: pad.left, y, width: w, height: barH, rx: 4, fill: color, "fill-opacity": 0.85 }));
        svg.appendChild(el("text", { x: pad.left + w + 8, y: y + barH / 2 + 4, fill: "#cbd5e1", "font-size": 11 }, `$${(val / 1000000).toFixed(2)}M`));

        const hit = el("rect", { x: pad.left, y, width: plotW, height: barH, fill: "transparent", style: "cursor:pointer" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${cat}</div>
             <div>Total Stock Value: <strong>$${Math.round(val).toLocaleString()}</strong></div>`
          );
        });
        hit.addEventListener("mouseleave", () => hideTooltip(tooltip));
        svg.appendChild(hit);
      });
    }
  }

  return {
    renderNetworkMap,
    renderTrendChart,
    renderInventoryChart,
  };
})();
