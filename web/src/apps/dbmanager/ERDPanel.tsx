import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Link2, Plus, RefreshCw } from 'lucide-react';
import { api } from '../../api';
import type { DBTableSchema } from '../../types';
import { Btn, Empty, Modal, downloadBlob, errMsg, inputCls, notify, useDB } from './shared';

const NODE_W = 240;
const HEADER_H = 30;
const ROW_H = 20;

export function ERDPanel() {
  const { profile, db, schema, refreshSchema, setSelectedTable, canWrite } = useDB();
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [dragging, setDragging] = useState<{ table: string; dx: number; dy: number } | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [fkDraft, setFkDraft] = useState({ srcTable: '', srcCol: '', refTable: '', refCol: 'id', onDelete: 'RESTRICT' });
  const svgRef = useRef<SVGSVGElement>(null);

  useEffect(() => {
    setPositions({});
  }, [profile.id, db]);

  useEffect(() => {
    if (!schema) return;
    setPositions((prev) => {
      const next: Record<string, { x: number; y: number }> = { ...prev };
      schema.tables.forEach((t, idx) => {
        if (!next[t.name]) {
          next[t.name] = {
            x: t.posX || 60 + (idx % 3) * 320,
            y: t.posY || 50 + Math.floor(idx / 3) * 240,
          };
        }
      });
      return next;
    });
  }, [schema]);

  const tables = schema?.tables || [];

  const edges = useMemo(() => {
    const out: {
      id: string;
      fromTable: string;
      fromCol: string;
      toTable: string;
      toCol: string;
      x1: number;
      y1: number;
      x2: number;
      y2: number;
    }[] = [];
    tables.forEach((t) => {
      const p1 = positions[t.name] || { x: 60, y: 60 };
      (t.foreignKeys || []).forEach((fk) => {
        const target = tables.find((x) => x.name === fk.refTable);
        if (!target) return;
        const p2 = positions[target.name] || { x: 400, y: 60 };
        const colIdx1 = Math.max(0, t.columns.findIndex((c) => c.name === fk.column));
        const colIdx2 = Math.max(0, target.columns.findIndex((c) => c.name === fk.refColumn));
        const y1 = p1.y + HEADER_H + colIdx1 * ROW_H + ROW_H / 2;
        const y2 = p2.y + HEADER_H + colIdx2 * ROW_H + ROW_H / 2;
        const leftToRight = p1.x + NODE_W / 2 <= p2.x + NODE_W / 2;
        out.push({
          id: `${t.name}.${fk.name}`,
          fromTable: t.name,
          fromCol: fk.column,
          toTable: target.name,
          toCol: fk.refColumn,
          x1: leftToRight ? p1.x + NODE_W : p1.x,
          y1,
          x2: leftToRight ? p2.x : p2.x + NODE_W,
          y2,
        });
      });
    });
    return out;
  }, [tables, positions]);

  const canvasBounds = useMemo(() => {
    let maxX = 1080;
    let maxY = 660;
    tables.forEach((t) => {
      const p = positions[t.name];
      if (!p) return;
      maxX = Math.max(maxX, p.x + NODE_W + 80);
      maxY = Math.max(maxY, p.y + HEADER_H + t.columns.length * ROW_H + 80);
    });
    return { w: maxX, h: maxY };
  }, [tables, positions]);

  const autoLayout = () => {
    const next: Record<string, { x: number; y: number }> = {};
    tables.forEach((t, idx) => {
      next[t.name] = { x: 50 + (idx % 3) * 320, y: 40 + Math.floor(idx / 3) * 240 };
    });
    setPositions(next);
  };

  const serializeSVG = (): string => {
    if (!svgRef.current) return '';
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    return new XMLSerializer().serializeToString(clone);
  };

  const exportSVG = () => {
    const xml = serializeSVG();
    if (!xml) return;
    downloadBlob(xml, `${db}-erd.svg`, 'image/svg+xml;charset=utf-8');
    notify('Exported ERD as SVG', 'success');
  };

  const exportPNG = () => {
    const xml = serializeSVG();
    if (!xml) return;
    const img = new Image();
    const url = URL.createObjectURL(new Blob([xml], { type: 'image/svg+xml;charset=utf-8' }));
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = canvasBounds.w;
      canvas.height = canvasBounds.h;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0);
        canvas.toBlob((blob) => {
          if (blob) downloadBlob(blob, `${db}-erd.png`, 'image/png');
          notify('Exported ERD as PNG', 'success');
        }, 'image/png');
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  const exportPDF = () => {
    // Generate a clean vector-compatible PDF containing schema & FK relationships
    const lines = [
      `Zuno Database Manager - Visual ERD (${db})`,
      `Engine: ${profile.engine} | Tables: ${tables.length} | Relationships: ${edges.length}`,
      '------------------------------------------------------------------------',
      ...tables.map((t) => `TABLE ${t.name} (${t.columns.map((c) => `${c.name}:${c.type}${c.primaryKey ? '[PK]' : ''}`).join(', ')})`),
      '------------------------------------------------------------------------',
      ...edges.map((e) => `FK: ${e.fromTable}.${e.fromCol} -> ${e.toTable}.${e.toCol}`),
    ];
    const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
    let stream = `BT\n/F1 12 Tf\n36 756 Td\n(${esc(lines[0])}) Tj\n/F1 8 Tf\n0 -16 Td\n`;
    lines.slice(1, 52).forEach((ln) => {
      stream += `(${esc(ln.slice(0, 102))}) Tj\n0 -12 Td\n`;
    });
    stream += 'ET\n';
    const objs = [
      '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
      '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
      '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>\nendobj\n',
      '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Courier >>\nendobj\n',
      `5 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}endstream\nendobj\n`,
    ];
    let pdf = '%PDF-1.4\n';
    const offsets: number[] = [];
    objs.forEach((o) => {
      offsets.push(pdf.length);
      pdf += o;
    });
    const xref = pdf.length;
    pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.map((off) => `${String(off).padStart(10, '0')} 00000 n \n`).join('')}`;
    pdf += `trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    downloadBlob(pdf, `${db}-erd.pdf`, 'application/pdf');
    notify('Exported ERD as PDF', 'success');
  };

  const addForeignKey = async () => {
    const tbl = tables.find((t) => t.name === fkDraft.srcTable);
    if (!tbl || !fkDraft.srcCol || !fkDraft.refTable || !fkDraft.refCol) {
      notify('Select source column and referenced table/column', 'error');
      return;
    }
    const updated: DBTableSchema = {
      ...tbl,
      foreignKeys: [
        ...(tbl.foreignKeys || []),
        {
          name: `fk_${tbl.name}_${fkDraft.srcCol}`,
          column: fkDraft.srcCol,
          refTable: fkDraft.refTable,
          refColumn: fkDraft.refCol,
          onDelete: fkDraft.onDelete,
        },
      ],
    };
    try {
      await api.dbTableAction(profile.id, { action: 'alter', db, schema: updated });
      notify(`Created FK ${tbl.name}.${fkDraft.srcCol} → ${fkDraft.refTable}.${fkDraft.refCol}`, 'success');
      setLinkOpen(false);
      await refreshSchema();
    } catch (e) {
      notify(errMsg(e), 'error');
    }
  };

  if (!tables.length) return <Empty>No tables in {db} to visualize.</Empty>;

  const srcTbl = tables.find((t) => t.name === fkDraft.srcTable);
  const refTbl = tables.find((t) => t.name === fkDraft.refTable);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex flex-wrap items-center gap-2 p-2 border-b border-[var(--db-border)] bg-[var(--db-panel)]">
        <Btn onClick={autoLayout}>
          <RefreshCw className="w-3.5 h-3.5" /> Auto Arrange
        </Btn>
        <Btn
          onClick={() => {
            setFkDraft({ srcTable: tables[0]?.name || '', srcCol: '', refTable: tables[1]?.name || tables[0]?.name || '', refCol: 'id', onDelete: 'RESTRICT' });
            setLinkOpen(true);
          }}
          disabled={!canWrite}
          variant="primary"
        >
          <Plus className="w-3.5 h-3.5" /> Add FK Relationship
        </Btn>
        <div className="ml-auto flex items-center gap-1.5">
          <span className="text-[11px] text-[var(--db-muted)] mr-1">Drag tables to arrange · Export:</span>
          <Btn onClick={exportPNG}>
            <Download className="w-3.5 h-3.5" /> PNG
          </Btn>
          <Btn onClick={exportSVG}>
            <Download className="w-3.5 h-3.5" /> SVG
          </Btn>
          <Btn onClick={exportPDF}>
            <Download className="w-3.5 h-3.5" /> PDF
          </Btn>
        </div>
      </div>

      <div
        className="flex-1 min-h-0 overflow-auto bg-[var(--db-bg)] relative select-none"
        onMouseMove={(e) => {
          if (!dragging || !svgRef.current) return;
          const rect = svgRef.current.getBoundingClientRect();
          const nx = Math.max(16, e.clientX - rect.left - dragging.dx);
          const ny = Math.max(16, e.clientY - rect.top - dragging.dy);
          setPositions((prev) => ({ ...prev, [dragging.table]: { x: nx, y: ny } }));
        }}
        onMouseUp={() => setDragging(null)}
        onMouseLeave={() => setDragging(null)}
      >
        <svg ref={svgRef} width={canvasBounds.w} height={canvasBounds.h} className="block">
          <defs>
            <pattern id="erd-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <circle cx="1" cy="1" r="1" fill="#334155" opacity="0.45" />
            </pattern>
            <marker id="erd-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#38bdf8" />
            </marker>
          </defs>
          <rect width="100%" height="100%" fill="url(#erd-grid)" />

          {/* Foreign key relationship bezier curves */}
          {edges.map((e) => {
            const mx = (e.x1 + e.x2) / 2;
            const d = `M ${e.x1} ${e.y1} C ${mx} ${e.y1}, ${mx} ${e.y2}, ${e.x2} ${e.y2}`;
            return (
              <g key={e.id}>
                <path d={d} fill="none" stroke="#38bdf8" strokeWidth="1.8" markerEnd="url(#erd-arrow)" />
                <text x={mx} y={(e.y1 + e.y2) / 2 - 4} fontSize="10" fill="#94a3b8" textAnchor="middle" fontFamily="monospace">
                  {e.fromCol} → {e.toCol}
                </text>
              </g>
            );
          })}

          {/* Table nodes */}
          {tables.map((t) => {
            const pos = positions[t.name] || { x: 60, y: 60 };
            const h = HEADER_H + t.columns.length * ROW_H + 8;
            return (
              <g
                key={t.name}
                transform={`translate(${pos.x}, ${pos.y})`}
                onMouseDown={(e) => {
                  const rect = svgRef.current!.getBoundingClientRect();
                  setDragging({ table: t.name, dx: e.clientX - rect.left - pos.x, dy: e.clientY - rect.top - pos.y });
                }}
                onDoubleClick={() => setSelectedTable(t.name)}
                style={{ cursor: 'grab' }}
              >
                <rect width={NODE_W} height={h} rx="8" fill="#111827" stroke="#3b82f6" strokeOpacity="0.6" strokeWidth="1.2" />
                <rect width={NODE_W} height={HEADER_H} rx="8" fill="#1e293b" />
                <rect y={HEADER_H - 6} width={NODE_W} height="6" fill="#1e293b" />
                <text x="10" y="19" fill="#f8fafc" fontSize="12" fontWeight="700" fontFamily="sans-serif">
                  {t.name}
                </text>
                <text x={NODE_W - 10} y="19" fill="#94a3b8" fontSize="10" textAnchor="end" fontFamily="monospace">
                  {t.rowCount}r
                </text>
                {t.columns.map((c, idx) => {
                  const cy = HEADER_H + idx * ROW_H + 15;
                  const isFK = (t.foreignKeys || []).some((fk) => fk.column === c.name);
                  return (
                    <g key={c.name}>
                      <text x="10" y={cy} fill={c.primaryKey ? '#fbbf24' : isFK ? '#38bdf8' : '#e2e8f0'} fontSize="11" fontFamily="monospace">
                        {c.primaryKey ? 'PK ' : isFK ? 'FK ' : '   '}
                        {c.name}
                      </text>
                      <text x={NODE_W - 8} y={cy} fill="#64748b" fontSize="10" textAnchor="end" fontFamily="monospace">
                        {c.type.slice(0, 14)}
                      </text>
                    </g>
                  );
                })}
              </g>
            );
          })}
        </svg>
      </div>

      {linkOpen && (
        <Modal title="Create Foreign Key Relationship" onClose={() => setLinkOpen(false)}>
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-[var(--db-muted)]">
                Source Table
                <select value={fkDraft.srcTable} onChange={(e) => setFkDraft({ ...fkDraft, srcTable: e.target.value, srcCol: '' })} className={`${inputCls} mt-1`}>
                  {tables.map((t) => (
                    <option key={t.name}>{t.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] text-[var(--db-muted)]">
                Source Column
                <select value={fkDraft.srcCol} onChange={(e) => setFkDraft({ ...fkDraft, srcCol: e.target.value })} className={`${inputCls} mt-1`}>
                  <option value="">select column…</option>
                  {srcTbl?.columns.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <label className="text-[11px] text-[var(--db-muted)]">
                Referenced Table
                <select value={fkDraft.refTable} onChange={(e) => setFkDraft({ ...fkDraft, refTable: e.target.value, refCol: '' })} className={`${inputCls} mt-1`}>
                  {tables.map((t) => (
                    <option key={t.name}>{t.name}</option>
                  ))}
                </select>
              </label>
              <label className="text-[11px] text-[var(--db-muted)]">
                Referenced Column
                <select value={fkDraft.refCol} onChange={(e) => setFkDraft({ ...fkDraft, refCol: e.target.value })} className={`${inputCls} mt-1`}>
                  {refTbl?.columns.map((c) => (
                    <option key={c.name}>{c.name}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="block text-[11px] text-[var(--db-muted)]">
              ON DELETE
              <select value={fkDraft.onDelete} onChange={(e) => setFkDraft({ ...fkDraft, onDelete: e.target.value })} className={`${inputCls} mt-1`}>
                {['RESTRICT', 'CASCADE', 'SET NULL', 'NO ACTION'].map((a) => (
                  <option key={a}>{a}</option>
                ))}
              </select>
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <Btn onClick={() => setLinkOpen(false)}>Cancel</Btn>
              <Btn variant="primary" onClick={() => void addForeignKey()}>
                <Link2 className="w-3.5 h-3.5" /> Create Relationship
              </Btn>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
