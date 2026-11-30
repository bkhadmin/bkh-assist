import { contextBridge, ipcRenderer } from "electron";
import type { LabView, RefillCommand, RefillContactCommand, RefillListResult, RefillResult } from "../shared/alert-state";

// The first view can arrive before React has subscribed (it renders asynchronously): keep the latest one.
let last: LabView | null = null;
let listener: ((v: LabView) => void) | null = null;
ipcRenderer.on("lab:view", (_e, v: LabView) => {
  last = v;
  listener?.(v);
});

contextBridge.exposeInMainWorld("bkhLab", {
  onView(cb: (v: LabView) => void) {
    listener = cb;
    if (last) cb(last);
  },
  close() {
    ipcRenderer.send("lab:close");
  },
  /** settings panel: make this module the machine's service point */
  /** save panel: "รับทราบ" clears the save result from the top bar */
  ack() {
    ipcRenderer.send("lab:ack");
  },
  setServicePoint(code: string) {
    ipcRenderer.send("lab:service-point", code);
  },
  /** settings panel: test this server address and keep it when it answers */
  setServerUrl(url: string) {
    ipcRenderer.send("lab:server-url", url);
  },
  /** refill panel: load the open visit (null) or run an action on it */
  refill(cmd: RefillCommand | null): Promise<RefillResult> {
    return ipcRenderer.invoke("lab:refill", cmd);
  },
  /** due list panel: load the list (null) or record a call */
  refillList(cmd: RefillContactCommand | null): Promise<RefillListResult> {
    return ipcRenderer.invoke("lab:refill-list", cmd);
  },
  /** RLU dropdown: its content height (CSS px), so the window fits it */
});
