/**
 * Neo-Brutalist Cream / Swiss-Zine SVG Network Map & Charts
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

    const defs = el("defs");
    const dotPattern = el("pattern", { id: "mapDots", width: 18, height: 18, patternUnits: "userSpaceOnUse" });
    dotPattern.appendChild(el("circle", { cx: 9, cy: 9, r: 1.1, fill: "#cfc7b4" }));
    defs.appendChild(dotPattern);
    svg.appendChild(defs);

    svg.appendChild(el("rect", { width: 940, height: 400, fill: "#fbf8f1" }));
    svg.appendChild(el("rect", { width: 940, height: 400, fill: "url(#mapDots)" }));

    // Stylized Northeast Paper Corridor Territory Backdrop
    const territory =
      "M 110,130 L 290,85 L 570,80 L 760,115 L 860,190 L 820,315 L 675,355 L 430,340 L 245,310 L 125,240 Z";
    svg.appendChild(
      el("path", {
        d: territory,
        fill: "#f3ede0",
        stroke: "#0f172a",
        "stroke-width": 1.6,
        "stroke-dasharray": "5 4",
      })
    );

    // Region watermark label
    svg.appendChild(
      el("text", { x: 26, y: 28, fill: "#0052cc", "font-family": "monospace", "font-size": 11, "font-weight": 800 }, "// NORTHEAST PAPER FREIGHT CORRIDOR")
    );

    const activeShipments = shipments.filter((s) => s.stage !== "Delivered");
    activeShipments.forEach((s, idx) => {
      const origin = hubById[s.origin_hub_id];
      const dest = hubById[s.dest_hub_id];
      if (!origin || !dest) return;

      const mx = (origin.map_x + dest.map_x) / 2;
      const curveLift = (idx % 2 === 0 ? -1 : 1) * (26 + (idx % 3) * 14);
      const my = (origin.map_y + dest.map_y) / 2 + curveLift;
      const d = `M ${origin.map_x} ${origin.map_y} Q ${mx} ${my} ${dest.map_x} ${dest.map_y}`;

      const color = s.is_delayed ? "#dc2626" : s.stage === "Out for Delivery" ? "#059669" : "#0052cc";

      const pathEl = el("path", {
        d,
        class: `route-path ${s.stage !== "Pending Dispatch" ? "animated" : ""}`,
        stroke: color,
        "stroke-width": s.is_delayed ? 3.0 : 2.3,
        "stroke-opacity": 0.92,
      });

      pathEl.addEventListener("mousemove", (evt) => {
        showTooltip(
          tooltip,
          wrap,
          evt,
          `<div class="tt-title">${s.id} • ${s.origin_code} → ${s.dest_code}</div>
           <div>Stage: <strong>${s.stage}</strong> (${s.progress_pct}%)</div>
           <div>Carrier: ${s.carrier}</div>
           ${s.is_delayed ? `<div style="color:#dc2626;font-weight:700;margin-top:2px">DELAYED +${s.delay_hours}h</div>` : ""}`
        );
      });
      pathEl.addEventListener("mouseleave", () => hideTooltip(tooltip));
      pathEl.addEventListener("click", () => onSelectShipment(s.id));
      svg.appendChild(pathEl);

      const t = Math.max(0.08, Math.min(0.95, s.progress_pct / 100));
      const bx = (1 - t) * (1 - t) * origin.map_x + 2 * (1 - t) * t * mx + t * t * dest.map_x;
      const by = (1 - t) * (1 - t) * origin.map_y + 2 * (1 - t) * t * my + t * t * dest.map_y;

      const marker = el("rect", {
        x: (bx - 5).toFixed(1),
        y: (by - 5).toFixed(1),
        width: 10,
        height: 10,
        fill: s.is_delayed ? "#dc2626" : "#fde047",
        stroke: "#0f172a",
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

    // Draw brutalist square branch nodes
    hubs.forEach((hub) => {
      const g = el("g", { class: "hub-node" });

      // Offset shadow box
      g.appendChild(
        el("rect", {
          x: hub.map_x - 14 + 3,
          y: hub.map_y - 14 + 3,
          width: 28,
          height: 28,
          fill: "#1e3a8a",
        })
      );
      g.appendChild(
        el("rect", {
          x: hub.map_x - 14,
          y: hub.map_y - 14,
          width: 28,
          height: 28,
          fill: hub.utilization_pct > 75 ? "#fde047" : "#fff",
          stroke: "#0f172a",
          "stroke-width": 1.8,
        })
      );
      g.appendChild(
        el("text", {
          x: hub.map_x,
          y: hub.map_y + 4,
          "text-anchor": "middle",
          fill: "#0f172a",
          "font-family": "monospace",
          "font-size": 10,
          "font-weight": 800,
        }, hub.code.slice(0, 3))
      );

      // Label pill below hub
      g.appendChild(
        el("rect", {
          x: hub.map_x - 52,
          y: hub.map_y + 20,
          width: 104,
          height: 20,
          fill: "#fbf8f1",
          stroke: "#0f172a",
          "stroke-width": 1.2,
        })
      );
      g.appendChild(
        el("text", {
          x: hub.map_x,
          y: hub.map_y + 33,
          "text-anchor": "middle",
          fill: "#0f172a",
          "font-family": "monospace",
          "font-size": 9.5,
          "font-weight": 700,
        }, `${hub.city} • ${hub.utilization_pct}%`)
      );

      g.addEventListener("mousemove", (evt) => {
        showTooltip(
          tooltip,
          wrap,
          evt,
          `<div class="tt-title">${hub.code} — ${hub.name}</div>
           <div>Branch: ${hub.city}, ${hub.state} (Mgr: ${hub.manager})</div>
           <div>Utilization: <strong>${hub.utilization_pct}%</strong></div>
           <div>Docks: ${hub.active_docks} / ${hub.total_docks} active</div>`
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
    const H = 250;
    const pad = { top: 20, right: 44, bottom: 32, left: 42 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    const n = kpiDaily.length;
    if (!n) return;

    for (let i = 0; i <= 4; i++) {
      const y = pad.top + (plotH / 4) * i;
      svg.appendChild(el("line", { x1: pad.left, y1: y, x2: W - pad.right, y2: y, stroke: "#d6cebe", "stroke-dasharray": "3 3" }));
    }

    if (mode === "volume") {
      const maxVol = Math.max(...kpiDaily.map((d) => Math.max(d.dispatched_count, d.delivered_count)), 70);
      const step = plotW / n;
      const barW = Math.max(6, step * 0.28);

      for (let i = 0; i <= 4; i++) {
        const val = Math.round(maxVol * (1 - i / 4));
        const y = pad.top + (plotH / 4) * i + 4;
        svg.appendChild(el("text", { x: pad.left - 8, y, "text-anchor": "end", fill: "#475569", "font-family": "monospace", "font-size": 10.5 }, val));
        const pctVal = Math.round(100 - i * 5);
        svg.appendChild(el("text", { x: W - pad.right + 8, y, "text-anchor": "start", fill: "#dc2626", "font-family": "monospace", "font-size": 10.5, "font-weight": 700 }, `${pctVal}%`));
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
            fill: "#0052cc",
            stroke: "#0f172a",
            "stroke-width": 1,
          })
        );
        svg.appendChild(
          el("rect", {
            x: cx + 1,
            y: pad.top + plotH - hDeliv,
            width: barW,
            height: hDeliv,
            fill: "#fde047",
            stroke: "#0f172a",
            "stroke-width": 1,
          })
        );

        const clampedPct = Math.max(80, Math.min(100, d.on_time_pct));
        const py = pad.top + ((100 - clampedPct) / 20) * plotH;
        linePoints.push(`${cx.toFixed(1)},${py.toFixed(1)}`);

        if (i % 2 === 0 || i === n - 1) {
          svg.appendChild(el("text", { x: cx, y: H - 10, "text-anchor": "middle", fill: "#475569", "font-family": "monospace", "font-size": 10 }, d.day_label));
        }
      });

      svg.appendChild(el("polyline", { points: linePoints.join(" "), fill: "none", stroke: "#dc2626", "stroke-width": 2.4 }));

      kpiDaily.forEach((d, i) => {
        const cx = pad.left + i * step + step / 2;
        const clampedPct = Math.max(80, Math.min(100, d.on_time_pct));
        const py = pad.top + ((100 - clampedPct) / 20) * plotH;
        svg.appendChild(el("rect", { x: cx - 3, y: py - 3, width: 6, height: 6, fill: "#dc2626", stroke: "#0f172a", "stroke-width": 1 }));

        const hit = el("rect", { x: pad.left + i * step, y: pad.top, width: step, height: plotH, fill: "transparent", style: "cursor:crosshair" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${d.day_label}</div>
             <div>Dispatched: <strong style="color:#0052cc">${d.dispatched_count}</strong></div>
             <div>Delivered: <strong>${d.delivered_count}</strong></div>
             <div>On-Time SLA: <strong style="color:#dc2626">${d.on_time_pct}%</strong></div>`
          );
        });
        hit.addEventListener("mouseleave", () => hideTooltip(tooltip));
        svg.appendChild(hit);
      });
    } else {
      const minH = 10;
      const maxH = 18;
      const step = plotW / n;
      for (let i = 0; i <= 4; i++) {
        const val = (maxH - ((maxH - minH) * i) / 4).toFixed(1);
        const y = pad.top + (plotH / 4) * i + 4;
        svg.appendChild(el("text", { x: pad.left - 8, y, "text-anchor": "end", fill: "#475569", "font-family": "monospace", "font-size": 10.5 }, `${val}h`));
      }

      const pts = kpiDaily.map((d, i) => {
        const cx = pad.left + i * step + step / 2;
        const ratio = Math.max(0, Math.min(1, (d.avg_transit_hrs - minH) / (maxH - minH)));
        const cy = pad.top + plotH - ratio * plotH;
        if (i % 2 === 0 || i === n - 1) {
          svg.appendChild(el("text", { x: cx, y: H - 10, "text-anchor": "middle", fill: "#475569", "font-family": "monospace", "font-size": 10 }, d.day_label));
        }
        return { cx, cy, d };
      });

      const areaD = `M ${pts[0].cx} ${pad.top + plotH} ` + pts.map((p) => `L ${p.cx} ${p.cy}`).join(" ") + ` L ${pts[pts.length - 1].cx} ${pad.top + plotH} Z`;
      svg.appendChild(el("path", { d: areaD, fill: "rgba(0, 82, 204, 0.14)" }));
      svg.appendChild(el("polyline", { points: pts.map((p) => `${p.cx},${p.cy}`).join(" "), fill: "none", stroke: "#0052cc", "stroke-width": 2.5 }));

      pts.forEach(({ cx, cy, d }) => {
        svg.appendChild(el("rect", { x: cx - 3.5, y: cy - 3.5, width: 7, height: 7, fill: "#fde047", stroke: "#0f172a", "stroke-width": 1.2 }));
        const hit = el("rect", { x: cx - step / 2, y: pad.top, width: step, height: plotH, fill: "transparent", style: "cursor:crosshair" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${d.day_label}</div>
             <div>Avg Transit: <strong style="color:#0052cc">${d.avg_transit_hrs} hrs</strong></div>
             <div>Paper Turnover: <strong>${d.inventory_turnover}x</strong></div>`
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
    const H = 250;
    const pad = { top: 20, right: 24, bottom: 24, left: 78 };
    const plotW = W - pad.left - pad.right;
    const plotH = H - pad.top - pad.bottom;

    if (mode === "capacity") {
      const rowH = plotH / Math.max(1, hubs.length);
      hubs.forEach((h, idx) => {
        const y = pad.top + idx * rowH + 8;
        const barH = Math.min(22, rowH - 12);
        const hubInv = inventory.filter((i) => i.hub_id === h.id);
        const reserved = hubInv.reduce((acc, i) => acc + i.qty_reserved, 0);
        const onHand = hubInv.reduce((acc, i) => acc + i.qty_on_hand, 0);
        const avail = Math.max(0, onHand - reserved);
        const lowCount = hubInv.filter((i) => i.qty_on_hand < i.reorder_point).length;

        const availW = (avail / h.capacity_units) * plotW;
        const resW = (reserved / h.capacity_units) * plotW;

        svg.appendChild(el("text", { x: pad.left - 10, y: y + barH / 2 + 4, "text-anchor": "end", fill: "#0f172a", "font-family": "monospace", "font-size": 11.5, "font-weight": 800 }, h.code));
        svg.appendChild(el("rect", { x: pad.left, y, width: plotW, height: barH, fill: "#ece5d5", stroke: "#0f172a", "stroke-width": 1.2 }));
        svg.appendChild(el("rect", { x: pad.left, y, width: availW, height: barH, fill: lowCount > 0 ? "#fde047" : "#059669", stroke: "#0f172a", "stroke-width": 1.2 }));
        svg.appendChild(el("rect", { x: pad.left + availW, y, width: resW, height: barH, fill: "#0052cc", stroke: "#0f172a", "stroke-width": 1.2 }));
        svg.appendChild(el("text", { x: pad.left + plotW - 6, y: y + barH / 2 + 4, "text-anchor": "end", fill: "#0f172a", "font-family": "monospace", "font-size": 10.5, "font-weight": 800 }, `${h.utilization_pct}%`));

        const hit = el("rect", { x: pad.left, y, width: plotW, height: barH, fill: "transparent", style: "cursor:pointer" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${h.code} — ${h.city}</div>
             <div>Available Paper: <strong>${avail.toLocaleString()}</strong> units</div>
             <div>Reserved: <strong style="color:#0052cc">${reserved.toLocaleString()}</strong> units</div>
             <div>Capacity: ${h.capacity_units.toLocaleString()} (${h.utilization_pct}%)</div>`
          );
        });
        hit.addEventListener("mouseleave", () => hideTooltip(tooltip));
        svg.appendChild(hit);
      });
    } else {
      const catTotals = {};
      inventory.forEach((item) => {
        catTotals[item.category] = (catTotals[item.category] || 0) + item.qty_on_hand * item.unit_cost;
      });
      const entries = Object.entries(catTotals).sort((a, b) => b[1] - a[1]);
      const maxVal = Math.max(...entries.map((e) => e[1]), 1);
      const rowH = plotH / Math.max(1, entries.length);
      const colors = ["#0052cc", "#dc2626", "#fde047", "#059669", "#64748b"];

      entries.forEach(([cat, val], idx) => {
        const y = pad.top + idx * rowH + 8;
        const barH = Math.min(22, rowH - 12);
        const w = (val / maxVal) * (plotW - 62);
        const color = colors[idx % colors.length];

        svg.appendChild(el("text", { x: pad.left - 10, y: y + barH / 2 + 4, "text-anchor": "end", fill: "#0f172a", "font-family": "monospace", "font-size": 11, "font-weight": 700 }, cat));
        svg.appendChild(el("rect", { x: pad.left, y, width: w, height: barH, fill: color, stroke: "#0f172a", "stroke-width": 1.2 }));
        svg.appendChild(el("text", { x: pad.left + w + 8, y: y + barH / 2 + 4, fill: "#0f172a", "font-family": "monospace", "font-size": 11, "font-weight": 800 }, `$${(val / 1000).toFixed(0)}k`));

        const hit = el("rect", { x: pad.left, y, width: plotW, height: barH, fill: "transparent", style: "cursor:pointer" });
        hit.addEventListener("mousemove", (evt) => {
          showTooltip(
            tooltip,
            wrap,
            evt,
            `<div class="tt-title">${cat}</div>
             <div>Total Paper Value: <strong>$${Math.round(val).toLocaleString()}</strong></div>`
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
