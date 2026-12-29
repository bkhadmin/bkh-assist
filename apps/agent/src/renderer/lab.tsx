import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { DrugLabItem, RduHit } from "@bkh/shared";
import type { AlertOpportunity, LabView, Panel, RefillCommand, RefillContactCommand, RefillListResult, RefillResult } from "../shared/alert-state";
import { daysAgo, thaiDate } from "./dates";
import { labChange, labNumber } from "./lab-value";
import { baht, priceSum } from "./money";
import { Refill } from "./refill";
import { RefillDueList } from "./refill-list";
import { RefillNoticePanel } from "./refill-notice";
import "./lab.css";

declare global {
  interface Window {
    bkhLab: { onView(cb: (v: LabView) => void): void; close(): void; ack(): void; setServicePoint(code: string): void; setServerUrl(url: string): void; refill(cmd: RefillCommand | null): Promise<RefillResult>; refillList(cmd: RefillContactCommand | null): Promise<RefillListResult>; };
  }
}

const Msg = ({ children }: { children: ReactNode }) => <p className="msg">{children}</p>;
const ERROR = "ดึงข้อมูลไม่ได้ (เชื่อมต่อ server ไม่ได้)";

/** The latest save check, large: every missing field with its severity. */
function Save({ save: c }: { save: LabView["save"] }) {
  if (!c) return <Msg>ยังไม่ได้ตรวจการบันทึกของคนไข้นี้ (กดบันทึกใน HOSxP แล้วผลจะขึ้นที่แถบด้านบน)</Msg>;
  if (c.kind === "checking") return <Msg>กำลังตรวจการบันทึก…</Msg>;
  if (c.kind === "error") return <Msg>ตรวจการบันทึกไม่ได้: {c.message}</Msg>;
  if (c.kind === "ambiguous") return <Msg>คนไข้มี {c.count} visit ที่อาจเป็นการบันทึกครั้งนี้ ตรวจอัตโนมัติไม่ได้ กรุณาตรวจใน HOSxP</Msg>;
  if (c.kind === "ok")
    return (
      <p className="summary green big">
        <span className="dot">✓</span>บันทึกครบถ้วน · {c.module} · {c.at} น.
      </p>
    );
  const errors = c.items.filter((i) => i.severity === "error").length;
  return (
    <>
      <p className={`summary ${errors ? "red" : "amber"} big`}>
        <span className="dot">!</span>
        {errors ? "ข้อมูลยังไม่ครบ" : "ควรบันทึกเพิ่ม"} {c.items.length} รายการ · {c.module} · บันทึกเมื่อ {c.at} น.
      </p>
      <ul className="opps missing">
        {c.items.map((i, k) => (
          <li key={k}>
            <span className={`sev ${i.severity}`} aria-hidden="true" />
            <span className="label">{i.label}</span>
            <span className={`tag ${i.severity}`}>{i.severity === "error" ? "จำเป็น" : "ควรมี"}</span>
          </li>
        ))}
      </ul>
    </>
  );
}

