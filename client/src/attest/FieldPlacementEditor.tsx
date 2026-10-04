/**
 * Sign & Attest SA3 — placing signable fields on a page (design §3, D-03: page fractions).
 *
 * One editor for both places a field is placed: a layout on a template revision (`attest.layoutCreate`
 * / `layoutUpdate`) and an instance's own fields (`attest.placeFields`). It edits a list; it saves
 * nothing itself. Boxes are fractions of the unrotated page, from the top left, rounded to four places,
 * so the same placement lands on the same spot of a scan at any resolution.
 *
 * Two ways to place a field, deliberately equal: drag a box on the page, or type its position in
 * percent. A preparer on a tablet drags; a preparer using a keyboard or a screen reader types. Neither
 * is the "real" one.
 */
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ATTEST_FIELD_TYPES, type AttestFieldType } from "@shared/attest";

export type PlacedField = {
  fieldKey: string; fieldType: AttestFieldType; page: number;
  xFrac: number; yFrac: number; widthFrac: number; heightFrac: number;
  signerRole: string; required: boolean;
};
export type PlacementPage = { page: number; imageUrl: string | null; widthPt: number; heightPt: number };

export type FieldPlacementEditorProps = {
  title: string;
  pages: PlacementPage[];
  fields: PlacedField[];
  signerRoles: string[];
  onChange: (fields: PlacedField[]) => void;
  /** A released layout or a revision with a completed field: shown, never edited. */
  readOnly?: boolean;
  readOnlyReason?: string;
  displayWidthPx?: number;
};

const LABEL: Record<AttestFieldType, string> = {
  signature: "Signature", initials: "Initials", date_signed: "Date signed", printed_name: "Printed name", checkbox: "Checkbox", approval: "Approval", comment: "Comment",
};
const r4 = (n: number) => Math.round(n * 10_000) / 10_000;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
/** The smallest box worth placing: 1% of the page each way. Anything smaller is a stray tap. */
export const MIN_BOX_FRAC = 0.01;

/** A dragged rectangle, in fractions of the page. Null when it is too small to be a field. */
export function boxFromDrag(a: { x: number; y: number }, b: { x: number; y: number }, size: { width: number; height: number }) {
  const x0 = clamp01(Math.min(a.x, b.x) / size.width), x1 = clamp01(Math.max(a.x, b.x) / size.width);
  const y0 = clamp01(Math.min(a.y, b.y) / size.height), y1 = clamp01(Math.max(a.y, b.y) / size.height);
  if (x1 - x0 < MIN_BOX_FRAC || y1 - y0 < MIN_BOX_FRAC) return null;
  return { xFrac: r4(x0), yFrac: r4(y0), widthFrac: r4(x1 - x0), heightFrac: r4(y1 - y0) };
}

/** `signature_1`, `signature_2`, …: unique on this list, stable, readable in the audit trail. */
export function nextFieldKey(type: AttestFieldType, fields: readonly PlacedField[]): string {
  let n = 1;
  while (fields.some(f => f.fieldKey === `${type}_${n}`)) n += 1;
  return `${type}_${n}`;
}

/** The checks the server repeats, said here first and in words. */
export function placementProblems(fields: readonly PlacedField[], pageCount: number): string[] {
  const out: string[] = [];
  const keys = new Set<string>();
  for (const f of fields) {
    if (keys.has(f.fieldKey)) out.push(`${f.fieldKey} appears twice.`);
    keys.add(f.fieldKey);
    if (f.page < 1 || f.page > pageCount) out.push(`${f.fieldKey} is on page ${f.page}, which does not exist.`);
    if (f.xFrac + f.widthFrac > 1.000001 || f.yFrac + f.heightFrac > 1.000001) out.push(`${f.fieldKey} runs off the page.`);
    if (!f.signerRole.trim()) out.push(`${f.fieldKey} names no signer role.`);
  }
  if (!fields.length) out.push("No field is placed yet.");
  return out;
}

