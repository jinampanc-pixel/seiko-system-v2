"use client";
import { useEffect, useRef, useState } from "react";
import { DEFAULT_LABEL_PRINT_OFFSET, readLabelPrintOffset, saveLabelPrintOffset, normalizeLabelOffset } from "./lib/label-print-alignment";
import { DismissibleMessage } from "./dismissible-message";

export function LabelPrintAlignment({ onTest }: { onTest: () => void }) {
  const control = useRef<HTMLDetailsElement>(null);
  const [offset, setOffset] = useState(DEFAULT_LABEL_PRINT_OFFSET);
  const [error, setError] = useState("");
  useEffect(() => {
    const refresh = () => setOffset(readLabelPrintOffset());
    const outside = (event: PointerEvent) => { if (control.current && !control.current.contains(event.target as Node)) control.current.open = false; };
    refresh(); window.addEventListener("seiko:label-print-alignment", refresh);
    document.addEventListener("pointerdown", outside);
    return () => { window.removeEventListener("seiko:label-print-alignment", refresh); document.removeEventListener("pointerdown", outside); };
  }, []);
  function update(value: number) {
    const next = normalizeLabelOffset(value);
    try { saveLabelPrintOffset(next); setOffset(next); setError(""); }
    catch { setError("Print alignment could not be saved on this device."); }
  }
  return <details ref={control} className="labelAlignmentControl"><summary>Print Alignment</summary><div className="labelAlignmentPanel">
    <button type="button" className="labelAlignmentClose" aria-label="Close Print Alignment" onClick={() => { if (control.current) control.current.open = false; }}>×</button>
    <label>Horizontal Offset (mm)<input aria-label="Horizontal Print Offset" type="number" min={-5} max={5} step={0.25} value={offset} onChange={event => update(Number(event.target.value))}/></label>
    <div><button type="button" onClick={() => update(offset - 1)}>← Left 1 mm</button><button type="button" onClick={() => update(offset + 1)}>Right 1 mm →</button><button type="button" onClick={() => update(0)}>Reset</button><button type="button" onClick={onTest}>Print Test Row</button></div>
    {error && <DismissibleMessage>{error}</DismissibleMessage>}
  </div></details>;
}
