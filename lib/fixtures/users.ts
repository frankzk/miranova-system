// Simulación local de app_users: un dueño y una persona de operación, ambos con contraseña "demo1234".
import { randomBytes, scryptSync } from "node:crypto";
import type { FixtureModule, Row } from "./types";

// mismo formato que lib/passwords.ts (con N bajo: solo para desarrollo local)
function hash(pw: string) {
  const salt = randomBytes(16);
  const key = scryptSync(pw.normalize("NFKC"), salt, 64, { N: 1024, r: 8, p: 1 });
  return ["scrypt", 1024, 8, 1, salt.toString("base64"), key.toString("base64")].join("$");
}

const now = new Date().toISOString();
const base = { active: true, must_change_password: false, session_version: 1, failed_attempts: 0, locked_until: null, last_login_at: null, created_by: null, created_at: now, updated_at: now };

const app_users: Row[] = [
  ...["costos", "precios", "analista"].map((username, i) => ({
    ...base, id: `a0000000-0000-4000-8000-00000000000${i + 3}`, username, name: `Prueba ${username}`,
    password_hash: hash("demo1234"), permissions: [["product_costs"], ["product_prices"], ["profit", "export"]][i], is_owner: false,
  })),
  { ...base, id: "a0000000-0000-4000-8000-000000000001", username: "dueno", name: "Frank Dueño", password_hash: hash("demo1234"), permissions: [], is_owner: true },
  {
    ...base, id: "a0000000-0000-4000-8000-000000000002", username: "andrea", name: "Andrea Operación", password_hash: hash("demo1234"),
    permissions: ["orders", "stores", "stores_edit", "products", "opportunities"], is_owner: false,
  },
  // Drop: solo ve importaciones y traslados
  { ...base, id: "a0000000-0000-4000-8000-000000000006", username: "boxful", name: "Prueba Drop", password_hash: hash("demo1234"), permissions: ["imports_view"], is_owner: false },
  // solo ve importaciones (sin traslados, laboratorios ni proveedores)
  { ...base, id: "a0000000-0000-4000-8000-000000000007", username: "importaciones", name: "Prueba Importaciones", password_hash: hash("demo1234"), permissions: ["imports_only_view"], is_owner: false },
  // personas de bodega (externos): solo registran lo que llega a su bodega
  { ...base, id: "a0000000-0000-4000-8000-000000000009", username: "mario", name: "Mario Bodega SPS", password_hash: hash("demo1234"), permissions: ["bodega"], is_owner: false, point_ids: ["d0000000-0000-4000-8000-000000000004"] },
  { ...base, id: "a0000000-0000-4000-8000-000000000010", username: "alex", name: "Alex Bodega SV", password_hash: hash("demo1234"), permissions: ["bodega"], is_owner: false, point_ids: ["d0000000-0000-4000-8000-000000000005"] },
  // quien despacha desde Bodega Drop Guatemala (externa): arma y envía los traslados que salen de ahí
  { ...base, id: "a0000000-0000-4000-8000-000000000011", username: "elsa", name: "Elsa Envíos GT", password_hash: hash("demo1234"), permissions: ["envios"], is_owner: false, point_ids: ["d0000000-0000-4000-8000-000000000001"] },
  // el laboratorio (externo): ve sus órdenes de producción y registra sus entregas
  { ...base, id: "a0000000-0000-4000-8000-000000000013", username: "altamira", name: "Erika Altamira", password_hash: hash("demo1234"), permissions: ["laboratorio"], is_owner: false, point_ids: ["d0000000-0000-4000-8000-000000000002"] },
  // quien recibe en Bodega Drop Guatemala (externo): cuenta lo que entrega el laboratorio
  { ...base, id: "a0000000-0000-4000-8000-000000000014", username: "dannis", name: "Dannis Bodega GT", password_hash: hash("demo1234"), permissions: ["bodega"], is_owner: false, point_ids: ["d0000000-0000-4000-8000-000000000001"] },
  // gerencia comercial: Compras sin Dinero (el candado de envío también le aplica)
  { ...base, id: "a0000000-0000-4000-8000-000000000012", username: "gerente", name: "Gerente Comercial", password_hash: hash("demo1234"), permissions: ["orders", "stores", "products", "imports", "requests"], is_owner: false },
  // hace la aduana de las importaciones: estados, documentos y lo pagado (sin precios de venta ni márgenes)
  { ...base, id: "a0000000-0000-4000-8000-000000000008", username: "aduana", name: "Prueba Aduana", password_hash: hash("demo1234"), permissions: ["imports_customs"], is_owner: false },
];

// app_settings: ajustes del panel (Ajustes → Correo); empieza vacío
export const fixtures: FixtureModule = { tables: { app_users, app_settings: [] } };
