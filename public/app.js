/**
 * THE SHIPMENT TRACKER // PATH 04 — Dunder Mifflin Real-Time Paper Supply Chain
 */

(function () {
  const STAGES = [
    "Pending Dispatch",
    "In Transit",
    "Inspection / Hold",
    "Out for Delivery",
    "Delivered",
  ];

  const state = {
    data: null,
    activeView: "overview",
    pipelineLayout: "board",
    trendMetric: "volume",
    invChartMode: "capacity",
    etaFilter: "active",
    search: "",
    filterStage: "ALL",
    filterPriority: "ALL",
    filterHub: "ALL",
    invHubFilter: "ALL",
    selectedShipmentId: null,
  };

  function esc(val) {
    return String(val ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function fmtEta(iso) {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    const diffH = (dt.getTime() - Date.now()) / 3600000;
    const absH = Math.abs(diffH).toFixed(1);
    const timeStr = dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const dayStr = dt.toLocaleDateString([], { month: "short", day: "numeric" });
    if (diffH >= 0) return `${dayStr} ${timeStr} (in ${absH}h)`;
    return `${dayStr} ${timeStr} (${absH}h ago)`;
  }

  function fmtTimeOnly(iso) {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return "--:--";
    return dt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
  }

  function toast(message, kind = "info") {
    const container = document.getElementById("toast-container");
    const div = document.createElement("div");
    div.className = `toast ${kind}`;
    div.textContent = message;
    container.appendChild(div);
    setTimeout(() => div.remove(), 3400);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      headers: { "Content-Type": "application/json" },
      ...options,
    });
    const payload = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(payload.error || `Request failed (${res.status})`);
    }
    return payload;
  }

  async function loadDashboard() {
    state.data = await api("/api/dashboard");
    populateSelects();
    renderAll();
  }

  function connectEventStream() {
    if (typeof EventSource === "undefined") return;
    const pill = document.getElementById("sse-status");
    const es = new EventSource("/api/stream");
    es.onmessage = async (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type && msg.type !== "connected") {
          await loadDashboard();
        }
      } catch {
        // Ignore malformed SSE comments
      }
    };
    es.onopen = () => {
      pill.innerHTML = `<span class="pulse-dot"></span><span>SSE STREAM: LIVE</span>`;
    };
    es.onerror = () => {
      pill.innerHTML = `<span class="pulse-dot" style="background:#dc2626"></span><span style="color:#dc2626">RECONNECTING...</span>`;
    };
  }

  function populateSelects() {
    const hubs = state.data.hubs || [];
    const filterHubEl = document.getElementById("filter-hub");
    const invHubEl = document.getElementById("inv-hub-filter");
    const dispOrig = document.getElementById("disp-origin");
    const dispDest = document.getElementById("disp-dest");
    const trfFrom = document.getElementById("trf-from");
    const trfTo = document.getElementById("trf-to");
    const trfSku = document.getElementById("trf-sku");

    const hubOpts = hubs
      .map((h) => `<option value="${esc(h.id)}">${esc(h.code)} — ${esc(h.city)}, ${esc(h.state)}</option>`)
      .join("");

    if (filterHubEl.options.length <= 1) {
      filterHubEl.innerHTML = `<option value="ALL">All Branches</option>` + hubOpts;
      invHubEl.innerHTML = `<option value="ALL">All Branches</option>` + hubOpts;
    }

    if (dispOrig.options.length === 0) {
      dispOrig.innerHTML = hubOpts;
      dispDest.innerHTML = hubOpts;
      if (hubs.length > 1) dispDest.selectedIndex = 1;
    }

    if (trfFrom.options.length === 0) {
      trfFrom.innerHTML = hubOpts;
      trfTo.innerHTML = hubOpts;
      if (hubs.length > 1) trfTo.selectedIndex = 1;
    }

    const uniqueSkus = [];
    const seen = new Set();
    (state.data.inventory || []).forEach((item) => {
      if (!seen.has(item.sku)) {
        seen.add(item.sku);
        uniqueSkus.push(item);
      }
    });
    if (trfSku.options.length === 0) {
      trfSku.innerHTML = uniqueSkus
        .map((s) => `<option value="${esc(s.sku)}">${esc(s.sku)} — ${esc(s.name)}</option>`)
        .join("");
    }
    updateTransferAvailHint();
  }

  function updateTransferAvailHint() {
    if (!state.data) return;
    const fromHub = document.getElementById("trf-from").value;
    const sku = document.getElementById("trf-sku").value;
    const hintEl = document.getElementById("trf-avail-hint");
    const item = state.data.inventory.find((i) => i.hub_id === fromHub && i.sku === sku);
    if (!item) {
      hintEl.textContent = "Avail: 0";
      return;
    }
    const avail = Math.max(0, item.qty_on_hand - item.qty_reserved);
    hintEl.textContent = `Avail: ${avail.toLocaleString()}`;
  }

  function filteredShipments() {
    const q = state.search.trim().toLowerCase();
    return (state.data?.shipments || []).filter((s) => {
      if (state.filterStage !== "ALL" && s.stage !== state.filterStage) return false;
      if (state.filterPriority !== "ALL" && s.priority !== state.filterPriority) return false;
      if (state.filterHub !== "ALL" && s.origin_hub_id !== state.filterHub && s.dest_hub_id !== state.filterHub) {
        return false;
      }
      if (q) {
        const hay = `${s.id} ${s.tracking_code} ${s.carrier} ${s.sku_summary} ${s.origin_code} ${s.dest_code}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function renderAll() {
    if (!state.data) return;
    renderSidebarHubs();
    renderBadges();
    renderKpis();
    renderOverviewCharts();
    renderEventsStream();
    renderAlerts();
    renderPipeline();
    renderEtaMonitor();
    renderTransfersAndInventory();
    if (state.selectedShipmentId) {
      renderDrawer(state.selectedShipmentId);
    }
  }

  function renderSidebarHubs() {
    const container = document.getElementById("sidebar-hubs");
    container.innerHTML = state.data.hubs
      .map((h) => {
        const barColor = h.utilization_pct > 75 ? "#dc2626" : "#0052cc";
        return `
          <div class="sidebar-hub-item" data-hub="${esc(h.id)}">
            <div class="hub-mini-top">
              <span class="hub-mini-code">${esc(h.code)}</span>
              <span class="hub-mini-pct">${h.utilization_pct}%</span>
            </div>
            <div class="hub-mini-city">${esc(h.city)}, ${esc(h.state)} • ${h.active_docks}/${h.total_docks} docks</div>
            <div class="mini-bar"><span style="width:${h.utilization_pct}%;background:${barColor}"></span></div>
          </div>
        `;
      })
      .join("");

    container.querySelectorAll(".sidebar-hub-item").forEach((el) => {
      el.addEventListener("click", () => {
        state.filterHub = el.dataset.hub;
        document.getElementById("filter-hub").value = state.filterHub;
        switchView("pipeline");
      });
    });
  }

  function renderBadges() {
    const sum = state.data.summary;
    document.getElementById("nav-active-count").textContent = sum.active_shipments;
    const delayBadge = document.getElementById("nav-delay-count");
    delayBadge.textContent = sum.delayed_shipments;
    delayBadge.classList.toggle("hidden", sum.delayed_shipments === 0);
  }

  function renderKpis() {
    const s = state.data.summary;
    const truckSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><rect x="1" y="3" width="15" height="13"/><polygon points="16 8 20 8 23 11 23 16 16 16 16 8"/><circle cx="5.5" cy="18.5" r="2.5"/><circle cx="18.5" cy="18.5" r="2.5"/></svg>`;
    const clockSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/></svg>`;
    const alertSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>`;
    const gitSvg = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><circle cx="6" cy="6" r="3"/><circle cx="18" cy="18" r="3"/><path d="M6 9v9a3 3 0 003 3h6"/></svg>`;

    const cards = [
      {
        cls: "",
        iconCls: "blue",
        icon: truckSvg,
        label: "Paper Shipments",
        badge: `<span class="badge badge-blue">${s.delivered_shipments} Delivered</span>`,
        value: s.active_shipments,
        foot: `Track every paper shipment (${s.total_shipments} total)`,
      },
      {
        cls: "",
        iconCls: "red",
        icon: clockSvg,
        label: "Real-Time SLA",
        badge: `<span class="badge ${s.on_time_rate_pct >= 85 ? "badge-green" : "badge-red"}">${s.avg_transit_hrs}h avg</span>`,
        value: `${s.on_time_rate_pct}%`,
        foot: "Status updates as they happen",
      },
      {
        cls: "highlight-yellow",
        iconCls: "ink",
        icon: alertSvg,
        label: "Delayed / Holds",
        badge: `<span class="badge badge-red">${state.data.alerts.length} Open</span>`,
        value: s.delayed_shipments,
        foot: s.delayed_shipments > 0 ? "Corridor bottlenecks need reroute" : "All corridors clear",
      },
      {
        cls: "",
        iconCls: "yellow",
        icon: gitSvg,
        label: "Paper Stock Value",
        badge: `<span class="badge ${s.low_stock_alerts > 0 ? "badge-red" : "badge-green"}">${s.low_stock_alerts} Low SKU</span>`,
        value: `$${(s.total_inventory_value / 1000000).toFixed(2)}M`,
        foot: `${s.pending_transfers} active branch transfers`,
      },
    ];

    document.getElementById("kpi-grid").innerHTML = cards
      .map(
        (c) => `
      <div class="kpi-card ${c.cls}">
        <div class="kpi-top">
          <div style="display:flex;align-items:center;gap:8px">
            <div class="kpi-icon ${c.iconCls}">${c.icon}</div>
            <span class="kpi-label">${esc(c.label)}</span>
          </div>
          ${c.badge}
        </div>
        <div class="kpi-value">${esc(c.value)}</div>
        <div class="kpi-foot">${esc(c.foot)}</div>
      </div>
    `
      )
      .join("");
  }

  function renderOverviewCharts() {
    ChainCharts.renderNetworkMap({
      svg: document.getElementById("network-map"),
      wrap: document.getElementById("network-map-wrap"),
      tooltip: document.getElementById("map-tooltip"),
      hubs: state.data.hubs,
      shipments: state.data.shipments,
      onSelectShipment: (id) => openDrawer(id),
      onSelectHub: (hubId) => {
        state.invHubFilter = hubId;
        document.getElementById("inv-hub-filter").value = hubId;
        switchView("transfers");
      },
    });

    ChainCharts.renderTrendChart({
      svg: document.getElementById("trend-chart"),
      wrap: document.getElementById("trend-chart-wrap"),
      tooltip: document.getElementById("trend-tooltip"),
      kpiDaily: state.data.kpi_daily,
      mode: state.trendMetric,
    });

    ChainCharts.renderInventoryChart({
      svg: document.getElementById("inventory-chart"),
      wrap: document.getElementById("inventory-chart-wrap"),
      tooltip: document.getElementById("inventory-tooltip"),
      hubs: state.data.hubs,
      inventory: state.data.inventory,
      mode: state.invChartMode,
    });
  }

  function renderEventsStream() {
    const el = document.getElementById("events-stream");
    const events = state.data.events || [];
    el.innerHTML = events
      .map(
        (ev) => `
      <div class="ev-line">
        <span class="ev-time">[${fmtTimeOnly(ev.created_at)}]</span>
        <span class="ev-lvl-${esc(ev.level)}">${esc(ev.message)}</span>
      </div>
    `
      )
      .join("");
  }

  function renderAlerts() {
    const alerts = state.data.alerts || [];
    document.getElementById("alert-count-badge").textContent = `${alerts.length} Open`;
    const feed = document.getElementById("alerts-feed");
    if (alerts.length === 0) {
      feed.innerHTML = `<div class="alert-item info"><div class="alert-title">All Corridors Nominal</div><div class="alert-msg">No active disruption or low-paper alerts.</div></div>`;
      return;
    }

    feed.innerHTML = alerts
      .map(
        (a) => `
      <div class="alert-item ${esc(a.severity)}">
        <div class="alert-title">
          <span>${esc(a.title)}</span>
          <span class="badge ${a.severity === "critical" ? "badge-red" : a.severity === "warning" ? "badge-yellow" : "badge-blue"}">${esc(a.severity)}</span>
        </div>
        <div class="alert-msg">${esc(a.message)}</div>
        <div class="alert-actions">
          ${
            a.shipment_id
              ? `<button class="btn btn-sm btn-green" data-mitigate="${esc(a.shipment_id)}">Reroute / Expedite</button>
                 <button class="btn btn-sm btn-ghost" data-inspect="${esc(a.shipment_id)}">Inspect</button>`
              : `<button class="btn btn-sm btn-blue" data-goto-transfers="1">Rebalance Stock</button>`
          }
          <button class="btn btn-sm btn-ghost" data-resolve-alert="${a.id}">Dismiss</button>
        </div>
      </div>
    `
      )
      .join("");

    feed.querySelectorAll("[data-mitigate]").forEach((btn) =>
      btn.addEventListener("click", () => handleShipmentAction(btn.dataset.mitigate, "mitigate"))
    );
    feed.querySelectorAll("[data-inspect]").forEach((btn) =>
      btn.addEventListener("click", () => openDrawer(btn.dataset.inspect))
    );
    feed.querySelectorAll("[data-goto-transfers]").forEach((btn) =>
      btn.addEventListener("click", () => switchView("transfers"))
    );
    feed.querySelectorAll("[data-resolve-alert]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        await api(`/api/alerts/${btn.dataset.resolveAlert}/resolve`, { method: "POST" });
        toast("Alert dismissed", "success");
        await loadDashboard();
      })
    );
  }

  function priorityBadge(p) {
    if (p === "Critical") return `<span class="badge badge-red">Critical</span>`;
    if (p === "High") return `<span class="badge badge-yellow">High</span>`;
    return `<span class="badge badge-slate">Standard</span>`;
  }

  function renderPipeline() {
    const items = filteredShipments();
    const board = document.getElementById("pipeline-board");
    const tableWrap = document.getElementById("pipeline-table-wrap");

    if (state.pipelineLayout === "board") {
      board.classList.remove("hidden");
      tableWrap.classList.add("hidden");

      board.innerHTML = STAGES.map((stage) => {
        const colItems = items.filter((s) => s.stage === stage);
        return `
          <div class="kanban-col">
            <div class="kanban-col-head">
              <span>${esc(stage)}</span>
              <span class="badge badge-yellow">${colItems.length}</span>
            </div>
            <div class="kanban-cards">
              ${
                colItems.length === 0
                  ? `<div class="ship-meta" style="padding:10px 2px">No shipments in stage</div>`
                  : colItems
                      .map(
                        (s) => `
                <div class="ship-card ${s.is_delayed ? "delayed" : ""}" data-open-ship="${esc(s.id)}">
                  <div class="ship-card-top">
                    <span class="mono"><strong>${esc(s.id)}</strong></span>
                    ${s.is_delayed ? `<span class="badge badge-red">+${s.delay_hours}h Delay</span>` : priorityBadge(s.priority)}
                  </div>
                  <div class="route-line">
                    <span>${esc(s.origin_code)}</span>
                    <span class="route-arrow">→</span>
                    <span>${esc(s.dest_code)}</span>
                  </div>
                  <div class="ship-meta">${esc(s.sku_summary)}</div>
                  <div class="ship-meta">${esc(s.carrier)} • ${esc(s.transport_mode)}</div>
                  <div class="progress-track">
                    <div class="progress-fill ${s.is_delayed ? "delayed" : s.stage === "Delivered" ? "done" : ""}" style="width:${s.progress_pct}%"></div>
                  </div>
                  <div class="ship-card-actions">
                    ${
                      s.stage !== "Delivered"
                        ? `<button class="btn btn-sm btn-blue" data-advance="${esc(s.id)}">Advance →</button>`
                        : `<span class="badge badge-green">Delivered</span>`
                    }
                    ${
                      s.is_delayed && s.stage !== "Delivered"
                        ? `<button class="btn btn-sm btn-green" data-mitigate="${esc(s.id)}">Mitigate</button>`
                        : ""
                    }
                  </div>
                </div>
              `
                      )
                      .join("")
              }
            </div>
          </div>
        `;
      }).join("");
    } else {
      board.classList.add("hidden");
      tableWrap.classList.remove("hidden");
      tableWrap.innerHTML = `
        <table class="data-table">
          <thead>
            <tr>
              <th>Shipment</th>
              <th>Corridor</th>
              <th>Paper Manifest</th>
              <th>Carrier / Mode</th>
              <th>Stage</th>
              <th>Priority</th>
              <th>Projected ETA</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${items
              .map(
                (s) => `
              <tr>
                <td>
                  <div class="mono"><strong>${esc(s.id)}</strong></div>
                  <div class="ship-meta mono">${esc(s.tracking_code)}</div>
                </td>
                <td><strong>${esc(s.origin_code)} → ${esc(s.dest_code)}</strong><div class="ship-meta">${esc(s.origin_city)}</div></td>
                <td>${esc(s.sku_summary)}<div class="ship-meta">${s.weight_kg.toLocaleString()} kg</div></td>
                <td>${esc(s.carrier)}<div class="ship-meta">${esc(s.transport_mode)}</div></td>
                <td>
                  <span class="badge ${s.stage === "Delivered" ? "badge-green" : s.is_delayed ? "badge-red" : "badge-blue"}">${esc(s.stage)}</span>
                </td>
                <td>${priorityBadge(s.priority)}</td>
                <td class="num">${fmtEta(s.projected_eta)}</td>
                <td>
                  <div style="display:flex;gap:6px">
                    <button class="btn btn-sm btn-ghost" data-open-ship="${esc(s.id)}">Inspect</button>
                    ${s.stage !== "Delivered" ? `<button class="btn btn-sm btn-blue" data-advance="${esc(s.id)}">Advance</button>` : ""}
                  </div>
                </td>
              </tr>
            `
              )
              .join("")}
          </tbody>
        </table>
      `;
    }

    document.querySelectorAll("[data-open-ship]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("button")) return;
        openDrawer(el.dataset.openShip);
      });
    });
    document.querySelectorAll("[data-advance]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleShipmentAction(btn.dataset.advance, "advance");
      })
    );
    document.querySelectorAll("[data-mitigate]").forEach((btn) =>
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        handleShipmentAction(btn.dataset.mitigate, "mitigate");
      })
    );
  }

  function renderEtaMonitor() {
    let items = state.data.shipments || [];
    if (state.etaFilter === "active") items = items.filter((s) => s.stage !== "Delivered");
    if (state.etaFilter === "delayed") items = items.filter((s) => s.is_delayed && s.stage !== "Delivered");

    const wrap = document.getElementById("eta-table-wrap");
    wrap.innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Shipment / Tracking</th>
            <th>Corridor</th>
            <th>Route Progress</th>
            <th>Scheduled ETA</th>
            <th>Projected ETA</th>
            <th>SLA Status</th>
            <th>Controls</th>
          </tr>
        </thead>
        <tbody>
          ${
            items.length === 0
              ? `<tr><td colspan="7" style="text-align:center;color:var(--ink-muted);padding:24px">No matching routes in this filter.</td></tr>`
              : items
                  .map(
                    (s) => `
            <tr>
              <td>
                <div class="mono"><strong>${esc(s.id)}</strong></div>
                <div class="ship-meta mono">${esc(s.tracking_code)}</div>
              </td>
              <td>
                <strong>${esc(s.origin_code)} → ${esc(s.dest_code)}</strong>
                <div class="ship-meta">${esc(s.carrier)} (${esc(s.transport_mode)})</div>
              </td>
              <td style="min-width:160px">
                <div style="display:flex;justify-content:space-between;font-size:11.5px;margin-bottom:4px">
                  <span><strong>${esc(s.stage)}</strong></span>
                  <span class="num">${s.progress_pct}%</span>
                </div>
                <div class="progress-track">
                  <div class="progress-fill ${s.is_delayed ? "delayed" : s.stage === "Delivered" ? "done" : ""}" style="width:${s.progress_pct}%"></div>
                </div>
              </td>
              <td class="num">${fmtEta(s.scheduled_eta)}</td>
              <td class="num" style="color:${s.is_delayed ? "var(--red)" : "var(--ink)"};font-weight:700">${fmtEta(s.projected_eta)}</td>
              <td>
                ${
                  s.is_delayed
                    ? `<span class="badge badge-red">+${s.delay_hours}h Delay</span><div class="ship-meta">${esc(s.delay_reason)}</div>`
                    : `<span class="badge badge-green">On Schedule</span>`
                }
              </td>
              <td>
                <div style="display:flex;gap:6px">
                  ${
                    s.is_delayed && s.stage !== "Delivered"
                      ? `<button class="btn btn-sm btn-green" data-eta-mitigate="${esc(s.id)}">Expedite / Reroute</button>`
                      : s.stage !== "Delivered"
                      ? `<button class="btn btn-sm btn-red" data-eta-delay="${esc(s.id)}">Flag Delay</button>`
                      : `<span class="badge badge-slate">Closed</span>`
                  }
                  <button class="btn btn-sm btn-ghost" data-eta-open="${esc(s.id)}">Details</button>
                </div>
              </td>
            </tr>
          `
                  )
                  .join("")
          }
        </tbody>
      </table>
    `;

    wrap.querySelectorAll("[data-eta-mitigate]").forEach((b) =>
      b.addEventListener("click", () => handleShipmentAction(b.dataset.etaMitigate, "mitigate"))
    );
    wrap.querySelectorAll("[data-eta-delay]").forEach((b) =>
      b.addEventListener("click", () => handleShipmentAction(b.dataset.etaDelay, "delay"))
    );
    wrap.querySelectorAll("[data-eta-open]").forEach((b) =>
      b.addEventListener("click", () => openDrawer(b.dataset.etaOpen))
    );
  }

  function renderTransfersAndInventory() {
    const transfers = state.data.transfers || [];
    const trfList = document.getElementById("transfers-list");

    const statusBadge = (st) => {
      if (st === "Completed") return "badge-green";
      if (st === "In Transit") return "badge-blue";
      if (st === "Approved") return "badge-yellow";
      return "badge-slate";
    };

    trfList.innerHTML = `<div class="transfer-grid">${transfers
      .map(
        (t) => `
      <div class="transfer-card">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <span class="mono"><strong>${esc(t.id)}</strong></span>
          <span class="badge ${statusBadge(t.status)}">${esc(t.status)}</span>
        </div>
        <div class="route-line">
          <span>${esc(t.from_code)}</span>
          <span class="route-arrow">→</span>
          <span>${esc(t.to_code)}</span>
          <span class="badge badge-yellow" style="margin-left:auto">${t.quantity.toLocaleString()} units</span>
        </div>
        <div style="font-size:13px;font-weight:700">${esc(t.sku_name)} <span class="ship-meta mono">(${esc(t.sku)})</span></div>
        <div class="ship-meta">${esc(t.reason)}</div>
        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
          <span class="ship-meta">Req: ${esc(t.requested_by)}</span>
          ${
            t.status !== "Completed"
              ? `<button class="btn btn-sm btn-blue" data-adv-trf="${esc(t.id)}">${
                  t.status === "Requested"
                    ? "Approve"
                    : t.status === "Approved"
                    ? "Dispatch Transfer"
                    : "Complete & Restock"
                }</button>`
              : `<span class="badge badge-green">Restocked</span>`
          }
        </div>
      </div>
    `
      )
      .join("")}</div>`;

    trfList.querySelectorAll("[data-adv-trf]").forEach((btn) =>
      btn.addEventListener("click", async () => {
        try {
          const res = await api(`/api/transfers/${btn.dataset.advTrf}`, { method: "PATCH" });
          toast(`Transfer ${res.id} → ${res.status}`, "success");
          await loadDashboard();
        } catch (err) {
          toast(err.message, "error");
        }
      })
    );

    const hubMap = Object.fromEntries(state.data.hubs.map((h) => [h.id, h]));
    const rows = state.data.inventory.filter(
      (i) => state.invHubFilter === "ALL" || i.hub_id === state.invHubFilter
    );

    document.getElementById("inventory-matrix-wrap").innerHTML = `
      <table class="data-table">
        <thead>
          <tr>
            <th>Branch</th>
            <th>SKU</th>
            <th>Paper Product</th>
            <th>Category</th>
            <th>On Hand</th>
            <th>Reserved</th>
            <th>Available</th>
            <th>Reorder Point</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          ${rows
            .map((i) => {
              const hub = hubMap[i.hub_id];
              const avail = Math.max(0, i.qty_on_hand - i.qty_reserved);
              const low = i.qty_on_hand < i.reorder_point;
              return `
              <tr>
                <td><strong>${esc(hub?.code || i.hub_id)}</strong><div class="ship-meta">${esc(hub?.city || "")}</div></td>
                <td class="mono">${esc(i.sku)}</td>
                <td>${esc(i.name)}</td>
                <td><span class="badge badge-slate">${esc(i.category)}</span></td>
                <td class="num"><strong>${i.qty_on_hand.toLocaleString()}</strong></td>
                <td class="num">${i.qty_reserved.toLocaleString()}</td>
                <td class="num">${avail.toLocaleString()}</td>
                <td class="num">${i.reorder_point.toLocaleString()}</td>
                <td>${low ? `<span class="badge badge-red">Below Reorder</span>` : `<span class="badge badge-green">Healthy</span>`}</td>
              </tr>
            `;
            })
            .join("")}
        </tbody>
      </table>
    `;
  }

  async function handleShipmentAction(shipmentId, action) {
    try {
      const payload =
        action === "delay"
          ? { action: "delay", delay_hours: 4.0, delay_reason: "Corridor congestion flagged by operator" }
          : { action };
      const res = await api(`/api/shipments/${shipmentId}`, {
        method: "PATCH",
        body: JSON.stringify(payload),
      });
      toast(`Updated ${res.id} (${action})`, "success");
      await loadDashboard();
    } catch (err) {
      toast(err.message, "error");
    }
  }

  function openDrawer(shipmentId) {
    state.selectedShipmentId = shipmentId;
    renderDrawer(shipmentId);
    document.getElementById("drawer-backdrop").classList.remove("hidden");
    document.getElementById("shipment-drawer").classList.remove("hidden");
  }

  function closeDrawer() {
    state.selectedShipmentId = null;
    document.getElementById("drawer-backdrop").classList.add("hidden");
    document.getElementById("shipment-drawer").classList.add("hidden");
  }

  function renderDrawer(shipmentId) {
    const s = state.data?.shipments.find((x) => x.id === shipmentId);
    if (!s) return;
    document.getElementById("drawer-id").textContent = `${s.id} • ${s.stage}`;
    document.getElementById("drawer-tracking").textContent = s.tracking_code;

    const body = document.getElementById("drawer-body");
    body.innerHTML = `
      <div class="card" style="padding:12px;box-shadow:3px 3px 0 var(--blue-shadow)">
        <div class="route-line" style="font-size:15px">
          <span>${esc(s.origin_code)} (${esc(s.origin_city)})</span>
          <span class="route-arrow">→</span>
          <span>${esc(s.dest_code)} (${esc(s.dest_city)})</span>
        </div>
        <div class="ship-meta">${esc(s.sku_summary)} • ${s.total_units.toLocaleString()} units • ${s.weight_kg.toLocaleString()} kg</div>
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:4px">
          <span class="badge badge-blue">${esc(s.stage)}</span>
          ${priorityBadge(s.priority)}
          ${s.is_delayed ? `<span class="badge badge-red">+${s.delay_hours}h Delay</span>` : `<span class="badge badge-green">On Schedule</span>`}
        </div>
      </div>

      <div>
        <div class="card-eyebrow" style="margin-bottom:8px">// CHECKPOINT TIMELINE</div>
        <div class="checkpoint-list">
          ${s.checkpoints
            .map(
              (cp) => `
            <div class="cp-item">
              <div class="cp-dot ${cp.done ? "done" : ""}"></div>
              <div>
                <div style="font-weight:700;font-size:12.5px">${esc(cp.label)}</div>
                <div class="ship-meta">${cp.done ? "Verified" : "Scheduled"} • ${fmtEta(cp.time)}</div>
              </div>
            </div>
          `
            )
            .join("")}
        </div>
      </div>

      <div class="card" style="padding:12px;box-shadow:none">
        <div class="ship-meta">Carrier: <strong>${esc(s.carrier)}</strong> (${esc(s.transport_mode)})</div>
        <div class="ship-meta">Scheduled ETA: <strong>${fmtEta(s.scheduled_eta)}</strong></div>
        <div class="ship-meta">Projected ETA: <strong style="color:${s.is_delayed ? "var(--red)" : "var(--green)"}">${fmtEta(s.projected_eta)}</strong></div>
        ${s.delay_reason ? `<div class="ship-meta" style="color:var(--red);font-weight:700">Note: ${esc(s.delay_reason)}</div>` : ""}
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap">
        ${s.stage !== "Delivered" ? `<button class="btn btn-blue" id="drw-adv">Advance Stage →</button>` : ""}
        ${s.is_delayed && s.stage !== "Delivered" ? `<button class="btn btn-green" id="drw-mit">Reroute / Mitigate</button>` : ""}
        ${!s.is_delayed && s.stage !== "Delivered" ? `<button class="btn btn-red" id="drw-del">Flag Corridor Delay</button>` : ""}
      </div>
    `;

    body.querySelector("#drw-adv")?.addEventListener("click", () => handleShipmentAction(s.id, "advance"));
    body.querySelector("#drw-mit")?.addEventListener("click", () => handleShipmentAction(s.id, "mitigate"));
    body.querySelector("#drw-del")?.addEventListener("click", () => handleShipmentAction(s.id, "delay"));
  }

  function switchView(view) {
    state.activeView = view;
    document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
    document.querySelectorAll(".view-section").forEach((s) => s.classList.toggle("active", s.id === `view-${view}`));

    const titles = {
      overview: ["THE SHIPMENT TRACKER", "Track every Dunder Mifflin paper shipment. Status updates as they happen."],
      pipeline: ["SHIPMENT PIPELINE", "Advance paper shipments across every dispatch, linehaul, and delivery stage."],
      eta: ["ROUTE & ETA MONITOR", "Monitor live corridor completion, projected arrivals, and mitigate route delays."],
      transfers: ["PAPER TRANSFERS & STOCK", "Rebalance Dunder Mifflin paper inventory across regional branches."],
    };
    const [t, sub] = titles[view] || titles.overview;
    document.getElementById("view-title").textContent = t;
    document.getElementById("view-subtitle").textContent = sub;
  }

  function openModal(id) {
    document.getElementById(id).classList.remove("hidden");
  }

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function bindEvents() {
    document.querySelectorAll(".nav-item").forEach((btn) =>
      btn.addEventListener("click", () => switchView(btn.dataset.view))
    );

    document.getElementById("global-search").addEventListener("input", (e) => {
      state.search = e.target.value;
      if (state.activeView === "overview" && state.search.trim()) {
        switchView("pipeline");
      }
      renderPipeline();
    });

    document.getElementById("filter-stage").addEventListener("change", (e) => {
      state.filterStage = e.target.value;
      renderPipeline();
    });
    document.getElementById("filter-priority").addEventListener("change", (e) => {
      state.filterPriority = e.target.value;
      renderPipeline();
    });
    document.getElementById("filter-hub").addEventListener("change", (e) => {
      state.filterHub = e.target.value;
      renderPipeline();
    });
    document.getElementById("inv-hub-filter").addEventListener("change", (e) => {
      state.invHubFilter = e.target.value;
      renderTransfersAndInventory();
    });

    document.querySelectorAll("#pipeline-layout-toggle .seg-btn").forEach((b) =>
      b.addEventListener("click", () => {
        document.querySelectorAll("#pipeline-layout-toggle .seg-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.pipelineLayout = b.dataset.layout;
        renderPipeline();
      })
    );

    document.querySelectorAll("#trend-metric-toggle .seg-btn").forEach((b) =>
      b.addEventListener("click", () => {
        document.querySelectorAll("#trend-metric-toggle .seg-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.trendMetric = b.dataset.metric;
        renderOverviewCharts();
      })
    );

    document.querySelectorAll("#inv-chart-toggle .seg-btn").forEach((b) =>
      b.addEventListener("click", () => {
        document.querySelectorAll("#inv-chart-toggle .seg-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.invChartMode = b.dataset.mode;
        renderOverviewCharts();
      })
    );

    document.querySelectorAll("#eta-filter-toggle .seg-btn").forEach((b) =>
      b.addEventListener("click", () => {
        document.querySelectorAll("#eta-filter-toggle .seg-btn").forEach((x) => x.classList.remove("active"));
        b.classList.add("active");
        state.etaFilter = b.dataset.etafilter;
        renderEtaMonitor();
      })
    );

    document.getElementById("drawer-close").addEventListener("click", closeDrawer);
    document.getElementById("drawer-backdrop").addEventListener("click", closeDrawer);

    document.getElementById("btn-new-dispatch").addEventListener("click", () => openModal("modal-dispatch"));
    document.getElementById("btn-new-transfer").addEventListener("click", () => {
      updateTransferAvailHint();
      openModal("modal-transfer");
    });

    document.querySelectorAll(".modal-close").forEach((btn) =>
      btn.addEventListener("click", () => closeModal(btn.dataset.close))
    );

    document.getElementById("trf-from").addEventListener("change", updateTransferAvailHint);
    document.getElementById("trf-sku").addEventListener("change", updateTransferAvailHint);

    document.getElementById("form-dispatch").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      try {
        const res = await api("/api/shipments", { method: "POST", body: JSON.stringify(payload) });
        closeModal("modal-dispatch");
        e.target.reset();
        toast(`Dispatched ${res.id} (${res.tracking_code})`, "success");
        await loadDashboard();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("form-transfer").addEventListener("submit", async (e) => {
      e.preventDefault();
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd.entries());
      try {
        const res = await api("/api/transfers", { method: "POST", body: JSON.stringify(payload) });
        closeModal("modal-transfer");
        e.target.reset();
        toast(`Created transfer ${res.id}`, "success");
        await loadDashboard();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btn-pulse").addEventListener("click", async () => {
      try {
        const res = await api("/api/pulse", { method: "POST" });
        if (res.updated) {
          toast(`Live GPS update: ${res.updated} → ${res.progress_pct}%`, "success");
        } else {
          toast("All active shipments at destination", "info");
        }
        await loadDashboard();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btn-simulate").addEventListener("click", async () => {
      try {
        const res = await api("/api/simulate-disruption", { method: "POST" });
        toast(`Simulated bottleneck on ${res.affected_shipment_id} (+${res.delay_hours}h)`, "error");
        await loadDashboard();
      } catch (err) {
        toast(err.message, "error");
      }
    });

    document.getElementById("btn-reset").addEventListener("click", async () => {
      try {
        await api("/api/reset-demo", { method: "POST" });
        closeDrawer();
        toast("Demo dataset reset to clean baseline", "success");
        await loadDashboard();
      } catch (err) {
        toast(err.message, "error");
      }
    });
  }

  document.addEventListener("DOMContentLoaded", async () => {
    bindEvents();
    connectEventStream();
    try {
      await loadDashboard();
    } catch (err) {
      toast(`Failed to load dashboard: ${err.message}`, "error");
    }
  });
})();
