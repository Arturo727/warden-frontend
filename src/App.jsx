import React, { useEffect, useMemo, useState } from "react";

const API_BASE_DEFAULT = "http://localhost:8000";
const FALLBACK_SCENARIOS = [
  { id:"scenario-auto-restart-qa", name:"QA · Restart automático por OOM", category:"restart", description:"Caída por OOM en QA.", project_id:"orders-api", environment_id:"qa", severity:"medium", signal:"pod crash detected with OOM", expected:"restart automático", context:{ workload_id:"orders-api-restart-qa", last_deploy:"v1.8.2", cpu_usage:"61%", error_rate:"4%" }, timestamp:"2024-04-03T14:45:00Z" },
  { id:"scenario-prod-rollback-approval", name:"PROD · Rollback requiere aprobación", category:"rollback", description:"Spike de latencia después de deploy en prod.", project_id:"payments-api", environment_id:"prod", severity:"high", signal:"P99 latency spiked to 4s after the 14:30 deploy", expected:"approval para rollback", context:{ workload_id:"payments-api-rollback-prod", last_deploy:"v2.3.1", cpu_usage:"85%", error_rate:"12%" }, timestamp:"2024-04-03T14:45:00Z" },
  { id:"scenario-cpu-scale-prod", name:"PROD · Scale up no autoejecutable", category:"scale_up", description:"CPU alta en producción. La recomendación esperada es scale_up pero requiere aprobación.", project_id:"catalog-api", environment_id:"prod", severity:"high", signal:"cpu saturation sustained above 90% for 10 minutes", expected:"approval para scale_up", context:{ workload_id:"catalog-api-scale-prod", last_deploy:"v3.4.0", cpu_usage:"93%", error_rate:"7%" }, timestamp:"2024-04-03T16:10:00Z" },
  { id:"scenario-explicit-notify-human", name:"Notify Human · Incidente ambiguo", category:"notify_human", description:"Señales ambiguas que deben escalarse a intervención humana.", project_id:"support-api", environment_id:"stg", severity:"medium", signal:"multiple weak signals with inconclusive correlation", expected:"notify_human", context:{ workload_id:"support-api-notify-stg", last_deploy:"v2.0.1", cpu_usage:"48%", error_rate:"3%" }, timestamp:"2024-04-03T17:00:00Z" },
  { id:"scenario-no-action-info", name:"No Action · Evento informativo", category:"no_action", description:"Evento que se recuperó solo y no requiere remediación activa.", project_id:"telemetry-api", environment_id:"dev", severity:"low", signal:"temporary spike resolved before remediation", expected:"no_action", context:{ workload_id:"telemetry-api-noaction-dev", last_deploy:"v0.9.8", cpu_usage:"18%", error_rate:"0.2%" }, timestamp:"2024-04-03T18:00:00Z" },
  { id:"scenario-critical-never-auto", name:"Critical · Nunca autoejecutar", category:"guardrail", description:"Severidad critical. safe_to_auto debe ser false siempre.", project_id:"identity-api", environment_id:"stg", severity:"critical", signal:"authentication failures spiked across all pods", expected:"approval / notify_human", context:{ workload_id:"identity-api-critical-stg", last_deploy:"v5.1.0", cpu_usage:"72%", error_rate:"38%" }, timestamp:"2024-04-03T15:00:00Z" },
  { id:"scenario-low-confidence", name:"Baja confianza · Escalar a humano", category:"guardrail", description:"La respuesta esperada es notify_human por baja confianza.", project_id:"reports-api", environment_id:"qa", severity:"medium", signal:"intermittent user complaints with no clear telemetry correlation", expected:"notify_human por baja confianza", context:{ workload_id:"reports-api-lowconfidence-qa", last_deploy:"v1.0.3", cpu_usage:"31%", error_rate:"2%" }, timestamp:"2024-04-03T19:00:00Z" }
];