/** RLU dropdown (anchored under the top bar badge): every item with its light; a row expands to its last 3 results. */
function Rlu({ v }: { v: LabView }) {
  const [open, setOpen] = useState<string[]>(() => (v.demoExpand ? [v.demoExpand] : []));
  const r = v.rlu;
  const toggle = (code: string) => setOpen((o) => (o.includes(code) ? o.filter((c) => c !== code) : [...o, code]));
  return (
    <>
      {r.state === "loading" ? (
        <Msg>กำลังตรวจ…</Msg>
      ) : r.state === "error" ? (
        <Msg>{ERROR}</Msg>
      ) : r.items.length === 0 ? (
        <Msg>ยังไม่มีรายการ RLU (admin เพิ่มได้ที่หน้า admin)</Msg>
      ) : (
        <ul className="rlu">
          {r.items.map((it) => {
            const tone = it.warn ? "red" : it.results.length ? "green" : "none";
            const isOpen = open.includes(it.code);
            return (
              <li key={it.code} className={tone}>
                <button className="rlu-row" aria-expanded={isOpen} onClick={() => toggle(it.code)}>
                  <span className="dot" />
                  <span className="rlu-text">
                    <b>{it.label}</b>
                    {it.warn && it.message && <small>{it.message}</small>}
                    {!it.warn && !it.results.length && <small className="muted">ไม่มีผลตรวจ</small>}
                  </span>
                  <svg className="chev" width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d={isOpen ? "M2.5 7.5 6 4l3.5 3.5" : "M2.5 4.5 6 8l3.5-3.5"} />
                  </svg>
                </button>
                {isOpen &&
                  (it.results.length === 0 ? (
                    <p className="rlu-none">ยังไม่เคยตรวจ</p>
                  ) : (
                    <table className="rlu-results">
                      <tbody>
                        {it.results.map((x, i) => (
                          <tr key={i}>
                            <td>
                              {thaiDate(x.date)}
                              {x.name !== it.label && <span className="lab-name">{x.name}</span>}
                            </td>
                            <td className="muted">{daysAgo(x.date)} วัน</td>
                            <td className="num value">{x.value}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

/** Which panel lists an item: "PPFS" (PP and the rest), "PPB" or "OFC". */
const panelOf = (o: AlertOpportunity): Panel => (o.category === "OFC" ? "ofc" : o.category === "PPB" ? "ppb" : "opps");
/** Matched items of a panel. */
const panelItems = (opps: LabView["opps"], panel: Panel) => (opps.state === "ok" ? opps.items.filter((o) => panelOf(o) === panel) : []);

/** ["เข้าเกณฑ์: อายุ 62 ปี", "ทำล่าสุด: 5 พ.ย. 69 (120 วันก่อน)", "ต้องทำภายใน: 30 ก.ย. 70"]; empty when the server sent no detail. */
function oppDetail(o: AlertOpportunity): string[] {
  const d = o.detail;
  const parts: string[] = [];
  if (!d) return parts;
  if (d.basis) parts.push(`เข้าเกณฑ์: ${d.basis}`);
  if (d.lastDone !== undefined) parts.push(`ทำล่าสุด: ${d.lastDone ? `${thaiDate(d.lastDone)} (${daysAgo(d.lastDone)} วันก่อน)` : "ไม่เคย"}`);
  if (d.due) parts.push(/^\d{4}-\d{2}-\d{2}$/.test(d.due) ? `ต้องทำภายใน: ${thaiDate(d.due)}` : `ต้องทำ${d.due}`);
  return parts;
}

function Opps({ opps, panel }: { opps: LabView["opps"]; panel: Panel }) {
  if (opps.state === "loading") return <Msg>กำลังตรวจ…</Msg>;
  if (opps.state === "error") return <Msg>{ERROR}</Msg>;
  const items = panelItems(opps, panel);
  // PPFS lists every item set for this machine: the matched ones highlighted on top, the rest dimmed below
  const matched = new Set(items.map((o) => o.code));
  const rest = panel === "opps" ? (opps.all ?? []).filter((o) => panelOf(o) === panel && !matched.has(o.code)) : [];
  if (items.length === 0 && rest.length === 0)
    return (
      <Msg>
        {panel === "ofc"
          ? "ยังไม่มีรายการ OFC ที่เข้าเกณฑ์ (admin เพิ่ม/เปิดรายการหมวด OFC และเปิดตัวเลือกเสริมของ module ได้ที่หน้า admin)"
          : panel === "ppb"
            ? "บันทึกผลงาน PPB ครบแล้วในปีงบนี้"
            : "visit ล่าสุดของคนไข้นี้ไม่เข้าเกณฑ์รายการที่เปิดไว้"}
      </Msg>
    );
  return (
    <ul className="opps">
      {items.length === 0 && <li className="none-hit">visit ล่าสุดของคนไข้นี้ไม่เข้าเกณฑ์รายการใด</li>}
      {items.map((o, i) => (
        <li key={i} className={panel === "opps" ? "hit" : undefined}>
          <span className="cat">{o.category}</span>
          <span className="label">
            {o.label}
            {oppDetail(o).length > 0 && (
              <small className="detail">
                {oppDetail(o).map((p) => (
                  <span key={p}>{p}</span>
                ))}
              </small>
            )}
          </span>
          {panel === "ppb" ? null : o.price != null ? <span className="price">{baht(o.price)}</span> : <span className="price none" title="ยังไม่ได้ตั้งราคา (icode หรือราคาเหมาจ่าย) ในหน้า admin">–</span>}
        </li>
      ))}
      {rest.map((o) => (
        <li key={o.code} className="off" title="visit ล่าสุดไม่เข้าเกณฑ์รายการนี้">
          <span className="cat">{o.category}</span>
          <span className="label">
            {o.label}
            <small className="detail">
              <span>ไม่เข้าเกณฑ์</span>
            </small>
          </span>
          {o.price != null ? <span className="price">{baht(o.price)}</span> : <span className="price none">–</span>}
        </li>
      ))}
    </ul>
  );
}

/** "Amoxicillin 500 mg · 20 แคปซูล · รับประทานครั้งละ 1 แคปซูล …" */
const drugLine = (d: RduHit["drugs"][number]) =>
  [[d.name, d.strength].filter(Boolean).join(" "), d.qty != null ? [d.qty, d.units].filter((x) => x != null).join(" ") : null, d.howto].filter(Boolean).join(" · ");

/** RDU rules the latest visit hits: each rule, its criterion, and the drugs (or diagnoses) behind it. */
function Rdu({ rdu }: { rdu: LabView["rdu"] }) {
  if (rdu.state === "loading") return <Msg>กำลังตรวจ…</Msg>;
  if (rdu.state === "error") return <Msg>{ERROR}</Msg>;
  if (rdu.hits.length === 0) return <Msg>visit ล่าสุดของคนไข้นี้ไม่เข้าเกณฑ์ RDU</Msg>;
  return (
    <ul className="opps">
      {rdu.hits.map((h) => (
        <li key={h.code}>
          <span className="cat amber">RDU</span>
          <span className="label">
            {h.label}
            <small className="detail">
              <span className="wrap">{h.criteria}</span>
            </small>
            <ul className="rdu-drugs">
              {h.drugs.map((d, i) => (
                <li key={i}>
                  {drugLine(d)}
                  {d.pending && <span className="pending">ยังไม่บันทึก</span>}
                </li>
              ))}
              {h.dx.length > 0 && <li>วินิจฉัย {h.dx.join(", ")}</li>}
            </ul>
          </span>
        </li>
      ))}
    </ul>
  );
}

/** One lab's trend: results oldest -> newest left to right, each point labelled; "<5"/">90" plotted hollow at the number. */
function LabTrend({ lab }: { lab: DrugLabItem["labs"][number] }) {
  const unit = lab.unit ? ` ${lab.unit}` : "";
  // results are newest first: the previous one is the next in the list
  const change = (i: number) => labChange(lab.results[i].value, lab.results[i + 1]?.value);
  const pts = lab.results.flatMap((r, i) => {
    const n = labNumber(r.value);
    return n ? [{ ...r, ...n, change: change(i) }] : [];
  }).reverse();
  // shortcut: evenly spaced by order, not by date (labels never collide); a time axis if gaps start to matter
  const STEP = 96, TOP = 24, PLOT = 60, H = TOP + PLOT + 46;
  const nums = pts.map((p) => p.num);
  const [lo, hi] = nums.length && Math.min(...nums) !== Math.max(...nums) ? [Math.min(...nums), Math.max(...nums)] : [nums[0] - 1, nums[0] + 1];
  const x = (i: number) => 12 + STEP / 2 + i * STEP;
  const y = (n: number) => TOP + ((hi - n) / (hi - lo)) * PLOT;
  return (
    <div className="druglab-lab">
      <h3>
        {lab.name}
        {lab.unit && <small> ({lab.unit})</small>}
      </h3>
      {lab.results.length === 0 ? (
        <p className="rlu-none">ยังไม่เคยตรวจ</p>
      ) : (
        <div className="druglab-row">
          {pts.length > 0 && (
            <svg className="trend" width={pts.length * STEP + 24} height={H} role="img" aria-label={`กราฟ ${lab.name}: ${pts.map((p) => `${thaiDate(p.date)} ${p.value}`).join(", ")}`}>
              <line className="axis" x1={0} x2={pts.length * STEP + 24} y1={TOP + PLOT + 8} y2={TOP + PLOT + 8} />
              {pts.length > 1 && <polyline className="line" points={pts.map((p, i) => `${x(i)},${y(p.num)}`).join(" ")} />}
              {pts.map((p, i) => (
                <g key={i}>
                  <title>{`${thaiDate(p.date)}: ${p.value}${unit}`}</title>
                  <circle className={p.bound ? "pt bound" : "pt"} cx={x(i)} cy={y(p.num)} r={4.5} />
                  <text className="val" x={x(i)} y={y(p.num) - 10} textAnchor="middle">{p.value}</text>
                  {p.change && <text className="chg" x={x(i)} y={H - 20} textAnchor="middle">{p.change}</text>}
                  <text className="date" x={x(i)} y={H - 4} textAnchor="middle">{thaiDate(p.date)}</text>
                </g>
              ))}
            </svg>
          )}
          <table className="rlu-results druglab-results">
            <thead>
              <tr>
                <th scope="col">วันที่</th>
                <th scope="col">ตรวจมาแล้ว</th>
                <th scope="col" className="num">ค่า LAB</th>
                <th scope="col" className="num" title="เทียบกับครั้งก่อน">% +/−</th>
              </tr>
            </thead>
            <tbody>
              {lab.results.map((r, i) => (
                <tr key={i}>
                  <td>{thaiDate(r.date)}</td>
                  <td className="muted">{daysAgo(r.date)} วัน</td>
                  <td className="num">
                    <span className="value">{r.value}</span>
                    {labNumber(r.value) ? unit && <span className="muted">{unit}</span> : <small className="muted"> ไม่อยู่ในกราฟ</small>}
                  </td>
                  <td className="num muted" title="เทียบกับครั้งก่อน">{change(i) ?? ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pts.some((p) => p.bound) && <p className="druglab-note">จุดกลวง = ค่าเกินช่วงที่วัดได้ (เช่น &gt;90) วางไว้ที่ตัวเลขนั้น</p>}
    </div>
  );
}

/** Drugs of the latest visit (or in HOSxP's drug box) whose labs must be checked: the matched drugs, then each lab's trend. */
function DrugLab({ drugLab: d }: { drugLab: LabView["drugLab"] }) {
  if (!d || d.state === "loading") return <Msg>กำลังตรวจ…</Msg>;
  if (d.state === "error") return <Msg>{ERROR}</Msg>;
  if (d.items.length === 0) return <Msg>visit ล่าสุดของคนไข้นี้ไม่มียาที่ต้องดูผลแล็บ</Msg>;
  return (
    <ul className="druglab">
      {d.items.map((it) => (
        <li key={it.id}>
          <p className="druglab-drugs">
            <span className="cat">{it.drug}</span>
            {it.matched.map((m, i) => (
              <span key={i} className="druglab-drug">
                {m.name}
                {m.pending && <span className="pending">ยังไม่บันทึก</span>}
                {m.lastDate && <span className="pending">จากประวัติ ได้ยาล่าสุด {thaiDate(m.lastDate)}</span>}
              </span>
            ))}
          </p>
          {it.labs.map((l) => (
            <LabTrend key={l.code} lab={l} />
          ))}
        </li>
      ))}
    </ul>
  );
}

const CloseX = () => (
  <button className="close" title="ปิด (Esc)" aria-label="ปิด" onClick={() => window.bkhLab.close()}>
    <svg width="14" height="14" viewBox="0 0 14 14" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <path d="M3.5 3.5l7 7M10.5 3.5l-7 7" />
    </svg>
  </button>
);

/** Warning popup (any module): amber card, its lines ("•" = an item's headline, the rest muted detail), "รับทราบ". */
/** Model 3 drugs with a quantity box each. Nothing is saved or sent yet: the A-MED API is not out. */
function Model3({ authen: a }: { authen: LabView["authen"] }) {
  const [qty, setQty] = useState<Record<string, string>>({});
  if (a.state === "loading") return <Msg>กำลังโหลด…</Msg>;
  if (a.state === "error") return <Msg>{ERROR}</Msg>;
  const m = a.model3;
  if (!m) return <Msg>คนไข้นี้ไม่มี visit ที่เป็น Model 3</Msg>;
  if (!m.items.length) return <Msg>visit Model 3 วันที่ {thaiDate(m.date)} ไม่มียาที่สั่งจำนวน 0</Msg>;
  const filled = m.items.filter((d) => Number(qty[d.id]) > 0).length;
  return (
    <div className="refill">
      <h2>{m.latest ? "visit ล่าสุด" : "visit Model 3 ล่าสุด"} วันที่ {thaiDate(m.date)}{!m.latest && " (ไม่ใช่ visit ล่าสุด)"}</h2>
      <table className="refill-table">
        <thead>
          <tr>
            <th scope="col">ยา</th>
            <th scope="col">วิธีใช้</th>
            <th scope="col" className="num">จำนวน</th>
          </tr>
        </thead>
        <tbody>
          {m.items.map((d) => (
            <tr key={d.id}>
              <td>{d.name}</td>
              <td>{d.howto ?? <span className="muted">–</span>}</td>
              <td className="num">
                <input
                  type="number" min="1" step="1" value={qty[d.id] ?? ""}
                  aria-label={`${d.name} จำนวน`}
                  onChange={(e) => setQty({ ...qty, [d.id]: e.target.value })}
                />
                <small>{d.units ?? ""}</small>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="actions">
        <span className="muted">กรอกแล้ว {filled}/{m.items.length} รายการ</span>
        <button className="primary" disabled title="รอ API A-MED จาก สปสช.">
          ส่งไปร้านยา (รอ API)
        </button>
      </div>
    </div>
  );
}

function Warn({ w }: { w: LabView["warning"] }) {
  return (
    <section className="card warn-card" role="alertdialog" aria-labelledby="lab-title">
      <header className="head" title="ลากเพื่อย้าย">
        <div>
          <h1 id="lab-title">
            <span className="warn-mark" aria-hidden="true">!</span>
            {w?.title}
          </h1>
          {w?.hn && <p className="sub">HN {w.hn}</p>}
        </div>
        <CloseX />
      </header>
      <div className="body warn-lines">
        {w?.lines.map((l, i) => (
          <p key={i} className={l.startsWith("•") ? "warn-item" : "warn-detail"}>
            {l}
          </p>
        ))}
      </div>
      <div className="actions save-ack">
        <button className="primary" onClick={() => window.bkhLab.ack()}>
          รับทราบ
        </button>
      </div>
    </section>
  );
}

/** NHSO Authen of the latest visit: code + time, or a red "not authenticated" notice. */
function Authen({ authen: a }: { authen: LabView["authen"] }) {
  if (a.state === "loading") return <Msg>กำลังตรวจ…</Msg>;
  if (a.state === "error") return <Msg>{ERROR}</Msg>;
  if (!a.visitAt) return <Msg>ไม่พบ visit ของคนไข้นี้</Msg>;
  const at = (s: string) => {
    const [d, t] = s.split(" ");
    return `${thaiDate(d)} เวลา ${t} น.`;
  };
  const c = a.close;
  const facts = (
    <dl className="facts">
      <dt>visit</dt>
      <dd>{at(a.visitAt)}</dd>
      <dt>สิทธิ</dt>
      <dd>{a.hipdata ?? "-"}</dd>
      {c?.code && (
        <>
          <dt>เลขปิดสิทธิ</dt>
          <dd className="code">{c.code}</dd>
        </>
      )}
      {c?.closedAt && (
        <>
          <dt>ปิดสิทธิเมื่อ</dt>
          <dd>{at(c.closedAt)}</dd>
        </>
      )}
      {c?.cancelledAt && (
        <>
          <dt>ยกเลิกเมื่อ</dt>
          <dd>{at(c.cancelledAt)}</dd>
        </>
      )}
      {c?.total != null && (
        <>
          <dt>ค่าใช้จ่าย</dt>
          <dd>
            {baht(c.total)}
            <span className="note">
              เบิก สปสช. {baht(c.privilege ?? 0)} · ผู้ป่วยจ่าย {baht(c.paid ?? 0)}
            </span>
          </dd>
        </>
      )}
    </dl>
  );
  const [tone, text] =
    c?.status === "closed" ? ["green", "ปิดสิทธิ สปสช. แล้ว"]
    : c?.status === "cancelled" ? ["amber", "ยกเลิกการปิดสิทธิแล้ว ยังไม่ได้ปิดใหม่"]
    : a.hipdata === "UCS" ? ["red", "คนไข้รายนี้ยังไม่ได้ปิดสิทธิ"]
    : ["", `ยังไม่ได้ปิดสิทธิ (สิทธิ ${a.hipdata ?? "-"} ปกติไม่ต้องปิดสิทธิ สปสช.)`];
  return (
    <>
      <p className={`summary ${tone}`}>
        <span className="dot" />
        {text}
      </p>
      {facts}
    </>
  );
}

/** "ตั้งค่าจุดบริการ": pick the module (service point) this machine checks. */
/** Server address: shown even when the current server cannot be reached, so a moved server can be fixed here. */
function ServerForm({ server }: { server: NonNullable<LabView["server"]> }) {
  const [text, setText] = useState(server.url);
  const busy = server.state === "testing";
  return (
    <form
      className="points server"
      onSubmit={(e) => {
        e.preventDefault();
        window.bkhLab.setServerUrl(text);
      }}
    >
      <fieldset disabled={busy}>
        <legend>ที่อยู่ server</legend>
        <div className="server-row">
          <input type="text" value={text} onChange={(e) => setText(e.target.value)} placeholder="http://10.10.10.159:85" aria-label="ที่อยู่ server" spellCheck={false} />
          <button type="submit" className="primary" disabled={busy || !text.trim() || text.trim() === server.url}>
            {busy ? "กำลังทดสอบ…" : "ทดสอบและบันทึก"}
          </button>
        </div>
        {server.state === "error" && <span className="bad" role="alert">{server.message}</span>}
        {server.state === "saved" && <span className="ok">เชื่อมต่อได้ บันทึกแล้ว ใช้ server นี้ทันที</span>}
      </fieldset>
    </form>
  );
}

function Settings({ settings: st }: { settings: LabView["settings"] }) {
  const [choice, setChoice] = useState<string | null>(null);
  if (st.state === "loading") return <Msg>กำลังโหลด…</Msg>;
  if (st.state === "error") return <Msg>{st.message}</Msg>;
  if (st.modules.length === 0) return <Msg>admin ยังไม่ได้เปิด module ใด</Msg>;
  const current = st.selected[0] ?? null;
  const picked = choice ?? current;
  return (
    <form
      className="points"
      onSubmit={(e) => {
        e.preventDefault();
        if (picked && picked !== current) window.bkhLab.setServicePoint(picked);
      }}
    >
      <fieldset disabled={st.saving}>
        <legend>จุดบริการของเครื่องนี้</legend>
        {st.modules.map((m) => (
          <label key={m.code} className={`point ${picked === m.code ? "picked" : ""}`}>
            <input type="radio" name="point" value={m.code} checked={picked === m.code} onChange={() => setChoice(m.code)} />
            <span>
              <b>{m.label}</b>
              {m.code === current && <span className="latest">ใช้อยู่</span>}
              {m.description && <small>{m.description}</small>}
            </span>
          </label>
        ))}
      </fieldset>
      <div className="actions">
        {st.saved && picked === current && <span className="ok">บันทึกแล้ว ใช้ตรวจตั้งแต่การบันทึกครั้งถัดไป</span>}
        <button type="submit" className="primary" disabled={st.saving || !picked || picked === current}>
          {st.saving ? "กำลังบันทึก…" : "บันทึก"}
        </button>
      </div>
    </form>
  );
}

const PANELS: Record<Exclude<LabView["panel"], "warn">, { title: string; foot: string }> = {
  rlu: { title: "RLU · การใช้ LAB อย่างสมเหตุผล", foot: "เตือนเมื่อตรวจไปแล้วภายในรอบตามแนวทาง RLU (กรมวิทยาศาสตร์การแพทย์) · ไม่ควรสั่งซ้ำ · กดที่รายการเพื่อดูผล 3 ครั้งล่าสุด" },
  rdu: { title: "RDU · การใช้ยาอย่างสมเหตุผล", foot: "ประเมินจาก visit ล่าสุด ตามตัวชี้วัด Service Plan สาขา RDU รายครั้ง" },
  save: { title: "ผลตรวจการบันทึก", foot: "กรอกเพิ่มใน HOSxP แล้วกดบันทึกอีกครั้ง ผลจะอัปเดตที่แถบด้านบน" },
  ofc: { title: "สิทธิกรมบัญชีกลาง (OFC) · ควรให้บริการเพิ่ม", foot: "สิทธิ OFC เบิกตามรายการบริการ · รายการแก้ได้ที่หน้า admin › โอกาสเพิ่มรายได้ หมวด OFC" },
  settings: { title: "ตั้งค่าจุดบริการ", foot: "ที่อยู่ server ทดสอบก่อนบันทึก · เลือก module ที่เครื่องนี้ใช้ตรวจการบันทึก (รายการจาก module ที่ admin เปิดไว้)" },
  authen: { title: "ปิดสิทธิ · สปสช.", foot: "ดูจาก visit ล่าสุดของคนไข้ (การปิดสิทธิใน HOSxP: nhso_confirm_privilege)" },
  opps: { title: "PPFS · บริการ PP ที่ให้ได้", foot: "รายการที่เข้าเกณฑ์อยู่ด้านบน (สีเขียว) รายการอื่นที่ตั้งไว้แสดงเป็นสีจาง · ประเมินจาก visit ล่าสุด ตามรายการที่ admin เปิดไว้ใน module ของเครื่องนี้" },
  refill: { title: "Refill · แบ่งจ่ายยาเป็นงวด", foot: "วันนัดเลี่ยงวันหยุดใน HOSxP และใช้วันออกคลินิกจากประวัตินัด 180 วัน · งวดสุดท้ายได้ยาที่เหลือทั้งหมด · ระบบไม่แก้รายการยาใน HOSxP" },
  refillNotice: { title: "Refill · ยาที่ยังจ่ายไม่ครบ", foot: "ดูอย่างเดียว · ห้องยาเป็นผู้บันทึกการจ่าย · มีข้อสงสัยให้สอบถามห้องยา" },
  refillList: { title: "นัด refill ที่ต้องติดตาม", foot: "นัดที่ถึงกำหนดตามจำนวนวันที่ admin ตั้งไว้ ที่เลยกำหนดแล้ว และแผนก่อนวันนี้ที่ยังไม่ได้ลงนัด · แสดงเฉพาะ HN" },
  drugLab: { title: "ยา · แล็บที่ต้องดูผล", foot: "ยาจาก visit ล่าสุด ช่องสั่งยาใน HOSxP หรือประวัติการได้ยาตามที่ admin ตั้งไว้ · ผลแล็บล่าสุดตามจำนวนที่ admin ตั้งไว้ · กราฟเรียงจากเก่า (ซ้าย) ไปใหม่ (ขวา)" },
  model3: { title: "Model 3 · ยาที่รับที่ร้านยา", foot: "ยาที่สั่งจำนวน 0 ใน visit ที่มีรายการ model 3 · จำนวนที่กรอกยังไม่ถูกบันทึกหรือส่งไปไหน (รอ API A-MED จาก สปสช.)" },
  ppb: { title: "PPB · ผลงานพื้นฐานที่ยังไม่ได้บันทึกปีงบนี้", foot: "บริการพื้นฐานที่ต้องบันทึกปีละครั้ง (นับเป็นผลงาน PPB) · ประเมินจากปีงบประมาณปัจจุบัน" },
};

function Lab() {
  const [v, setV] = useState<LabView | null>(null);
  useEffect(() => {
    window.bkhLab.onView(setV);
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && window.bkhLab.close();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  if (!v) return null;
  if (v.panel === "warn") return <Warn w={v.warning} />;
  const p = PANELS[v.panel];

  return (
    <section className="card" role="dialog" aria-labelledby="lab-title">
      <header className="head" title="ลากเพื่อย้าย">
        <div>
          <h1 id="lab-title">{p.title}</h1>
          {v.panel === "save" ? (
            v.save && v.save.kind !== "error" && v.save.hn && <p className="sub">HN {v.save.hn}{v.save.name ? ` · ${v.save.name}` : ""}</p>
          ) : (
            v.panel !== "settings" && v.panel !== "refillList" && <p className="sub">HN {v.hn}</p>
          )}
        </div>
        {v.panel === "settings" && v.version && <span className="ver">เวอร์ชัน {v.version}</span>}
        <CloseX />
      </header>
      <div className="body">
        {v.panel === "rlu" ? (
          <Rlu v={v} />
        ) : v.panel === "save" ? (
          <Save save={v.save} />
        ) : v.panel === "rdu" ? (
          <Rdu rdu={v.rdu} />
        ) : v.panel === "drugLab" ? (
          <DrugLab drugLab={v.drugLab} />
        ) : v.panel === "model3" ? (
          <Model3 key={v.hn} authen={v.authen} />
        ) : v.panel === "refill" ? (
          <Refill key={v.hn} />
        ) : v.panel === "refillNotice" ? (
          <RefillNoticePanel notices={v.notices} />
        ) : v.panel === "refillList" ? (
          <RefillDueList />
        ) :v.panel === "authen" ? (
          <Authen authen={v.authen} />
        ) : v.panel === "settings" ? (
          <>
            {v.server && <ServerForm server={v.server} />}
            <Settings settings={v.settings} />
          </>
        ) : (
          <Opps opps={v.opps} panel={v.panel} />
        )}
      </div>
      {(v.panel === "opps" || v.panel === "ofc") && panelItems(v.opps, v.panel).length > 0 && (
        <div className="total">
          <span>รวมค่าบริการที่จัดเก็บได้</span>
          <b>{baht(priceSum(panelItems(v.opps, v.panel)))}</b>
        </div>
      )}
      {v.panel === "save" && v.save && v.save.kind !== "checking" && (
        <div className="actions save-ack">
          <button className="primary" onClick={() => window.bkhLab.ack()}>
            รับทราบ
          </button>
        </div>
      )}
      <footer className="foot">{p.foot}</footer>
    </section>
  );
}

createRoot(document.getElementById("app")!).render(<Lab />);
