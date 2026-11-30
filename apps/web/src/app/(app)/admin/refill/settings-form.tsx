"use client";

import { useActionState, useId } from "react";
import { Notice, btnPrimary, field } from "@/components/ui/ui";
import { saveRefillSettings, type ActionResult } from "../actions";

export function RefillSettingsForm({ notifyDays }: { notifyDays: number }) {
  const id = useId();
  const [state, action, pending] = useActionState<ActionResult | null, FormData>(
    (_prev, form) => saveRefillSettings({ notifyDays: Number(form.get("notifyDays") || NaN) }),
    null,
  );
  return (
    <form action={action} className="space-y-3 p-4">
      <div className="space-y-1">
        <label htmlFor={id} className="block text-sm font-medium">
          จำนวนวันก่อนถึงวันรับยา
        </label>
        <input
          id={id}
          name="notifyDays"
          type="number"
          min={0}
          max={60}
          step={1}
          required
          defaultValue={notifyDays}
          aria-describedby={`${id}-hint`}
          className={`${field} max-w-32`}
        />
        <p id={`${id}-hint`} className="text-sm text-muted">
          0–60 วัน (0 = เฉพาะวันนัด) รายการที่ถึงกำหนดหรือเลยกำหนดแสดงเสมอ ส่วนป้ายเตือนตอนเปิดคนไข้แสดงทุกครั้งที่ยังรับยาไม่ครบ
        </p>
      </div>
      {state && (state.ok ? <Notice tone="success">บันทึกแล้ว</Notice> : <Notice tone="danger">{state.error}</Notice>)}
      <button type="submit" className={btnPrimary} disabled={pending}>
        {pending ? "กำลังบันทึก…" : "บันทึก"}
      </button>
    </form>
  );
}