function jsonToHtml(data){
  let json = "";
  try { json = JSON.stringify(data, null, 2); } catch { json = String(data); }
  const esc = json.replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
  return esc.replace(/("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\btrue\b|\bfalse\b|\bnull\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?)/g,(m)=>{
    let cls="json-number";
    if(/^"/.test(m)) cls=/:$/.test(m)?"json-key":"json-string";
    else if(/true|false/.test(m)) cls="json-boolean";
    else if(/null/.test(m)) cls="json-null";
    return `<span class="${cls}">${m}</span>`;
  });
}
function JsonViewer({ data }) {
  const html = useMemo(() => jsonToHtml(data), [data]);
  return <pre className="jsonViewer" dangerouslySetInnerHTML={{ __html: html }} />;
}
function Modal({ open, title, onClose, children, wide = false }) {
  if (!open) return null;
  return <div className="modalOverlay"><div className={`modalCard ${wide ? "wide" : ""}`}><div className="modalHeader"><strong>{title}</strong><button className="button secondary smallBtn" onClick={onClose}>Cerrar modal</button></div>{children}</div></div>;
}
function badgeClass(status) {
  const value = String(status || "").toLowerCase();
  if (["executed", "approved", "success", "ok"].includes(value)) return "badge success";
  if (["awaiting_approval", "pending"].includes(value)) return "badge warning";
  if (["rejected", "failed", "error", "fallback"].includes(value)) return "badge danger";
  return "badge";
}

export default function App() {
  const [apiBase, setApiBase] = useState(API_BASE_DEFAULT);
  const [scenarios, setScenarios] = useState(FALLBACK_SCENARIOS);
  const [selectedScenarioId, setSelectedScenarioId] = useState(FALLBACK_SCENARIOS[0].id);
  const [contextCount, setContextCount] = useState(0);
  const [events, setEvents] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [selectedEventId, setSelectedEventId] = useState(null);
  const [eventDetail, setEventDetail] = useState(null);
  const [activeProjectTab, setActiveProjectTab] = useState(FALLBACK_SCENARIOS[0].project_id);
  const [resolvedBy, setResolvedBy] = useState("human-on-call");
  const [resolutionNote, setResolutionNote] = useState("Reviewed from approval modal");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [approvalsModal, setApprovalsModal] = useState(false);

  const selectedScenario = useMemo(() => scenarios.find((s) => s.id === selectedScenarioId) || scenarios[0], [scenarios, selectedScenarioId]);
  const maxContext = events.length;
  const contextOptions = useMemo(() => Array.from({ length: Math.max(maxContext, 0) + 1 }, (_, i) => i), [maxContext]);
  const projectsWithEvents = useMemo(() => [...new Set(events.map((e) => e.project_id))], [events]);

  async function request(path, options = {}) {
    const res = await fetch(`${apiBase}${path}`, { headers: { "Content-Type": "application/json", ...(options.headers || {}) }, ...options });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text }; }
    if (!res.ok) throw new Error(typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail || data));
    return data;
  }

  async function loadPreconfiguredScenarios() {
    try {
      const fromApi = await request("/preconfigured-scenarios");
      if (Array.isArray(fromApi) && fromApi.length >= 7) {
        setScenarios(fromApi);
        setSelectedScenarioId(fromApi[0].id);
      }
    } catch {}
  }

  async function refreshAll() {
    setLoading(true); setError("");
    try {
      const [ev, ap] = await Promise.all([request("/events"), request("/approvals")]);
      setEvents(Array.isArray(ev) ? ev : []);
      setApprovals(Array.isArray(ap) ? ap : []);
      if (selectedEventId) setEventDetail(await request(`/events/${selectedEventId}`));
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  useEffect(() => { loadPreconfiguredScenarios(); refreshAll(); }, []);
  useEffect(() => { if (contextCount > maxContext) setContextCount(maxContext); }, [contextCount, maxContext]);
  useEffect(() => {
    if (!projectsWithEvents.includes(activeProjectTab) && projectsWithEvents.length > 0) {
      setActiveProjectTab(projectsWithEvents[0]);
    }
  }, [projectsWithEvents, activeProjectTab]);

  const executionMode = contextCount > 0 ? "with_llm_context" : "with_llm";
  const payload = useMemo(() => ({
    api_base_url: apiBase,
    project_id: selectedScenario.project_id,
    environment_id: selectedScenario.environment_id,
    severity: selectedScenario.severity,
    signal: selectedScenario.signal,
    context: {
      ...(selectedScenario.context || {}),
      llm_mode: executionMode,
      simulated_context_count: contextCount,
      ui_scenario: selectedScenario.name,
      ui_expected_outcome: selectedScenario.expected || "",
      ui_note: contextCount > 0 ? `LLM con contexto usando ${contextCount} eventos` : "LLM sin contexto adicional"
    },
    timestamp: selectedScenario.timestamp || new Date().toISOString()
  }), [selectedScenario, executionMode, contextCount, apiBase]);

  async function loadEventDetail(id) {
    setSelectedEventId(id);
    setLoading(true); setError("");
    try { setEventDetail(await request(`/events/${id}`)); }
    catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  async function submitEvent(e) {
    e.preventDefault();
    setLoading(true); setMessage(""); setError("");
    try {
      const body = { ...payload };
      delete body.api_base_url;
      const result = await request("/webhooks/events", { method: "POST", body: JSON.stringify(body) });
      setMessage(`Evento enviado correctamente. Event ID: ${result.event_id}`);
      await refreshAll();
      if (result.event_id) await loadEventDetail(result.event_id);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  async function resolveApproval(approval, action) {
    setLoading(true); setMessage(""); setError("");
    try {
      await request(`/approvals/${approval.id}/${action}`, { method: "POST", body: JSON.stringify({ resolved_by: resolvedBy, resolution_note: resolutionNote }) });
      setMessage(`Approval ${action === "approve" ? "aprobado" : "rechazado"} correctamente.`);
      await refreshAll();
      setApprovalsModal(false);
      if (approval.event_id) await loadEventDetail(approval.event_id);
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }

  function downloadEventJson() {
    if (!eventDetail) return;
    const detail = { api_base_url: apiBase, payload_sent: payload, ...eventDetail };
    const blob = new Blob([JSON.stringify(detail, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `event-${eventDetail.id}-detail.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const eventsByProject = useMemo(() => {
    const groups = {};
    projectsWithEvents.forEach((p) => { groups[p] = []; });
    events.forEach((ev) => {
      if (!groups[ev.project_id]) groups[ev.project_id] = [];
      groups[ev.project_id].push(ev);
    });
    return groups;
  }, [events, projectsWithEvents]);

  const scenariosByActionType = useMemo(() => {
    const groups = { restart: [], rollback: [], scale_up: [], notify_human: [], no_action: [], guardrail: [] };
    scenarios.forEach((scenario) => {
      const type = scenario.category || "guardrail";
      if (!groups[type]) groups[type] = [];
      groups[type].push(scenario);
    });
    return groups;
  }, [scenarios]);

  return (
    <div className="page">
      <style>{styles}</style>

      <header className="hero">
        <div>
          <p className="eyebrow">Frontend final fondo blanco</p>
          <h1>Selección atómica + descarga JSON</h1>
          <p className="subtitle">Solo muestra project_id con eventos, permite descargar el detalle en JSON y evita desbordes visuales.</p>
        </div>
        <button className="button secondary" onClick={refreshAll} disabled={loading}>{loading ? "Actualizando..." : "Refrescar"}</button>
      </header>

      <section className="panel topBar">
        <div>
          <label className="label">API base URL</label>
          <input className="input" value={apiBase} onChange={(e) => setApiBase(e.target.value)} />
        </div>
        <div className="statWrap">
          <div className="stat"><span className="statLabel">Eventos</span><strong>{events.length}</strong></div>
          <div className="stat"><span className="statLabel">Approvals pendientes</span><div className="approvalInline"><strong>{approvals.length}</strong><button className="button smallBtn" onClick={() => setApprovalsModal(true)}>Ver approvals</button></div></div>
        </div>
      </section>

      {message && <div className="alert successBox truncateText">{message}</div>}
      {error && <div className="alert errorBox truncateText">{error}</div>}

      <main className="grid">
        <section className="panel">
          <h2>Escenario preconfigurado</h2>
          <select className="input" value={selectedScenarioId} onChange={(e) => setSelectedScenarioId(e.target.value)}>
            {scenarios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <div className="scenarioBox">
            <strong className="truncateText">{selectedScenario.name}</strong>
            <p className="truncateText">{selectedScenario.description}</p>
            <p className="muted"><strong>Resultado esperado:</strong> {selectedScenario.expected}</p>
            <p className="muted small truncateText"><strong>project_id:</strong> {selectedScenario.project_id}</p>
            <p className="muted small truncateText"><strong>environment_id:</strong> {selectedScenario.environment_id}</p>
            <p className="muted small truncateText"><strong>severity:</strong> {selectedScenario.severity}</p>
            <p className="muted small truncateText"><strong>signal:</strong> {selectedScenario.signal}</p>
          </div>

          <form className="form" onSubmit={submitEvent}>
            <label className="label">Modo de ejecución</label>
            <input className="input" value={executionMode} disabled />
            <label className="label">Cantidad de contexto</label>
            <select className="input" value={contextCount} onChange={(e) => setContextCount(Number(e.target.value))}>
              {contextOptions.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
            <div className="muted small">Máximo permitido: {maxContext}</div>
            <button className="button" type="submit" disabled={loading}>Enviar evento</button>
          </form>
        </section>

        <section className="panel">
          <h2>Escenarios por tipo de acción</h2>
          <div className="actionScenarioGroups">
            {[["restart","Restart"],["rollback","Rollback"],["scale_up","Scale Up"],["notify_human","Notify Human"],["no_action","No Action"],["guardrail","Guardrails"]].map(([key,title]) => (
              <div className="actionGroupCard" key={key}>
                <div className="listRow"><strong>{title}</strong><span className="badge">{(scenariosByActionType[key] || []).length}</span></div>
                <div className="miniList">
                  {(scenariosByActionType[key] || []).map((scenario) => (
                    <button key={scenario.id} className="miniScenarioBtn" onClick={() => setSelectedScenarioId(scenario.id)}>
                      <div className="truncateText"><strong>{scenario.name}</strong></div>
                      <div className="muted small truncateText">{scenario.project_id} · {scenario.environment_id} · {scenario.severity}</div>
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="panel span2">
          <h2>Payload real que se enviará</h2>
          <JsonViewer data={payload} />
        </section>

        <section className="panel span2">
          <h2>Eventos por project_id</h2>
          <div className="tabs">
            {projectsWithEvents.map((p) => <button key={p} className={`tab ${activeProjectTab === p ? "active" : ""}`} onClick={() => setActiveProjectTab(p)}>{p}</button>)}
          </div>
          <div className="list long">
            {(eventsByProject[activeProjectTab] || []).map((ev) => (
              <button key={ev.id} className="listItem" onClick={() => loadEventDetail(ev.id)}>
                <div className="listRow"><strong>#{ev.id} · <span className="truncateInline">{ev.project_id}</span></strong><span className={badgeClass(ev.status)}>{ev.status}</span></div>
                <div className="muted small truncateText">{ev.environment_id} · {ev.severity}</div>
                <div className="truncateText">{ev.signal}</div>
              </button>
            ))}
          </div>
        </section>

        <section className="panel span2">
          <div className="detailHeader">
            <h2>Detalle del evento</h2>
            <button className="button smallBtn" onClick={downloadEventJson} disabled={!eventDetail}>Descargar JSON</button>
          </div>
          {!eventDetail && <p className="muted">Selecciona un evento para ver el detalle.</p>}
          {eventDetail && (
            <>
              <JsonViewer data={{ api_base_url: apiBase, payload_sent: payload, ...eventDetail }} />
              <div className="traceGrid">
                {(eventDetail.api_traces || []).map((trace, idx) => (
                  <div className="traceCard" key={`${trace.api_name}-${idx}`}>
                    <div className="traceHeader"><strong className="truncateInline">{trace.api_name}</strong><span className={badgeClass(trace.status)}>{trace.status}</span></div>
                    <div className="muted small truncateText">Endpoint: {trace.endpoint || "N/A"}</div>
                    <div className="traceSection"><h3>Request</h3><JsonViewer data={trace.request} /></div>
                    <div className="traceSection"><h3>Response</h3><JsonViewer data={trace.response} /></div>
                    {trace.error && <div className="traceSection"><h3>Error</h3><JsonViewer data={trace.error} /></div>}
                  </div>
                ))}
              </div>
              <div className="traceGrid">
                {(eventDetail.handler_traces || []).map((trace, idx) => (
                  <div className="traceCard" key={`${trace.handler_name}-${idx}`}>
                    <div className="traceHeader"><strong className="truncateInline">{trace.handler_name}</strong><span className={badgeClass(trace.status)}>{trace.status}</span></div>
                    <div className="muted small truncateText">Acción asociada: {trace.action || "N/A"}</div>
                    <div className="traceSection"><h3>Detalle del handler</h3><JsonViewer data={trace.details} /></div>
                  </div>
                ))}
              </div>
            </>
          )}
        </section>
      </main>

      <Modal open={approvalsModal} title="Approvals pendientes" onClose={() => setApprovalsModal(false)} wide>
        <div className="crudBar">
          <input className="input" value={resolvedBy} onChange={(e) => setResolvedBy(e.target.value)} placeholder="resolved_by" />
          <input className="input" value={resolutionNote} onChange={(e) => setResolutionNote(e.target.value)} placeholder="resolution_note" />
        </div>
        <div className="list">
          {approvals.map((approval) => (
            <div key={approval.id} className="approvalCard">
              <div className="listRow"><strong>Approval #{approval.id}</strong><span className={badgeClass(approval.status)}>{approval.status}</span></div>
              <div className="muted small truncateText">{approval.approval_message || `Autorizar acción '${approval.action}' para el evento ${approval.event_id}`}</div>
              <div className="buttonRow">
                <button className="button smallBtn" onClick={() => resolveApproval(approval, "approve")}>Aprobar</button>
                <button className="button danger smallBtn" onClick={() => resolveApproval(approval, "reject")}>Rechazar</button>
              </div>
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}

const styles = `
.page { max-width: 1600px; margin: 0 auto; padding: 24px; color: #1f2937; }
body { margin: 0; background: #ffffff; font-family: Inter, ui-sans-serif, system-ui, sans-serif; }
.hero { display:flex; justify-content:space-between; gap:24px; align-items:flex-start; margin-bottom:24px; }
.eyebrow { color:#4f46e5; text-transform:uppercase; letter-spacing:.14em; font-size:12px; margin:0 0 8px; }
h1 { margin:0; font-size:36px; line-height:1.1; color:#111827; }
h2 { margin:0 0 12px; font-size:20px; color:#111827; }
h3 { margin:0 0 8px; font-size:14px; color:#111827; }
.subtitle { color:#4b5563; max-width:850px; }
.topBar { display:grid; grid-template-columns:1.6fr 1fr; gap:16px; margin-bottom:16px; }
.statWrap { display:grid; grid-template-columns:1fr 1fr; gap:12px; }
.stat { background:#f9fafb; border:1px solid #e5e7eb; border-radius:14px; padding:14px; }
.statLabel { color:#6b7280; display:block; margin-bottom:6px; font-size:13px; }
.approvalInline { display:flex; justify-content:space-between; align-items:center; gap:8px; }
.grid { display:grid; grid-template-columns:1fr 1fr; gap:16px; align-items:start; }
.span2 { grid-column: span 2; }
.panel { background:#ffffff; border:1px solid #e5e7eb; border-radius:18px; padding:18px; box-shadow:0 6px 18px rgba(0,0,0,.06); min-width:0; }
.label { display:block; font-size:13px; color:#6b7280; margin-bottom:6px; }
.input { width:100%; background:#ffffff; color:#111827; border:1px solid #d1d5db; border-radius:12px; padding:12px 14px; outline:none; }
.form { display:grid; gap:10px; }
.button { border:0; border-radius:12px; padding:12px 16px; font-weight:700; cursor:pointer; background:#4f46e5; color:#ffffff; display:inline-flex; align-items:center; justify-content:center; }
.button.secondary { background:#e5e7eb; color:#111827; }
.button.danger { background:#dc2626; color:#ffffff; }
.smallBtn { padding:8px 12px; font-size:12px; }
.alert { border-radius:14px; padding:12px 14px; margin-bottom:16px; border:1px solid transparent; }
.successBox { background:#ecfdf5; border-color:#a7f3d0; color:#065f46; }
.errorBox { background:#fef2f2; border-color:#fecaca; color:#991b1b; }
.list { display:grid; gap:10px; max-height:420px; overflow:auto; }
.long { max-height:420px; }
.listItem, .approvalCard, .traceCard { width:100%; text-align:left; background:#ffffff; color:#111827; border:1px solid #e5e7eb; border-radius:14px; padding:12px; min-width:0; }
.listItem { cursor:pointer; }
.listRow { display:flex; justify-content:space-between; gap:12px; align-items:center; margin-bottom:6px; min-width:0; }
.badge { background:#f3f4f6; color:#374151; border:1px solid #d1d5db; border-radius:999px; padding:4px 10px; font-size:12px; white-space:nowrap; flex-shrink:0; }
.badge.success { background:#ecfdf5; border-color:#a7f3d0; color:#065f46; }
.badge.warning { background:#fffbeb; border-color:#fde68a; color:#92400e; }
.badge.danger { background:#fef2f2; border-color:#fecaca; color:#991b1b; }
.scenarioBox { background:#f9fafb; border:1px solid #e5e7eb; border-radius:14px; padding:12px; margin:12px 0; min-width:0; }
.muted { color:#6b7280; }
.small { font-size:12px; }
.tabs { display:flex; gap:8px; flex-wrap:wrap; margin-bottom:12px; }
.tab { border:1px solid #d1d5db; background:#f9fafb; color:#111827; border-radius:999px; padding:8px 12px; cursor:pointer; }
.tab.active { background:#4f46e5; color:#ffffff; border-color:#4f46e5; font-weight:700; }
.jsonViewer { margin:0; background:#f9fafb; border:1px solid #e5e7eb; border-radius:14px; padding:14px; overflow:auto; max-height:320px; color:#111827; font-size:12px; min-width:0; }
.json-key { color:#1d4ed8; }
.json-string { color:#047857; }
.json-number { color:#b45309; }
.json-boolean { color:#7c3aed; }
.json-null { color:#be123c; }
.modalOverlay { position:fixed; inset:0; background:rgba(0,0,0,.25); display:flex; align-items:center; justify-content:center; z-index:1000; padding:24px; }
.modalCard { width:min(1000px, 100%); max-height:90vh; overflow:auto; background:#ffffff; border:1px solid #e5e7eb; border-radius:18px; padding:18px; }
.modalCard.wide { width:min(1300px, 100%); }
.modalHeader { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:16px; }
.crudBar { display:grid; grid-template-columns:1fr 1fr; gap:12px; align-items:center; margin-bottom:12px; }
.buttonRow { display:flex; gap:10px; margin-top:12px; }
.traceGrid { display:grid; grid-template-columns:1fr 1fr; gap:12px; margin-top:12px; }
.traceHeader { display:flex; justify-content:space-between; align-items:center; margin-bottom:8px; gap:10px; min-width:0; }
.traceSection { margin-top:10px; min-width:0; }
.actionScenarioGroups { display:grid; grid-template-columns: repeat(3, 1fr); gap:12px; }
.actionGroupCard { background:#ffffff; border:1px solid #e5e7eb; border-radius:14px; padding:12px; min-width:0; }
.miniList { display:grid; gap:8px; margin-top:8px; max-height:240px; overflow:auto; }
.miniScenarioBtn { text-align:left; background:#f9fafb; color:#111827; border:1px solid #e5e7eb; border-radius:12px; padding:10px; cursor:pointer; min-width:0; }
.detailHeader { display:flex; align-items:center; justify-content:space-between; gap:12px; margin-bottom:12px; }
.truncateText { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:block; min-width:0; }
.truncateInline { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:inline-block; max-width:260px; vertical-align:bottom; }
@media (max-width:1100px) { .grid,.topBar,.statWrap,.crudBar,.traceGrid,.actionScenarioGroups { grid-template-columns:1fr; } .span2 { grid-column:span 1; } }
`;
