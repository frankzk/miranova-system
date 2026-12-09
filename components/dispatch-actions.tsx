"use client";

import { useState } from "react";
import { IconCheck, IconCopy, IconDownload } from "./icons";

/** Copiar el reporte de una bodega para pegarlo en su grupo de WhatsApp, o bajarlo en Excel. */
export function DispatchActions({ message, excelHref }: { message: string; excelHref: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copia el mensaje:", message);
    }
  };
  return (
    <div className="nt-actions">
      <button type="button" className="btn btn-primary" onClick={copy}>{copied ? <><IconCheck /> Copiado</> : <><IconCopy /> Copiar mensaje</>}</button>
      <a className="btn" href={excelHref} download><IconDownload /> Excel</a>
    </div>
  );
}
