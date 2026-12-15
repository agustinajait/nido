import { useQuery } from "@tanstack/react-query";

const BASE = import.meta.env.VITE_API_URL ?? "/api";

interface Stats {
  generatedAt: string;
  escolarizados: {
    total: number;
    porCentro: { centro: string; total: number }[];
  };
  asistencia: {
    general: { presentes: number; total_registros: number; porcentaje_asistencia: string };
    porEdad: { rango_edad: string; presentes: number; total_registros: number; porcentaje: string }[];
  };
  informes: {
    evolutivos: number;
    seguimiento: { total: number; alumno_regular: number; escolar: number; otros: number };
  };
  bajas: {
    total: number;
    porMotivo: { tipo: string; motivo: string; cantidad: number }[];
  };
  distribucionEdad: { rango_edad: string; cantidad: number }[];
}

function StatCard({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return (
    <div className="bg-white rounded-xl border border-gray-200 p-5 flex flex-col gap-1">
      <span className="text-xs text-gray-500 font-medium uppercase tracking-wide">{label}</span>
      <span className="text-3xl font-bold text-gray-900">{value}</span>
      {sub && <span className="text-sm text-gray-400">{sub}</span>}
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mb-10">
      <h2 className="text-lg font-semibold text-gray-700 mb-4 border-b border-gray-100 pb-2">{title}</h2>
      {children}
    </div>
  );
}

export default function ReportePublico() {
  const { data: stats, isLoading, error } = useQuery<Stats>({
    queryKey: ["public-stats"],
    queryFn: async () => {
      const r = await fetch(`${BASE}/public/stats`);
      if (!r.ok) throw new Error("Error al cargar estadísticas");
      return r.json();
    },
    staleTime: 1000 * 60 * 10, // 10 min cache
  });

  if (isLoading) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-gray-400 text-sm">Cargando estadísticas…</div>
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="text-red-500 text-sm">No se pudieron cargar las estadísticas.</div>
      </div>
    );
  }

  const generatedDate = new Date(stats.generatedAt).toLocaleString("es-AR", {
    dateStyle: "long",
    timeStyle: "short",
  });

  return (
    <div className="min-h-screen bg-gray-50 py-10 px-4">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <div className="mb-10">
          <h1 className="text-2xl font-bold text-gray-900">Reporte público</h1>
          <p className="text-sm text-gray-400 mt-1">Datos agregados de todos los centros · Actualizado al {generatedDate}</p>
        </div>

        {/* Escolarización */}
        <Section title="Escolarización">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-6">
            <StatCard label="Niñxs escolarizadxs" value={stats.escolarizados.total} sub="activos en el sistema" />
          </div>
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3">Centro</th>
                  <th className="text-right px-4 py-3">Niñxs</th>
                </tr>
              </thead>
              <tbody>
                {stats.escolarizados.porCentro.map((row, i) => (
                  <tr key={i} className="border-t border-gray-100">
                    <td className="px-4 py-3 text-gray-700">{row.centro}</td>
                    <td className="px-4 py-3 text-right font-medium text-gray-900">{row.total}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        {/* Distribución por edad */}
        <Section title="Distribución por edad">
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3">Rango de edad</th>
                  <th className="text-right px-4 py-3">Niñxs</th>
                </tr>
              </thead>
              <tbody>
                {stats.distribucionEdad.map((row, i) => (
                  <tr key={i} className="border-t border-gray-100">
                    <td className="px-4 py-3 text-gray-700">{row.rango_edad}</td>
                    <td className="px-4 py-3 text-right font-medium text-gray-900">{row.cantidad}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        {/* Asistencia */}
        <Section title="Asistencia — últimos 12 meses">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-6">
            <StatCard
              label="Promedio general"
              value={`${stats.asistencia.general.porcentaje_asistencia ?? 0}%`}
              sub={`${stats.asistencia.general.presentes} presencias / ${stats.asistencia.general.total_registros} registros`}
            />
          </div>
          <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide">
                <tr>
                  <th className="text-left px-4 py-3">Edad</th>
                  <th className="text-right px-4 py-3">% asistencia</th>
                  <th className="text-right px-4 py-3">Presencias</th>
                  <th className="text-right px-4 py-3">Total registros</th>
                </tr>
              </thead>
              <tbody>
                {stats.asistencia.porEdad.map((row, i) => (
                  <tr key={i} className="border-t border-gray-100">
                    <td className="px-4 py-3 text-gray-700">{row.rango_edad}</td>
                    <td className="px-4 py-3 text-right font-semibold text-gray-900">{row.porcentaje ?? 0}%</td>
                    <td className="px-4 py-3 text-right text-gray-500">{row.presentes}</td>
                    <td className="px-4 py-3 text-right text-gray-500">{row.total_registros}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>

        {/* Informes */}
        <Section title="Informes realizados">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <StatCard label="Evolutivos" value={stats.informes.evolutivos} />
            <StatCard label="Seguimiento (total)" value={stats.informes.seguimiento.total} />
            <StatCard label="Alumno regular" value={stats.informes.seguimiento.alumno_regular} />
            <StatCard label="Escolar" value={stats.informes.seguimiento.escolar} />
          </div>
        </Section>

        {/* Bajas */}
        <Section title="Bajas">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 mb-6">
            <StatCard label="Total bajas" value={stats.bajas.total} />
          </div>
          {stats.bajas.porMotivo.length > 0 && (
            <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-500 text-xs uppercase tracking-wide">
                  <tr>
                    <th className="text-left px-4 py-3">Tipo</th>
                    <th className="text-left px-4 py-3">Motivo</th>
                    <th className="text-right px-4 py-3">Cantidad</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.bajas.porMotivo.map((row, i) => (
                    <tr key={i} className="border-t border-gray-100">
                      <td className="px-4 py-3 text-gray-700">{row.tipo}</td>
                      <td className="px-4 py-3 text-gray-500">{row.motivo}</td>
                      <td className="px-4 py-3 text-right font-medium text-gray-900">{row.cantidad}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>

        <p className="text-xs text-gray-300 text-center mt-10">
          Este reporte es de acceso público y no contiene datos personales identificables.
        </p>
      </div>
    </div>
  );
}
