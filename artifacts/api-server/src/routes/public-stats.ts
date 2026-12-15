import { Router } from "express";
import { pool } from "@workspace/db";

const router = Router();

// GET /public/stats — no auth required, aggregate data across all centers
router.get("/public/stats", async (req, res) => {
  try {
    const [
      escolarizados,
      porCentro,
      asistencia,
      asistenciaPorEdad,
      informesEvolutivos,
      informesSeguimiento,
      bajas,
      bajasPorMotivo,
      distribucionEdad,
    ] = await Promise.all([
      // Total niños activos escolarizados
      pool.query(`
        SELECT COUNT(*) AS total
        FROM children
        WHERE activo = true AND estado NOT IN ('BAJA', 'EGRESO')
      `),

      // Por centro
      pool.query(`
        SELECT c.name AS centro, COUNT(ch.id) AS total
        FROM children ch
        JOIN rooms r ON r.id = ch.room_id
        JOIN centers c ON c.id = r.center_id
        WHERE ch.activo = true AND ch.estado NOT IN ('BAJA', 'EGRESO')
        GROUP BY c.name
        ORDER BY total DESC
      `),

      // Promedio de asistencia general (% presentes sobre total registros)
      pool.query(`
        SELECT
          COUNT(*) FILTER (WHERE estado = 'P') AS presentes,
          COUNT(*) FILTER (WHERE estado IS NOT NULL) AS total_registros,
          ROUND(
            100.0 * COUNT(*) FILTER (WHERE estado = 'P') /
            NULLIF(COUNT(*) FILTER (WHERE estado IS NOT NULL), 0), 1
          ) AS porcentaje_asistencia
        FROM attendance
        WHERE fecha >= NOW() - INTERVAL '12 months'
      `),

      // Asistencia por rango de edad
      pool.query(`
        SELECT
          CASE
            WHEN EXTRACT(YEAR FROM AGE(ch.fnac)) < 1 THEN 'Menos de 1 año'
            WHEN EXTRACT(YEAR FROM AGE(ch.fnac)) BETWEEN 1 AND 2 THEN '1-2 años'
            WHEN EXTRACT(YEAR FROM AGE(ch.fnac)) BETWEEN 3 AND 4 THEN '3-4 años'
            WHEN EXTRACT(YEAR FROM AGE(ch.fnac)) BETWEEN 5 AND 6 THEN '5-6 años'
            ELSE 'Más de 6 años'
          END AS rango_edad,
          COUNT(*) FILTER (WHERE a.estado = 'P') AS presentes,
          COUNT(*) FILTER (WHERE a.estado IS NOT NULL) AS total_registros,
          ROUND(
            100.0 * COUNT(*) FILTER (WHERE a.estado = 'P') /
            NULLIF(COUNT(*) FILTER (WHERE a.estado IS NOT NULL), 0), 1
          ) AS porcentaje
        FROM attendance a
        JOIN children ch ON ch.id = a.child_id
        WHERE a.fecha >= NOW() - INTERVAL '12 months' AND ch.fnac IS NOT NULL
        GROUP BY rango_edad
        ORDER BY MIN(EXTRACT(YEAR FROM AGE(ch.fnac)))
      `),

      // Informes evolutivos (child_reports)
      pool.query(`
        SELECT COUNT(*) AS total
        FROM child_reports
      `).catch(() => ({ rows: [{ total: 0 }] })),

      // Informes de seguimiento (child_followup_reports)
      pool.query(`
        SELECT
          COUNT(*) AS total,
          COUNT(*) FILTER (WHERE report_type = 'alumno_regular') AS alumno_regular,
          COUNT(*) FILTER (WHERE report_type = 'escolar') AS escolar,
          COUNT(*) FILTER (WHERE report_type IS NULL OR report_type NOT IN ('alumno_regular','escolar')) AS otros
        FROM child_followup_reports
      `).catch(() => ({ rows: [{ total: 0, alumno_regular: 0, escolar: 0, otros: 0 }] })),

      // Total bajas
      pool.query(`
        SELECT COUNT(*) AS total
        FROM children
        WHERE activo = false OR estado IN ('BAJA', 'EGRESO') OR fecha_baja IS NOT NULL
      `),

      // Bajas por motivo/tipo
      pool.query(`
        SELECT
          COALESCE(tipo_baja, 'Sin especificar') AS tipo,
          COALESCE(motivo_baja, 'Sin especificar') AS motivo,
          COUNT(*) AS cantidad
        FROM children
        WHERE activo = false OR estado IN ('BAJA', 'EGRESO') OR fecha_baja IS NOT NULL
        GROUP BY tipo_baja, motivo_baja
        ORDER BY cantidad DESC
        LIMIT 20
      `),

      // Distribución por edad (niños activos)
      pool.query(`
        SELECT
          CASE
            WHEN EXTRACT(YEAR FROM AGE(fnac)) < 1 THEN 'Menos de 1 año'
            WHEN EXTRACT(YEAR FROM AGE(fnac)) BETWEEN 1 AND 2 THEN '1-2 años'
            WHEN EXTRACT(YEAR FROM AGE(fnac)) BETWEEN 3 AND 4 THEN '3-4 años'
            WHEN EXTRACT(YEAR FROM AGE(fnac)) BETWEEN 5 AND 6 THEN '5-6 años'
            ELSE 'Más de 6 años'
          END AS rango_edad,
          COUNT(*) AS cantidad
        FROM children
        WHERE activo = true AND fnac IS NOT NULL AND estado NOT IN ('BAJA', 'EGRESO')
        GROUP BY rango_edad
        ORDER BY MIN(EXTRACT(YEAR FROM AGE(fnac)))
      `),
    ]);

    res.json({
      generatedAt: new Date().toISOString(),
      escolarizados: {
        total: parseInt(escolarizados.rows[0]?.total ?? 0),
        porCentro: porCentro.rows,
      },
      asistencia: {
        general: asistencia.rows[0],
        porEdad: asistenciaPorEdad.rows,
      },
      informes: {
        evolutivos: parseInt(informesEvolutivos.rows[0]?.total ?? 0),
        seguimiento: informesSeguimiento.rows[0],
      },
      bajas: {
        total: parseInt(bajas.rows[0]?.total ?? 0),
        porMotivo: bajasPorMotivo.rows,
      },
      distribucionEdad: distribucionEdad.rows,
    });
  } catch (err: any) {
    (req as any).log?.error(err, "Error en public stats");
    res.status(500).json({ error: "Internal server error", detail: err?.message });
  }
});

export default router;
