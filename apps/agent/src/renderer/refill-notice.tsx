import type { LabView } from "../shared/alert-state";
import { dayLabel, unbooked } from "./refill-text";

/** Read-only notice for the doctor (with the drugs left) and for screening (dates only). */
export function RefillNoticePanel({ notices: n }: { notices: LabView["notices"] }) {
  if (!n || n.state === "loading") return <p className="msg">กำลังตรวจ…</p>;
  if (n.state === "error" || n.level === "none") return <p className="msg">ตรวจไม่ได้ว่าคนไข้มียา refill ค้างหรือไม่ ให้สอบถามห้องยา</p>;
  if (n.notices.length === 0) return <p className="msg">คนไข้ไม่มียา refill ที่ยังจ่ายไม่ครบ</p>;
  return (
    <>
      <p className="summary amber">
        <span className="dot">!</span>
        {n.level === "basic" ? "คนไข้มียา refill ที่ยังรับไม่ครบ ถ้ามารับยา ให้ส่งไปห้องยา" : "ตรวจรายการยาคงเหลือด้านล่างก่อนสั่งยาตัวเดียวกันซ้ำ"}
      </p>
      <ul className="opps refill-plans">
        {n.notices.map((p) => (
          <li key={p.planId}>
            <span className="label">
              งวดที่ {p.round}/{p.rounds}
              {p.owed && <span className="tag-amber">ยาค้าง</span>} · {unbooked(p.status) ? `วันตามแผน ${dayLabel(p.due)}` : dayLabel(p.due)}
              {unbooked(p.status) && <span className="tag-amber">{unbooked(p.status)}</span>}
              <small className="detail">
                <span>แผนวันที่ {dayLabel(p.start)}</span>
                <span>นัดพบแพทย์ {dayLabel(p.end)}</span>
              </small>
              {n.level !== "basic" && (
                <ul className="rdu-drugs" aria-label="ยาที่ยังไม่ได้รับ">
                  {p.items.map((i, k) => (
                    <li key={k}>
                      {i.name} <b>เหลือ {i.left} {i.units}</b>
                    </li>
                  ))}
                </ul>
              )}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
