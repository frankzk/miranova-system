// Registro de simulaciones: cada módulo aporta sus RPC y tablas en memoria.
// Así cada sección simula lo suyo sin tocar lib/dev-fixtures.ts.
import { fixtures as bodegas } from "./bodegas";
import { fixtures as business } from "./business";
import { fixtures as contacts } from "./contacts";
import { fixtures as exclusive } from "./exclusive";
import { fixtures as followups } from "./followups";
import { fixtures as imports } from "./imports";
import { fixtures as inventory } from "./inventory";
import { fixtures as labs } from "./labs";
import { fixtures as matrix } from "./matrix";
import { fixtures as notices } from "./notices";
import { fixtures as media } from "./media";
import { fixtures as opportunities } from "./opportunities";
import { fixtures as overview } from "./overview";
import { fixtures as productPerformance } from "./product-performance";
import { fixtures as profit } from "./profit";
import { fixtures as requests } from "./requests";
import { fixtures as transfers } from "./transfers";
import { fixtures as reconciliation } from "./reconciliation";
import { fixtures as storeDetail } from "./store-detail";
import { fixtures as stores } from "./stores";
import type { FixtureModule } from "./types";
import { fixtures as users } from "./users";
import { fixtures as wallets } from "./wallets";

export const MODULES: FixtureModule[] = [stores, overview, storeDetail, followups, productPerformance, matrix, opportunities, business, inventory, contacts, users, media, wallets, imports, requests, transfers, labs, profit, reconciliation, exclusive, notices, bodegas];
