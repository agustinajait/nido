import { Router, type Request, type Response, type NextFunction } from "express";
import { timingSafeEqual } from "node:crypto";
import {
  db,
  centersTable,
  roomsTable,
  childrenTable,
  attendanceTable,
} from "@workspace/db";
import { and, gte, inArray } from "drizzle-orm";

/**
 * GET /api/indicadores
 *
 * Endpoint de SOLO LECTURA que devuelve indicadores AGREGADOS por centro,
 * pensado para alimentar el tablero de decisión de Huehaci.
 *
 * Privacidad: nunca devuelve datos de niños ni de familias (ni nombres, ni DNI,
 * ni domicilios, ni teléfonos). Solo conteos. Los barrios con menos de
 * MIN_CELDA niños se agrupan en "Otros" para evitar re-identificación.
 *
 * Autenticación: header `x-api-key` igual a la variable de entorno
 * INDICADORES_API_KEY. Si la variable no está definida el endpoint responde 503.
 */

const router = Router();

const MIN_CELDA = 5; // celdas con menos casos se agrupan en "Otros"
const DIAS_SERIE = 30; // largo de la serie diaria de asistencia
const DIAS_ALERTA = 14; // ventana para detectar ausencias consecutivas
const ZONA = "America/Argentina/Buenos_Aires";

function hoyAR(): string {
  // en-CA formatea como YYYY-MM-DD
  return new Intl.DateTimeFormat("en-CA", { timeZone: ZONA }).format(new Date());
}

function restarDias(fecha: string, n: number): string {
  const d = new Date(fecha + "T12:00:00");
  d.setDate(d.getDate() - n);
  return d.toISOString().slice(0, 10);
}