export function FieldPlacementEditor(props: FieldPlacementEditorProps) {
  const width = props.displayWidthPx ?? 480;
  const [page, setPage] = useState(props.pages[0]?.page ?? 1);
  const current = props.pages.find(p => p.page === page) ?? props.pages[0];
  const height = current ? Math.round(width * (current.heightPt / current.widthPt)) : width;
  const [fieldType, setFieldType] = useState<AttestFieldType>("signature");
  const [signerRole, setSignerRole] = useState(props.signerRoles[0] ?? "");
  const [required, setRequired] = useState(true);
  const [typed, setTyped] = useState({ x: "10", y: "80", w: "30", h: "6" });
  const [drag, setDrag] = useState<{ a: { x: number; y: number }; b: { x: number; y: number } } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const problems = useMemo(() => placementProblems(props.fields, props.pages.length), [props.fields, props.pages.length]);
  const onPage = props.fields.filter(f => f.page === page);

  const place = (box: { xFrac: number; yFrac: number; widthFrac: number; heightFrac: number }) => {
    if (props.readOnly) return;
    if (!signerRole.trim()) { setNotice("Choose the role that signs this field first."); return; }
    const f: PlacedField = { fieldKey: nextFieldKey(fieldType, props.fields), fieldType, page, ...box, signerRole, required };
    setNotice(`${LABEL[fieldType]} placed on page ${page} as ${f.fieldKey}.`);
    props.onChange([...props.fields, f]);
  };
  const local = (e: { clientX: number; clientY: number }) => {
    const r = svgRef.current?.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) return { x: e.clientX, y: e.clientY };
    return { x: (e.clientX - r.left) * (width / r.width), y: (e.clientY - r.top) * (height / r.height) };
  };
  const onDown = (e: ReactPointerEvent<SVGSVGElement>) => { if (props.readOnly) return; const p = local(e); setDrag({ a: p, b: p }); };
  const onMove = (e: ReactPointerEvent<SVGSVGElement>) => { if (drag) setDrag({ a: drag.a, b: local(e) }); };
  const onUp = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag) return;
    const box = boxFromDrag(drag.a, local(e), { width, height });
    setDrag(null);
    if (!box) { setNotice("That box is too small to be a field; drag a larger one."); return; }
    place(box);
  };
  const addTyped = () => {
    const [x, y, w, h] = [typed.x, typed.y, typed.w, typed.h].map(v => Number(v) / 100);
    if ([x, y, w, h].some(v => !Number.isFinite(v)) || w < MIN_BOX_FRAC || h < MIN_BOX_FRAC || x < 0 || y < 0 || x + w > 1.000001 || y + h > 1.000001) {
      setNotice("Position and size are percentages of the page; the box must lie on the page and be at least 1% each way.");
      return;
    }
    place({ xFrac: r4(x), yFrac: r4(y), widthFrac: r4(w), heightFrac: r4(h) });
  };
  const update = (key: string, patch: Partial<PlacedField>) => props.onChange(props.fields.map(f => (f.fieldKey === key ? { ...f, ...patch } : f)));
  const remove = (key: string) => { props.onChange(props.fields.filter(f => f.fieldKey !== key)); setNotice(`${key} removed.`); };
  const preview = drag ? boxFromDrag(drag.a, drag.b, { width, height }) : null;

  return (
    <section aria-labelledby="placement-title" data-testid="field-placement-editor">
      <h2 id="placement-title">{props.title}</h2>
      {props.readOnly ? <p role="note" data-testid="placement-readonly">{props.readOnlyReason ?? "These fields can no longer be edited."}</p> : null}
      {props.pages.length > 1 ? (
        <div role="group" aria-label="Pages">
          {props.pages.map(p => <button key={p.page} type="button" aria-pressed={p.page === page} onClick={() => setPage(p.page)}>Page {p.page}</button>)}
        </div>
      ) : null}
      {!props.readOnly ? (
        <fieldset>
          <legend>New field</legend>
          <label>Type <select value={fieldType} onChange={e => setFieldType(e.target.value as AttestFieldType)}>{ATTEST_FIELD_TYPES.map(t => <option key={t} value={t}>{LABEL[t]}</option>)}</select></label>{" "}
          <label>Signed by <select value={signerRole} onChange={e => setSignerRole(e.target.value)}>{props.signerRoles.map(r => <option key={r} value={r}>{r}</option>)}</select></label>{" "}
          <label><input type="checkbox" checked={required} onChange={e => setRequired(e.target.checked)} /> Required</label>
          <p style={{ fontSize: "0.85em" }}>Drag a box on the page, or enter its position below.</p>
          <div role="group" aria-label="Place by position (percent of the page)">
            {(["x", "y", "w", "h"] as const).map(k => (
              <label key={k}>{k === "x" ? "From left %" : k === "y" ? "From top %" : k === "w" ? "Width %" : "Height %"} <input type="number" min={0} max={100} step={0.5} value={typed[k]} onChange={e => setTyped({ ...typed, [k]: e.target.value })} style={{ width: "5em" }} /></label>
            ))}{" "}
            <button type="button" onClick={addTyped}>Place field</button>
          </div>
        </fieldset>
      ) : null}
      <svg
        ref={svgRef} role="img" aria-label={`Page ${page} with ${onPage.length} field${onPage.length === 1 ? "" : "s"}`} data-testid="placement-surface"
        viewBox={`0 0 ${width} ${height}`} width={width} height={height}
        style={{ border: "1px solid #888", background: "#fff", touchAction: "none", display: "block", maxWidth: "100%", height: "auto", cursor: props.readOnly ? "default" : "crosshair" }}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={() => setDrag(null)}
      >
        {current?.imageUrl ? <image href={current.imageUrl} x={0} y={0} width={width} height={height} preserveAspectRatio="none" /> : null}
        {onPage.map(f => (
          <g key={f.fieldKey} data-field={f.fieldKey}>
            <rect x={f.xFrac * width} y={f.yFrac * height} width={f.widthFrac * width} height={f.heightFrac * height} fill="rgba(30,90,200,0.12)" stroke="#1e5ac8" strokeDasharray={f.required ? undefined : "4 3"} />
            <text x={f.xFrac * width + 3} y={f.yFrac * height + 12} fontSize={11} fill="#0b2e6b">{f.fieldKey}</text>
          </g>
        ))}
        {preview ? <rect data-testid="placement-preview" x={preview.xFrac * width} y={preview.yFrac * height} width={preview.widthFrac * width} height={preview.heightFrac * height} fill="none" stroke="#c0392b" /> : null}
      </svg>
      <p aria-live="polite" data-testid="placement-notice">{notice}</p>
      <table>
        <caption>Fields ({props.fields.length})</caption>
        <thead><tr><th scope="col">Field</th><th scope="col">Type</th><th scope="col">Page</th><th scope="col">Signed by</th><th scope="col">Position</th><th scope="col">Required</th><th scope="col"><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>
          {props.fields.map(f => (
            <tr key={f.fieldKey} data-testid={`placed-${f.fieldKey}`}>
              <th scope="row">{f.fieldKey}</th>
              <td>{LABEL[f.fieldType]}</td>
              <td>{f.page}</td>
              <td>{f.signerRole}</td>
              <td>{Math.round(f.xFrac * 1000) / 10}%, {Math.round(f.yFrac * 1000) / 10}% · {Math.round(f.widthFrac * 1000) / 10}×{Math.round(f.heightFrac * 1000) / 10}%</td>
              <td><input type="checkbox" aria-label={`${f.fieldKey} required`} checked={f.required} disabled={props.readOnly} onChange={e => update(f.fieldKey, { required: e.target.checked })} /></td>
              <td><button type="button" disabled={props.readOnly} onClick={() => remove(f.fieldKey)} aria-label={`Remove ${f.fieldKey}`}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {problems.length ? <ul aria-label="Before this can be saved" data-testid="placement-problems">{problems.map(p => <li key={p}>{p}</li>)}</ul> : <p data-testid="placement-ready">Ready to save.</p>}
    </section>
  );
}
