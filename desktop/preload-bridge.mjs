import { contextBridge } from "electron";

// Proof-only: verifies the sandboxed contextBridge itself, without runtime data.
contextBridge.exposeInMainWorld("personalFinanceProofBridge", { ready: true });
