// Simulación local de los grupos de WhatsApp de las bodegas y de los envíos del reporte de despachos.
import type { FixtureModule, Row } from "./types";

const at = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();

const bodega_groups: Row[] = [
  {
    key: "SV-vendor", group_name: "Miranova × Bodega de Alex", group_url: "https://chat.whatsapp.com/DemoAlexGrupo1234567890", group_code: "DemoAlexGrupo1234567890",
    email: null, updated_at: at(30), updated_by: "Frank Dueño",
  },
];

const dispatch_report_sends: Row[] = [
  { id: "d0000000-0000-4000-8000-000000000001", bodega_key: "SV-vendor", bodega_name: "Bodega de Alex", orders: 7, sent_at: at(5), sent_via: "mcp", sent_by: "GrokBot" },
];

export const fixtures: FixtureModule = { tables: { bodega_groups, dispatch_report_sends } };
