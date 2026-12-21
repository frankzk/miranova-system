"use client";

import { useEffect, useRef, useState } from "react";

/** Copia un texto (un aviso para WhatsApp) al portapapeles; si el navegador no deja, lo muestra para copiarlo a mano. */
export function CopyText({ text, label = "Copiar para WhatsApp", className = "btn btn-sm" }: { text: string; label?: string; className?: string }) {
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  return (
    <button
      type="button" className={className}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setDone(true);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setDone(false), 2500);
        } catch {
          window.prompt("Copia el mensaje:", text);
        }
      }}
    >
      {done ? "Copiado" : label}
      <span className="sr-only" role="status">{done ? "Mensaje copiado" : ""}</span>
    </button>
  );
}