function diasHabilesPrevios(fecha: string, n: number): string[] {
  const out: string[] = [];
  const d = new Date(fecha + "T12:00:00");
  while (out.length < n) {
    d.setDate(d.getDate() - 1);
    const dow = d.getDay();
    if (dow !== 0 && dow !== 6) out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

function claveValida(req: Request): boolean {
  const esperada = process.env.INDICADORES_API_KEY;
  const recibida = req.header("x-api-key");
  if (!esperada || !recibida) return false;
  const a = Buffer.from(esperada);
  const b = Buffer.from(recibida);
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireApiKey(req: Request, res: Response, next: NextFunction) {
  if (!process.env.INDICADORES_API_KEY) {
    res.status(503).json({ error: "Endpoint no configurado" });
    return;
  }
  if (!claveValida(req)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}

const pct = (parte: number, total: number) =>
  total > 0 ? Math.round((parte / total) * 1000) / 10 : null;

router.get("/indicadores", requireApiKey, async (req, res) => {
  try {
    const hoy = hoyAR();
    const mes = hoy.slice(0, 7);
    const desdeSerie = restarDias(hoy, DIAS_SERIE - 1);
    const previos = diasHabilesPrevios(hoy, DIAS_ALERTA);
    const desdeAlerta = previos[previos.length - 1];
    const dias = [hoy, ...previos];
    const desde30 = restarDias(hoy, 30);

    const centers = await db.select().from(centersTable);
    const rooms = await db.select().from(roomsTable);
    const roomToCenter = new Map(rooms.map((r) => [r.id, r.centerId]));

    const children = await db
      .select({
        id: childrenTable.id,
        roomId: childrenTable.roomId,
        activo: childrenTable.activo,
        estado: childrenTable.estado,
        barrio: childrenTable.barrio,
        fechaBaja: childrenTable.fechaBaja,
        tipoBaja: childrenTable.tipoBaja,
      })
      .from(childrenTable);

    const activosPorCentro = new Map<number, number[]>();
    const childToCenter = new Map<number, number>();
    for (const c of children) {
      const centerId = roomToCenter.get(c.roomId);
      if (centerId == null) continue;
      childToCenter.set(c.id, centerId);
      if (c.activo && c.estado !== "EN REVISION") {
        const lista = activosPorCentro.get(centerId) ?? [];
        lista.push(c.id);
        activosPorCentro.set(centerId, lista);
      }
    }

    const activeIds = [...activosPorCentro.values()].flat();
    const desdeMin = desdeSerie < desdeAlerta ? desdeSerie : desdeAlerta;

    const asistencia =
      activeIds.length > 0
        ? await db
            .select({
              childId: attendanceTable.childId,
              fecha: attendanceTable.fecha,
              estado: attendanceTable.estado,
              mercaderia: attendanceTable.mercaderia,
            })
            .from(attendanceTable)
            .where(
              and(
                gte(attendanceTable.fecha, desdeMin < mes + "-01" ? desdeMin : mes + "-01"),
                inArray(attendanceTable.childId, activeIds),
              ),
            )
        : [];

    // Índices en memoria
    const porNino = new Map<number, Map<string, { estado: string | null; merc: boolean }>>();
    for (const a of asistencia) {
      let m = porNino.get(a.childId);
      if (!m) porNino.set(a.childId, (m = new Map()));
      m.set(a.fecha, { estado: a.estado ?? null, merc: !!a.mercaderia });
    }

    const resultado = centers.map((center) => {
      const centerRooms = rooms.filter((r) => r.centerId === center.id);
      const capacidad = centerRooms.reduce((s, r) => s + r.capacity, 0);
      const ids = activosPorCentro.get(center.id) ?? [];
      const activos = ids.length;

      // Asistencia de hoy
      let presentes = 0;
      let ausentes = 0;
      for (const id of ids) {
        const e = porNino.get(id)?.get(hoy)?.estado;
        if (e === "P") presentes++;
        else if (e === "A") ausentes++;
      }

      // Alertas: 2 o más ausencias consecutivas sin retiro de mercadería
      let alertas = 0;
      for (const id of ids) {
        const m = porNino.get(id);
        let consec = 0;
        for (const d of dias) {
          const x = m?.get(d);
          if (x?.estado === "A" && !x.merc) consec++;
          else break;
        }
        if (consec >= 2) alertas++;
      }

      // Mercadería retirada en el mes
      let mercaderiaMes = 0;
      for (const id of ids) {
        const m = porNino.get(id);
        if (!m) continue;
        for (const [fecha, x] of m) if (fecha >= mes + "-01" && x.merc) mercaderiaMes++;
      }

      // Serie diaria de asistencia (últimos DIAS_SERIE días)
      const serie: { fecha: string; presentes: number; ausentes: number; pctPresentes: number | null }[] = [];
      for (let i = DIAS_SERIE - 1; i >= 0; i--) {
        const fecha = restarDias(hoy, i);
        const dow = new Date(fecha + "T12:00:00").getDay();
        if (dow === 0 || dow === 6) continue;
        let p = 0;
        let a = 0;
        for (const id of ids) {
          const e = porNino.get(id)?.get(fecha)?.estado;
          if (e === "P") p++;
          else if (e === "A") a++;
        }
        if (p + a === 0) continue; // día sin registro (feriado / sin carga)
        serie.push({ fecha, presentes: p, ausentes: a, pctPresentes: pct(p, p + a) });
      }

      // Egresos de los últimos 30 días
      const egresos30 = children.filter(
        (c) =>
          childToCenter.get(c.id) === center.id &&
          !c.activo &&
          c.fechaBaja != null &&
          c.fechaBaja >= desde30,
      ).length;

      // Distribución por barrio (celdas chicas agrupadas)
      const conteoBarrio = new Map<string, number>();
      for (const c of children) {
        if (childToCenter.get(c.id) !== center.id || !c.activo) continue;
        const b = (c.barrio ?? "").trim() || "Sin dato";
        conteoBarrio.set(b, (conteoBarrio.get(b) ?? 0) + 1);
      }
      const barrios: { barrio: string; ninos: number }[] = [];
      let otros = 0;
      for (const [barrio, n] of conteoBarrio) {
        if (n >= MIN_CELDA && barrio !== "Sin dato") barrios.push({ barrio, ninos: n });
        else otros += n;
      }
      barrios.sort((x, y) => y.ninos - x.ninos);
      if (otros > 0) barrios.push({ barrio: "Otros / sin dato", ninos: otros });

      return {
        centroId: center.id,
        centro: center.name,
        salas: centerRooms.length,
        capacidad,
        activos,
        vacantes: Math.max(capacidad - activos, 0),
        ocupacionPct: pct(activos, capacidad),
        hoy: {
          fecha: hoy,
          presentes,
          ausentes,
          sinRegistro: activos - presentes - ausentes,
          pctPresentes: pct(presentes, activos),
        },
        alertasAusentismo: alertas,
        egresos30Dias: egresos30,
        mercaderiaRetiradaMes: mercaderiaMes,
        barrios,
        serieAsistencia: serie,
      };
    });

    res.json({
      fuente: "pulso",
      generadoEn: new Date().toISOString(),
      zonaHoraria: ZONA,
      criterios: {
        alertaAusentismo: "2 o más ausencias hábiles consecutivas sin retiro de mercadería",
        celdaMinima: MIN_CELDA,
      },
      totales: {
        centros: resultado.length,
        capacidad: resultado.reduce((s, c) => s + c.capacidad, 0),
        activos: resultado.reduce((s, c) => s + c.activos, 0),
        vacantes: resultado.reduce((s, c) => s + c.vacantes, 0),
        alertasAusentismo: resultado.reduce((s, c) => s + c.alertasAusentismo, 0),
      },
      centros: resultado,
    });
  } catch (err) {
    req.log.error(err, "Error generando indicadores");
    res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
